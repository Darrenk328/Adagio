import AdagioCore
import CoreBluetooth
import Foundation

/// All the CoreBluetooth work for the BleSensors module.
///
/// It lives on a plain NSObject because Expo's Module base class can't adopt
/// Obj-C protocols (same pattern as LocationDelegateHandler). It knows
/// nothing about Expo: it just calls `onEvent(name, body)`, which the module
/// forwards to JavaScript.
///
/// Everything here runs on the main queue (the CBCentralManager is created
/// with `queue: nil`, and the module calls in with `.runOnQueue(.main)`), so
/// no locks are needed.
///
/// How reconnecting works: iOS has no "auto reconnect" switch. Instead you
/// call `connect` on a peripheral and iOS keeps that request open for as
/// long as it takes, even with the app in the background. So whenever a
/// remembered sensor drops, we simply ask to connect again and wait.
final class BleSensorCentral: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    /// (event name, body). Set by the module.
    var onEvent: ((String, [String: Any]) -> Void)?

    private var central: CBCentralManager?
    /// Every peripheral we have seen or want. CoreBluetooth does not keep
    /// them alive for us: drop the reference and the connection dies.
    private var peripherals: [UUID: CBPeripheral] = [:]
    /// "connecting" | "connected" | "disconnected" | "failed"
    private var states: [UUID: String] = [:]
    /// Kinds seen for each sensor ("run", "bike", "heartRate").
    private var kinds: [UUID: Set<String>] = [:]
    /// Names seen in adverts (peripheral.name can be nil before connecting).
    private var names: [UUID: String] = [:]

    private var normalizers: [UUID: RunningCadenceNormalizer] = [:]
    private var crankCalculators: [UUID: CrankCadenceCalculator] = [:]
    /// Last coasting flag sent for each bike sensor, so the timer doesn't repeat itself.
    private var lastCoasting: [UUID: Bool] = [:]
    private var coastingTimer: Timer?

    /// Kinds the app asked to scan for. Kept so a scan asked for while
    /// Bluetooth is still starting up begins as soon as it is ready.
    private var scanKinds: [String]?
    /// Sensors the user disconnected by hand: don't reconnect until asked.
    private var paused: Set<UUID> = []

    private static let restoreIdentifier = "adagio.ble-sensors.central"
    private static let rememberedKey = "adagio.bleSensors.remembered" // [id: name]

    // MARK: Remembered sensors (UserDefaults)

    private var remembered: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: Self.rememberedKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: Self.rememberedKey) }
    }

    // MARK: Called by the module

    /// Called once at launch. Only wakes Bluetooth up if a sensor is
    /// remembered: creating a CBCentralManager is what makes iOS show the
    /// "Adagio would like to use Bluetooth" prompt, and that should not
    /// appear before the runner has even opened the Sensors screen.
    func resumeIfRemembered() {
        if !remembered.isEmpty { _ = ensureCentral() }
    }

    func startScan(kinds: [String]) {
        let wanted = kinds.filter { SensorUUID.service(forKind: $0) != nil }
        scanKinds = wanted.isEmpty ? ["run", "bike", "heartRate"] : wanted
        let central = ensureCentral()
        if central.state == .poweredOn {
            beginScan()
        } else {
            // Tell JS why nothing is showing up (off / not allowed / starting).
            emitBluetoothState()
        }
    }

    func stopScan() {
        scanKinds = nil
        if let central, central.state == .poweredOn { central.stopScan() }
    }

    func connect(id: String) {
        guard let uuid = UUID(uuidString: id) else {
            emitConnection(id, "failed", reason: "Not a valid sensor id")
            return
        }
        let central = ensureCentral()
        paused.remove(uuid)
        var list = remembered
        list[uuid.uuidString] = displayName(uuid)
        remembered = list

        guard central.state == .poweredOn else {
            // It will be connected in centralManagerDidUpdateState once
            // Bluetooth is ready.
            emitBluetoothState()
            return
        }
        guard let peripheral = lookUp(uuid) else {
            states[uuid] = "failed"
            emitConnection(uuid.uuidString, "failed", reason: "Sensor not found. Wake it up and scan again.")
            return
        }
        startConnecting(peripheral)
    }

    /// Drops the connection but keeps the sensor remembered. It stays
    /// disconnected until connect(id) is called (or the app is restarted).
    func disconnect(id: String) {
        guard let uuid = UUID(uuidString: id) else { return }
        paused.insert(uuid)
        cancel(uuid, reason: "Disconnected")
    }

    /// Disconnects and forgets the sensor completely.
    func forget(id: String) {
        guard let uuid = UUID(uuidString: id) else { return }
        var list = remembered
        list.removeValue(forKey: uuid.uuidString)
        remembered = list
        paused.remove(uuid)
        cancel(uuid, reason: "Forgotten")
    }

    func snapshot() -> [String: Any] {
        let list = remembered
        var ids = Set(list.keys)
        for (uuid, state) in states where state == "connected" || state == "connecting" {
            ids.insert(uuid.uuidString)
        }
        let sensors: [[String: Any]] = ids.sorted().map { id in
            let uuid = UUID(uuidString: id)
            return [
                "id": id,
                "name": uuid.map { displayName($0) } ?? list[id] ?? "Sensor",
                "state": uuid.flatMap { states[$0] } ?? "disconnected",
                "kinds": uuid.flatMap { kinds[$0] }.map { Array($0).sorted() } ?? [String](),
                "remembered": list[id] != nil,
            ]
        }
        return [
            "bluetooth": bluetoothStateName(),
            "scanning": scanKinds != nil && central?.state == .poweredOn,
            "sensors": sensors,
        ]
    }

    // MARK: Helpers

    private func ensureCentral() -> CBCentralManager {
        if let central { return central }
        let created = CBCentralManager(
            delegate: self,
            queue: nil, // main queue
            options: [
                // Lets iOS relaunch Adagio in the background and hand the
                // connection back if the app was removed from memory mid-run.
                CBCentralManagerOptionRestoreIdentifierKey: Self.restoreIdentifier,
                // No system "turn on Bluetooth" pop-up: the Sensors screen
                // explains it in its own words.
                CBCentralManagerOptionShowPowerAlertKey: false,
            ]
        )
        central = created
        return created
    }

    private func bluetoothStateName() -> String {
        guard let central else {
            // Not started yet. We can still tell if the runner said no before.
            switch CBCentralManager.authorization {
            case .denied, .restricted: return "unauthorized"
            default: return "unknown"
            }
        }
        switch central.state {
        case .poweredOn: return "poweredOn"
        case .poweredOff: return "poweredOff"
        case .unauthorized: return "unauthorized"
        case .unsupported: return "unsupported"
        case .resetting: return "resetting"
        default: return "unknown"
        }
    }

    private func emitBluetoothState() {
        onEvent?("onBluetoothState", ["state": bluetoothStateName()])
    }

    private func emitConnection(_ id: String, _ state: String, reason: String? = nil) {
        var body: [String: Any] = ["id": id, "state": state]
        if let reason { body["reason"] = reason }
        onEvent?("onConnectionState", body)
    }

    private func displayName(_ uuid: UUID) -> String {
        peripherals[uuid]?.name ?? names[uuid] ?? remembered[uuid.uuidString] ?? "Sensor"
    }

    private func serviceUUIDs(for kinds: [String]) -> [CBUUID] {
        kinds.compactMap { SensorUUID.service(forKind: $0) }.map { CBUUID(string: $0) }
    }

    /// A peripheral we already hold, or one iOS still knows by its id.
    private func lookUp(_ uuid: UUID) -> CBPeripheral? {
        if let known = peripherals[uuid] { return known }
        guard let central, central.state == .poweredOn else { return nil }
        guard let found = central.retrievePeripherals(withIdentifiers: [uuid]).first else { return nil }
        peripherals[uuid] = found
        return found
    }

    private func startConnecting(_ peripheral: CBPeripheral) {
        guard let central, central.state == .poweredOn else { return }
        let uuid = peripheral.identifier
        peripherals[uuid] = peripheral
        peripheral.delegate = self
        if peripheral.state == .connected {
            // Already ours (state restoration, or a second connect() tap).
            didConnect(peripheral)
            return
        }
        states[uuid] = "connecting"
        emitConnection(uuid.uuidString, "connecting")
        // No timeout: iOS keeps trying until the sensor shows up.
        central.connect(peripheral, options: nil)
    }

    private func didConnect(_ peripheral: CBPeripheral) {
        let uuid = peripheral.identifier
        states[uuid] = "connected"
        normalizers[uuid] = RunningCadenceNormalizer()
        crankCalculators[uuid] = CrankCadenceCalculator()
        lastCoasting[uuid] = nil
        if let name = peripheral.name, remembered[uuid.uuidString] != nil {
            var list = remembered
            list[uuid.uuidString] = name
            remembered = list
        }
        emitConnection(uuid.uuidString, "connected")
        peripheral.discoverServices([
            CBUUID(string: SensorUUID.runningService),
            CBUUID(string: SensorUUID.cyclingService),
            CBUUID(string: SensorUUID.heartRateService),
            CBUUID(string: SensorUUID.batteryService),
        ])
    }

    private func cancel(_ uuid: UUID, reason: String) {
        clearLiveData(uuid)
        let wasActive = states[uuid] == "connected" || states[uuid] == "connecting"
        states[uuid] = "disconnected"
        if let central, central.state == .poweredOn, let peripheral = peripherals[uuid] {
            // Also cancels a connect request that is still waiting.
            central.cancelPeripheralConnection(peripheral)
        }
        if wasActive { emitConnection(uuid.uuidString, "disconnected", reason: reason) }
    }

    private func clearLiveData(_ uuid: UUID) {
        normalizers[uuid] = nil
        crankCalculators[uuid] = nil
        lastCoasting[uuid] = nil
        updateCoastingTimer()
    }

    private func beginScan() {
        guard let central, central.state == .poweredOn, let scanKinds else { return }
        let services = serviceUUIDs(for: scanKinds)
        // A sensor that is already connected to this phone (by Adagio or
        // another app) stops advertising, so a scan alone would miss it.
        for peripheral in central.retrieveConnectedPeripherals(withServices: services) {
            let uuid = peripheral.identifier
            peripherals[uuid] = peripheral
            emitScanResult(uuid, rssi: nil)
        }
        central.scanForPeripherals(
            withServices: services,
            options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]
        )
    }

    private func emitScanResult(_ uuid: UUID, rssi: Int?) {
        var body: [String: Any] = [
            "id": uuid.uuidString,
            "name": displayName(uuid),
            "kinds": Array(kinds[uuid] ?? []).sorted(),
        ]
        if let rssi { body["rssi"] = rssi }
        onEvent?("onScanResult", body)
    }

    private func reconnectRemembered() {
        for id in remembered.keys {
            guard let uuid = UUID(uuidString: id), !paused.contains(uuid) else { continue }
            if states[uuid] == "connected" || states[uuid] == "connecting" { continue }
            if let peripheral = lookUp(uuid) { startConnecting(peripheral) }
        }
    }

    /// Sensors normally keep sending packets while coasting, but if one goes
    /// quiet this timer still drops the cadence to 0 after 3 seconds.
    private func updateCoastingTimer() {
        let needed = !crankCalculators.isEmpty
        if needed, coastingTimer == nil {
            coastingTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                self?.checkCoasting()
            }
        } else if !needed, let timer = coastingTimer {
            timer.invalidate()
            coastingTimer = nil
        }
    }

    private func checkCoasting() {
        let now = ProcessInfo.processInfo.systemUptime
        for (uuid, calculator) in crankCalculators {
            guard let reading = calculator.current(at: now), reading.coasting, lastCoasting[uuid] == false
            else { continue }
            emitCycling(uuid, reading)
        }
    }

    private func emitCycling(_ uuid: UUID, _ reading: CrankCadenceCalculator.Reading) {
        lastCoasting[uuid] = reading.coasting
        onEvent?("onCyclingCadence", [
            "id": uuid.uuidString,
            "rpm": (reading.rpm * 10).rounded() / 10,
            "coasting": reading.coasting,
        ])
    }

    // MARK: CBCentralManagerDelegate

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        emitBluetoothState()
        if central.state == .poweredOn {
            reconnectRemembered()
            beginScan()
            return
        }
        // Bluetooth went off, was denied, or is resetting. iOS does not
        // always send a "disconnected" for each sensor, so do it here.
        for (uuid, state) in states where state == "connected" || state == "connecting" {
            states[uuid] = "disconnected"
            clearLiveData(uuid)
            emitConnection(uuid.uuidString, "disconnected", reason: "Bluetooth is \(bluetoothStateName())")
        }
        if central.state != .poweredOff {
            // Below "powered off" every CBPeripheral object becomes invalid
            // and must be fetched again (Apple's rule).
            peripherals.removeAll()
        }
    }

    /// iOS relaunched the app in the background and is handing back the
    /// peripherals it kept connected (or kept trying to connect) for us.
    /// centralManagerDidUpdateState comes right after and does the rest.
    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        let restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? []
        for peripheral in restored {
            peripherals[peripheral.identifier] = peripheral
            peripheral.delegate = self
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let uuid = peripheral.identifier
        peripherals[uuid] = peripheral
        if let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String, !name.isEmpty {
            names[uuid] = name
        }
        let advertised = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
        let found = advertised.compactMap { SensorUUID.kind(forService: $0.uuidString) }
        if !found.isEmpty { kinds[uuid, default: []].formUnion(found) }
        // 127 is CoreBluetooth's "signal strength not available".
        let rssi = RSSI.intValue
        emitScanResult(uuid, rssi: rssi == 127 ? nil : rssi)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.delegate = self
        didConnect(peripheral)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        let uuid = peripheral.identifier
        states[uuid] = "failed"
        emitConnection(uuid.uuidString, "failed", reason: error?.localizedDescription ?? "Could not connect")
        // A remembered sensor: try again after a pause (a failed connect is
        // otherwise final, and the runner would have to open Settings mid-run).
        if remembered[uuid.uuidString] != nil, !paused.contains(uuid) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
                guard let self, self.states[uuid] == "failed", self.remembered[uuid.uuidString] != nil, !self.paused.contains(uuid) else { return }
                // The current object for this sensor: a Bluetooth reset in the
                // meantime makes the old one unusable.
                guard let current = self.peripherals[uuid] else { return }
                self.startConnecting(current)
            }
        }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        let uuid = peripheral.identifier
        // Already reported by disconnect() / forget().
        guard states[uuid] == "connected" || states[uuid] == "connecting" else { return }
        states[uuid] = "disconnected"
        clearLiveData(uuid)
        emitConnection(uuid.uuidString, "disconnected", reason: error?.localizedDescription ?? "Sensor disconnected")
        // Out of range, flat battery, or another device grabbed it. Ask
        // again; iOS connects as soon as the sensor is back.
        if remembered[uuid.uuidString] != nil, !paused.contains(uuid) {
            startConnecting(peripheral)
        }
    }

    // MARK: CBPeripheralDelegate

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let services = peripheral.services else { return }
        let uuid = peripheral.identifier
        for service in services {
            let short = SensorUUID.shortForm(service.uuid.uuidString)
            if let kind = SensorUUID.kind(forService: short) { kinds[uuid, default: []].insert(kind) }
            let wanted: String
            switch short {
            case SensorUUID.runningService: wanted = SensorUUID.runningMeasurement
            case SensorUUID.cyclingService: wanted = SensorUUID.cyclingMeasurement
            case SensorUUID.heartRateService: wanted = SensorUUID.heartRateMeasurement
            case SensorUUID.batteryService: wanted = SensorUUID.batteryLevel
            default: continue
            }
            peripheral.discoverCharacteristics([CBUUID(string: wanted)], for: service)
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil, let characteristics = service.characteristics else { return }
        for characteristic in characteristics {
            switch SensorUUID.shortForm(characteristic.uuid.uuidString) {
            case SensorUUID.runningMeasurement, SensorUUID.cyclingMeasurement, SensorUUID.heartRateMeasurement:
                if characteristic.properties.contains(.notify) {
                    peripheral.setNotifyValue(true, for: characteristic)
                }
            case SensorUUID.batteryLevel:
                if characteristic.properties.contains(.read) { peripheral.readValue(for: characteristic) }
                if characteristic.properties.contains(.notify) {
                    peripheral.setNotifyValue(true, for: characteristic)
                }
            default:
                break // Not one of ours: ignore.
            }
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let data = characteristic.value else { return }
        let uuid = peripheral.identifier
        let id = uuid.uuidString

        switch SensorUUID.shortForm(characteristic.uuid.uuidString) {
        case SensorUUID.runningMeasurement:
            guard let measurement = RSCMeasurement.parse(data) else { return }
            var normalizer = normalizers[uuid] ?? RunningCadenceNormalizer()
            let spm = normalizer.normalize(measurement)
            normalizers[uuid] = normalizer
            // nil = still working out if this pod counts one foot or two.
            guard let spm else { return }
            var body: [String: Any] = [
                "id": id,
                "spm": spm,
                "speedMps": measurement.speedMps,
                "walking": !measurement.isRunning,
            ]
            if let stride = measurement.strideLengthM { body["strideM"] = stride }
            onEvent?("onRunningCadence", body)

        case SensorUUID.cyclingMeasurement:
            guard let measurement = CSCMeasurement.parse(data), measurement.hasCrankData else { return }
            var calculator = crankCalculators[uuid] ?? CrankCadenceCalculator()
            let reading = calculator.ingest(measurement, at: ProcessInfo.processInfo.systemUptime)
            crankCalculators[uuid] = calculator
            updateCoastingTimer()
            if let reading { emitCycling(uuid, reading) }

        case SensorUUID.heartRateMeasurement:
            guard let bpm = HeartRateMeasurement.parseBpm(data) else { return }
            onEvent?("onHeartRate", ["id": id, "bpm": bpm])

        case SensorUUID.batteryLevel:
            guard let percent = BatteryLevel.parsePercent(data) else { return }
            onEvent?("onBattery", ["id": id, "percent": percent])

        default:
            break // A characteristic we never asked for: ignore.
        }
    }
}
