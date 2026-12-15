import Foundation

/// Tiny helpers for reading little-endian numbers out of a Bluetooth packet.
///
/// Bluetooth sends multi-byte numbers "little-endian": the smallest byte
/// first. So the two bytes `0x4D 0x03` mean 0x034D = 845.
///
/// Every read checks the length first and returns nil when the packet is too
/// short. A pod with a flat battery or a flaky radio can send a cut-off
/// packet, and that must never crash the app in the middle of a run.
struct SensorByteReader {
    private let bytes: [UInt8]
    private(set) var offset = 0

    init(_ bytes: [UInt8]) { self.bytes = bytes }

    mutating func uint8() -> UInt8? {
        guard offset + 1 <= bytes.count else { return nil }
        defer { offset += 1 }
        return bytes[offset]
    }

    mutating func uint16() -> UInt16? {
        guard offset + 2 <= bytes.count else { return nil }
        defer { offset += 2 }
        return UInt16(bytes[offset]) | (UInt16(bytes[offset + 1]) << 8)
    }

    mutating func uint32() -> UInt32? {
        guard offset + 4 <= bytes.count else { return nil }
        defer { offset += 4 }
        return UInt32(bytes[offset])
            | (UInt32(bytes[offset + 1]) << 8)
            | (UInt32(bytes[offset + 2]) << 16)
            | (UInt32(bytes[offset + 3]) << 24)
    }
}

/// The standard Bluetooth numbers ("UUIDs") for the sensors Adagio reads.
/// These are fixed by the Bluetooth standard, the same for every brand.
public enum SensorUUID {
    /// Running Speed and Cadence: footpods (Stryd, Polar Stride, Zwift RunPod).
    public static let runningService = "1814"
    public static let runningMeasurement = "2A53"
    /// Cycling Speed and Cadence: crank and wheel sensors.
    public static let cyclingService = "1816"
    public static let cyclingMeasurement = "2A5B"
    public static let heartRateService = "180D"
    public static let heartRateMeasurement = "2A37"
    public static let batteryService = "180F"
    public static let batteryLevel = "2A19"

    /// "run" | "bike" | "heartRate" -> the service to scan for. nil for anything else.
    public static func service(forKind kind: String) -> String? {
        switch kind {
        case "run": return runningService
        case "bike": return cyclingService
        case "heartRate": return heartRateService
        default: return nil
        }
    }

    /// The other way round: a service number -> "run" | "bike" | "heartRate".
    /// Accepts short ("1814") and long ("00001814-0000-1000-8000-00805F9B34FB") forms, any case.
    public static func kind(forService uuid: String) -> String? {
        switch shortForm(uuid) {
        case runningService: return "run"
        case cyclingService: return "bike"
        case heartRateService: return "heartRate"
        default: return nil
        }
    }

    /// "00002a53-0000-1000-8000-00805f9b34fb" -> "2A53". Other strings come back upper-cased.
    public static func shortForm(_ uuid: String) -> String {
        let upper = uuid.uppercased()
        let suffix = "-0000-1000-8000-00805F9B34FB"
        if upper.count == 36, upper.hasPrefix("0000"), upper.hasSuffix(suffix) {
            return String(upper.dropFirst(4).prefix(4))
        }
        return upper
    }
}
