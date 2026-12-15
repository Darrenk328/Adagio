import AdagioCore
import AVFoundation
import CoreMotion
import Foundation
import MediaPlayer

/// Plays imported songs at an exact speed without changing their pitch, and
/// always knows where the song's beats are on the host clock.
///
/// Chain: AVAudioPlayerNode → AVAudioUnitTimePitch (speed) → output.
///
/// Speed has two parts, multiplied together:
/// - `baseRate`: Adagio's tempo matching (a 164 BPM song for a 170 spm
///   runner plays at 170/164 = 1.037×);
/// - `syncRate`: footfall sync's small ±3% correction (1.0 when it is off).
///
/// The beat grid (`beats`) is a `BeatSchedule` of when each beat is HEARD.
/// Every speed change re-times the grid at that moment, keeping the beat
/// that is in progress where it was, so the grid follows the audio exactly.
/// That grid drives the phone's haptics and metronome (through JS and the
/// beat clock) and is what footfall sync locks to the runner's steps.
///
/// Everything here runs on one serial queue (`queue`).
final class LocalPlayer {
    struct Status {
        var trackId: String?
        var isPlaying = false
        var queueIndex = 0
        var queueLength = 0
        var rate = 1.0
        var baseRate = 1.0
        var positionSec = 0.0
        var beatPeriodMs: Double?
        var nextBeatAtHostMs: Double?
        /// That beat's number in the song (0 = the song's first beat), so a
        /// listener that takes every second beat always takes the same ones.
        var nextBeatIndex: Int?
    }

    let queue = DispatchQueue(label: "adagio.localmusic.player", qos: .userInitiated)

    /// Called on `queue`.
    var onStatus: ((Status) -> Void)?
    var onQueueFinished: (() -> Void)?
    var onFootfall: (([String: Any]) -> Void)?

    private let library: LocalLibrary
    private let engine = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private let timePitch = AVAudioUnitTimePitch()
    private var attached = false

    private var playlist: [String] = []
    private var index = 0
    private var current: LocalTrack?
    private var isPlaying = false
    /// Bumped whenever playback is restarted, so a finished-callback from an
    /// old schedule is ignored.
    private var generation = 0

    private var baseRate = 1.0
    private var syncRate = 1.0
    /// The open file of the current track, so playback can be re-queued from any position.
    private var currentFile: AVAudioFile?
    /// Per track: the tempo to treat the song as (its own, half or double),
    /// chosen when the queue was matched to the cadence.
    private var effectiveBpm: [String: Double] = [:]
    /// Steps per minute the songs are being matched to (nil = keep `baseRate`).
    private var targetCadence: Double?
    private var motionRunning = false
    private var volume: Float = 1

    // Where we are in the song: `positionAnchor` seconds of song were at the
    // speaker at host time `hostAnchor`; it advances at `rate` since then.
    private var positionAnchor = 0.0
    private var hostAnchor = 0.0

    /// When each beat of the current song is heard (host clock). Nil without a known tempo.
    private var beats: BeatSchedule?

    // Footfall sync
    private let motion = CMMotionManager()
    private let motionQueue = OperationQueue()
    private var footfallEnabled = false
    private var detector = FootstrikeDetector()
    private var controller = FootfallSyncV2.controller(mode: .music) // v2: faster lock, lets go cleanly (v1 = PLLFootfallController)
    private var lastStrikeAt = 0.0
    private var watchdog: DispatchSourceTimer?

    private var observers: [NSObjectProtocol] = []

    init(library: LocalLibrary) {
        self.library = library
        motionQueue.maxConcurrentOperationCount = 1
        motionQueue.underlyingQueue = queue
    }

    private static func now() -> Double { ProcessInfo.processInfo.systemUptime }
    private var rate: Double { baseRate * syncRate }

    /// How long audio takes from the player node to the ear: the speed unit's
    /// own delay plus the output route (large for Bluetooth headphones).
    private var outputDelay: Double { timePitch.latency + AVAudioSession.sharedInstance().outputLatency }

    // MARK: Control (call on `queue`)

