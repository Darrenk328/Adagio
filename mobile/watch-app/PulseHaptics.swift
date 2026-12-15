import Combine
import Foundation
import SwiftUI
import WatchKit

/// Pulse Mode on the Watch: plays the cue haptics the phone asks for, the
/// guide beats / continuous metronome, and works out the colour zone the
/// screen shows.
///
/// Cues come from the phone (one decision for speech, haptics and the
/// screen — see mobile/src/cadence/cadenceCoach.ts); the metronome runs
/// here, because sending every beat over Bluetooth would make it wobble.
///
/// Background playback: WKInterfaceDevice.play has no effect in the
/// background EXCEPT for apps with an active workout session, which this
/// app always has while running. Apple also requires the Audio background
/// mode for haptics during a workout (UIBackgroundModes in
/// AdagioWatchApp-Info.plist).
///
/// Caveats from Apple's docs:
/// - "Do not call this method while gathering heart rate data": heart-rate
///   collection pauses while the haptic engine runs. Occasional cues barely
///   matter; Continuous metronome can leave gaps (Settings says so).
/// - Overlapping haptics are cut off with a 100 ms minimum gap, so beats
///   are never scheduled closer than 300 ms apart.
///
/// Patterns (keep in sync with mobile/src/pulse/patterns.ts):
///   faster .directionUp   slower .directionDown   onTarget .success
///   segment .start        beat .click
/// Swim only (SwimWorkoutManager; not sent by the phone):
///   rest .stop            pushOff .start ×2       lastLap .notification
@MainActor
final class PulseHaptics: ObservableObject {
    static let shared = PulseHaptics()

    struct Config: Equatable {
        var enabled = false
        /// "off" | "guide" | "continuous"
        var metronome = "off"
        var everyStep = false
        var visuals = true
        var backOnTarget = true
    }

    enum Zone { case none, onTarget, tooSlow, tooFast }

    @Published private(set) var config = Config()
    @Published private(set) var zone: Zone = .none
    /// Last cue shown as text on the Watch, cleared after a few seconds.
    @Published private(set) var cueText: String?
    /// cueText without the arrow symbols, for VoiceOver.
    private(set) var cueSpokenText: String?

    private static let guideBeats = 8
    private static let guideDelay: TimeInterval = 0.9
    private static let minBeatInterval: TimeInterval = 0.3
    private static let cueTextDuration: TimeInterval = 5

    /// How long the Watch's Taptic Engine takes from `play` to the tap being
    /// felt. Apple doesn't publish it; needs a device check.
    private static let hapticLatency: TimeInterval = 0.02

    private var targetCadence: Int?
    private var workoutActive = false

    // The metronome. Each beat fires at an absolute time on a drift-free
    // grid (BeatSchedule, shared with the iPhone), never by adding intervals.
    private var beatGrid: BeatSchedule?
    private var beatTimer: DispatchSourceTimer?
    /// The next beat number to play.
    private var nextBeat = 0
    private var guideBeatsLeft = 0
    /// The phone's beat grid to follow (uptime clock here), when it sent one.
    private var followGrid: BeatSchedule?
    /// The runner's Timing nudge, sent by the phone with its grid.
    private var nudge: TimeInterval = 0
    private var cueTextClear: DispatchWorkItem?
    private var lastAnnouncement: TimeInterval = 0

    /// Swim stroke metronome: strokes per minute to tap, or nil when no swim
    /// wants a beat (see setSwimMetronome).
    private var swimStrokesPerMinute: Int?
    /// Metronome beats before this moment (uptime) are skipped, so a swim
    /// cue is felt on its own instead of being cut off by the next beat.
    private var beatQuietUntil: TimeInterval = 0

    // Zone hysteresis: two readings in a new zone before the colour changes
    // (same rule as the phone, cadenceCoach.ts zoneReading).
    private var zoneCandidate: Zone = .none
    private var zoneCandidateCount = 0

    // MARK: Inputs from WorkoutMirroringManager

