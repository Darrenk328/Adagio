import ExpoModulesCore
import ConnectIQ

// The Adagio watch app's manifest.xml `id` (garmin-watch/manifest.xml),
// reformatted as a dashed NSUUID string. Must be updated here if that
// app is ever re-signed with a new id.
private let watchAppUUIDString = "61CF7009-427E-4C2C-9E43-020A19CE0E79"

// Must match a CFBundleURLSchemes entry added by withGarminCadence.js
// (the config plugin), and be distinct from Adagio's existing
// "adagio://callback" Spotify OAuth scheme.
let garminCompanionURLScheme = "adagio-garmin-ciq"

public class GarminCadenceModule: Module {

    // Expo instantiates one Module per app context; GarminCadenceAppDelegateSubscriber
    // (a plain AppDelegateSubscriber, not itself a Module) needs a way to
    // reach this instance to forward the GCM device-selection callback URL.
    static weak var shared: GarminCadenceModule?

    // See GarminCadenceDelegateHandler.swift for why the actual ConnectIQ
    // delegate conformance can't live directly on this class.
    private let delegateHandler = GarminCadenceDelegateHandler()

    private var device: IQDevice?
    private var watchApp: IQApp?

    // The last device the user picked in Garmin Connect Mobile, archived
    // so Adagio reconnects by itself on the next launch. Without this the
    // runner had to tap "Find Device" (a whole round-trip through GCM)
    // every single time the app restarted.
    private static let savedDeviceKey = "adagio.garmin.savedDevice"

    // Set once BLE characteristics are discovered and app messages are
    // registered. ConnectIQ re-fires deviceStatusChanged(.connected) on its
    // own during a session; without this flag that downgraded the status
    // to "connected" ("Connecting…" in the UI) while cadence kept flowing.
    private var isReady = false

    // Latest workout setup from JS, re-sent whenever the watch reports it
    // doesn't have one (its app was opened after the workout started).
    private var pendingSetup: [String: Any]?
    // Pulse Mode settings, merged into every setup message (see pushSetup).
    private var pendingPulse: [String: Any]?
    private var lastSetupSend = Date.distantPast

    public required init(appContext: AppContext) {
        super.init(appContext: appContext)
        GarminCadenceModule.shared = self

        delegateHandler.onNeedsGCM = { [weak self] in
            self?.sendEvent("onConnectionStatusChanged", ["status": "needsGCM"])
            ConnectIQ.sharedInstance().showAppStoreForConnectMobile()
        }

        delegateHandler.onDeviceStatusChanged = { [weak self] device, status in
            self?.handleDeviceStatusChanged(device, status: status)
        }

        delegateHandler.onCharacteristicsDiscovered = { [weak self] device in
            self?.handleCharacteristicsDiscovered(device)
        }

        restoreSavedDevice()

        // Watch app payload: {"cadence"?, "speedMps"?, "distance"?, "hasTarget"}
        // every few seconds (cadence omitted until the watch has one), or a
        // one-off {"event": "started"} / {"event": "ended", "saved": Bool}.
        // A bare NSNumber is the older watch build (cadence only).
        delegateHandler.onMessageReceived = { [weak self] message, _ in
            DispatchQueue.main.async {
                guard let self else { return }
                if let number = message as? NSNumber {
                    self.sendEvent("onCadenceReceived", ["cadence": number.intValue])
                    return
                }
                guard let payload = message as? [String: Any] else { return }
                if (payload["type"] as? String) == "swimSummary" {
                    // A pool swim finished on the watch (2.0; see garmin-watch AdagioSwimSession.mc).
                    // Only numbers are passed on; anything missing arrives as null.
                    var swim: [String: Any] = [:]
                    for key in ["startedAtSec", "durationSec", "poolLengthMeters", "laps", "distanceMeters", "strokes", "avgStrokesPerMin", "targetStrokesPerMin"] {
                        swim[key] = (payload[key] as? NSNumber).map { $0.doubleValue as Any } ?? NSNull()
                    }
                    self.sendEvent("onSwimSummary", swim)
                    return
                }
                if let name = payload["event"] as? String {
                    // Run started / ended on the watch (see AdagioApp.mc).
                    self.sendEvent("onWatchEvent", [
                        "event": name,
                        "saved": (payload["saved"] as? Bool).map { $0 as Any } ?? NSNull(),
                        "reason": (payload["reason"] as? String).map { $0 as Any } ?? NSNull(),
                    ])
                    return
                }
                var event: [String: Any] = [:]
                if let cadence = (payload["cadence"] as? NSNumber)?.intValue { event["cadence"] = cadence }
                if let speed = (payload["speedMps"] as? NSNumber)?.doubleValue { event["speedMps"] = speed }
                if let distance = (payload["distance"] as? NSNumber)?.doubleValue { event["distanceMeters"] = distance }
                self.sendEvent("onCadenceReceived", event)

                if (payload["hasTarget"] as? Bool) == false, self.pendingSetup != nil,
                   Date().timeIntervalSince(self.lastSetupSend) > 5 {
                    self.pushSetup()
                }
            }
        }
    }

