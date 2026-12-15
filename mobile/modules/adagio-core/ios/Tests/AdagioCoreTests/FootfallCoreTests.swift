import XCTest
@testable import AdagioCore

/// Tests for the parts both sync controllers share: the footstrike detector,
/// the phase tracker, the rate limiter and the simulator itself.
final class FootfallCoreTests: XCTestCase {
    // MARK: Helpers

    /// Evenly spaced footfalls at `spm`, starting at an awkward host time.
    private func footfalls(spm: Double, count: Int, start: Double = 9_000.123) -> [Double] {
        (0..<count).map { start + Double($0) * 60.0 / spm }
    }

    /// Pairs each detected strike with the nearest true footfall.
    /// Returns (timing errors in seconds, true footfalls nobody detected, detections near no footfall).
    private func match(_ strikes: [Footstrike], to truth: [Double]) -> (errors: [Double], missed: Int, extra: Int) {
        var errors: [Double] = []
        var used = Set<Int>()
        var extra = 0
        for strike in strikes {
            guard let (index, time) = truth.enumerated().min(by: { abs($0.1 - strike.time) < abs($1.1 - strike.time) }) else { continue }
            if abs(time - strike.time) < 0.06, !used.contains(index) {
                used.insert(index)
                errors.append(strike.time - time)
            } else {
                extra += 1
            }
        }
        return (errors, truth.count - used.count, extra)
    }

    private func mean(_ v: [Double]) -> Double { v.reduce(0, +) / Double(max(1, v.count)) }
    private func spread(_ v: [Double]) -> Double {
        let m = mean(v)
        return (v.reduce(0) { $0 + ($1 - m) * ($1 - m) } / Double(max(1, v.count))).squareRoot()
    }

    private func detect(spm: Double, sampleRate: Double, wrist: Bool, batch: Int = 1, seed: UInt64 = 7)
        -> (strikes: [Footstrike], truth: [Double]) {
        var random = SeededRandom(seed: seed)
        let truth = footfalls(spm: spm, count: 120)
        let samples = FootfallSimulator.accelerometer(impacts: truth, stepPeriod: 60.0 / spm,
                                                      sampleRate: sampleRate, wrist: wrist, random: &random)
        var detector = FootstrikeDetector()
        var strikes: [Footstrike] = []
        var index = 0
        while index < samples.count {
            strikes += detector.process(Array(samples[index..<min(samples.count, index + batch)]))
            index += batch
        }
        return (strikes, truth)
    }

    // MARK: FootstrikeDetector

    func testDetectorFindsEveryStepAt50And100Hz() {
        for sampleRate in [50.0, 100.0] {
            for spm in [100.0, 150.0, 170.0, 200.0] {
                let (strikes, truth) = detect(spm: spm, sampleRate: sampleRate, wrist: false)
                let result = match(strikes, to: truth)
                XCTAssertLessThanOrEqual(result.missed, 1, "\(spm) spm at \(sampleRate) Hz")
                XCTAssertEqual(result.extra, 0, "\(spm) spm at \(sampleRate) Hz")
                // Timing: no real offset, and far finer than the sample spacing.
                XCTAssertLessThan(abs(mean(result.errors)), 0.006, "bias, \(spm) spm at \(sampleRate) Hz")
                XCTAssertLessThan(spread(result.errors), 0.004, "jitter, \(spm) spm at \(sampleRate) Hz")
                XCTAssertEqual(strikes.last?.cadence ?? 0, spm, accuracy: 1.0)
                XCTAssertGreaterThan(strikes.last?.confidence ?? 0, 0.8)
            }
        }
    }

