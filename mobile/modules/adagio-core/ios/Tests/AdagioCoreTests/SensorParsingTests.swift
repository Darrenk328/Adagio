import XCTest
@testable import AdagioCore

/// Every packet here is written out by hand, byte by byte, the way a real
/// sensor would send it. Numbers are little-endian (small byte first).
final class SensorParsingTests: XCTestCase {
    // MARK: Running Speed and Cadence (0x2A53)

    func testRSCMinimalRunningPacket() {
        let packet: [UInt8] = [
            0x04,       // flags: running, no stride length, no distance
            0x4D, 0x03, // speed 0x034D = 845 -> 845/256 = 3.30 m/s
            0xB0,       // cadence 176
        ]
        let m = RSCMeasurement.parse(packet)
        XCTAssertEqual(m?.speedMps ?? 0, 3.30, accuracy: 0.005)
        XCTAssertEqual(m?.rawCadence, 176)
        XCTAssertEqual(m?.isRunning, true)
        XCTAssertNil(m?.strideLengthM)
        XCTAssertNil(m?.totalDistanceM)
    }

    func testRSCWithStrideLength() {
        let packet: [UInt8] = [
            0x05,       // flags: running + stride length
            0x00, 0x03, // speed 0x0300 = 768 -> 3.0 m/s exactly
            0xB4,       // cadence 180
            0x64, 0x00, // stride 0x0064 = 100 cm -> 1.00 m
        ]
        let m = RSCMeasurement.parse(packet)
        XCTAssertEqual(m, RSCMeasurement(speedMps: 3.0, rawCadence: 180, strideLengthM: 1.0, isRunning: true))
    }

    func testRSCWithTotalDistanceOnly() {
        let packet: [UInt8] = [
            0x06,                   // flags: running + total distance
            0x00, 0x03,             // 3.0 m/s
            0xB4,                   // 180
            0x39, 0x30, 0x00, 0x00, // distance 0x00003039 = 12345 -> 1234.5 m
        ]
        let m = RSCMeasurement.parse(packet)
        XCTAssertNil(m?.strideLengthM)
        XCTAssertEqual(m?.totalDistanceM ?? 0, 1234.5, accuracy: 1e-9)
        XCTAssertEqual(m?.isRunning, true)
    }

    func testRSCWithEverything() {
        let packet: [UInt8] = [
            0x07,                   // flags: running + stride + distance
            0x80, 0x03,             // speed 0x0380 = 896 -> 3.5 m/s
            0xAC,                   // cadence 172
            0x7A, 0x00,             // stride 122 cm -> 1.22 m
            0xA0, 0x86, 0x01, 0x00, // distance 0x000186A0 = 100000 -> 10 km
        ]
        let m = RSCMeasurement.parse(packet)
        XCTAssertEqual(m, RSCMeasurement(speedMps: 3.5, rawCadence: 172, strideLengthM: 1.22,
                                         totalDistanceM: 10_000, isRunning: true))
    }

    func testRSCWalkingSample() {
        let packet: [UInt8] = [
            0x01,       // flags: WALKING (bit 2 clear) + stride length
            0x66, 0x01, // speed 0x0166 = 358 -> 1.40 m/s (a brisk walk)
            0x70,       // cadence 112
            0x4B, 0x00, // stride 75 cm
        ]
        let m = RSCMeasurement.parse(packet)
        XCTAssertEqual(m?.isRunning, false)
        XCTAssertEqual(m?.speedMps ?? 0, 1.40, accuracy: 0.005)
        XCTAssertEqual(m?.rawCadence, 112)
        XCTAssertEqual(m?.strideLengthM ?? 0, 0.75, accuracy: 1e-9)

        // A walking sample goes straight through the normalizer untouched.
        var normalizer = RunningCadenceNormalizer()
        XCTAssertEqual(normalizer.normalize(m!), 112)
        XCTAssertEqual(normalizer.mode, .undecided)
    }