    func apply(config dict: [String: Any]) {
        var next = Config()
        next.enabled = dict["enabled"] as? Bool ?? false
        next.metronome = dict["metronome"] as? String ?? "off"
        next.everyStep = dict["everyStep"] as? Bool ?? false
        next.visuals = dict["visuals"] as? Bool ?? true
        next.backOnTarget = dict["backOnTarget"] as? Bool ?? true
        let beatChanged = applyFollowBeat(dict["beat"] as? [String: Any])
        guard next != config || beatChanged else { return }
        config = next
        updateContinuousMetronome()
    }

    /// The phone's beat grid: a beat at `anchorEpochMs` on the wall clock the
    /// two devices share, then every `periodMs`. Following it keeps the
    /// Watch's taps in time with the phone's music. Returns whether the
    /// beat to play actually changed (the phone re-sends the same grid
    /// every few seconds).
    private func applyFollowBeat(_ beat: [String: Any]?) -> Bool {
        guard let beat,
              let periodMs = beat["periodMs"] as? Double, periodMs >= Self.minBeatInterval * 1000,
              let anchorEpochMs = beat["anchorEpochMs"] as? Double else {
            let had = followGrid != nil
            followGrid = nil
            nudge = 0
            return had
        }
        let newNudge = (beat["nudgeMs"] as? Double ?? 0) / 1000
        // Wall clock → this Watch's uptime clock.
        let uptime = ProcessInfo.processInfo.systemUptime
        let anchor = uptime + (anchorEpochMs / 1000 - Date().timeIntervalSince1970)
        let incoming = BeatSchedule(anchorTime: anchor, period: periodMs / 1000)
        if let current = followGrid, abs(current.period - incoming.period) < 1e-6,
           abs(current.error(at: anchor)) < 0.003, abs(newNudge - nudge) < 0.0005 {
            return false // the same grid again
        }
        followGrid = incoming
        nudge = newNudge
        return true
    }

    func setTarget(_ target: Int?) {
        targetCadence = target
        if target == nil { resetZone() }
        updateContinuousMetronome()
    }

    func setWorkoutActive(_ active: Bool) {
        workoutActive = active
        if !active {
            stopMetronome()
            resetZone()
            cueText = nil
        } else {
            updateContinuousMetronome()
        }
    }

    /// The swim stroke metronome: one tap per stroke at this rate, on the same
    /// beat grid and timer as the running metronome. nil (or 0) stops it.
    /// SwimWorkoutManager turns it off while the swimmer rests or the swim
    /// is paused; turning it back on starts a fresh beat straight away.
    /// Independent of the phone's Pulse Mode settings: a swim has no phone.
    func setSwimMetronome(strokesPerMinute: Int?) {
        let next = strokesPerMinute.flatMap { $0 > 0 ? $0 : nil }
        guard next != swimStrokesPerMinute else { return }
        swimStrokesPerMinute = next
        updateContinuousMetronome()
    }

    /// "faster" | "slower" | "onTarget" | "segment", or "test:<pattern>".
    func handle(cue: String) {
        if cue.hasPrefix("test:") {
            // Onboarding "Feel it": always plays, Pulse Mode on or off.
            play(pattern: String(cue.dropFirst(5)))
            return
        }
        guard config.enabled else { return }
        if cue == "onTarget" && !config.backOnTarget { return }
        play(pattern: cue)
        showCueText(for: cue)
        if config.metronome == "guide", cue == "faster" || cue == "slower" {
            DispatchQueue.main.asyncAfter(deadline: .now() + Self.guideDelay) { [weak self] in
                self?.startGuideBeats()
            }
        }
    }