    func testDetectorIgnoresArmSwingOnTheWrist() {
        for sampleRate in [50.0, 100.0] {
            let (strikes, truth) = detect(spm: 172, sampleRate: sampleRate, wrist: true)
            let result = match(strikes, to: truth)
            XCTAssertLessThanOrEqual(result.missed, 1)
            XCTAssertEqual(result.extra, 0, "\(strikes.prefix(6).map(\.time)) vs \(truth.prefix(4))")
            // The swing wave pushes peaks around a little: allow more than in the pocket.
            XCTAssertLessThan(abs(mean(result.errors)), 0.008)
            XCTAssertLessThan(spread(result.errors), 0.008)
            XCTAssertEqual(strikes.last?.cadence ?? 0, 172, accuracy: 1.5)
        }
    }

    func testBatchesGiveTheSameStrikesAsSingleSamples() {
        let single = detect(spm: 168, sampleRate: 100, wrist: true, batch: 1).strikes
        let batched = detect(spm: 168, sampleRate: 100, wrist: true, batch: 25).strikes
        XCTAssertEqual(single, batched)
        XCTAssertGreaterThan(single.count, 100)
    }

    func testDetectorIsQuietWhenStandingStill() {
        var random = SeededRandom(seed: 3)
        var detector = FootstrikeDetector()
        var found = 0
        for n in 0..<1000 {
            let m = 1.0 + 0.02 * random.gaussian()
            if detector.process(AccelerometerSample(t: 500 + Double(n) / 100, x: 0, y: m, z: 0)) != nil { found += 1 }
        }
        XCTAssertEqual(found, 0)
        XCTAssertNil(detector.cadence)
    }

    func testDetectorSurvivesAGapAndOutOfOrderSamples() {
        var random = SeededRandom(seed: 5)
        let truth = footfalls(spm: 170, count: 60)
        var samples = FootfallSimulator.accelerometer(impacts: truth, stepPeriod: 60.0 / 170, sampleRate: 100,
                                                      wrist: false, random: &random)
        // Drop two seconds from the middle (watch link lost) and repeat one sample.
        samples.removeSubrange(800..<1000)
        samples.insert(samples[100], at: 101)
        var detector = FootstrikeDetector()
        let strikes = detector.process(samples)
        let result = match(strikes, to: truth)
        XCTAssertEqual(result.extra, 0)
        XCTAssertLessThanOrEqual(result.missed, 8) // the ~6 steps inside the gap, plus the edges
        XCTAssertEqual(detector.cadence ?? 0, 170, accuracy: 1.5)
    }

    // MARK: FootfallPhaseTracker

    func testTrackerFindsPeriodAndPredictsNextStrike() {
        var tracker = FootfallPhaseTracker()
        let truth = footfalls(spm: 170, count: 20)
        for strike in truth { XCTAssertEqual(tracker.add(strike: strike), .accepted) }
        XCTAssertTrue(tracker.isReady)
        XCTAssertTrue(tracker.isSteady)
        XCTAssertEqual(tracker.cadence ?? 0, 170, accuracy: 1e-6)
        let next = truth[19] + 60.0 / 170
        XCTAssertEqual(tracker.predictedStrike(after: truth[19] + 0.01) ?? 0, next, accuracy: 1e-6)
        XCTAssertEqual(tracker.latestFittedStrike ?? 0, truth[19], accuracy: 1e-6)
        XCTAssertEqual(tracker.offsetFromStep(at: next + 0.02) ?? 0, 0.02, accuracy: 1e-6)
    }

    func testTrackerAveragesOutJitter() {
        // With 30 ms of sensor jitter, the fitted "latest step" must be much
        // closer to the truth than the raw strikes are.
        var worstPeriodError = 0.0
        var fittedErrors: [Double] = []
        for seed in 1...20 {
            var random = SeededRandom(seed: UInt64(seed))
            var tracker = FootfallPhaseTracker()
            let truth = footfalls(spm: 170, count: 40)
            for strike in truth { tracker.add(strike: strike + 0.030 * random.gaussian()) }
            worstPeriodError = max(worstPeriodError, abs((tracker.cadence ?? 0) - 170))
            fittedErrors.append((tracker.latestFittedStrike ?? 0) - truth[39])
        }
        XCTAssertLessThan(worstPeriodError, 3.5) // spm
        XCTAssertLessThan(spread(fittedErrors), 0.022) // vs 0.030 raw
    }