    /// - Parameters:
    ///   - effectiveBpms: per track (same order as `ids`), the tempo to treat it as.
    ///   - targetCadence: with the above, lets each song START at its own
    ///     exact speed instead of the previous song's until JavaScript catches up.
    func play(ids: [String], baseRate newBase: Double?, effectiveBpms: [Double]? = nil, targetCadence newTarget: Double? = nil) {
        playlist = ids
        index = 0
        effectiveBpm = [:]
        if let effectiveBpms, effectiveBpms.count == ids.count {
            for (id, bpm) in zip(ids, effectiveBpms) where bpm > 0 { effectiveBpm[id] = bpm }
        }
        targetCadence = newTarget
        if let newBase { baseRate = Self.clampBase(newBase) }
        startCurrent()
    }

    /// The cadence changed (an interval step): this and later songs follow it.
    func setTargetCadence(_ cadence: Double?) {
        targetCadence = cadence
    }

    /// The tempo the current song's beat grid uses.
    private func gridBpm(_ track: LocalTrack) -> Double? {
        if let bpm = effectiveBpm[track.id], bpm > 0 { return bpm }
        if let bpm = track.bpm, bpm > 0 { return bpm }
        return nil
    }

    func pause() {
        guard isPlaying else { return }
        // Remember what was last HEARD, and drop what is queued: resume
        // re-queues from exactly there. (Pausing the node instead left it
        // ahead of the heard position by the output delay, so the beat grid
        // slipped a little on every pause; and a phone call could flush the
        // queue and make the old "finished" callback skip the song.)
        positionAnchor = position(at: Self.now())
        generation += 1
        node.stop()
        timePitch.reset() // or a few milliseconds of old audio play at resume
        isPlaying = false
        beats = nil
        resetFootfall()
        stopMotion()
        updateNowPlaying()
        publish()
    }

    func resume() {
        guard !isPlaying, current != nil, prepareEngine() else { return }
        guard queueCurrent(from: positionAnchor) else { return skipToNext() }
        if footfallEnabled { startMotion() }
        let start = Self.now() + 0.08
        node.play(at: AVAudioTime(hostTime: AVAudioTime.hostTime(forSeconds: start)))
        hostAnchor = start + outputDelay
        isPlaying = true
        rebuildBeats()
        updateNowPlaying()
        publish()
    }

    /// Queues the current file from `position` seconds in. False at the end of the file.
    private func queueCurrent(from position: Double) -> Bool {
        guard let file = currentFile else { return false }
        generation += 1
        let token = generation
        node.stop()
        let startFrame = AVAudioFramePosition(max(0, position) * file.processingFormat.sampleRate)
        let remaining = file.length - startFrame
        guard remaining > 0 else { return false }
        node.scheduleSegment(file, startingFrame: startFrame, frameCount: AVAudioFrameCount(remaining), at: nil, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            self?.queue.async {
                guard let self, self.generation == token else { return }
                self.skipToNext()
            }
        }
        return true
    }

    func skipToNext() {
        index += 1
        if index >= playlist.count {
            stop()
            onQueueFinished?()
        } else {
            startCurrent()
        }
    }

    func stop() {
        generation += 1
        node.stop()
        engine.stop()
        isPlaying = false
        current = nil
        currentFile = nil
        beats = nil
        playlist = []
        resetFootfall()
        stopMotion()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        AudioSessionSharing.localMusicActive = false
        // The metronome click may still be using the session: leave it active for it.
        if !AudioSessionSharing.clickActive {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        }
        publish()
    }

    /// New tempo-matching speed (for example the next interval's target).
    /// 0.85…1.15: beyond that, stretched music starts to sound wrong.
    func setBaseRate(_ newBase: Double) {
        applyRates(base: Self.clampBase(newBase), sync: syncRate)
        publish()
    }

    /// Our own "ducking": lower the music under a spoken cue. (iOS can duck
    /// other apps for us, but not our own player.)
    func setVolume(_ newVolume: Float) {
        volume = max(0, min(1, newVolume))
        engine.mainMixerNode.outputVolume = volume
    }

    func setFootfallSync(_ enabled: Bool) {
        guard enabled != footfallEnabled else { return }
        footfallEnabled = enabled
        if enabled {
            if isPlaying { startMotion() }
        } else {
            stopMotion()
            resetFootfall()
            publish()
        }
    }