    func testRSCAllFlagCombinationsParseWithExactLength() {
        // Flags 0...7 cover every mix of stride / distance / running.
        for flags in UInt8(0)...7 {
            var packet: [UInt8] = [flags, 0x00, 0x02, 0xA0] // 2.0 m/s, cadence 160
            if flags & 0x01 != 0 { packet += [0x5A, 0x00] }             // 90 cm
            if flags & 0x02 != 0 { packet += [0x0A, 0x00, 0x00, 0x00] } // 1.0 m
            let m = RSCMeasurement.parse(packet)
            XCTAssertNotNil(m, "flags \(flags)")
            XCTAssertEqual(m?.strideLengthM != nil, flags & 0x01 != 0, "flags \(flags)")
            XCTAssertEqual(m?.totalDistanceM != nil, flags & 0x02 != 0, "flags \(flags)")
            XCTAssertEqual(m?.isRunning, flags & 0x04 != 0, "flags \(flags)")
            // One byte short must fail, never crash.
            XCTAssertNil(RSCMeasurement.parse(Array(packet.dropLast())), "flags \(flags) truncated")
        }
    }

    func testRSCTruncatedAndEmptyPackets() {
        XCTAssertNil(RSCMeasurement.parse([UInt8]()))
        XCTAssertNil(RSCMeasurement.parse(Data()))
        XCTAssertNil(RSCMeasurement.parse([0x04]))
        XCTAssertNil(RSCMeasurement.parse([0x04, 0x4D]))
        XCTAssertNil(RSCMeasurement.parse([0x04, 0x4D, 0x03]))
        // Flags promise a stride length but only one of its two bytes came.
        XCTAssertNil(RSCMeasurement.parse([0x05, 0x00, 0x03, 0xB4, 0x64]))
        // Flags promise distance but it is cut short.
        XCTAssertNil(RSCMeasurement.parse([0x07, 0x00, 0x03, 0xB4, 0x64, 0x00, 0x01, 0x02, 0x03]))
    }

    func testRSCIgnoresExtraBytesAndReadsData() {
        // Unknown extra bytes on the end are fine; unknown flag bits too.
        let m = RSCMeasurement.parse(Data([0xF4, 0x00, 0x03, 0xB4, 0xFF, 0xFF, 0xFF]))
        XCTAssertEqual(m, RSCMeasurement(speedMps: 3.0, rawCadence: 180, isRunning: true))
    }

    func testRSCParsesADataSliceThatDoesNotStartAtIndexZero() {
        // Data slices keep their parent's indexes: a classic crash.
        let whole = Data([0xEE, 0xEE, 0x04, 0x00, 0x03, 0xB4])
        XCTAssertEqual(RSCMeasurement.parse(whole.suffix(4))?.rawCadence, 180)
    }

    // MARK: Per-foot or both feet

    private func running(_ cadence: Int, speed: Double = 3.3) -> RSCMeasurement {
        RSCMeasurement(speedMps: speed, rawCadence: cadence, isRunning: true)
    }

    func testPerFootDeviceIsDoubled() {
        // The real packet first: 88 at 3.3 m/s with the running flag.
        let packet: [UInt8] = [
            0x04,       // running
            0x4D, 0x03, // 3.30 m/s
            0x58,       // cadence 88 (one foot!)
        ]
        let m = RSCMeasurement.parse(packet)!
        var normalizer = RunningCadenceNormalizer()
        // The first two are held back: not sure yet, and 88 would be wrong.
        XCTAssertNil(normalizer.normalize(m))
        XCTAssertNil(normalizer.normalize(m))
        // Third in a row: decided.
        XCTAssertEqual(normalizer.normalize(m), 176)
        XCTAssertEqual(normalizer.mode, .perFoot)
        XCTAssertEqual(normalizer.normalize(running(90)), 180)
    }

