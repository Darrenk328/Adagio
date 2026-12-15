import AdagioCore
import AudioToolbox
import CoreHaptics
import ExpoModulesCore
import MediaAccessibility
import UIKit
import UserNotifications

/// Pulse Mode on the iPhone — the fallback when no watch is connected.
///
/// Apple only lets an iPhone app vibrate while it's in the foreground
/// (Core Haptics stops with `.applicationSuspended`; UIFeedbackGenerator
/// "plays only when the app is running in the foreground"). So:
/// - Screen on: `play(cue)` plays a Core Haptics pattern, and the metronome
///   runs on the beat clock (BeatClockRunner: a drift-free grid, with each
///   tap placed on the haptic engine's own clock).
/// - Screen locked: `notifyCue` posts a time-sensitive local notification.
///   You can't pick its vibration, but it buzzes, shows the words on the
///   Lock Screen, and time-sensitive lets it through Focus modes (needs the
///   com.apple.developer.usernotifications.time-sensitive entitlement in
///   Adagio.entitlements; without it iOS quietly downgrades to a normal one).
///
/// Patterns (keep in sync with docs/pulse-mode.md and the onboarding):
///   faster   two quick taps          slower   one long buzz (0.7 s)
///   onTarget one soft medium tap     segment  three quick taps
///   beat     one short sharp tap (metronome)
public class PulseFeedbackModule: Module {
    private var engine: CHHapticEngine?
    private var engineNeedsStart = true
    private lazy var supportsHaptics = CHHapticEngine.capabilitiesForHardware().supportsHaptics

    private let beatClock = BeatClockRunner()
    /// A continuous beat is running (as opposed to a counted guide burst, or nothing).
    private var continuousBeat = false
    /// Goes up with every start and stop, so a burst's "finished" callback
    /// that arrives late can tell it is no longer the current beat.
    private var beatGeneration = 0
    private var finishingGeneration = -1
    private var beatPlayer: CHHapticPatternPlayer?

    private var lifecycleObservers: [NSObjectProtocol] = []

    private static let cueNotificationId = "adagio.pulse.cue"