    func status() -> Status {
        let now = Self.now()
        var status = Status()
        status.trackId = current?.id
        status.isPlaying = isPlaying
        status.queueIndex = index
        status.queueLength = playlist.count
        status.rate = rate
        status.baseRate = baseRate
        status.positionSec = position(at: now)
        if let beats {
            status.beatPeriodMs = beats.period * 1000
            let next = beats.nextBeatIndex(atOrAfter: now)
            status.nextBeatAtHostMs = beats.time(ofBeat: next) * 1000
            status.nextBeatIndex = next
        }
        return status
    }

    // MARK: Private

    private static func clampBase(_ value: Double) -> Double { max(0.85, min(1.15, value)) }

    private func position(at host: Double) -> Double {
        guard isPlaying else { return positionAnchor }
        return positionAnchor + max(0, host - hostAnchor) * rate
    }

    private func prepareEngine() -> Bool {
        do {
            let session = AVAudioSession.sharedInstance()
            // Our own music: a normal (non-mixing) playback session, so Adagio
            // is the "Now Playing" app and lock-screen and headphone buttons work.
            if session.category != .playback || !session.categoryOptions.isEmpty {
                try session.setCategory(.playback, mode: .default, options: [])
            }
            try session.setActive(true)
            AudioSessionSharing.localMusicActive = true
            if !engine.isRunning { try engine.start() }
            engine.mainMixerNode.outputVolume = volume
            return true
        } catch {
            NSLog("[LocalMusic] audio engine failed to start: %@", error.localizedDescription)
            return false
        }
    }

    private func startCurrent() {
        generation += 1
        node.stop()
        guard index < playlist.count, let track = library.track(id: playlist[index]),
              let file = try? AVAudioFile(forReading: library.fileURL(for: track)) else {
            // Unreadable or deleted: move on rather than stall the run.
            if index < playlist.count { return skipToNext() }
            return
        }
        // Nodes must be attached before they can be (dis)connected.
        if !attached {
            engine.attach(node)
            engine.attach(timePitch)
            attached = true
            registerObservers()
            registerRemoteCommands()
        }
        // (Re)connect with this file's format: files differ in sample rate and channels.
        engine.disconnectNodeOutput(node)
        engine.disconnectNodeOutput(timePitch)
        engine.connect(node, to: timePitch, format: file.processingFormat)
        engine.connect(timePitch, to: engine.mainMixerNode, format: file.processingFormat)
        guard prepareEngine() else { return }

        current = track
        currentFile = file
        syncRate = 1.0
        // This song's own speed from its first note (not the last song's).
        if let target = targetCadence, target > 0, let bpm = effectiveBpm[track.id] {
            baseRate = Self.clampBase(target / bpm)
        }
        timePitch.rate = Float(rate)
        resetFootfall()
        if footfallEnabled { startMotion() }

        guard queueCurrent(from: 0) else { return skipToNext() }
        let start = Self.now() + 0.15
        node.play(at: AVAudioTime(hostTime: AVAudioTime.hostTime(forSeconds: start)))
        positionAnchor = 0
        hostAnchor = start + outputDelay
        isPlaying = true
        rebuildBeats()
        updateNowPlaying()
        publish()
    }

    /// Works out the beat grid from where the song is right now.
    private func rebuildBeats() {
        guard isPlaying, let track = current, let bpm = gridBpm(track) else {
            beats = nil
            return
        }
        let songBeat = 60.0 / bpm // seconds of song per beat
        let firstBeat = track.firstBeatSec ?? 0
        // Song position p is heard at hostAnchor + (p - positionAnchor) / rate.
        let anchor = hostAnchor + (firstBeat - positionAnchor) / rate
        beats = BeatSchedule(anchorTime: anchor, period: songBeat / rate)
    }

    /// Changes speed now, keeping the song position and the beat in progress continuous.
    private func applyRates(base: Double, sync: Double) {
        let now = Self.now()
        let newRate = base * sync
        let baseChanged = base != baseRate
        if isPlaying {
            positionAnchor = position(at: now)
            hostAnchor = max(now, hostAnchor)
        }
        if let grid = beats, let track = current, let bpm = gridBpm(track) {
            beats = grid.retimedKeepingPhase(period: (60.0 / bpm) / newRate, at: now)
        }
        baseRate = base
        syncRate = sync
        timePitch.rate = Float(newRate)
        // Only for a real tempo change, not the small footfall adjustments several times a second.
        if baseChanged { updateNowPlaying() }
    }

    private func publish() {
        onStatus?(status())
    }

    // MARK: Footfall sync

