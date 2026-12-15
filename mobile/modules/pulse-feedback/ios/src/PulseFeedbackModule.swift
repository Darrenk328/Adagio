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
///   runs here (a native timer, steadier than JS timers).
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

    private var metronome: DispatchSourceTimer?
    private var metronomeInterval: Int = 0
    /// nil = continuous; otherwise beats left in a guide burst.
    private var beatsRemaining: Int?
    /// Continuous metronome wanted, but paused while the app is in the background.
    private var resumeContinuousOnForeground = false

    private var lifecycleObservers: [NSObjectProtocol] = []

    private static let cueNotificationId = "adagio.pulse.cue"

    public func definition() -> ModuleDefinition {
        Name("PulseFeedback")

        OnCreate {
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
            DispatchQueue.main.async { self.stopMetronomeTimer() }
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

        // Continuous metronome until stopMetronome(). Paused automatically
        // while the app is in the background, resumed when it's back.
        AsyncFunction("startMetronome") { (intervalMs: Int) in
            self.startMetronomeTimer(intervalMs: intervalMs, count: nil)
        }.runOnQueue(.main)

        // A guide burst: `count` beats, then stops. Ignored while a
        // continuous metronome is already running.
        AsyncFunction("playBeats") { (count: Int, intervalMs: Int) in
            if self.metronome != nil && self.beatsRemaining == nil { return }
            self.startMetronomeTimer(intervalMs: intervalMs, count: count)
        }.runOnQueue(.main)

        AsyncFunction("stopMetronome") {
            self.resumeContinuousOnForeground = false
            self.stopMetronomeTimer()
        }.runOnQueue(.main)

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
            if #available(iOS 15.0, *) {
                content.interruptionLevel = .timeSensitive
                content.relevanceScore = 1
            }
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
        var timeSensitive = "notSupported"
        if #available(iOS 15.0, *) {
            switch settings.timeSensitiveSetting {
            case .enabled: timeSensitive = "enabled"
            case .disabled: timeSensitive = "disabled"
            default: timeSensitive = "notSupported"
            }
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
                DispatchQueue.main.async { self?.engineNeedsStart = true }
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

    // MARK: Metronome

    private func startMetronomeTimer(intervalMs: Int, count: Int?) {
        stopMetronomeTimer()
        guard intervalMs >= 200 else { return } // ~5 Hz ceiling: never a buzz-saw
        metronomeInterval = intervalMs
        beatsRemaining = count
        resumeContinuousOnForeground = false
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: .milliseconds(intervalMs), leeway: .milliseconds(5))
        timer.setEventHandler { [weak self] in self?.tick() }
        metronome = timer
        timer.resume()
    }

    private func tick() {
        playPattern("beat")
        if let remaining = beatsRemaining {
            if remaining <= 1 {
                stopMetronomeTimer()
            } else {
                beatsRemaining = remaining - 1
            }
        }
    }

    private func stopMetronomeTimer() {
        metronome?.cancel()
        metronome = nil
        beatsRemaining = nil
    }

    // Both run on the main queue (see OnCreate).
    private func appDidEnterBackground() {
        // Haptics can't play in the background, so don't keep waking up.
        if metronome != nil && beatsRemaining == nil {
            resumeContinuousOnForeground = true
        }
        stopMetronomeTimer()
    }

    private func appWillEnterForeground() {
        if resumeContinuousOnForeground {
            startMetronomeTimer(intervalMs: metronomeInterval, count: nil)
        }
    }
}