    func testTrackerHandlesMissedAndDoubledStrikes() {
        var tracker = FootfallPhaseTracker()
        let truth = footfalls(spm: 180, count: 40)
        var doubled = 0
        for (i, strike) in truth.enumerated() {
            if i % 7 == 3 { continue } // missed
            tracker.add(strike: strike)
            if i % 9 == 5, tracker.add(strike: strike + 0.12) == .doubled { doubled += 1 } // reported twice
        }
        XCTAssertEqual(doubled, 4)
        XCTAssertEqual(tracker.cadence ?? 0, 180, accuracy: 0.01)
        XCTAssertEqual(tracker.predictedStrike(after: truth[39] + 0.01) ?? 0, truth[39] + 60.0 / 180, accuracy: 0.001)
    }

    func testTrackerIgnoresOneOutlierButFollowsARealChange() {
        var tracker = FootfallPhaseTracker()
        let first = footfalls(spm: 170, count: 16)
        for strike in first { tracker.add(strike: strike) }
        // One wild strike in the middle of a step: ignored.
        XCTAssertEqual(tracker.add(strike: first[15] + 0.6 * 60.0 / 170 + 60.0 / 170), .outlier)
        XCTAssertEqual(tracker.cadence ?? 0, 170, accuracy: 0.01)

        // The runner jumps to 176 spm: within a window of strikes the tracker follows.
        var t = first[15] + 2 * 60.0 / 170
        for _ in 0..<16 {
            tracker.add(strike: t)
            t += 60.0 / 176
        }
        XCTAssertEqual(tracker.cadence ?? 0, 176, accuracy: 0.3)

        // The runner shifts by half a step (hopped over a kerb): four outliers, then a fresh start.
        t += 0.5 * 60.0 / 176
        var verdicts: [FootfallPhaseTracker.Verdict] = []
        for _ in 0..<10 {
            verdicts.append(tracker.add(strike: t))
            t += 60.0 / 176
        }
        XCTAssertTrue(verdicts.contains(.restarted))
        XCTAssertEqual(tracker.cadence ?? 0, 176, accuracy: 0.3)
        XCTAssertEqual(tracker.offsetFromStep(at: t) ?? 1, 0, accuracy: 0.002)
    }

    func testTrackerStartsAgainAfterAPause() {
        var tracker = FootfallPhaseTracker()
        for strike in footfalls(spm: 170, count: 10) { tracker.add(strike: strike) }
        XCTAssertTrue(tracker.isReady)
        XCTAssertEqual(tracker.add(strike: 9_100), .restarted)
        XCTAssertFalse(tracker.isReady)
    }

    // MARK: Shared sync pieces

    func testRetimedKeepingPhaseDoesNotMoveThePast() {
        let grid = BeatSchedule(anchorTime: 100, period: 0.4)
        let t = 100 + 0.4 * 7.25
        let faster = grid.retimedKeepingPhase(period: 0.36, at: t)
        XCTAssertEqual(faster.phase(at: t), 0.25, accuracy: 1e-9)
        XCTAssertEqual(faster.nearestBeatIndex(to: t), 7)
        // The next beat is three quarters of a NEW period away.
        XCTAssertEqual(faster.time(ofBeat: 8), t + 0.75 * 0.36, accuracy: 1e-9)
    }