    private func stopMotion() {
        guard motionRunning else { return }
        motionRunning = false
        motion.stopAccelerometerUpdates()
        watchdog?.cancel()
        watchdog = nil
    }

    private func startMotion() {
        guard !motionRunning else { return }
        guard motion.isAccelerometerAvailable else {
            onFootfall?(["state": "unavailable", "locked": false])
            return
        }
        motionRunning = true
        motion.accelerometerUpdateInterval = 1.0 / 100.0
        motion.startAccelerometerUpdates(to: motionQueue) { [weak self] data, _ in
            guard let self, let data else { return }
            let sample = AccelerometerSample(t: data.timestamp, x: data.acceleration.x, y: data.acceleration.y, z: data.acceleration.z)
            if let strike = self.detector.process(sample) { self.handle(strike) }
        }
        // The controller only speaks when a foot lands. If the runner stops,
        // ease the speed back to normal ourselves.
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + 1, repeating: 0.25)
        timer.setEventHandler { [weak self] in self?.watchdogTick() }
        watchdog = timer
        timer.resume()
    }

    private func handle(_ strike: Footstrike) {
        lastStrikeAt = Self.now()
        guard footfallEnabled, isPlaying, let grid = beats else { return }
        let now = Self.now()
        let command = controller.update(footstrike: strike.time, beats: grid, now: now)
        if abs(command.rate - syncRate) > 1e-6 {
            applyRates(base: baseRate, sync: command.rate)
        }
        onFootfall?([
            "state": Self.name(command.state),
            "locked": command.locked,
            "errorMs": command.phaseError * 1000,
            "syncRate": command.rate,
            "cadence": strike.cadence as Any,
            "stepsPerBeat": command.stepsPerBeat,
        ])
        if abs(command.rate - 1) > 1e-6 || command.locked { publish() }
    }

    private func watchdogTick() {
        guard footfallEnabled, isPlaying, lastStrikeAt > 0, Self.now() - lastStrikeAt > 2 else { return }
        if syncRate != 1 {
            // The controller's idea of the speed is now stale: without this it
            // would snap straight back to it on the next step.
            controller.reset()
            // Back toward 1.0 at 3% a second, the same limit the controller uses.
            let step = 0.03 * 0.25
            let next = syncRate > 1 ? max(1, syncRate - step) : min(1, syncRate + step)
            applyRates(base: baseRate, sync: next)
            publish()
        } else if lastStrikeAt > 0 {
            resetFootfall()
            onFootfall?(["state": "waiting", "locked": false])
        }
    }

    private func resetFootfall() {
        detector.reset()
        controller.reset()
        lastStrikeAt = 0
        // Through applyRates, so the beat grid follows the speed back to normal.
        if syncRate != 1 { applyRates(base: baseRate, sync: 1) }
    }

    private static func name(_ state: SyncCommand.State) -> String {
        switch state {
        case .waiting: return "waiting"
        case .acquiring: return "acquiring"
        case .locked: return "locked"
        case .unlockable: return "unlockable"
        }
    }

    // MARK: System integration

    private func updateNowPlaying() {
        guard let track = current else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: track.title,
            MPMediaItemPropertyArtist: track.artist,
            // In song time, with the real speed, so the lock screen's bar is right.
            MPMediaItemPropertyPlaybackDuration: track.durationSec,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: position(at: Self.now()),
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? rate : 0.0,
        ]
    }

    private func registerRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            self?.queue.async { self?.resume() }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.queue.async { self?.pause() }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.queue.async {
                guard let self else { return }
                if self.isPlaying { self.pause() } else { self.resume() }
            }
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.queue.async { self?.skipToNext() }
            return .success
        }
    }

    private func registerObservers() {
        let center = NotificationCenter.default
        observers = [
            // A phone call or alarm: stop cleanly; the runner resumes when ready.
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
                guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                      AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
                self?.queue.async { self?.pause() }
            },
            // Headphones unplugged or disconnected: don't blast the speaker.
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) { [weak self] note in
                guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                      AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
                self?.queue.async { self?.pause() }
            },
            // The audio hardware changed (new route, sample rate): the engine
            // stops itself. Pick up where we were.
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
                self?.queue.async {
                    guard let self, self.isPlaying else { return }
                    // Stop cleanly at what was heard, then re-queue from there.
                    self.pause()
                    self.resume()
                }
            },
        ]
    }
}
