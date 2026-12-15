import Foundation
import WatchConnectivity

/// Answers "is there an Apple Watch, and is Adagio on it?" for the
/// Settings screen and the in-workout auto-start (`isPaired` /
/// `isWatchAppInstalled`), and receives the summary of each swim finished
/// on the Watch (see "Swim summaries" below). All LIVE data still travels
/// over the mirrored HKWorkoutSession.
///
/// WCSession must be activated before either flag is meaningful, and
/// activation completes asynchronously — hence the continuation dance.
final class WatchStatusBridge: NSObject, WCSessionDelegate {
    static let shared = WatchStatusBridge()

    private var activationWaiters: [CheckedContinuation<Void, Never>] = []
    private var isActivated = false

    struct Status {
        let supported: Bool
        let paired: Bool
        let appInstalled: Bool

        var dictionary: [String: Any] {
            ["supported": supported, "paired": paired, "appInstalled": appInstalled]
        }
    }

    func status() async -> Status {
        guard WCSession.isSupported() else {
            return Status(supported: false, paired: false, appInstalled: false)
        }
        await activate()
        let session = WCSession.default
        return Status(supported: true, paired: session.isPaired, appInstalled: session.isWatchAppInstalled)
    }

    private func activate() async {
        let session = WCSession.default
        if session.delegate == nil { session.delegate = self }
        if session.activationState == .activated {
            isActivated = true
            return
        }
        await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
            activationWaiters.append(continuation)
            session.activate()
        }
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        isActivated = activationState == .activated
        let waiters = activationWaiters
        activationWaiters.removeAll()
        waiters.forEach { $0.resume() }
    }

    // Required on iOS; the session is re-activated on demand by activate().
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {
        isActivated = false
    }

    // MARK: Swim summaries

    /// Called (on a background queue) with each swim summary as it arrives,
    /// already in the shape JavaScript gets. Set by HealthKitCadenceModule.
    var onSwimSummary: (([String: Any]) -> Void)?

    /// Activates WatchConnectivity as the app launches instead of waiting
    /// for the first `status()` call. A swim is run on the Watch with the
    /// phone out of reach; the Watch queues its summary with
    /// `transferUserInfo`, and the system hands queued transfers over once
    /// this side has a delegate and an activated session.
    func activateForIncomingTransfers() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        if session.delegate == nil { session.delegate = self }
        if session.activationState != .activated { session.activate() }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let raw = userInfo[SwimSummaryStore.userInfoKey] as? [String: Any],
              let summary = SwimSummaryStore.cleaned(raw) else { return }
        // Kept until JavaScript says it has it (see SwimSummaryStore).
        SwimSummaryStore.add(summary)
        onSwimSummary?(SwimSummaryStore.forJavaScript(summary))
    }
}

/// Swim summaries the Watch has delivered and JavaScript hasn't yet taken.
///
/// A summary can arrive when no JavaScript is listening: iOS may wake the
/// app in the background to deliver it, or it arrives during launch before
/// any screen has subscribed. So every summary is first written to
/// UserDefaults, and only removed when JavaScript either
///   - handled the `onSwimSummary` event (index.ts then calls
///     `acknowledgeSwimSummary`), or
///   - asked for everything waiting with `consumePendingSwimSummaries()`.
/// Nothing here leaves the device.
enum SwimSummaryStore {
    /// The key of the Watch's `transferUserInfo` dictionary (must match
    /// SwimSummary.userInfoKey in adagio-core's SwimRhythm.swift).
    static let userInfoKey = "adagioSwimSummary"

    private static let defaultsKey = "adagio.pendingSwimSummaries"
    private static let lock = NSLock()
    /// Fields that may be null. A property list can't hold a null, so the
    /// Watch leaves these out and `forJavaScript` puts the nulls back.
    private static let nullableKeys = ["poolLengthMeters", "avgStrokesPerMin", "targetStrokesPerMin"]

    /// Checks a dictionary from the Watch and keeps only the agreed fields.
    /// Returns nil when it isn't a swim summary at all.
    static func cleaned(_ raw: [String: Any]) -> [String: Any]? {
        func number(_ key: String) -> Double? { (raw[key] as? NSNumber)?.doubleValue }
        guard let startedAtMs = number("startedAtMs"), let durationSec = number("durationSec") else { return nil }
        var summary: [String: Any] = [
            "startedAtMs": startedAtMs,
            "durationSec": durationSec,
            "swimmingSec": number("swimmingSec") ?? 0,
            "location": (raw["location"] as? String) == "openWater" ? "openWater" : "pool",
            "laps": Int(number("laps") ?? 0),
            "distanceMeters": number("distanceMeters") ?? 0,
            "strokes": Int(number("strokes") ?? 0),
        ]
        for key in nullableKeys {
            if let value = number(key) { summary[key] = value }
        }
        let laps = raw["lapDetails"] as? [[String: Any]] ?? []
        summary["lapDetails"] = laps.map { lap -> [String: Any] in
            [
                "durationSec": (lap["durationSec"] as? NSNumber)?.doubleValue ?? 0,
                "strokes": (lap["strokes"] as? NSNumber)?.intValue ?? 0,
            ]
        }
        return summary
    }

    /// The summary as JavaScript's `SwimSummary` type: every field present,
    /// with null where there is no value.
    static func forJavaScript(_ summary: [String: Any]) -> [String: Any] {
        var result = summary
        for key in nullableKeys where result[key] == nil { result[key] = NSNull() }
        return result
    }

    static func add(_ summary: [String: Any]) {
        guard let id = summary["startedAtMs"] as? Double else { return }
        lock.lock()
        defer { lock.unlock() }
        var pending = stored()
        // The Watch re-sends a summary it isn't sure arrived: keep one copy.
        pending.removeAll { ($0["startedAtMs"] as? Double) == id }
        pending.append(summary)
        UserDefaults.standard.set(pending, forKey: defaultsKey)
    }

    static func remove(startedAtMs id: Double) {
        lock.lock()
        defer { lock.unlock() }
        var pending = stored()
        pending.removeAll { ($0["startedAtMs"] as? Double) == id }
        UserDefaults.standard.set(pending, forKey: defaultsKey)
    }

    /// Everything waiting, oldest first, and empties the list.
    static func consumeAll() -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        let pending = stored()
        UserDefaults.standard.removeObject(forKey: defaultsKey)
        return pending
            .sorted { ($0["startedAtMs"] as? Double ?? 0) < ($1["startedAtMs"] as? Double ?? 0) }
            .map(forJavaScript)
    }

    private static func stored() -> [[String: Any]] {
        UserDefaults.standard.array(forKey: defaultsKey) as? [[String: Any]] ?? []
    }
}