    /// Re-evaluates the colour zone from the Watch's latest readings. Called
    /// on each cadence and speed update. "By pace" runs (the phone sent a
    /// target pace) follow PACE, ±15 s per mile/km, the same as the phone's
    /// cues; everything else follows cadence. Below 60 spm the runner is
    /// standing or walking: no colour.
    func refreshZone() {
        let manager = WorkoutMirroringManager.shared
        let next: Zone
        if let targetPace = manager.targetPaceSeconds {
            guard let pace = manager.paceSeconds else { return resetZone() }
            let d = pace - targetPace // positive = slower than target
            next = abs(d) <= 15 ? .onTarget : (d > 0 ? .tooSlow : .tooFast)
        } else {
            guard let target = targetCadence, let cadence = manager.cadence, cadence >= 60 else { return resetZone() }
            let diff = cadence - target
            next = abs(diff) <= manager.tolerance ? .onTarget : (diff < 0 ? .tooSlow : .tooFast)
        }
        if next == zone {
            zoneCandidate = next
            zoneCandidateCount = 0
        } else if zone == .none {
            zone = next
        } else {
            if next == zoneCandidate {
                zoneCandidateCount += 1
            } else {
                zoneCandidate = next
                zoneCandidateCount = 1
            }
            if zoneCandidateCount >= 2 {
                zone = next
                zoneCandidateCount = 0
            }
        }
    }

    // MARK: Haptics

    /// Also used by ContentView's "Try cues" list.
    func play(pattern: String) {
        let type: WKHapticType
        switch pattern {
        // Swim rest-interval cues. Told apart by how many taps as much as by
        // their feel, because fine differences are hard to feel in water.
        // NEEDS A POOL TEST: nobody has felt these underwater yet.
        case "rest": return playSequence([.stop])
        case "pushOff": return playSequence([.start, .start])
        case "lastLap": return playSequence([.notification])
        case "faster": type = .directionUp
        case "slower": type = .directionDown
        case "onTarget": type = .success
        case "segment": type = .start
        default: type = .click // "beat"
        }
        WKInterfaceDevice.current().play(type)
    }

    /// Plays haptics one after another, `gap` apart (they cut each other off
    /// when closer than about 100 ms), and keeps the metronome quiet until
    /// the last one has had time to finish.
    private func playSequence(_ types: [WKHapticType], gap: TimeInterval = 0.6) {
        beatQuietUntil = ProcessInfo.processInfo.systemUptime + Double(max(types.count - 1, 0)) * gap + 0.7
        for (index, type) in types.enumerated() {
            if index == 0 {
                WKInterfaceDevice.current().play(type)
            } else {
                DispatchQueue.main.asyncAfter(deadline: .now() + Double(index) * gap) {
                    WKInterfaceDevice.current().play(type)
                }
            }
        }
    }

