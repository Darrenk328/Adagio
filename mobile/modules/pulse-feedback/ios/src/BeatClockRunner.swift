import AdagioCore
import AVFoundation
import CoreMotion
import Foundation

/// Plays a steady beat on the iPhone, on time.
///
/// The beat grid (`BeatSchedule`, in AdagioCore) lives on the host clock and
/// never drifts. This class only decides *when to hand each beat to an
/// output*: a coarse timer wakes about every 25 ms on its own queue and
/// schedules any beat that falls inside the next 200 ms ("look-ahead").
/// The outputs then place the beat precisely on their own clocks:
/// - haptics: Core Haptics `start(atTime:)` on the engine clock;
/// - click sound: `AVAudioPlayerNode.scheduleBuffer(at:)` on the audio clock.
/// So a late timer, a busy main thread or a busy JavaScript thread doesn't
/// move the beat, as long as the delay is shorter than the look-ahead.
///
/// Each output has its own delay ("latency") taken off its start time, plus
/// the runner's "Timing nudge" from Settings:
/// - phone haptic: a few milliseconds;
/// - click: whatever iOS reports for the current audio route
///   (`AVAudioSession.outputLatency`, large for Bluetooth headphones).
final class BeatClockRunner {
    struct Snapshot {
        var running: Bool
        var period: Double
        var nextBeatAt: Double
        var haptic: Bool
        var click: Bool
        var nudge: Double
    }

    /// How long the Taptic Engine takes from "start" to the tap being felt.
    /// Apple doesn't publish it; ~5 ms matches published measurements.
    /// Needs a device check (docs/phase3-real-run-checklist.md).
    static let phoneHapticLatency = 0.005
    static let lookahead = 0.2
    static let tick: DispatchTimeInterval = .milliseconds(25)

    /// Called on the main queue with the host time the tap should start.
    var playHaptic: ((_ hostTime: Double) -> Void)?
    /// Called on the main queue when a counted burst (guide beats) has finished.
    var onFinished: (() -> Void)?

    private let queue = DispatchQueue(label: "adagio.beatclock", qos: .userInteractive)
    private var timer: DispatchSourceTimer?
    /// The one beat grid. Kept even when no output is playing on the phone
    /// (an Apple Watch follows it, see usePulseFeedback), so the outputs,
    /// the indicator and the Watch all share it.
    private var master: BeatSchedule?
    private var haptics: BeatLookahead?
    private var clicks: BeatLookahead?
    private var nudge = 0.0
    private var hapticsAllowed = true
    private let clickPlayer = ClickPlayer()

    // Footfall sync for the beat itself (experimental): when the music can't
    // be changed (Apple Music, another app's music, no music), the same
    // controller that nudges local songs nudges this beat grid instead, so
    // taps and ticks land on the runner's steps.
    private let motion = CMMotionManager()
    private lazy var motionQueue: OperationQueue = {
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 1
        q.underlyingQueue = queue
        return q
    }()
    private var footfallEnabled = false
    private var detector = FootstrikeDetector()
    private var controller = FootfallSyncV2.controller(mode: .grid) // v2: faster lock, lets go cleanly (v1 = PLLFootfallController)
    private var footfallRate = 1.0
    /// The beat period without footfall sync's correction.
    private var basePeriod = 0.0
    private var lastStrikeAt = 0.0
    /// Called on the main queue: ["state": "locked", "locked": true, "errorMs": 12, ...]
    var onFootfall: (([String: Any]) -> Void)?

    static func now() -> Double { ProcessInfo.processInfo.systemUptime }

    // MARK: Control (call from any queue)