    func testPerFootDeviceStaysDoubledWhenTheRunnerWalks() {
        var normalizer = RunningCadenceNormalizer()
        for _ in 0..<3 { _ = normalizer.normalize(running(88)) }
        // Walking break: the pod now says 55 (one foot), walking flag.
        let walk = RSCMeasurement(speedMps: 1.4, rawCadence: 55, isRunning: false)
        XCTAssertEqual(normalizer.normalize(walk), 110)
        XCTAssertEqual(normalizer.mode, .perFoot)
    }

    func testNormalDeviceIsLeftAlone() {
        var normalizer = RunningCadenceNormalizer()
        XCTAssertEqual(normalizer.normalize(running(176)), 176)
        XCTAssertEqual(normalizer.normalize(running(178)), 178)
        XCTAssertEqual(normalizer.normalize(running(180)), 180)
        XCTAssertEqual(normalizer.mode, .bothFeet)
    }

    func testOneOddSampleDoesNotFlipANormalDevice() {
        var normalizer = RunningCadenceNormalizer()
        for _ in 0..<3 { _ = normalizer.normalize(running(176)) }
        // A single glitch reading of 90 is passed through, not doubled...
        XCTAssertEqual(normalizer.normalize(running(90)), 90)
        XCTAssertEqual(normalizer.normalize(running(176)), 176)
        // ...and two more later still don't add up to three in a row.
        XCTAssertEqual(normalizer.normalize(running(90)), 90)
        XCTAssertEqual(normalizer.normalize(running(90)), 90)
        XCTAssertEqual(normalizer.mode, .bothFeet)
    }

    func testSlowOrWalkingLowCadenceIsNotTreatedAsPerFoot() {
        var normalizer = RunningCadenceNormalizer()
        // 100 spm at 1.5 m/s with the running flag: a shuffle, not per-foot.
        for _ in 0..<5 {
            XCTAssertEqual(normalizer.normalize(running(100, speed: 1.5)), 100)
        }
        XCTAssertEqual(normalizer.mode, .undecided)
    }

    func testPerFootPodThatNeverSetsTheRunningFlagIsStillDoubled() {
        // The "running" flag is optional in the standard. 85 at 3 m/s can only
        // be one foot, whatever the flag says.
        var normalizer = RunningCadenceNormalizer()
        let noFlag = RSCMeasurement(speedMps: 3.0, rawCadence: 85, isRunning: false)
        XCTAssertNil(normalizer.normalize(noFlag))
        XCTAssertNil(normalizer.normalize(noFlag))
        XCTAssertEqual(normalizer.normalize(noFlag), 170)
        XCTAssertEqual(normalizer.mode, .perFoot)
    }

    func testResetForgetsTheDecision() {
        var normalizer = RunningCadenceNormalizer()
        for _ in 0..<3 { _ = normalizer.normalize(running(88)) }
        normalizer.reset()
        XCTAssertEqual(normalizer.mode, .undecided)
        XCTAssertEqual(normalizer.normalize(running(176)), 176)
    }

    // MARK: Cycling Speed and Cadence (0x2A5B)

    func testCSCCrankOnly() {
        let packet: [UInt8] = [
            0x02,       // flags: crank data only
            0x10, 0x00, // crank turns 0x0010 = 16
            0x00, 0x04, // last crank time 0x0400 = 1024 -> 1.000 s
        ]
        XCTAssertEqual(CSCMeasurement.parse(packet),
                       CSCMeasurement(crankRevolutions: 16, lastCrankEventTime: 1024))
    }

    func testCSCWheelOnly() {
        let packet: [UInt8] = [
            0x01,                   // flags: wheel data only
            0x40, 0xE2, 0x01, 0x00, // wheel turns 0x0001E240 = 123456
            0x00, 0x08,             // last wheel time 0x0800 = 2048 -> 2.000 s
        ]
        let m = CSCMeasurement.parse(packet)
        XCTAssertEqual(m, CSCMeasurement(wheelRevolutions: 123_456, lastWheelEventTime: 2048))
        XCTAssertEqual(m?.hasCrankData, false)
    }