    func testCommandAppliedChangesSpacingAndJumps() {
        let grid = BeatSchedule(anchorTime: 100, period: 0.4)
        let command = SyncCommand(rate: 1.02, phaseJump: 0.05, locked: false, phaseError: 0, state: .acquiring)
        let after = command.applied(to: grid, previousRate: 1.0, now: 100.8)
        XCTAssertEqual(after.period, 0.4 / 1.02, accuracy: 1e-12)
        XCTAssertEqual(after.time(ofBeat: 2), 100.85, accuracy: 1e-9)
        // Going back to 1.0 gives the original spacing again.
        let back = SyncCommand(rate: 1.0, locked: false, phaseError: 0, state: .acquiring)
            .applied(to: after, previousRate: 1.02, now: 101)
        XCTAssertEqual(back.period, 0.4, accuracy: 1e-12)
    }

    func testBeatMapping() {
        XCTAssertEqual(FootfallBeatMapping.stepsPerBeat(beatPeriod: 0.36, stepPeriod: 0.35), 1)
        XCTAssertEqual(FootfallBeatMapping.stepsPerBeat(beatPeriod: 0.71, stepPeriod: 0.35), 2)
        XCTAssertEqual(FootfallBeatMapping.stepsPerBeat(beatPeriod: 0.35, stepPeriod: 0.70), 0.5)
        let beats = BeatSchedule(anchorTime: 10, period: 0.7)
        // With a beat every other step, the half-way point is a target too.
        XCTAssertEqual(FootfallBeatMapping.phaseError(footstrike: 10.36, beats: beats, stepsPerBeat: 2), 0.01, accuracy: 1e-9)
        XCTAssertEqual(FootfallBeatMapping.phaseError(footstrike: 10.36, beats: beats, stepsPerBeat: 1), -0.34, accuracy: 1e-9)
        // +170 ms and -170 ms on a 350 ms grid average to "half a beat out", not zero.
        let wrapped = FootfallBeatMapping.circularMean([0.170, -0.170], period: 0.35)
        XCTAssertEqual(abs(wrapped), 0.175, accuracy: 1e-6)
    }

    func testRateShaperClampsAndLimitsSlew() {
        var shaper = RateShaper()
        XCTAssertEqual(shaper.move(toward: 1.5, now: 10), 1.0) // first call: no time has passed
        XCTAssertEqual(shaper.move(toward: 1.5, now: 10.35), 1.0 + 0.03 * 0.35, accuracy: 1e-12)
        var now = 10.35
        for _ in 0..<20 { now += 0.35; _ = shaper.move(toward: 1.5, now: now) }
        XCTAssertEqual(shaper.rate, 1.03, accuracy: 1e-12)
        // A long silence does not become one big step.
        XCTAssertEqual(shaper.move(toward: 0.9, now: now + 60), 1.03 - 0.03 * 0.5, accuracy: 1e-12)
    }

    func testObserverReportsMatchRateAndLockability() {
        var observer = FootfallObserver()
        let beats = BeatSchedule(anchorTime: 9_000, period: 60.0 / 172)
        var last = FootfallObserver.Observation(verdict: .accepted)
        for strike in footfalls(spm: 170, count: 20) {
            last = observer.observe(footstrike: strike, beats: beats, currentRate: 1)
        }
        XCTAssertTrue(last.ready)
        XCTAssertTrue(last.lockable)
        XCTAssertEqual(last.matchRate, 170.0 / 172, accuracy: 1e-4)
        XCTAssertEqual(last.stepsPerBeat, 1)

        // 160 spm against a 172 beat is 7% out: no lock possible. The observer
        // only says so once it is sure: 20 strikes, then 4 more seconds.
        var far = FootfallObserver()
        var gaveUpAt: Int?
        for (i, strike) in footfalls(spm: 160, count: 50).enumerated() {
            last = far.observe(footstrike: strike, beats: beats, currentRate: 1)
            if last.ready, !last.lockable, gaveUpAt == nil { gaveUpAt = i }
        }
        XCTAssertFalse(last.lockable)
        XCTAssertEqual(gaveUpAt ?? 0, 30, accuracy: 3)
    }

    // MARK: Simulator

