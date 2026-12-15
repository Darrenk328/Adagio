import ExpoModulesCore

/// Bluetooth cadence sensors: running footpods (Stryd, Polar Stride, Zwift
/// RunPod), bike crank sensors, and heart-rate straps.
///
/// This file is only the bridge to JavaScript. The Bluetooth work is in
/// BleSensorCentral.swift, and the packet parsing and cadence maths are in
/// adagio-core (Sensors/), where `swift test` checks them.
///
/// Events (see index.ts for the exact types):
///   onScanResult       { id, name, rssi?, kinds }
///   onConnectionState  { id, state: connecting|connected|disconnected|failed, reason? }
///   onRunningCadence   { id, spm, speedMps, strideM?, walking }
///   onCyclingCadence   { id, rpm, coasting }
///   onHeartRate        { id, bpm }
///   onBattery          { id, percent }
///   onBluetoothState   { state }
public class BleSensorsModule: Module {
    private let central = BleSensorCentral()

    public func definition() -> ModuleDefinition {
        Name("BleSensors")

        Events(
            "onScanResult",
            "onConnectionState",
            "onRunningCadence",
            "onCyclingCadence",
            "onHeartRate",
            "onBattery",
            "onBluetoothState"
        )

        OnCreate {
            self.central.onEvent = { [weak self] name, body in
                self?.sendEvent(name, body)
            }
            // Reconnect to remembered sensors (and pick up a connection iOS
            // kept alive for us) without waiting for the Sensors screen.
            DispatchQueue.main.async {
                self.central.resumeIfRemembered()
            }
        }

        // kinds: any of "run", "bike", "heartRate". Empty = all three.
        // The first call ever makes iOS show its Bluetooth permission prompt.
        AsyncFunction("startScan") { (kinds: [String]) in
            self.central.startScan(kinds: kinds)
        }.runOnQueue(.main)

        AsyncFunction("stopScan") {
            self.central.stopScan()
        }.runOnQueue(.main)

        // Connects and remembers the sensor, so it reconnects by itself later.
        AsyncFunction("connect") { (id: String) in
            self.central.connect(id: id)
        }.runOnQueue(.main)

        // Drops the connection; the sensor stays remembered.
        AsyncFunction("disconnect") { (id: String) in
            self.central.disconnect(id: id)
        }.runOnQueue(.main)

        // Disconnects and forgets the sensor.
        AsyncFunction("forget") { (id: String) in
            self.central.forget(id: id)
        }.runOnQueue(.main)

        // { bluetooth, scanning, sensors: [{ id, name, state, kinds, remembered }] }
        // Never triggers the permission prompt.
        AsyncFunction("getState") { () -> [String: Any] in
            self.central.snapshot()
        }.runOnQueue(.main)
    }
}