    private func showCueText(for cue: String) {
        let text: String
        let spoken: String
        switch cue {
        case "faster": text = "⬆ SPEED UP"; spoken = "Speed up"
        case "slower": text = "⬇ SLOW DOWN"; spoken = "Slow down"
        case "onTarget": text = "✓ ON TARGET"; spoken = "On target"
        case "segment": text = "NEW INTERVAL"; spoken = "New interval"
        default: return
        }
        cueText = text
        cueSpokenText = spoken
        // VoiceOver users also hear the cue (no-op when VoiceOver is off).
        // At most one every 3 seconds, so a quick run of cues doesn't queue
        // up speech that is out of date by the time it's spoken.
        let now = ProcessInfo.processInfo.systemUptime
        if now - lastAnnouncement >= 3 {
            lastAnnouncement = now
            AccessibilityNotification.Announcement(spoken).post()
        }
        cueTextClear?.cancel()
        let clear = DispatchWorkItem { [weak self] in self?.cueText = nil }
        cueTextClear = clear
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.cueTextDuration, execute: clear)
    }

    // MARK: Metronome

    /// Seconds between beats at the target cadence (the Watch's own beat).
    private var beatInterval: TimeInterval? {
        guard let target = targetCadence, target > 0 else { return nil }
        return max(BeatMath.stepPeriod(spm: Double(target), everyStep: config.everyStep), Self.minBeatInterval)
    }

    private var continuousRunning: Bool { beatTimer != nil && guideBeatsLeft == 0 }

    /// Seconds between taps of the swim stroke metronome, when a swim wants one.
    private var swimBeatInterval: TimeInterval? {
        guard let strokes = swimStrokesPerMinute else { return nil }
        return max(BeatMath.stepPeriod(spm: Double(strokes), everyStep: true), Self.minBeatInterval)
    }

    private func updateContinuousMetronome() {
        // A swim's stroke metronome needs no Pulse Mode settings and never
        // follows the phone's grid (the phone isn't at the pool).
        let swimInterval = swimBeatInterval
        let wanted = swimInterval != nil || (config.enabled && config.metronome == "continuous" && workoutActive)
        guard wanted, let interval = swimInterval ?? followGrid?.period ?? beatInterval else {
            if guideBeatsLeft == 0 { stopMetronome() }
            return
        }
        let now = ProcessInfo.processInfo.systemUptime
        if swimInterval == nil, let follow = followGrid {
            // The phone's grid, as is: same tempo and same phase as its music.
            if beatGrid != follow || !continuousRunning {
                beatGrid = follow
                startBeats(count: nil, now: now)
            }
        } else if continuousRunning, let grid = beatGrid {
            // Already beating. A repeated target message must not restart the
            // beat (that made it stutter); a new tempo takes over at the next beat.
            if abs(grid.period - interval) > 1e-9 {
                beatGrid = grid.retimed(period: interval, fromBeat: max(nextBeat - 1, grid.nextBeatIndex(atOrAfter: now) - 1))
                armNextBeat()
            }
        } else {
            beatGrid = BeatSchedule(anchorTime: now + 0.05, period: interval)
            startBeats(count: nil, now: now)
        }
    }

    private func startGuideBeats() {
        guard workoutActive, config.enabled, let interval = followGrid?.period ?? beatInterval else { return }
        // A running continuous metronome already gives the beat.
        if continuousRunning { return }
        let now = ProcessInfo.processInfo.systemUptime
        beatGrid = followGrid ?? BeatSchedule(anchorTime: now + 0.05, period: interval)
        startBeats(count: Self.guideBeats, now: now)
    }

    private func startBeats(count: Int?, now: TimeInterval) {
        guard let grid = beatGrid else { return }
        guideBeatsLeft = count ?? 0
        nextBeat = grid.nextBeatIndex(atOrAfter: now - commandOffset)
        if beatTimer == nil {
            // .strict: ask the system not to delay this timer to save power.
            let timer = DispatchSource.makeTimerSource(flags: .strict, queue: .main)
            timer.setEventHandler { [weak self] in
                MainActor.assumeIsolated { self?.beat() }
            }
            beatTimer = timer
            armNextBeat()
            timer.resume()
        } else {
            armNextBeat()
        }
    }

    /// When to call `play` relative to the beat: later by the nudge, earlier
    /// by the time the Taptic Engine takes.
    private var commandOffset: TimeInterval { nudge - Self.hapticLatency }

    /// Sets the one-shot timer for beat `nextBeat`, skipping any beat whose
    /// moment has already passed (never a late burst).
    private func armNextBeat() {
        guard let grid = beatGrid, let timer = beatTimer else { return }
        let now = ProcessInfo.processInfo.systemUptime
        nextBeat = max(nextBeat, grid.nextBeatIndex(atOrAfter: now - commandOffset))
        let delay = max(0, grid.time(ofBeat: nextBeat) + commandOffset - now)
        timer.schedule(deadline: .now() + delay, leeway: .nanoseconds(0))
    }

    private func beat() {
        // The grid carries on through a swim cue; only the tap is skipped.
        if ProcessInfo.processInfo.systemUptime >= beatQuietUntil { play(pattern: "beat") }
        nextBeat += 1
        if guideBeatsLeft > 0 {
            guideBeatsLeft -= 1
            if guideBeatsLeft == 0 {
                stopMetronome()
                updateContinuousMetronome()
                return
            }
        }
        armNextBeat()
    }

    private func stopMetronome() {
        beatTimer?.cancel()
        beatTimer = nil
        beatGrid = nil
        guideBeatsLeft = 0
    }

    private func resetZone() {
        zone = .none
        zoneCandidate = .none
        zoneCandidateCount = 0
    }
}
