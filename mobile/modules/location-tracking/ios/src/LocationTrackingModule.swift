import CoreLocation
import ExpoModulesCore

/// GPS route and distance for a run, kept going with the phone locked.
///
/// This is the user-visible feature behind the `location` background mode
/// (App Review 2.5.4; Apple lists "track the precise path taken during a hike
/// or fitness workout" as the intended use): live distance and pace on Now
/// Playing, and the route + distance saved with the workout and drawn on the
/// summary map. It also keeps Adagio running while locked, so cadence nudges
/// and interval segment changes keep working.
///
/// Only "When In Use" permission is needed: updates started in the
/// foreground continue in the background when allowsBackgroundLocationUpdates
/// is on, and iOS shows the blue location indicator while they run.
///
/// Distance is accumulated here (not in JS) from filtered fixes: poor
/// accuracy and physically implausible jumps are dropped, so GPS jitter
/// while standing still doesn't add distance.
public class LocationTrackingModule: Module {
    private var manager: CLLocationManager?
    private let delegateHandler = LocationDelegateHandler()
    private var authorizationWaiters: [(String) -> Void] = []

    private var lastAccepted: CLLocation?
    private var distanceMeters: Double = 0
    private var startedAt: Date?

    // Fixes worse than this are ignored entirely.
    private let maxHorizontalAccuracy: CLLocationAccuracy = 25
    // Faster than this between two fixes is a GPS jump, not running.
    private let maxPlausibleSpeed: Double = 12 // m/s, ~2:14 /mi

    public func definition() -> ModuleDefinition {
        Name("LocationTracking")

        // onLocation: { latitude, longitude, timestamp (ms), accuracy,
        //               speedMps / altitude (nil when unknown), distanceMeters (cumulative) }
        // onAuthorizationChanged: { status }
        Events("onLocation", "onAuthorizationChanged")

        OnCreate {
            self.delegateHandler.onLocations = { [weak self] locations in
                self?.ingest(locations)
            }
            self.delegateHandler.onAuthorization = { [weak self] status in
                guard let self else { return }
                let waiters = self.authorizationWaiters
                self.authorizationWaiters.removeAll()
                waiters.forEach { $0(status) }
                self.sendEvent("onAuthorizationChanged", ["status": status])
            }
        }

        // "granted" | "denied" | "undetermined". Prompts for When In Use the
        // first time; afterwards just reports the current state.
        AsyncFunction("requestPermission") { () -> String in
            await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
                DispatchQueue.main.async {
                    let manager = self.ensureManager()
                    let current = Self.describe(manager.authorizationStatusCompat)
                    guard current == "undetermined" else {
                        continuation.resume(returning: current)
                        return
                    }
                    self.authorizationWaiters.append { continuation.resume(returning: $0) }
                    manager.requestWhenInUseAuthorization()
                }
            }
        }

        AsyncFunction("start") { () -> Void in
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.async {
                    let manager = self.ensureManager()
                    self.lastAccepted = nil
                    self.distanceMeters = 0
                    self.startedAt = Date()
                    manager.activityType = .fitness
                    manager.desiredAccuracy = kCLLocationAccuracyBest
                    manager.distanceFilter = 5
                    manager.pausesLocationUpdatesAutomatically = false
                    manager.allowsBackgroundLocationUpdates = true
                    if #available(iOS 11.0, *) {
                        manager.showsBackgroundLocationIndicator = true
                    }
                    manager.startUpdatingLocation()
                    continuation.resume()
                }
            }
        }

        AsyncFunction("stop") { () -> Void in
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                DispatchQueue.main.async {
                    self.manager?.stopUpdatingLocation()
                    self.manager?.allowsBackgroundLocationUpdates = false
                    self.startedAt = nil
                    continuation.resume()
                }
            }
        }
    }

    private func ensureManager() -> CLLocationManager {
        if let manager { return manager }
        let manager = CLLocationManager()
        manager.delegate = delegateHandler
        self.manager = manager
        return manager
    }

    private func ingest(_ locations: [CLLocation]) {
        guard let startedAt else { return }
        for location in locations {
            // Cached fixes from before this run started, or unusable ones.
            guard location.timestamp >= startedAt.addingTimeInterval(-5),
                  location.horizontalAccuracy >= 0,
                  location.horizontalAccuracy <= maxHorizontalAccuracy
            else { continue }

            if let last = lastAccepted {
                let meters = location.distance(from: last)
                let seconds = location.timestamp.timeIntervalSince(last.timestamp)
                guard seconds > 0, meters / seconds <= maxPlausibleSpeed else { continue }
                distanceMeters += meters
            }
            lastAccepted = location

            var event: [String: Any] = [
                "latitude": location.coordinate.latitude,
                "longitude": location.coordinate.longitude,
                "timestamp": location.timestamp.timeIntervalSince1970 * 1000,
                "accuracy": location.horizontalAccuracy,
                "distanceMeters": distanceMeters,
            ]
            if location.speed >= 0 { event["speedMps"] = location.speed }
            if location.verticalAccuracy >= 0 { event["altitude"] = location.altitude }
            sendEvent("onLocation", event)
        }
    }

    fileprivate static func describe(_ status: CLAuthorizationStatus) -> String {
        switch status {
        case .authorizedWhenInUse, .authorizedAlways: return "granted"
        case .notDetermined: return "undetermined"
        default: return "denied"
        }
    }
}

private extension CLLocationManager {
    var authorizationStatusCompat: CLAuthorizationStatus {
        if #available(iOS 14.0, *) { return authorizationStatus }
        return CLLocationManager.authorizationStatus()
    }
}

/// CLLocationManagerDelegate lives on a plain NSObject (Expo's Module base
/// class can't adopt Obj-C protocols — same pattern as the Garmin and
/// HealthKit modules).
final class LocationDelegateHandler: NSObject, CLLocationManagerDelegate {
    var onLocations: (([CLLocation]) -> Void)?
    var onAuthorization: ((String) -> Void)?

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        onLocations?(locations)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // kCLErrorLocationUnknown is transient; keep going. Denial arrives
        // through the authorization callback.
        NSLog("[LocationTracking] %@", error.localizedDescription)
    }

    @available(iOS 14.0, *)
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        report(manager.authorizationStatus)
    }

    func locationManager(_ manager: CLLocationManager, didChangeAuthorization status: CLAuthorizationStatus) {
        if #available(iOS 14.0, *) { return } // handled above
        report(status)
    }

    private func report(_ status: CLAuthorizationStatus) {
        guard status != .notDetermined else { return }
        onAuthorization?(LocationTrackingModule.describe(status))
    }
}