    public func definition() -> ModuleDefinition {
        Name("PulseFeedback")

        Events("onBeatFootfall")

        OnCreate {
            self.beatClock.playHaptic = { [weak self] hostTime in self?.playBeat(atHostTime: hostTime) }
            self.beatClock.onFinished = { [weak self] in
                // Only for the burst that just ended: a continuous beat started
                // since then must stay marked as running.
                guard let self, self.finishingGeneration == self.beatGeneration else { return }
                self.continuousBeat = false
            }
            self.beatClock.onFootfall = { [weak self] info in self?.sendEvent("onBeatFootfall", info) }
            let center = NotificationCenter.default
            self.lifecycleObservers = [
                center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) {
                    [weak self] _ in self?.appDidEnterBackground()
                },
                center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) {
                    [weak self] _ in self?.appWillEnterForeground()
                },
            ]
        }

        OnDestroy {
            self.lifecycleObservers.forEach { NotificationCenter.default.removeObserver($0) }
            self.lifecycleObservers = []
            self.beatClock.stop()
        }

        // Diagnostics that show up in device logs even in Release builds
        // (JS console output doesn't). Used for the Spotify start sequence.
        // Never pass tokens or personal data.
        Function("log") { (message: String) in
            NSLog("[Adagio] %@", message)
        }

        Function("supportsHaptics") { () -> Bool in
            self.supportsHaptics
        }

        // One cue pattern. Foreground only (see above); silently does
        // nothing when iOS won't play it.
        AsyncFunction("play") { (cue: String) in
            self.playPattern(cue)
        }.runOnQueue(.main)

        // MARK: Beat clock (metronome)
        //
        // All times cross the bridge in milliseconds on the host clock
        // (the clock of `hostTimeMs()` and of touch events' `timestamp`).

        // Continuous beat until stopBeatClock(). `periodMs` is exact (170 spm
        // is 352.94 ms, not 353). Haptics pause themselves in the background;
        // the grid keeps counting so they come back in phase.
        AsyncFunction("startBeatClock") { (options: [String: Any]) in
            self.startBeat(options, count: nil)
        }.runOnQueue(.main)

        // A guide burst: `count` beats, then stops. Ignored while a
        // continuous beat is already running.
        AsyncFunction("playBeats") { (count: Int, options: [String: Any]) in
            if self.continuousBeat { return }
            self.startBeat(options, count: count)
        }.runOnQueue(.main)

        // New tempo (takes over at the next beat, no jump) and/or new nudge.
        AsyncFunction("updateBeatClock") { (options: [String: Any]) in
            let period = (options["periodMs"] as? Double).map { $0 / 1000 }
            let nudge = (options["nudgeMs"] as? Double).map { $0 / 1000 }
            self.beatClock.update(period: period, nudge: nudge)
        }.runOnQueue(.main)

        // "Tap to the beat": lines the beat up with the runner's taps
        // (host ms). Resolves with how consistent the taps were, or null.
        // Taps more uneven than maxSpreadMs are reported back but not applied.
        AsyncFunction("alignBeatClock") { (tapsMs: [Double], maxSpreadMs: Double?, promise: Promise) in
            self.beatClock.align(toTaps: tapsMs.map { $0 / 1000 }, maxSpread: maxSpreadMs.map { $0 / 1000 }) { fit in
                guard let fit else { return promise.resolve(nil) }
                promise.resolve(["spreadMs": fit.spread * 1000, "count": fit.count] as [String: Any])
            }
        }

        // Puts the running beat on a known grid (a beat at `beatAtMs`, host
        // clock). For local files, where the song's real beats are known.
        AsyncFunction("syncBeatClock") { (periodMs: Double, beatAtMs: Double) in
            self.beatClock.sync(period: periodMs / 1000, beatAt: beatAtMs / 1000)
        }.runOnQueue(.main)

        // Experimental: nudge the beat (not the music) so it lands on the
        // runner's steps, using this iPhone's accelerometer. For Apple Music
        // and companion mode, where Adagio can't change the song's speed.
        AsyncFunction("setBeatFootfallSync") { (enabled: Bool) in
            self.beatClock.setFootfallSync(enabled)
        }.runOnQueue(.main)

        AsyncFunction("stopBeatClock") {
            self.continuousBeat = false
            self.beatGeneration += 1
            self.beatClock.stop()
            // A tap already handed to the haptic engine (up to 0.2 s ahead) must not play after a stop.
            try? self.beatPlayer?.stop(atTime: CHHapticTimeImmediate)
        }.runOnQueue(.main)

        // For the "Metronome on" indicator and the tap helper.
        Function("beatClockState") { () -> [String: Any] in
            let state = self.beatClock.snapshot()
            return [
                "running": state.running,
                "periodMs": state.period * 1000,
                "nextBeatAtMs": state.nextBeatAt * 1000,
                "haptic": state.haptic,
                "click": state.click,
                "nudgeMs": state.nudge * 1000,
            ]
        }

        Function("hostTimeMs") { () -> Double in
            BeatClockRunner.now() * 1000
        }

        // Keeps the screen from auto-locking during a run (armband runners
        // without a watch, so the phone can keep vibrating).
        AsyncFunction("setKeepScreenOn") { (on: Bool) in
            UIApplication.shared.isIdleTimerDisabled = on
        }.runOnQueue(.main)

        // iOS Settings › Accessibility › Motion › Dim Flashing Lights.
        Function("isDimFlashingLightsEnabled") { () -> Bool in
            if #available(iOS 16.4, *) { return MADimFlashingLightsEnabled() }
            return false
        }

        AsyncFunction("getNotificationStatus") { () -> [String: String] in
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            return Self.describe(settings)
        }

        // Shows iOS's one-time permission prompt (later calls just return
        // the existing decision). Asked only when Pulse Mode is on and no
        // watch is connected — see usePulseFeedback.
        AsyncFunction("requestNotificationPermission") { () -> [String: String] in
            let center = UNUserNotificationCenter.current()
            _ = try? await center.requestAuthorization(options: [.alert, .sound])
            return Self.describe(await center.notificationSettings())
        }

        // Locked-phone cue. One notification id, so each cue replaces the
        // last instead of stacking up on the Lock Screen.
        AsyncFunction("notifyCue") { (title: String, body: String) in
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            // The sound is what makes the phone vibrate for a notification
            // (silent mode: vibration only, if Haptics are on in Sounds &
            // Haptics).
            content.sound = .default
            content.threadIdentifier = "adagio.pulse"
            content.interruptionLevel = .timeSensitive
            content.relevanceScore = 1
            let request = UNNotificationRequest(identifier: Self.cueNotificationId, content: content, trigger: nil)
            try await UNUserNotificationCenter.current().add(request)
        }

        // A one-off notification (not a cue): e.g. "Garmin run started".
        // Same id replaces the previous one. Normal interruption level.
        AsyncFunction("notify") { (id: String, title: String, body: String) in
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            let request = UNNotificationRequest(identifier: id, content: content, trigger: nil)
            try await UNUserNotificationCenter.current().add(request)
        }

        AsyncFunction("clearCueNotifications") {
            let center = UNUserNotificationCenter.current()
            center.removeDeliveredNotifications(withIdentifiers: [Self.cueNotificationId])
            center.removePendingNotificationRequests(withIdentifiers: [Self.cueNotificationId])
        }
    }

    // MARK: Notifications

    private static func describe(_ settings: UNNotificationSettings) -> [String: String] {
        let status: String
        switch settings.authorizationStatus {
        case .authorized: status = "granted"
        case .denied: status = "denied"
        case .provisional: status = "provisional"
        case .notDetermined: status = "notDetermined"
        default: status = "granted" // .ephemeral (App Clips)
        }
        let timeSensitive: String
        switch settings.timeSensitiveSetting {
        case .enabled: timeSensitive = "enabled"
        case .disabled: timeSensitive = "disabled"
        default: timeSensitive = "notSupported"
        }
        return ["status": status, "timeSensitive": timeSensitive]
    }

    // MARK: Haptics

    private func ensureEngine() -> CHHapticEngine? {
        guard supportsHaptics else { return nil }
        if engine == nil {
            guard let created = try? CHHapticEngine() else { return nil }
            created.playsHapticsOnly = true
            created.isAutoShutdownEnabled = true
            created.stoppedHandler = { [weak self] _ in
                DispatchQueue.main.async { self?.engineNeedsStart = true }
            }
            created.resetHandler = { [weak self] in
                // Players made before a reset are dead: rebuild on next use.
                DispatchQueue.main.async {
                    self?.engineNeedsStart = true
                    self?.beatPlayer = nil
                }
            }
            engine = created
            engineNeedsStart = true
        }
        if engineNeedsStart {
            do {
                try engine?.start()
                engineNeedsStart = false
            } catch {
                return nil
            }
        }
        return engine
    }

    private func transient(_ time: TimeInterval, intensity: Float, sharpness: Float) -> CHHapticEvent {
        CHHapticEvent(eventType: .hapticTransient, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness),
        ], relativeTime: time)
    }

    private func continuous(_ time: TimeInterval, duration: TimeInterval, intensity: Float, sharpness: Float) -> CHHapticEvent {
        CHHapticEvent(eventType: .hapticContinuous, parameters: [
            CHHapticEventParameter(parameterID: .hapticIntensity, value: intensity),
            CHHapticEventParameter(parameterID: .hapticSharpness, value: sharpness),
        ], relativeTime: time, duration: duration)
    }

    private func events(for cue: String) -> [CHHapticEvent] {
        switch cue {
        case "faster":
            return [transient(0, intensity: 1, sharpness: 0.6), transient(0.22, intensity: 1, sharpness: 0.6)]
        case "slower":
            return [continuous(0, duration: 0.7, intensity: 1, sharpness: 0.3)]
        case "onTarget":
            return [continuous(0, duration: 0.15, intensity: 0.7, sharpness: 0.4)]
        case "segment":
            return [0, 0.2, 0.4].map { transient($0, intensity: 1, sharpness: 0.7) }
        default: // "beat"
            return [transient(0, intensity: 1, sharpness: 0.9)]
        }
    }

    private func playPattern(_ cue: String) {
        guard let engine = ensureEngine() else {
            // No Taptic Engine (or it won't start): a plain system vibration
            // for real cues; metronome beats are skipped.
            if cue != "beat" { AudioServicesPlayAlertSound(kSystemSoundID_Vibrate) }
            return
        }
        do {
            let pattern = try CHHapticPattern(events: events(for: cue), parameters: [])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            engineNeedsStart = true
        }
    }

    // MARK: Metronome (beat clock)

    private func startBeat(_ options: [String: Any], count: Int?) {
        guard let periodMs = options["periodMs"] as? Double else { return }
        let firstBeat = (options["firstBeatAtMs"] as? Double).map { $0 / 1000 }
        // The clock refuses anything faster than 5 beats a second.
        guard periodMs >= 200 else { return }
        continuousBeat = count == nil
        beatGeneration += 1
        if count != nil { finishingGeneration = beatGeneration }
        beatClock.setHapticsAllowed(UIApplication.shared.applicationState != .background)
        beatClock.start(
            period: periodMs / 1000,
            firstBeatAt: firstBeat,
            count: count,
            haptic: options["haptic"] as? Bool ?? true,
            click: options["click"] as? Bool ?? false,
            nudge: ((options["nudgeMs"] as? Double) ?? 0) / 1000
        )
    }

    /// One metronome tap, placed on the haptic engine's clock so that it
    /// starts at `hostTime` exactly, however late this call itself is.
    private func playBeat(atHostTime hostTime: Double) {
        guard let engine = ensureEngine() else { return }
        do {
            if beatPlayer == nil {
                let pattern = try CHHapticPattern(events: events(for: "beat"), parameters: [])
                beatPlayer = try engine.makePlayer(with: pattern)
            }
            let delay = max(0, hostTime - BeatClockRunner.now())
            try beatPlayer?.start(atTime: engine.currentTime + delay)
        } catch {
            engineNeedsStart = true
            beatPlayer = nil
        }
    }

    // Both run on the main queue (see OnCreate).
    private func appDidEnterBackground() {
        // Haptics can't play in the background. The beat grid keeps counting,
        // so taps resume in phase; a click sound (if on) carries on.
        beatClock.setHapticsAllowed(false)
    }

    private func appWillEnterForeground() {
        beatClock.setHapticsAllowed(true)
    }
}