    /// Starts (or restarts) the beat.
    /// - Parameters:
    ///   - period: seconds per beat, exact.
    ///   - firstBeatAt: host time of the first beat; nil = a tenth of a second from now.
    ///   - count: number of beats, or nil to run until `stop()`.
    func start(period: Double, firstBeatAt: Double?, count: Int?, haptic: Bool, click: Bool, nudge: Double) {
        queue.async {
            self.stopLocked()
            guard period >= 0.2 else { return } // ~5 Hz ceiling: never a buzz-saw
            self.nudge = nudge
            let first = firstBeatAt ?? (Self.now() + 0.1)
            let grid = BeatSchedule(anchorTime: first, period: period)
            self.master = grid
            self.basePeriod = period
            self.resetFootfallLocked()
            // A counted burst (guide beats) asked for while the app is in the
            // background gets no taps at all: they can't play now, and playing
            // them when the app comes back would be minutes late.
            if haptic, count == nil || self.hapticsAllowed {
                self.haptics = BeatLookahead(
                    schedule: grid,
                    timing: BeatOutputTiming(latency: Self.phoneHapticLatency, nudge: nudge),
                    horizon: Self.lookahead,
                    count: count
                )
            }
            if click, self.clickPlayer.prepare() {
                self.clicks = BeatLookahead(
                    schedule: grid,
                    timing: BeatOutputTiming(latency: self.clickPlayer.outputLatency, nudge: nudge),
                    horizon: Self.lookahead,
                    count: count
                )
            }
            // In the background with no click there is nothing to play: don't
            // wake up 40 times a second for it (setHapticsAllowed restarts the timer).
            if (self.haptics != nil && self.hapticsAllowed) || self.clicks != nil {
                self.startTimerLocked()
            } else if count != nil {
                // Nothing to play for this burst: it is over.
                self.stopLocked()
                if let onFinished = self.onFinished { DispatchQueue.main.async(execute: onFinished) }
            }
        }
    }

    /// Changes tempo at the next beat (no jump), and/or the nudge.
    func update(period: Double?, nudge: Double?) {
        queue.async {
            let now = Self.now()
            if let period, period >= 0.2, let grid = self.master, period != grid.period {
                // One boundary beat for everyone: the furthest beat any output
                // has already queued, or simply the next beat. It keeps its
                // time; every gap after it is the new period.
                let queued = [self.haptics?.lastScheduled, self.clicks?.lastScheduled].compactMap { $0 }.max()
                let boundary = queued ?? grid.nextBeatIndex(atOrAfter: now)
                self.basePeriod = period
                self.resetFootfallLocked()
                let retimed = grid.retimed(period: period, fromBeat: boundary)
                self.master = retimed
                self.haptics?.setSchedule(retimed)
                self.clicks?.setSchedule(retimed)
            }
            if let nudge {
                self.nudge = nudge
                self.haptics?.timing.nudge = nudge
                self.clicks?.timing.nudge = nudge
            }
        }
    }

    /// Lines the beat up with tap times (host seconds). Returns how
    /// consistent the taps were, or nil when there were too few or nothing is running.
    /// Taps more uneven than `maxSpread` (seconds) are reported but NOT applied:
    /// tapping every step against an every-other-step beat must not shove the
    /// beat somewhere random.
    func align(toTaps taps: [Double], maxSpread: Double? = nil, completion: @escaping (BeatMath.TapAlignment?) -> Void) {
        queue.async {
            guard let grid = self.master, let fit = BeatMath.alignTaps(taps, period: grid.period) else {
                return completion(nil)
            }
            if let maxSpread, fit.spread > maxSpread { return completion(fit) }
            self.master = grid.aligned(toBeatAt: fit.beatTime)
            // The runner tapped when they *perceived* the beat, so the grid's
            // beat time is the tap time; each output's latency and the nudge
            // are applied on top as usual.
            self.haptics?.align(toBeatAt: fit.beatTime)
            self.clicks?.align(toBeatAt: fit.beatTime)
            completion(fit)
        }
    }

    /// Puts the running beat exactly on a known grid: a beat at `beatAt`
    /// (host seconds), then every `period`. Used when Adagio plays a local
    /// file and knows where the song's beats really are, including after
    /// every small speed change from footfall sync. Does nothing when no
    /// beat is running. Beats already queued are never repeated.
    func sync(period: Double, beatAt: Double) {
        queue.async {
            guard period >= 0.2, self.master != nil else { return }
            self.basePeriod = period
            self.applyGridLocked(BeatSchedule(anchorTime: beatAt, period: period))
        }
    }

    /// Makes `grid` the one grid for every output, carrying on from the beats already queued.
    private func applyGridLocked(_ grid: BeatSchedule) {
        master = grid
        let now = Self.now()
        if var lookahead = haptics {
            lookahead.resync(to: grid, now: now)
            haptics = lookahead
        }
        if var lookahead = clicks {
            lookahead.resync(to: grid, now: now)
            clicks = lookahead
        }
    }

