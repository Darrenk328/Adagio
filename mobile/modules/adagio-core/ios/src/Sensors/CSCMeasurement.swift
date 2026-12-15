import Foundation

/// One "Cycling Speed and Cadence" packet (Bluetooth characteristic 0x2A5B).
///
/// Byte layout (little-endian):
///
///     byte 0      Flags
///                   bit 0  wheel data is included
///                   bit 1  crank data is included
///     only if bit 0 is set:
///       4 bytes   total wheel turns since the sensor woke up
///       2 bytes   time of the last wheel turn, in 1/1024 second
///     only if bit 1 is set:
///       2 bytes   total crank turns since the sensor woke up
///       2 bytes   time of the last crank turn, in 1/1024 second
///
/// The sensor does not send RPM. It sends "how many turns so far" and "when
/// the last one happened", and `CrankCadenceCalculator` works out RPM from
/// two packets.
public struct CSCMeasurement: Equatable {
    public var wheelRevolutions: UInt32?
    /// In 1/1024 s. Wraps back to 0 every 64 seconds.
    public var lastWheelEventTime: UInt16?
    /// Wraps back to 0 after 65,535 turns.
    public var crankRevolutions: UInt16?
    /// In 1/1024 s. Wraps back to 0 every 64 seconds.
    public var lastCrankEventTime: UInt16?

    public init(wheelRevolutions: UInt32? = nil, lastWheelEventTime: UInt16? = nil,
                crankRevolutions: UInt16? = nil, lastCrankEventTime: UInt16? = nil) {
        self.wheelRevolutions = wheelRevolutions
        self.lastWheelEventTime = lastWheelEventTime
        self.crankRevolutions = crankRevolutions
        self.lastCrankEventTime = lastCrankEventTime
    }

    public var hasCrankData: Bool { crankRevolutions != nil && lastCrankEventTime != nil }

    /// Reads a packet. Returns nil when it is too short for what its own
    /// flags promise. A packet with neither flag set is valid but empty.
    public static func parse(_ bytes: [UInt8]) -> CSCMeasurement? {
        var reader = SensorByteReader(bytes)
        guard let flags = reader.uint8() else { return nil }
        var result = CSCMeasurement()
        if flags & 0x01 != 0 {
            guard let revs = reader.uint32(), let time = reader.uint16() else { return nil }
            result.wheelRevolutions = revs
            result.lastWheelEventTime = time
        }
        if flags & 0x02 != 0 {
            guard let revs = reader.uint16(), let time = reader.uint16() else { return nil }
            result.crankRevolutions = revs
            result.lastCrankEventTime = time
        }
        return result
    }

    public static func parse(_ data: Data) -> CSCMeasurement? { parse([UInt8](data)) }
}

/// Turns a stream of crank packets into pedalling cadence (RPM).
///
/// RPM = (new turns) / (time between the two "last turn" stamps) x 60.
///
/// Things it has to cope with:
/// - Both counters are 16-bit and wrap round to 0 (the clock every 64 s).
///   Subtracting with wrap-around (`&-`) gives the right answer across a wrap.
/// - Sensors send a packet about once a second even when nothing happened.
///   A repeat packet (same turn count) keeps the last RPM...
/// - ...but after `coastingTimeout` seconds with no new turn, the rider has
///   stopped pedalling (coasting), so RPM drops to 0.
/// - Radio glitches, old packets arriving late, or the sensor restarting give
///   crazy jumps. Anything over `maxPlausibleRpm` is thrown away, and the
///   bad packet becomes the new starting point so one glitch can't jam it.
///
/// Limit to know about: below 60 / coastingTimeout = 20 RPM, turns are more
/// than 3 s apart, so it shows 0 between turns. Nobody pedals that slowly on
/// purpose.
public struct CrankCadenceCalculator {
    public struct Reading: Equatable {
        public var rpm: Double
        /// True when RPM is 0 because no crank turn has arrived lately.
        public var coasting: Bool

        public init(rpm: Double, coasting: Bool) {
            self.rpm = rpm
            self.coasting = coasting
        }
    }

    /// Seconds without a new crank turn before we say "coasting".
    public let coastingTimeout: Double
    /// Faster than this is not a human (track sprinters peak near 250).
    public let maxPlausibleRpm: Double
    /// After a silence this long the 64-second sensor clock may have wrapped
    /// more than once, so the maths can't be trusted: start again.
    public let maxGapSeconds: Double

    private var lastRevolutions: UInt16?
    private var lastEventTime: UInt16 = 0
    /// Host time (seconds, any steady clock) when the last packet with a NEW turn arrived.
    private var lastNewEventArrival: Double = 0
    private var lastRpm: Double?

    public init(coastingTimeout: Double = 3.0, maxPlausibleRpm: Double = 250, maxGapSeconds: Double = 30) {
        self.coastingTimeout = coastingTimeout
        self.maxPlausibleRpm = maxPlausibleRpm
        self.maxGapSeconds = maxGapSeconds
    }

    /// Feed every packet in order, with the time it arrived (seconds on any
    /// steady clock, e.g. `ProcessInfo.processInfo.systemUptime`).
    /// Returns nil until there are two packets to compare.
    public mutating func ingest(_ m: CSCMeasurement, at hostTime: Double) -> Reading? {
        guard let revs = m.crankRevolutions, let eventTime = m.lastCrankEventTime else {
            // Wheel-only packet: nothing new about the cranks.
            return current(at: hostTime)
        }
        guard let previousRevs = lastRevolutions else {
            rebase(revs, eventTime, hostTime)
            return nil
        }
        if hostTime - lastNewEventArrival > maxGapSeconds {
            // Too long since the last turn to do the subtraction safely.
            rebase(revs, eventTime, hostTime)
            lastRpm = 0
            return Reading(rpm: 0, coasting: true)
        }

        let deltaRevs = revs &- previousRevs          // wrap-safe
        let deltaTicks = eventTime &- lastEventTime   // wrap-safe

        if deltaRevs == 0 {
            // No new turn. (Some sensors still move the time stamp; ignore that.)
            return current(at: hostTime)
        }
        if deltaTicks == 0 {
            // New turns but no time passed: impossible. Start again from here.
            rebase(revs, eventTime, hostTime)
            return current(at: hostTime)
        }

        let rpm = Double(deltaRevs) / (Double(deltaTicks) / 1024) * 60
        rebase(revs, eventTime, hostTime)
        if rpm > maxPlausibleRpm {
            // Garbage, a late packet, or the sensor restarted. Don't show it.
            return current(at: hostTime)
        }
        lastRpm = rpm
        return Reading(rpm: rpm, coasting: false)
    }

    /// The reading right now, without a new packet. Call it from a timer so
    /// the display drops to 0 even if the sensor goes silent.
    public func current(at hostTime: Double) -> Reading? {
        guard let lastRpm else { return nil }
        if hostTime - lastNewEventArrival > coastingTimeout {
            return Reading(rpm: 0, coasting: true)
        }
        return Reading(rpm: lastRpm, coasting: lastRpm == 0)
    }

    /// Forget everything (call when the sensor disconnects).
    public mutating func reset() {
        lastRevolutions = nil
        lastRpm = nil
    }

    private mutating func rebase(_ revs: UInt16, _ eventTime: UInt16, _ hostTime: Double) {
        lastRevolutions = revs
        lastEventTime = eventTime
        lastNewEventArrival = hostTime
    }
}