    public func definition() -> ModuleDefinition {
        Name("GarminCadenceModule")

        // status: "needsGCM" | "opening" | "found" | "connected" | "ready"
        //       | "notConnected" | "bluetoothNotReady" | "notFound"
        //       | "invalidDevice" | "noDeviceReturned"
        // "ready" is the one that means it's actually safe to receive
        // cadence — see handleCharacteristicsDiscovered below.
        Events("onConnectionStatusChanged", "onCadenceReceived", "onWatchEvent", "onSwimSummary")

        OnCreate {
            // stateRestorationIdentifier: lets iOS relaunch Adagio in the
            // background on BLE activity from the watch after suspending or
            // terminating it (needs the bluetooth-central background mode).
            // The SDK leaves willRestoreState to the app; reconnecting is
            // already handled by restoreSavedDevice() in init.
            ConnectIQ.sharedInstance().initialize(
                withUrlScheme: garminCompanionURLScheme,
                uiOverrideDelegate: self.delegateHandler,
                stateRestorationIdentifier: "com.darrenkapturski.Adagio.garmin"
            )
        }

        Function("findDevice") { () -> Void in
            self.sendEvent("onConnectionStatusChanged", ["status": "opening"])
            ConnectIQ.sharedInstance().showDeviceSelection()
        }

        // Whether a watch is remembered, and whether the Adagio Connect IQ
        // app is on it. Drives the Settings status line and the workout
        // screen's error copy. getAppStatus needs a live connection, so
        // `installed` is nil (unknown) when the watch isn't connected —
        // deliberately not reported as "not installed".
        AsyncFunction("getWatchAppStatus") { () -> [String: Any] in
            guard let device = self.device else {
                return ["hasDevice": false, "installed": NSNull()]
            }
            var result: [String: Any] = [
                "hasDevice": true,
                "deviceName": device.friendlyName ?? "Garmin Watch",
                "connected": ConnectIQ.sharedInstance().getDeviceStatus(device) == .connected,
            ]
            guard let watchApp = self.watchApp,
                  ConnectIQ.sharedInstance().getDeviceStatus(device) == .connected
            else {
                result["installed"] = NSNull()
                return result
            }
            let installed: Bool = await withCheckedContinuation { continuation in
                ConnectIQ.sharedInstance().getAppStatus(watchApp) { status in
                    continuation.resume(returning: status?.isInstalled ?? false)
                }
            }
            result["installed"] = installed
            return result
        }

        // Workout setup for the watch's own display. nil target clears it.
        AsyncFunction("setTargetCadence") { (target: Int?, tolerance: Int, paceUnit: String?, targetPaceSeconds: Int?) -> Void in
            self.pendingSetup = [
                "target": target.map { $0 as Any } ?? NSNull(),
                "tolerance": tolerance,
                "paceUnit": paceUnit ?? "mi",
                "targetPaceSeconds": targetPaceSeconds.map { $0 as Any } ?? NSNull(),
            ]
            self.pushSetup()
        }

        // Pulse Mode settings for the watch; re-sent with every setup message.
        AsyncFunction("setPulseConfig") { (config: [String: Any]) -> Void in
            self.pendingPulse = config
            if self.pendingSetup != nil {
                self.pushSetup()
            } else {
                self.send(["pulse": config])
            }
        }

        // One Pulse Mode cue ("faster", "slower", "onTarget", "segment",
        // "test:<pattern>"). Fire and forget; never re-sent.
        AsyncFunction("sendPulseCue") { (cue: String) -> Void in
            self.send(["cue": cue])
        }

        // "End workout" on the phone: the watch app saves its recording and exits.
        AsyncFunction("stopWatchWorkout") { () -> Void in
            self.pendingSetup = nil
            // sentAt lets the watch ignore a stop that Connect IQ held while
            // its app was closed and delivered on the next launch.
            self.send(["command": "stop", "sentAt": Int(Date().timeIntervalSince1970)])
        }

        // Asks the watch to open the Adagio Connect IQ app. Unlike Apple's
        // startWatchApp, Garmin will NOT launch an app silently: this
        // surfaces a confirmation prompt on the watch that the runner taps
        // once. That's the whole interaction though — AdagioApp.onStart
        // (garmin-watch/source/AdagioApp.mc) begins the recording session
        // as soon as it opens, so there's no "start run" step after it.
        // Returns a reason string rather than throwing for the expected
        // outcomes, so JS can phrase the right message.
        AsyncFunction("openWatchApp") { () -> String in
            guard let device = self.device, let watchApp = self.watchApp else { return "noDevice" }
            guard ConnectIQ.sharedInstance().getDeviceStatus(device) == .connected else { return "notConnected" }

            return await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
                ConnectIQ.sharedInstance().openAppRequest(watchApp) { result in
                    switch result {
                    case .success:
                        continuation.resume(returning: "promptShown")
                    case .failure_AppAlreadyRunning:
                        continuation.resume(returning: "alreadyRunning")
                    case .failure_AppNotFound:
                        continuation.resume(returning: "notInstalled")
                    case .failure_PromptNotDisplayed:
                        continuation.resume(returning: "promptNotShown")
                    case .failure_DeviceNotAvailable:
                        continuation.resume(returning: "notConnected")
                    default:
                        continuation.resume(returning: "failed")
                    }
                }
            }
        }
    }

    private func pushSetup() {
        guard var setup = pendingSetup else { return }
        if let pendingPulse { setup["pulse"] = pendingPulse }
        lastSetupSend = Date()
        send(setup)
    }

    /// Best-effort: a dropped setup message is re-sent on the watch's next
    /// payload (hasTarget == false); a dropped stop leaves the runner to
    /// end it on the watch.
    private func send(_ message: [String: Any]) {
        guard let watchApp, let device,
              ConnectIQ.sharedInstance().getDeviceStatus(device) == .connected
        else { return }
        ConnectIQ.sharedInstance().sendMessage(message, to: watchApp, progress: { _, _ in }) { result in
            if result != .success {
                NSLog("[GarminCadence] send to watch failed: %@", NSStringFromSendMessageResult(result))
            }
        }
    }

    /// Re-registers the device the user picked on a previous launch, so
    /// cadence can start flowing without another trip through GCM.
    private func restoreSavedDevice() {
        guard let data = UserDefaults.standard.data(forKey: Self.savedDeviceKey),
              let saved = try? NSKeyedUnarchiver.unarchivedObject(ofClass: IQDevice.self, from: data)
        else { return }
        adopt(saved, announceAs: "found")
    }

    private func saveDevice(_ device: IQDevice) {
        guard let data = try? NSKeyedArchiver.archivedData(withRootObject: device, requiringSecureCoding: true) else { return }
        UserDefaults.standard.set(data, forKey: Self.savedDeviceKey)
    }

    /// Shared by handleOpenURL (fresh pick) and restoreSavedDevice.
    private func adopt(_ chosen: IQDevice, announceAs status: String) {
        device = chosen
        isReady = false
        watchApp = IQApp(uuid: UUID(uuidString: watchAppUUIDString)!, store: UUID(), device: chosen)
        ConnectIQ.sharedInstance().register(forDeviceEvents: chosen, delegate: delegateHandler)
        sendEvent("onConnectionStatusChanged", ["status": status, "deviceName": chosen.friendlyName ?? "Garmin Watch"])
    }

    /// Called by GarminCadenceAppDelegateSubscriber's open(url:options:) —
    /// Garmin Connect Mobile hands control back to us via this URL scheme
    /// after the user picks a device.
    @discardableResult
    func handleOpenURL(_ url: URL) -> Bool {
        // Every URL that opens Adagio reaches every subscriber — only claim
        // Garmin Connect's own (Spotify's wake-up redirect comes through here too).
        guard url.scheme == garminCompanionURLScheme else { return false }
        guard let devices = ConnectIQ.sharedInstance().parseDeviceSelectionResponse(from: url) as? [IQDevice],
              let chosen = devices.first else {
            sendEvent("onConnectionStatusChanged", ["status": "noDeviceReturned"])
            return false
        }

        saveDevice(chosen)
        adopt(chosen, announceAs: "found")
        return true
    }

    private func handleDeviceStatusChanged(_ device: IQDevice, status: IQDeviceStatus) {
        // CoreBluetooth delivers this on a background queue — sendEvent
        // itself is safe to call off-main, but keeping this dispatch
        // explicit and consistent with the standalone prototype, where
        // omitting it on the SwiftUI @Published equivalent was a real,
        // confirmed bug (silently-stale UI, not a crash).
        DispatchQueue.main.async {
            switch status {
            case .connected where self.isReady:
                // Already registered for messages — stay "ready".
                self.sendEvent("onConnectionStatusChanged", ["status": "ready", "deviceName": device.friendlyName ?? ""])
            case .connected:
                // NOT "ready" yet — per Garmin's own docs, .connected
                // doesn't guarantee BLE characteristics have been
                // discovered. Registering for app messages before that
                // could silently drop early cadence readings. The
                // original standalone prototype skipped this wait
                // entirely (didn't implement deviceCharacteristicsDiscovered
                // at all) and happened to work anyway, likely just from
                // lucky timing — not something to carry into production.
                self.sendEvent("onConnectionStatusChanged", ["status": "connected", "deviceName": device.friendlyName ?? ""])
            case .notConnected:
                self.isReady = false
                self.sendEvent("onConnectionStatusChanged", ["status": "notConnected", "deviceName": device.friendlyName ?? ""])
            case .bluetoothNotReady:
                self.sendEvent("onConnectionStatusChanged", ["status": "bluetoothNotReady"])
            case .notFound:
                self.sendEvent("onConnectionStatusChanged", ["status": "notFound"])
            case .invalidDevice:
                self.sendEvent("onConnectionStatusChanged", ["status": "invalidDevice"])
            @unknown default:
                self.sendEvent("onConnectionStatusChanged", ["status": "unknown"])
            }
        }
    }

    private func handleCharacteristicsDiscovered(_ device: IQDevice) {
        guard let watchApp = watchApp else { return }
        ConnectIQ.sharedInstance().register(forAppMessages: watchApp, delegate: delegateHandler)
        DispatchQueue.main.async {
            self.isReady = true
            self.pushSetup()
            self.sendEvent("onConnectionStatusChanged", ["status": "ready", "deviceName": device.friendlyName ?? ""])
        }
    }
}