    /// Turns footfall sync for the beat on or off. It only acts while a beat is running.
    func setFootfallSync(_ enabled: Bool) {
        queue.async {
            let wanted = enabled && self.motion.isAccelerometerAvailable
            if enabled && !wanted { self.report(["state": "unavailable", "locked": false]) }
            guard wanted != self.footfallEnabled else { return }
            self.footfallEnabled = wanted
            if wanted {
                self.resetFootfallLocked()
                self.motion.accelerometerUpdateInterval = 1.0 / 100.0
                self.motion.startAccelerometerUpdates(to: self.motionQueue) { [weak self] data, _ in
                    guard let self, let data else { return }
                    let sample = AccelerometerSample(t: data.timestamp, x: data.acceleration.x, y: data.acceleration.y, z: data.acceleration.z)
                    if let strike = self.detector.process(sample) { self.handleStrikeLocked(strike) }
                }
            } else {
                self.motion.stopAccelerometerUpdates()
                // Back to the plain beat.
                if let grid = self.master, self.footfallRate != 1, self.basePeriod > 0 {
                    self.applyGridLocked(grid.retimedKeepingPhase(period: self.basePeriod, at: Self.now()))
                }
                self.resetFootfallLocked()
            }
        }
    }

    private func handleStrikeLocked(_ strike: Footstrike) {
        guard footfallEnabled, let grid = master, basePeriod > 0 else { return }
        let now = Self.now()
        lastStrikeAt = now
        let command = controller.update(footstrike: strike.time, beats: grid, now: now)
        if abs(command.rate - footfallRate) > 1e-6 {
            // A faster "rate" means beats closer together, exactly like speeding a song up.
            footfallRate = command.rate
            applyGridLocked(grid.retimedKeepingPhase(period: basePeriod / command.rate, at: now))
        }
        let state: String
        switch command.state {
        case .waiting: state = "waiting"
        case .acquiring: state = "acquiring"
        case .locked: state = "locked"
        case .unlockable: state = "unlockable"
        }
        report(["state": state, "locked": command.locked, "errorMs": command.phaseError * 1000, "syncRate": command.rate])
    }

    private func resetFootfallLocked() {
        detector.reset()
        controller.reset()
        footfallRate = 1
        lastStrikeAt = 0
    }

    private func report(_ info: [String: Any]) {
        guard let onFootfall else { return }
        DispatchQueue.main.async { onFootfall(info) }
    }

    func stop() {
        queue.async { self.stopLocked() }
    }

    /// Haptics can't play while the app is in the background (Apple's rule).
    /// The grid keeps counting, so the beat is still in phase when the app
    /// comes back; only the click (if on) keeps sounding.
    func setHapticsAllowed(_ allowed: Bool) {
        queue.async {
            self.hapticsAllowed = allowed
            if allowed {
                if self.timer == nil, self.haptics != nil || self.clicks != nil { self.startTimerLocked() }
            } else if self.haptics?.isCounted == true {
                // A short burst of guide beats: its taps are over. Playing the
                // rest minutes later, when the app comes back, would be wrong.
                // (With the click on, the clicks finish the burst by themselves.)
                self.haptics = nil
                if self.clicks == nil {
                    self.stopLocked()
                    if let onFinished = self.onFinished { DispatchQueue.main.async(execute: onFinished) }
                }
            } else if self.clicks == nil {
                // Nothing audible to schedule: stop waking up until we're back.
                self.timer?.cancel()
                self.timer = nil
            }
        }
    }

    func snapshot() -> Snapshot {
        queue.sync {
            let now = Self.now()
            let grid = master
            return Snapshot(
                running: grid != nil,
                period: grid?.period ?? 0,
                nextBeatAt: grid.map { $0.time(ofBeat: $0.nextBeatIndex(atOrAfter: now)) + nudge } ?? 0,
                haptic: haptics != nil,
                click: clicks != nil,
                nudge: nudge
            )
        }
    }

    // MARK: Private (on `queue`)

    private func startTimerLocked() {
        let timer = DispatchSource.makeTimerSource(flags: .strict, queue: queue)
        timer.schedule(deadline: .now(), repeating: Self.tick, leeway: .milliseconds(2))
        timer.setEventHandler { [weak self] in self?.tickLocked() }
        self.timer = timer
        timer.resume()
    }

