import Foundation

/// Heart Rate Measurement (Bluetooth characteristic 0x2A37).
///
///     byte 0      Flags.  bit 0:  0 = heart rate is one byte,  1 = two bytes
///     byte 1(-2)  Heart rate in beats per minute
///     (more optional fields can follow: energy, R-R intervals. Not used.)
public enum HeartRateMeasurement {
    /// Beats per minute, or nil for a cut-off packet or a silly value.
    /// 0 is allowed: straps send 0 when they lose skin contact.
    public static func parseBpm(_ bytes: [UInt8]) -> Int? {
        var reader = SensorByteReader(bytes)
        guard let flags = reader.uint8() else { return nil }
        let bpm: Int
        if flags & 0x01 != 0 {
            guard let value = reader.uint16() else { return nil }
            bpm = Int(value)
        } else {
            guard let value = reader.uint8() else { return nil }
            bpm = Int(value)
        }
        return bpm <= 300 ? bpm : nil
    }

    public static func parseBpm(_ data: Data) -> Int? { parseBpm([UInt8](data)) }
}

/// Battery Level (Bluetooth characteristic 0x2A19): one byte, 0-100 percent.
public enum BatteryLevel {
    /// Percent, or nil for an empty packet or a value over 100.
    public static func parsePercent(_ bytes: [UInt8]) -> Int? {
        guard let value = bytes.first, value <= 100 else { return nil }
        return Int(value)
    }

    public static func parsePercent(_ data: Data) -> Int? { parsePercent([UInt8](data)) }
}