    func testCSCWheelAndCrank() {
        let packet: [UInt8] = [
            0x03,                   // flags: wheel + crank
            0xE8, 0x03, 0x00, 0x00, // wheel turns 1000
            0x34, 0x12,             // last wheel time 0x1234 = 4660
            0x2C, 0x01,             // crank turns 0x012C = 300
            0x78, 0x56,             // last crank time 0x5678 = 22136
        ]
        let m = CSCMeasurement.parse(packet)
        XCTAssertEqual(m, CSCMeasurement(wheelRevolutions: 1000, lastWheelEventTime: 4660,
                                         crankRevolutions: 300, lastCrankEventTime: 22136))
        XCTAssertEqual(m?.hasCrankData, true)
    }

    func testCSCNoDataFlagsIsEmptyButValid() {
        XCTAssertEqual(CSCMeasurement.parse([0x00]), CSCMeasurement())
    }

    func testCSCTruncatedAndEmptyPackets() {
        XCTAssertNil(CSCMeasurement.parse([UInt8]()))
        XCTAssertNil(CSCMeasurement.parse(Data()))
        XCTAssertNil(CSCMeasurement.parse([0x02]))
        XCTAssertNil(CSCMeasurement.parse([0x02, 0x10, 0x00, 0x00]))             // crank time cut
        XCTAssertNil(CSCMeasurement.parse([0x01, 0x40, 0xE2, 0x01, 0x00, 0x00])) // wheel time cut
        // Wheel is complete but the crank half is missing.
        XCTAssertNil(CSCMeasurement.parse([0x03, 0xE8, 0x03, 0x00, 0x00, 0x34, 0x12, 0x2C]))
    }

    // MARK: Crank RPM

    /// Builds a real crank packet and feeds it in, so the parser is in the loop.
    private func feed(_ calc: inout CrankCadenceCalculator, revs: UInt16, ticks: UInt16,
                      at host: Double) -> CrankCadenceCalculator.Reading? {
        let packet: [UInt8] = [0x02, UInt8(revs & 0xFF), UInt8(revs >> 8), UInt8(ticks & 0xFF), UInt8(ticks >> 8)]
        return calc.ingest(CSCMeasurement.parse(packet)!, at: host)
    }

    func testSteadyNinetyRpm() {
        var calc = CrankCadenceCalculator()
        // First packet: nothing to compare with yet.
        XCTAssertNil(feed(&calc, revs: 100, ticks: 1000, at: 10.0))
        // 3 turns in 2048 ticks (2.000 s) -> 90 RPM.
        let r = feed(&calc, revs: 103, ticks: 3048, at: 12.0)
        XCTAssertEqual(r?.rpm ?? 0, 90, accuracy: 1e-9)
        XCTAssertEqual(r?.coasting, false)
    }

    func testEventTimeRollover() {
        var calc = CrankCadenceCalculator()
        // The 16-bit clock is 512 ticks from wrapping...
        XCTAssertNil(feed(&calc, revs: 10, ticks: 65024, at: 0))
        // ...and 1024 ticks (1 s) later it reads 512. 1.5 turns/s is not
        // possible in whole turns, so use 2 turns in 1 s = 120 RPM.
        let r = feed(&calc, revs: 12, ticks: 512, at: 1.0)
        XCTAssertEqual(r?.rpm ?? 0, 120, accuracy: 1e-9)
    }

    func testRevolutionCounterRollover() {
        var calc = CrankCadenceCalculator()
        XCTAssertNil(feed(&calc, revs: 65535, ticks: 2000, at: 0))
        // 65535 -> 1 is 2 new turns, in 1536 ticks (1.5 s) -> 80 RPM.
        let r = feed(&calc, revs: 1, ticks: 3536, at: 1.5)
        XCTAssertEqual(r?.rpm ?? 0, 80, accuracy: 1e-9)
    }

    func testBothCountersRollOverTogether() {
        var calc = CrankCadenceCalculator()
        XCTAssertNil(feed(&calc, revs: 65534, ticks: 65000, at: 0))
        // +3 turns, +2048 ticks (65000 + 2048 - 65536 = 1512) -> 90 RPM.
        let r = feed(&calc, revs: 1, ticks: 1512, at: 2.0)
        XCTAssertEqual(r?.rpm ?? 0, 90, accuracy: 1e-9)
    }

