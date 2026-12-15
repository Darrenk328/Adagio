import XCTest
@testable import AdagioCore

/// Convergence and stability targets for the PLL controller, checked in the
/// simulator over 12 seeds per scenario. The numbers in the assertions are
/// what the controller really achieves (with a little headroom), not wishes:
/// see docs/overnight/notes/footfall-sync.md for the full table.
final class PLLFootfallControllerTests: XCTestCase {
    private let seeds = FootfallScenarios.seeds

    private func runs(_ scenario: FootfallScenario) -> [FootfallSimulation] {
        seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: PLLFootfallController(mode: scenario.mode)) }
    }

    private func median(_ values: [Double]) -> Double { FootfallReport.median(values) }

    /// Checks one scenario against its targets and prints what it measured on failure.
    private func check(_ scenario: FootfallScenario, medianLock: Double, worstLock: Double,
                       medianRMS: Double, worstRMS: Double, file: StaticString = #filePath, line: UInt = #line) {
        let all = runs(scenario)
        let locks = all.compactMap(\.timeToLock)
        XCTAssertEqual(locks.count, all.count, "every seed must lock: \(scenario.name)", file: file, line: line)
        guard locks.count == all.count else { return }
        let rms = all.compactMap(\.steadyRMS)
        XCTAssertLessThan(median(locks), medianLock, "median time to lock, \(scenario.name)", file: file, line: line)
        XCTAssertLessThan(locks.max() ?? 99, worstLock, "worst time to lock, \(scenario.name)", file: file, line: line)
        XCTAssertLessThan(median(rms), medianRMS, "median RMS, \(scenario.name)", file: file, line: line)
        XCTAssertLessThan(rms.max() ?? 99, worstRMS, "worst RMS, \(scenario.name)", file: file, line: line)
        for run in all { assertInsideLimits(run, scenario.name, file: file, line: line) }
    }

    /// The hard rules: rate inside ±3%, never faster than the slew limit, never a jump.
    private func assertInsideLimits(_ run: FootfallSimulation, _ name: String,
                                    file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertGreaterThanOrEqual(run.minRate, 0.97, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxRate, 1.03, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxSlew, 0.03 + 1e-9, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxRateChangeInOneSecond, 0.03 + 1e-9, name, file: file, line: line)
        XCTAssertEqual(run.jumpCount, 0, name, file: file, line: line)
    }

    // MARK: Convergence

    func testLocksWithinSecondsAtLowAndTypicalJitter() {
        for mode in [SyncOutputMode.music, .grid] {
            let all = FootfallScenarios.standard(mode: mode)
            // A: 10 ms jitter. B: 25 ms, tempo 2% out, 5% missed and doubled strikes.
            check(all[0], medianLock: 6, worstLock: 10, medianRMS: 0.014, worstRMS: 0.018)
            check(all[1], medianLock: 7, worstLock: 13, medianRMS: 0.017, worstRMS: 0.021)
        }
    }

    func testRoughSensorStillLocksButSlower() {
        // C: 40 ms jitter AND the tempo 2.5% out, which leaves only 0.5% of
        // speed room on one side. It does lock, and holds under 30 ms RMS,
        // but catching the beat can take up to half a minute.
        let scenario = FootfallScenarios.standard(mode: .music)[2]
        check(scenario, medianLock: 18, worstLock: 32, medianRMS: 0.021, worstRMS: 0.025)
    }

    func testJitterLevelsWithMatchedTempo() {
        // The realistic music case: the app has already matched the song to
        // the cadence, so the controller has its full ±3% to work with.
        // Honest numbers: about 12, 14 and 18 ms RMS at 10, 25 and 40 ms of
        // sensor jitter. The floor is set by the runner's own step-to-step
        // unevenness (4 ms per step here), not only by the sensor.
        for (jitter, rmsLimit) in [(0.010, 0.016), (0.025, 0.020), (0.040, 0.026)] {
            let scenario = FootfallScenario(name: "matched tempo, \(Int(jitter * 1000)) ms jitter", jitter: jitter,
                                            missRate: 0.05, doubleRate: 0.05)
            check(scenario, medianLock: 9, worstLock: 14, medianRMS: rmsLimit - 0.003, worstRMS: rmsLimit)
        }
    }

    func testStartingInPhaseStaysInPhaseAndBarelyTouchesTheRate() {
        var scenario = FootfallScenario(name: "in phase from the start", jitter: 0.025, startPhase: 0)
        scenario.duration = 40
        for run in runs(scenario) {
            // In phase from the very first step, and it stays there...
            XCTAssertLessThan(run.timeToLock ?? 99, 1.0)
            XCTAssertLessThan(run.rms(from: 0) ?? 1, 0.024)
            // ...using little of the rate range on average (it may touch the
            // limit for a moment when the runner's own rhythm wanders).
            let average = run.commands.map { abs($0.command.rate - 1) }.reduce(0, +) / Double(run.commands.count)
            XCTAssertLessThan(average, 0.01)
        }
    }

    func testSlowDriftAndBeatEveryOtherStep() {
        let all = FootfallScenarios.standard(mode: .music)
        check(all[3], medianLock: 8, worstLock: 13, medianRMS: 0.018, worstRMS: 0.021)
        check(all[5], medianLock: 8, worstLock: 13, medianRMS: 0.018, worstRMS: 0.022)
        // The controller must report the mapping it found.
        let run = FootfallSimulator.run(all[5], seed: 1, controller: PLLFootfallController())
        XCTAssertEqual(run.commands.last?.command.stepsPerBeat, 2)
    }

    func testSuddenCadenceChangeRelocks() {
        // 168 -> 176 spm at 30 s is a 4.7% swing in the rate needed: the lock
        // is lost for a while (the rate may only move 3% per second, and the
        // cadence estimate needs a few seconds), then found again.
        let scenario = FootfallScenarios.standard(mode: .music)[4]
        var relocks: [Double] = []
        for run in runs(scenario) {
            XCTAssertLessThan(run.rms(from: 15, to: 29.5) ?? 1, 0.020, "before the change")
            guard let again = run.firstSustainedLock(from: 30.5) else { XCTFail("never relocked"); continue }
            relocks.append(again - 30)
            XCTAssertLessThan(run.rms(from: again) ?? 1, 0.020, "after relocking")
            assertInsideLimits(run, scenario.name)
        }
        XCTAssertLessThan(median(relocks), 16)
        XCTAssertLessThan(relocks.max() ?? 99, 22)
    }

    // MARK: Giving up

    func testGivesUpGracefullyWhenTempoIsMoreThanThreePercentOut() {
        for mode in [SyncOutputMode.music, .grid] {
            for scenario in FootfallScenarios.impossible(mode: mode) {
                for run in runs(scenario) {
                    assertInsideLimits(run, scenario.name)
                    let late = run.commands.filter { $0.time > 20 }
                    XCTAssertFalse(late.isEmpty)
                    // After 20 s: it knows, it says so, and the music is back at normal speed.
                    XCTAssertTrue(late.allSatisfy { $0.command.state == .unlockable }, scenario.name)
                    XCTAssertTrue(late.allSatisfy { !$0.command.locked }, scenario.name)
                    XCTAssertTrue(late.allSatisfy { $0.command.rate == 1.0 }, scenario.name)
                    // No hunting: one attempt in the first seconds (before it
                    // can be sure the tempo is out of reach), then nothing.
                    XCTAssertLessThanOrEqual(run.rateReversals(), 6, scenario.name)
                    XCTAssertEqual(run.rateReversals(from: 15), 0, scenario.name)
                    XCTAssertLessThanOrEqual(run.lockFlagFlips, 2, scenario.name)
                }
            }
        }
    }

    // MARK: Whole chain and API

    func testWorksFromFakeAccelerometerThroughTheRealDetector() {
        for (sampleRate, wrist) in [(50.0, true), (100.0, false)] {
            var scenario = FootfallScenario(name: "detector \(sampleRate) Hz", jitter: 0.020, tempoMismatch: 0.01)
            scenario.source = .accelerometer(sampleRate: sampleRate, batch: 10, wrist: wrist)
            check(scenario, medianLock: 8, worstLock: 16, medianRMS: 0.016, worstRMS: 0.020)
        }
    }

    func testLeavesTheRateAloneUntilCadenceIsKnownAndAfterReset() {
        var controller = PLLFootfallController()
        let beats = BeatSchedule(anchorTime: 100, period: 60.0 / 172)
        var t = 100.1
        for i in 0..<4 {
            let command = controller.update(footstrike: t, beats: beats, now: t + 0.08)
            XCTAssertEqual(command.rate, 1.0, "strike \(i)")
            XCTAssertEqual(command.state, .waiting)
            XCTAssertFalse(command.locked)
            XCTAssertNil(command.phaseJump)
            t += 60.0 / 170
        }
        var rate = 1.0
        var grid = beats
        for _ in 0..<30 {
            let command = controller.update(footstrike: t, beats: grid, now: t + 0.08)
            grid = command.applied(to: grid, previousRate: rate, now: t + 0.08)
            rate = command.rate
            t += 60.0 / 170
        }
        XCTAssertNotEqual(rate, 1.0)
        controller.reset()
        let command = controller.update(footstrike: t, beats: beats, now: t + 0.08)
        XCTAssertEqual(command.rate, 1.0)
        XCTAssertEqual(command.state, .waiting)
    }

    // MARK: Report (only prints when FOOTFALL_REPORT is set)

    func testPrintReport() {
        FootfallReport.printReport(title: "PLL") { PLLFootfallController(mode: $0) }
    }
}
