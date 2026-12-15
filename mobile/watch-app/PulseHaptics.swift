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

    private var targetCadence: Int?
    private var workoutActive = false
    private var metronomeTimer: DispatchSourceTimer?
    private var guideBeatsLeft = 0
    private var cueTextClear: DispatchWorkItem?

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
        guard next != config else { return }
        config = next
        updateContinuousMetronome()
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
        case "faster": type = .directionUp
        case "slower": type = .directionDown
        case "onTarget": type = .success
        case "segment": type = .start
        default: type = .click // "beat"
        }
        WKInterfaceDevice.current().play(type)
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
        AccessibilityNotification.Announcement(spoken).post()
        cueTextClear?.cancel()
        let clear = DispatchWorkItem { [weak self] in self?.cueText = nil }
        cueTextClear = clear
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.cueTextDuration, execute: clear)
    }

    // MARK: Metronome

    private var beatInterval: TimeInterval? {
        guard let target = targetCadence, target > 0 else { return nil }
        let beatsPerMinute = config.everyStep ? Double(target) : Double(target) / 2
        return max(60.0 / beatsPerMinute, Self.minBeatInterval)
    }

    private func updateContinuousMetronome() {
        let wanted = config.enabled && config.metronome == "continuous" && workoutActive
        if wanted, let interval = beatInterval {
            startTimer(interval: interval, beats: nil)
        } else if guideBeatsLeft == 0 {
            stopMetronome()
        }
    }

    private func startGuideBeats() {
        guard workoutActive, config.enabled, let interval = beatInterval else { return }
        // A running continuous metronome already gives the beat.
        if metronomeTimer != nil && guideBeatsLeft == 0 { return }
        startTimer(interval: interval, beats: Self.guideBeats)
    }

    private func startTimer(interval: TimeInterval, beats: Int?) {
        stopMetronome()
        guideBeatsLeft = beats ?? 0
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: interval, leeway: .milliseconds(5))
        timer.setEventHandler { [weak self] in
            MainActor.assumeIsolated { self?.beat() }
        }
        metronomeTimer = timer
        timer.resume()
    }

    private func beat() {
        play(pattern: "beat")
        if guideBeatsLeft > 0 {
            guideBeatsLeft -= 1
            if guideBeatsLeft == 0 {
                stopMetronome()
                updateContinuousMetronome()
            }
        }
    }

    private func stopMetronome() {
        metronomeTimer?.cancel()
        metronomeTimer = nil
        guideBeatsLeft = 0
    }

    private func resetZone() {
        zone = .none
        zoneCandidate = .none
        zoneCandidateCount = 0
    }
}