    func testRepeatPacketKeepsLastValueThenCoastsToZero() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 1000, at: 10.0)
        _ = feed(&calc, revs: 103, ticks: 3048, at: 12.0) // 90 RPM
        // Same packet again 1 s and 2.9 s later: still 90, not coasting.
        XCTAssertEqual(feed(&calc, revs: 103, ticks: 3048, at: 13.0),
                       .init(rpm: 90, coasting: false))
        XCTAssertEqual(feed(&calc, revs: 103, ticks: 3048, at: 14.9),
                       .init(rpm: 90, coasting: false))
        // More than 3 s with no new turn: coasting.
        XCTAssertEqual(feed(&calc, revs: 103, ticks: 3048, at: 15.1),
                       .init(rpm: 0, coasting: true))
        // Also without any packet at all (timer path).
        XCTAssertEqual(calc.current(at: 20), .init(rpm: 0, coasting: true))
    }

    func testPedallingAgainAfterCoasting() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1) // 120 RPM
        XCTAssertEqual(feed(&calc, revs: 102, ticks: 1024, at: 6), .init(rpm: 0, coasting: true))
        // Two quick turns: back to a normal number on the second new packet.
        _ = feed(&calc, revs: 103, ticks: 7168, at: 7)
        let r = feed(&calc, revs: 105, ticks: 8192, at: 8) // 2 turns in 1 s
        XCTAssertEqual(r, .init(rpm: 120, coasting: false))
    }

    func testImpossibleJumpIsRejected() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1) // 120 RPM
        // 10 turns in 1 s = 600 RPM: garbage. Keep showing 120.
        XCTAssertEqual(feed(&calc, revs: 112, ticks: 2048, at: 2), .init(rpm: 120, coasting: false))
        // The next good packet works from the new starting point.
        XCTAssertEqual(feed(&calc, revs: 114, ticks: 3072, at: 3), .init(rpm: 120, coasting: false))
    }

    func testOutOfOrderPacketDoesNotProduceGarbageOrJam() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1) // 120
        _ = feed(&calc, revs: 104, ticks: 2048, at: 2) // 120
        // An old packet turns up late: counter goes "backwards".
        XCTAssertEqual(feed(&calc, revs: 102, ticks: 1024, at: 2.1), .init(rpm: 120, coasting: false))
        // Then normal service: 4 turns in 2 s since that old packet = 120.
        XCTAssertEqual(feed(&calc, revs: 106, ticks: 3072, at: 3), .init(rpm: 120, coasting: false))
    }

    func testSensorRestartRecovers() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 5000, ticks: 30000, at: 0)
        _ = feed(&calc, revs: 5002, ticks: 31024, at: 1) // 120
        // Sensor restarts: counters jump back to near zero.
        XCTAssertEqual(feed(&calc, revs: 1, ticks: 100, at: 2)?.rpm, 120) // rejected, old value kept
        let r = feed(&calc, revs: 3, ticks: 1380, at: 3.2) // 2 turns in 1280 ticks (1.25 s) = 96
        XCTAssertEqual(r?.rpm ?? 0, 96, accuracy: 1e-9)
    }

    func testNewTurnsWithNoTimePassedAreIgnored() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1)
        // Would be a divide by zero.
        XCTAssertEqual(feed(&calc, revs: 104, ticks: 1024, at: 2), .init(rpm: 120, coasting: false))
    }

    func testLongSilenceStartsAgainInsteadOfTrustingAWrappedClock() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1)
        // 70 s later (out of range and back). The 64 s clock wrapped, so the
        // tick difference (1 s) is a lie; 60 turns in "1 s" must not show.
        XCTAssertEqual(feed(&calc, revs: 162, ticks: 2048, at: 71), .init(rpm: 0, coasting: true))
        XCTAssertEqual(feed(&calc, revs: 164, ticks: 3072, at: 72), .init(rpm: 120, coasting: false))
    }

    func testWheelOnlyPacketsNeverGiveCadence() {
        var calc = CrankCadenceCalculator()
        let wheel = CSCMeasurement(wheelRevolutions: 10, lastWheelEventTime: 100)
        XCTAssertNil(calc.ingest(wheel, at: 0))
        XCTAssertNil(calc.ingest(wheel, at: 1))
        XCTAssertNil(calc.current(at: 2))
    }

    func testResetForgetsTheLastPacket() {
        var calc = CrankCadenceCalculator()
        _ = feed(&calc, revs: 100, ticks: 0, at: 0)
        _ = feed(&calc, revs: 102, ticks: 1024, at: 1)
        calc.reset()
        XCTAssertNil(calc.current(at: 1))
        XCTAssertNil(feed(&calc, revs: 9, ticks: 9, at: 2))
    }

    // MARK: Heart rate (0x2A37) and battery (0x2A19)

    func testHeartRateOneByte() {
        let packet: [UInt8] = [
            0x00, // flags: heart rate is one byte
            0x96, // 150 bpm
        ]
        XCTAssertEqual(HeartRateMeasurement.parseBpm(packet), 150)
    }

    func testHeartRateTwoBytes() {
        let packet: [UInt8] = [
            0x01,       // flags: heart rate is two bytes
            0xAF, 0x00, // 0x00AF = 175 bpm
        ]
        XCTAssertEqual(HeartRateMeasurement.parseBpm(packet), 175)
    }

    func testHeartRateWithExtraFieldsAfterIt() {
        let packet: [UInt8] = [
            0x16,       // flags: one byte bpm + contact bits + R-R intervals
            0x8C,       // 140 bpm
            0xA4, 0x01, // an R-R interval (ignored)
        ]
        XCTAssertEqual(HeartRateMeasurement.parseBpm(Data(packet)), 140)
    }

    func testHeartRateTruncatedEmptyAndSilly() {
        XCTAssertNil(HeartRateMeasurement.parseBpm([UInt8]()))
        XCTAssertNil(HeartRateMeasurement.parseBpm([0x00]))
        XCTAssertNil(HeartRateMeasurement.parseBpm([0x01, 0xAF]))
        XCTAssertNil(HeartRateMeasurement.parseBpm([0x01, 0xFF, 0xFF])) // 65535 bpm
        XCTAssertEqual(HeartRateMeasurement.parseBpm([0x00, 0x00]), 0)  // strap lost contact
    }

    func testBattery() {
        XCTAssertEqual(BatteryLevel.parsePercent([0x57]), 87)
        XCTAssertEqual(BatteryLevel.parsePercent(Data([0x64])), 100)
        XCTAssertEqual(BatteryLevel.parsePercent([0x00]), 0)
        XCTAssertNil(BatteryLevel.parsePercent([0x65])) // 101 %
        XCTAssertNil(BatteryLevel.parsePercent([UInt8]()))
    }

    // MARK: UUID helpers

    func testKindAndServiceMapping() {
        XCTAssertEqual(SensorUUID.service(forKind: "run"), "1814")
        XCTAssertEqual(SensorUUID.service(forKind: "bike"), "1816")
        XCTAssertEqual(SensorUUID.service(forKind: "heartRate"), "180D")
        XCTAssertNil(SensorUUID.service(forKind: "toaster"))
        XCTAssertEqual(SensorUUID.kind(forService: "1814"), "run")
        XCTAssertEqual(SensorUUID.kind(forService: "00001816-0000-1000-8000-00805f9b34fb"), "bike")
        XCTAssertEqual(SensorUUID.kind(forService: "180d"), "heartRate")
        XCTAssertNil(SensorUUID.kind(forService: "180F"))
        XCTAssertEqual(SensorUUID.shortForm("00002a53-0000-1000-8000-00805f9b34fb"), "2A53")
    }
}