    private func tickLocked() {
        let now = Self.now()
        if hapticsAllowed, var lookahead = haptics {
            let due = lookahead.due(now: now)
            haptics = lookahead
            if !due.isEmpty, let playHaptic {
                DispatchQueue.main.async { due.forEach { playHaptic($0.commandTime) } }
            }
        }
        if var lookahead = clicks {
            // The route can change mid-run (headphones connect): re-read the delay.
            lookahead.timing.latency = clickPlayer.outputLatency
            let due = lookahead.due(now: now)
            clicks = lookahead
            due.forEach { clickPlayer.schedule(atHostTime: $0.commandTime) }
        }
        // Footfall sync: if the runner stopped (no steps for 2 s), go back to the plain beat.
        if footfallEnabled, lastStrikeAt > 0, now - lastStrikeAt > 2, let grid = master, basePeriod > 0 {
            if footfallRate != 1 { applyGridLocked(grid.retimedKeepingPhase(period: basePeriod, at: now)) }
            resetFootfallLocked()
            report(["state": "waiting", "locked": false])
        }
        let hapticsDone = haptics?.isFinished ?? true
        let clicksDone = clicks?.isFinished ?? true
        if hapticsDone && clicksDone {
            stopLocked(keepClickEngine: true)
            // Let the last click ring out, then stop the audio engine unless a
            // new beat has started using it.
            queue.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                guard let self, self.clicks == nil else { return }
                self.clickPlayer.stop()
            }
            if let onFinished { DispatchQueue.main.async(execute: onFinished) }
        }
    }

    private func stopLocked(keepClickEngine: Bool = false) {
        timer?.cancel()
        timer = nil
        master = nil
        haptics = nil
        if clicks != nil, !keepClickEngine { clickPlayer.stop() }
        clicks = nil
    }
}

/// A short, quiet tick played through the audio engine, placed on the audio
/// clock so it lands on the beat even through Bluetooth headphones.
///
/// It mixes with whatever is playing (Apple Music in Adagio, or another
/// app's music) and keeps working with the phone locked, which haptics
/// can't. Off unless the runner turns on "Metronome sound".
final class ClickPlayer {
    private let engine = AVAudioEngine()
    private let node = AVAudioPlayerNode()
    private var buffer: AVAudioPCMBuffer?
    private var attached = false

    /// Seconds between the engine playing a sample and it being heard on
    /// the current route (speaker, wired, Bluetooth).
    var outputLatency: Double { AVAudioSession.sharedInstance().outputLatency }

    /// Gets ready to play. False when audio can't be started (the beat then
    /// simply has no click).
    func prepare() -> Bool {
        do {
            let session = AVAudioSession.sharedInstance()
            // Mix with music instead of stopping it. Only touch the category
            // when it isn't already a mixing playback session, so Apple Music
            // playing in Adagio isn't disturbed for nothing.
            // While Adagio plays the runner's own files, the session is the
            // music player's (non-mixing, so lock-screen controls work): the
            // click just plays inside it.
            if !AudioSessionSharing.localMusicActive,
               session.category != .playback || !session.categoryOptions.contains(.mixWithOthers) {
                try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            }
            try session.setActive(true)
            if !attached {
                let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!
                buffer = Self.makeClick(format: format)
                engine.attach(node)
                engine.connect(node, to: engine.mainMixerNode, format: format)
                attached = true
            }
            if !engine.isRunning { try engine.start() }
            if !node.isPlaying { node.play() }
            AudioSessionSharing.clickActive = true
            return true
        } catch {
            NSLog("[BeatClock] click unavailable: %@", error.localizedDescription)
            return false
        }
    }

    func schedule(atHostTime seconds: Double) {
        guard let buffer else { return }
        // The engine stops when the audio session is interrupted or
        // reconfigured (a call, a spoken cue ducking music): start it again.
        if !engine.isRunning || !node.isPlaying {
            guard prepare() else { return }
        }
        let when = AVAudioTime(hostTime: AVAudioTime.hostTime(forSeconds: seconds))
        node.scheduleBuffer(buffer, at: when, options: [], completionHandler: nil)
    }

    func stop() {
        guard attached else { return }
        node.stop()
        engine.stop()
        AudioSessionSharing.clickActive = false
    }

    /// 25 ms of a 1 kHz tone that fades out fast: a soft "tick", not a beep.
    private static func makeClick(format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let frames = AVAudioFrameCount(format.sampleRate * 0.025)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
              let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = frames
        for i in 0..<Int(frames) {
            let t = Double(i) / format.sampleRate
            let envelope = exp(-t * 180)
            samples[i] = Float(sin(2 * Double.pi * 1_000 * t) * envelope * 0.5)
        }
        return buffer
    }
}
