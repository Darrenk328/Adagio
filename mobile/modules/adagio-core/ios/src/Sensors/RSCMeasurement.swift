import Foundation

/// One "Running Speed and Cadence" packet from a footpod
/// (Bluetooth characteristic 0x2A53).
///
/// Byte layout (little-endian):
///
///     byte 0      Flags
///                   bit 0  stride length is included
///                   bit 1  total distance is included
///                   bit 2  0 = walking, 1 = running
///     bytes 1-2   Speed, in 1/256 metres per second
///     byte 3      Cadence, in steps per minute (see RunningCadenceNormalizer:
///                 some pods count one foot only)
///     then, only if bit 0 is set:   2 bytes  stride length in centimetres
///     then, only if bit 1 is set:   4 bytes  total distance in 1/10 metre
public struct RSCMeasurement: Equatable {
    /// Speed in metres per second.
    public var speedMps: Double
    /// Cadence exactly as the pod sent it. May be one foot or both feet.
    public var rawCadence: Int
    /// Length of one stride in metres, if the pod sends it.
    public var strideLengthM: Double?
    /// Distance since the pod was reset, in metres, if the pod sends it.
    public var totalDistanceM: Double?
    /// What the pod thinks: true = running, false = walking.
    public var isRunning: Bool

    public init(speedMps: Double, rawCadence: Int, strideLengthM: Double? = nil,
                totalDistanceM: Double? = nil, isRunning: Bool) {
        self.speedMps = speedMps
        self.rawCadence = rawCadence
        self.strideLengthM = strideLengthM
        self.totalDistanceM = totalDistanceM
        self.isRunning = isRunning
    }

    /// Reads a packet. Returns nil when it is too short for what its own
    /// flags promise. Extra bytes at the end are ignored (newer pods may add
    /// fields we don't know about).
    public static func parse(_ bytes: [UInt8]) -> RSCMeasurement? {
        var reader = SensorByteReader(bytes)
        guard let flags = reader.uint8(),
              let speed = reader.uint16(),
              let cadence = reader.uint8()
        else { return nil }

        var stride: Double?
        if flags & 0x01 != 0 {
            guard let cm = reader.uint16() else { return nil }
            stride = Double(cm) / 100
        }
        var distance: Double?
        if flags & 0x02 != 0 {
            guard let tenths = reader.uint32() else { return nil }
            distance = Double(tenths) / 10
        }
        return RSCMeasurement(
            speedMps: Double(speed) / 256,
            rawCadence: Int(cadence),
            strideLengthM: stride,
            totalDistanceM: distance,
            isRunning: flags & 0x04 != 0
        )
    }

    public static func parse(_ data: Data) -> RSCMeasurement? { parse([UInt8](data)) }
}

/// Works out whether a footpod counts ONE foot or BOTH feet, and gives back
/// steps per minute for both feet either way.
///
/// The Bluetooth standard is vague about this, so brands differ: most send
/// about 180 for a normal run, but some send about 90 (one foot). Showing a
/// runner "88 spm" when they are really at 176 would wreck every cue.
///
/// The rule: a reading of 60-110 while the pod says "running" and the speed
/// is above 2 m/s is almost certainly one foot (nobody runs 3 m/s at 88 steps
/// a minute: each step would be over 2 metres long). A reading of 130 or more
/// is clearly both feet.
///
/// One odd reading must not flip the answer, so it takes a few in a row
/// (`samplesToDecide`, default 3) to decide or to change its mind. Until the
/// first decision, the suspicious low readings are held back (nil) rather
/// than shown wrong.
public struct RunningCadenceNormalizer {
    public enum Mode: String, Equatable {
        /// Not sure yet (just connected).
        case undecided
        /// The pod sends steps for both feet: use the number as it is.
        case bothFeet
        /// The pod sends one foot only: double it.
        case perFoot
    }

    public private(set) var mode: Mode = .undecided
    /// How many matching readings in a row it takes to decide.
    public let samplesToDecide: Int

    /// Raw cadence range that looks like "one foot" when running at speed.
    public static let perFootRange = 60...110
    /// Above this speed (m/s, about 8:20 per km) the pod is definitely running.
    public static let minRunningSpeedMps = 2.0
    /// A raw cadence this high can only be both feet.
    public static let clearlyBothFeet = 130

    private var perFootStreak = 0
    private var bothFeetStreak = 0

    public init(samplesToDecide: Int = 3) {
        self.samplesToDecide = max(1, samplesToDecide)
    }

    /// Feed every packet in order. Returns steps per minute (both feet), or
    /// nil while it is still working out what kind of pod this is.
    public mutating func normalize(_ m: RSCMeasurement) -> Int? {
        // Speed and cadence decide it. The "running" flag is optional in the
        // Bluetooth standard: a per-foot pod that never sets it would
        // otherwise read half the real cadence for ever.
        let looksPerFoot = m.speedMps > Self.minRunningSpeedMps
            && Self.perFootRange.contains(m.rawCadence)
        let looksBothFeet = m.rawCadence >= Self.clearlyBothFeet

        if looksPerFoot {
            perFootStreak += 1
            bothFeetStreak = 0
            if perFootStreak >= samplesToDecide { mode = .perFoot }
        } else if looksBothFeet {
            bothFeetStreak += 1
            perFootStreak = 0
            if bothFeetStreak >= samplesToDecide { mode = .bothFeet }
        }
        // Anything else (walking, standing, slow jog) proves nothing either
        // way, so the streaks and the mode stay as they are.

        switch mode {
        case .perFoot:
            return m.rawCadence * 2
        case .bothFeet:
            return m.rawCadence
        case .undecided:
            // Hold back readings that are probably half the real number.
            return looksPerFoot ? nil : m.rawCadence
        }
    }

    /// Forget everything (call when a different pod connects).
    public mutating func reset() {
        mode = .undecided
        perFootStreak = 0
        bothFeetStreak = 0
    }
}