    func testSimulatorIsRepeatable() {
        let scenario = FootfallScenarios.standard(mode: .music)[2]
        let a = FootfallSimulator.run(scenario, seed: 42, controller: HoldController())
        let b = FootfallSimulator.run(scenario, seed: 42, controller: HoldController())
        let c = FootfallSimulator.run(scenario, seed: 43, controller: HoldController())
        XCTAssertEqual(a.samples.map(\.error), b.samples.map(\.error))
        XCTAssertEqual(a.commands.map(\.time), b.commands.map(\.time))
        XCTAssertNotEqual(a.samples.map(\.error), c.samples.map(\.error))
    }

    func testSimulatorWithNoControlDriftsAtTheTempoMismatch() {
        // Beat 3% faster than the feet, perfect steps: the error must slide
        // by 3% of a step on every step (wrapping round), and never lock.
        var scenario = FootfallScenario(name: "drift", strideNoise: 0, jitter: 0, tempoMismatch: 0.03, startPhase: 0)
        scenario.duration = 30
        let run = FootfallSimulator.run(scenario, seed: 1, controller: HoldController())
        let step = 60.0 / 170
        let beat = step / 1.03
        XCTAssertEqual(run.samples[0].error, 0, accuracy: 1e-9)
        XCTAssertEqual(run.samples[5].error, 5 * (step - beat), accuracy: 1e-9)
        XCTAssertNil(run.timeToLock)
        XCTAssertEqual(run.maxRateDeviation, 0)
        XCTAssertEqual(run.jumpCount, 0)
    }

    func testSimulatorAppliesMissesDoublesAndLatency() {
        var scenario = FootfallScenario(name: "noise", jitter: 0.025, missRate: 0.05, doubleRate: 0.05, latency: 0.1)
        scenario.duration = 600
        let run = FootfallSimulator.run(scenario, seed: 9, controller: HoldController())
        let steps = Double(run.samples.count)
        // About 5% fewer from misses, about 5% more from doubles: close to the same count.
        XCTAssertEqual(Double(run.commands.count) / steps, 1.0, accuracy: 0.03)
        XCTAssertNotEqual(run.commands.count, run.samples.count)
    }

    func testMetricsOnAHandMadeRun() {
        var run = FootfallSimulation()
        // 5 s far out, then inside 30 ms for the rest.
        for i in 0..<60 {
            let t = Double(i) * 0.35
            run.samples.append(.init(time: t, error: t < 5 ? 0.1 : 0.01, rate: 1, locked: t >= 5))
            let rate = i == 10 ? 1.01 : 1.0
            run.commands.append(.init(time: t, command: SyncCommand(rate: rate, phaseJump: i == 3 ? -0.04 : nil,
                                                                    locked: t >= 5, phaseError: 0, state: .acquiring)))
        }
        XCTAssertEqual(run.timeToLock ?? 0, 5.25, accuracy: 1e-9)
        XCTAssertEqual(run.steadyRMS ?? 0, 0.01, accuracy: 1e-9)
        XCTAssertEqual(run.maxRateDeviation, 0.01, accuracy: 1e-12)
        XCTAssertEqual(run.maxSlew, 0.01 / 0.35, accuracy: 1e-9)
        XCTAssertEqual(run.maxRateChangeInOneSecond, 0.01, accuracy: 1e-12)
        XCTAssertEqual(run.jumpCount, 1)
        XCTAssertEqual(run.largestJump, 0.04, accuracy: 1e-12)
        XCTAssertEqual(run.lockFlagFlips, 1)
        XCTAssertEqual(run.rateReversals(), 1)
    }

    func testDetectorDrivenScenarioProducesStrikes() {
        var scenario = FootfallScenario(name: "wrist", jitter: 0.010)
        scenario.source = .accelerometer(sampleRate: 50, batch: 10, wrist: true)
        let run = FootfallSimulator.run(scenario, seed: 4, controller: HoldController())
        XCTAssertEqual(Double(run.commands.count), Double(run.samples.count), accuracy: 4)
    }
}
