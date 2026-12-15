import XCTest
@testable import AdagioCore

/// Footfall sync v2 against v1 and against its own targets.
///
/// Every number asserted here was measured first (see
/// docs/overnight/notes/footfall-v2.md for the full tables) and then given
/// a little headroom. Runs use v1's 12 seeds plus 16 that are properly
/// independent (see `FootfallSeeds`): 28 runs per scenario.
final class FootfallSyncV2Tests: XCTestCase {
    private let seeds = FootfallScenarios.seeds + FootfallSeeds.standard
    private let courseSeeds = FootfallSeeds.standard

    private func median(_ values: [Double]) -> Double { FootfallReport.median(values) }

    private func v1(_ scenario: FootfallScenario) -> [FootfallSimulation] {
        seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: PLLFootfallController(mode: scenario.mode)) }
    }

    private func v2(_ scenario: FootfallScenario) -> [FootfallSimulation] {
        seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: V2.make(scenario.mode)) }
    }

    private func matched(_ jitter: Double, mode: SyncOutputMode) -> FootfallScenario {
        FootfallScenario(name: "matched tempo, \(Int(jitter * 1000)) ms jitter", mode: mode, jitter: jitter,
                         missRate: 0.05, doubleRate: 0.05)
    }

    /// The hard rules: rate inside ±3% and never faster than the slew limit.
    private func assertInsideLimits(_ run: FootfallSimulation, _ name: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertGreaterThanOrEqual(run.minRate, 0.97, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxRate, 1.03, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxSlew, 0.03 + 1e-9, name, file: file, line: line)
        XCTAssertLessThanOrEqual(run.maxRateChangeInOneSecond, 0.03 + 1e-9, name, file: file, line: line)
    }

    // MARK: - A. v2 against v1 on v1's own scenarios

    func testNoWorseThanV1OnV1ScenariosInMusicMode() {
        var scenarios = FootfallScenarios.standard(mode: .music)
        scenarios.remove(at: 4) // E has its own test below
        scenarios += FootfallCourses.jitters.map { matched($0, mode: .music) }
        for scenario in scenarios {
            let old = v1(scenario)
            let new = v2(scenario)
            let oldLock = old.compactMap(\.timeToLock)
            let newLock = new.compactMap(\.timeToLock)
            XCTAssertEqual(newLock.count, new.count, "every run must lock: \(scenario.name)")
            // Time to lock: the middle run no slower than v1's (0.7 s of
            // slack: one run is two steps of luck either way).
            XCTAssertLessThanOrEqual(median(newLock), median(oldLock) + 0.7, "median time to lock, \(scenario.name)")
            // Accuracy once locked: no worse than v1 (1 ms of slack).
            let oldRMS = median(old.compactMap(\.steadyRMS))
            let newRMS = median(new.compactMap(\.steadyRMS))
            XCTAssertLessThanOrEqual(newRMS, oldRMS + 0.001, "median RMS after lock, \(scenario.name)")
            // Smoothness: the rate must not wobble noticeably more than v1's.
            let oldWobble = median(old.compactMap(\.rateWobbleAfterLock))
            let newWobble = median(new.compactMap(\.rateWobbleAfterLock))
            XCTAssertLessThanOrEqual(newWobble, oldWobble * 1.15 + 0.0003, "rate wobble, \(scenario.name)")
            for run in new {
                assertInsideLimits(run, scenario.name)
                XCTAssertEqual(run.jumpCount, 0, "music mode never jumps: \(scenario.name)")
            }
        }
    }

    func testLocksFasterThanV1WhenTheSensorIsNoisy() {
        // 40 ms of jitter with the tempo already matched (the real music
        // case) is where v1 was slow: 9 s for the middle run, 22 s worst.
        let scenario = matched(0.040, mode: .music)
        let old = v1(scenario).compactMap(\.timeToLock)
        let new = v2(scenario).compactMap(\.timeToLock)
        XCTAssertLessThan(median(new), median(old) - 1.0)
        XCTAssertLessThan(median(new), 8.0)
        XCTAssertLessThan(new.max() ?? 99, 16.0)
    }

    func testSuddenChangeUnderTheThresholdRelocksNoSlowerThanV1() {
        // v1's scenario E: 168 -> 176 spm (4.7%, just under the 5% that
        // counts as "a cadence change"). The loop must simply follow it.
        for mode in [SyncOutputMode.music, .grid] {
            let scenario = FootfallScenarios.standard(mode: mode)[4]
            let old = v1(scenario).compactMap { $0.firstSustainedLock(from: 30.5).map { $0 - 30 } }
            let runs = v2(scenario)
            let new = runs.compactMap { $0.firstSustainedLock(from: 30.5).map { $0 - 30 } }
            XCTAssertEqual(new.count, runs.count, "every run must lock again")
            XCTAssertLessThanOrEqual(median(new), median(old), "time to lock again, \(mode)")
            XCTAssertLessThan(median(runs.compactMap { $0.rms(from: 55) }), 0.016, "accuracy afterwards, \(mode)")
            for run in runs { assertInsideLimits(run, scenario.name) }
        }
    }

    // MARK: - A. The hybrid: one jump, then PLL (grid mode)

    func testGridModeWithOneJumpLocksInAboutTwoSeconds() {
        for (jitter, medianLimit, worstLimit) in [(0.010, 2.2, 4.0), (0.025, 3.5, 9.0), (0.040, 6.5, 17.0)] {
            let scenario = matched(jitter, mode: .grid)
            let runs = v2(scenario)
            let locks = runs.compactMap(\.timeToLock)
            XCTAssertEqual(locks.count, runs.count, scenario.name)
            XCTAssertLessThan(median(locks), medianLimit, scenario.name)
            XCTAssertLessThan(locks.max() ?? 99, worstLimit, scenario.name)
            // Much faster than v1, which can only slide there.
            XCTAssertLessThan(median(locks), median(v1(scenario).compactMap(\.timeToLock)) - 1.5, scenario.name)
            for run in runs {
                assertInsideLimits(run, scenario.name)
                // ONE jump at most, never bigger than half a beat.
                XCTAssertLessThanOrEqual(run.jumpCount, 1, scenario.name)
                XCTAssertLessThanOrEqual(run.largestJump, 0.5 * 60.0 / 170 + 0.001, scenario.name)
                // ...and it comes right at the start.
                if let first = run.commands.first(where: { $0.command.phaseJump != nil }) {
                    XCTAssertLessThan(first.time, 6.0, scenario.name)
                }
            }
        }
    }

    func testGridModeWithoutTheJumpNeverJumps() {
        // The default grid preset: safe for a call site that only applies `rate`.
        let scenario = matched(0.025, mode: .grid)
        for seed in seeds {
            let run = FootfallSimulator.run(scenario, seed: seed, controller: FootfallSyncV2.controller(mode: .grid))
            XCTAssertEqual(run.jumpCount, 0)
            XCTAssertNotNil(run.timeToLock)
            assertInsideLimits(run, scenario.name)
        }
    }

    // MARK: - B. The give-up band

    private func band(_ mismatch: Double, jitter: Double) -> [FootfallSimulation] {
        var scenario = FootfallScenario(name: "band \(mismatch)", jitter: jitter, missRate: 0.03, doubleRate: 0.03,
                                        tempoMismatch: mismatch)
        scenario.duration = 120
        return v2(scenario)
    }

    func testTempoJustOutsideTheLimitGivesUpAndStaysGivenUp() {
        // -3.1% and +3.3% both need a rate about 0.2% outside ±3%: inside
        // the band where v1 neither locked nor gave up.
        for jitter in FootfallCourses.jitters {
            for mismatch in [-0.031, 0.033, 0.036, -0.036] {
                let runs = band(mismatch, jitter: jitter)
                let gaveUp = runs.compactMap { run in run.commands.first(where: { $0.command.state == .unlockable })?.time }
                XCTAssertEqual(gaveUp.count, runs.count, "every run gives up: \(mismatch) at \(jitter)")
                XCTAssertLessThan(median(gaveUp), 26, "\(mismatch) at \(jitter)")
                // At the end of two minutes it is still given up, at normal speed...
                let stillOut = runs.filter { $0.commands.last?.command.state == .unlockable && $0.commands.last?.command.rate == 1.0 }
                XCTAssertGreaterThanOrEqual(stillOut.count, runs.count - 2, "\(mismatch) at \(jitter)")
                for run in runs {
                    // ...and it has not been flapping: at most one retry.
                    let flips = zip(run.commands.dropFirst(), run.commands)
                        .filter { ($0.command.state == .unlockable) != ($1.command.state == .unlockable) }.count
                    XCTAssertLessThanOrEqual(flips, 3, "\(mismatch) at \(jitter)")
                    assertInsideLimits(run, "band")
                    XCTAssertFalse(run.commands.contains { $0.command.state == .unlockable && $0.command.locked })
                }
            }
        }
    }

    func testTempoJustInsideTheLimitLocksAndIsNotGivenUpOn() {
        for jitter in FootfallCourses.jitters {
            for mismatch in [0.025, -0.025] {
                let runs = band(mismatch, jitter: jitter)
                XCTAssertEqual(runs.filter { $0.commands.last?.command.state == .unlockable }.count, 0, "\(mismatch) at \(jitter)")
                let lockedAtEnd = runs.filter { $0.commands.last?.command.locked == true }.count
                XCTAssertGreaterThanOrEqual(lockedAtEnd, runs.count - 3, "\(mismatch) at \(jitter)")
                XCTAssertEqual(runs.compactMap(\.timeToLock).count, runs.count, "\(mismatch) at \(jitter)")
            }
        }
    }

    func testReArmsWhenTheTempoComesBackUnderTheLimit() {
        // Beat 4% too fast for 170 spm; at 40 s the runner speeds up to
        // 174.2 (a 2.5% change: not a "cadence change" event), which leaves
        // the beat 1.5% too fast: reachable.
        var scenario = FootfallScenario(name: "re-arm", duration: 100, cadence: 170, cadenceStep: (40, 174.2),
                                        jitter: 0.025, beatBPM: 176.8)
        scenario.missRate = 0.03
        scenario.doubleRate = 0.03
        var relocks: [Double] = []
        for run in v2(scenario) {
            XCTAssertTrue(run.commands(from: 25, to: 40).allSatisfy { $0.command.state == .unlockable && $0.command.rate == 1.0 })
            guard let again = run.firstSustainedLock(from: 40) else { XCTFail("never locked after re-arming"); continue }
            relocks.append(again - 40)
            assertInsideLimits(run, scenario.name)
        }
        XCTAssertLessThan(median(relocks), 22)
        XCTAssertLessThan(relocks.max() ?? 99, 45)
    }

    // MARK: - C/D. Hills, surges, walk breaks, traffic lights, drift

    private func courseRuns(_ course: FootfallCourse) -> [(run: FootfallSimulation, controller: FootfallSyncV2Controller)] {
        courseSeeds.map { FootfallSimulator.runV2Keeping(course, seed: $0) }
    }

    private func v1Runs(_ course: FootfallCourse) -> [FootfallSimulation] {
        courseSeeds.map { FootfallSimulator.run(course, seed: $0, controller: PLLFootfallController(mode: course.mode)) }
    }

    func testSurgeDropsLockWithoutDraggingTheMusicAndRelocksAfterwards() {
        for mode in [SyncOutputMode.music, .grid] {
            for (jitter, dragLimit, relockMedian, relockWorst) in [(0.010, 0.015, 8.0, 19.0), (0.025, 0.020, 13.0, 24.0), (0.040, 0.0301, 16.5, 33.0)] {
                let course = FootfallCourses.surge(mode: mode, jitter: jitter)
                let runs = courseRuns(course).map(\.run)
                let start = course.events[0], end = course.events[1]
                // "Rate dragged": how far from 1.0 the rate got while the cadence was changing.
                let drag = runs.map { $0.rateFromOne(during: start) }
                let oldDrag = v1Runs(course).map { $0.rateFromOne(during: start) }
                XCTAssertLessThan(median(drag), dragLimit, "drag, \(mode) \(jitter)")
                // v1 always went all the way to the 3% limit. With a clean or
                // typical sensor v2 notices in time and stays well short of it.
                // At 40 ms of jitter an 8% change can't be told from noise
                // fast enough, and v2 is only a little better than v1.
                XCTAssertLessThanOrEqual(median(drag), median(oldDrag), "no more drag than v1, \(mode) \(jitter)")
                if jitter < 0.03 { XCTAssertLessThan(median(drag), median(oldDrag) - 0.008, "much less drag than v1, \(mode) \(jitter)") }
                for run in runs {
                    assertInsideLimits(run, course.name)
                    // 8% is out of reach: by 12 s into the surge the music is
                    // back at normal speed and stays there, and nothing claims a lock.
                    let during = run.commands(from: 52, to: 69.5)
                    XCTAssertTrue(during.allSatisfy { !$0.command.locked }, "\(mode) \(jitter)")
                    XCTAssertGreaterThan(Double(during.filter { $0.command.rate == 1.0 }.count), 0.8 * Double(during.count), "\(mode) \(jitter)")
                }
                // The lock is dropped quickly, with the reason given.
                let noticed = runs.compactMap { run in
                    run.commands.first(where: { $0.time >= 40 && !$0.command.locked })?.time
                }.map { $0 - 40 }
                XCTAssertLessThan(median(noticed), 4.5, "time to drop the lock, \(mode) \(jitter)")
                let said = runs.filter { run in run.commands(from: 40, to: 52).contains { $0.command.reason == .cadenceChange } }
                // (With a noisy sensor some runs get there through the give-up
                // rules instead, which report `.unlockable` without a reason.)
                XCTAssertGreaterThanOrEqual(said.count, jitter > 0.03 ? runs.count / 3 : runs.count / 2, "\(mode) \(jitter)")
                // Back at the old cadence: locked again.
                let relock = runs.compactMap { $0.relockTime(after: end) }
                XCTAssertEqual(relock.count, runs.count, "\(mode) \(jitter)")
                XCTAssertLessThan(median(relock), relockMedian, "\(mode) \(jitter)")
                XCTAssertLessThan(relock.max() ?? 99, relockWorst, "\(mode) \(jitter)")
                // And no slower than v1 at getting back (1.5 s of slack).
                let oldRelock = v1Runs(course).compactMap { $0.relockTime(after: end) }
                XCTAssertLessThanOrEqual(median(relock), median(oldRelock) + 1.5, "\(mode) \(jitter)")
            }
        }
    }

    func testHillLetsGoAtTheLimitAndRelocksOnTheWayBack() {
        for mode in [SyncOutputMode.music, .grid] {
            for (jitter, relockMedian, relockWorst) in [(0.010, 7.5, 13.0), (0.025, 8.5, 18.0), (0.040, 12.0, 28.0)] {
                let course = FootfallCourses.hill(mode: mode, jitter: jitter)
                let runs = courseRuns(course).map(\.run)
                for run in runs {
                    assertInsideLimits(run, course.name)
                    // On the hill (6% slower, out of reach): given up cleanly,
                    // music at normal speed. Allow 15 s after the slope ends.
                    let onHill = run.commands(from: 75, to: 119)
                    XCTAssertTrue(onHill.allSatisfy { !$0.command.locked }, "\(mode) \(jitter)")
                    XCTAssertGreaterThan(Double(onHill.filter { $0.command.rate == 1.0 }.count), 0.95 * Double(onHill.count), "\(mode) \(jitter)")
                    XCTAssertEqual(run.rateReversals(from: 75) - run.rateReversals(from: 119), 0, "no hunting on the hill")
                }
                let relock = runs.compactMap { $0.relockTime(after: course.events[1]) }
                XCTAssertEqual(relock.count, runs.count, "\(mode) \(jitter)")
                XCTAssertLessThan(median(relock), relockMedian, "\(mode) \(jitter)")
                XCTAssertLessThan(relock.max() ?? 99, relockWorst, "\(mode) \(jitter)")
            }
        }
    }

    func testWalkBreakIsRecognisedAndRunningIsPickedUpAgain() {
        for mode in [SyncOutputMode.music, .grid] {
            for (jitter, relockMedian, relockWorst) in [(0.010, 6.0, 10.0), (0.025, 7.0, 13.0), (0.040, 8.5, 24.0)] {
                let course = FootfallCourses.walkBreak(mode: mode, jitter: jitter)
                let all = courseRuns(course)
                for (run, controller) in all {
                    assertInsideLimits(run, course.name)
                    XCTAssertGreaterThanOrEqual(controller.stats.walkBreaks, 1, "\(mode) \(jitter)")
                    // From 10 s into the walk until it ends: music at normal
                    // speed, no lock claimed, and (nearly always) "walk break" reported.
                    let walking = run.commands(from: 52, to: 69.5)
                    XCTAssertTrue(walking.allSatisfy { !$0.command.locked }, "\(mode) \(jitter)")
                    XCTAssertGreaterThan(Double(walking.filter { $0.command.rate == 1.0 }.count), 0.9 * Double(walking.count), "\(mode) \(jitter)")
                    XCTAssertGreaterThan(Double(walking.filter { $0.command.reason == .walkBreak }.count), 0.7 * Double(walking.count), "\(mode) \(jitter)")
                }
                let runs = all.map(\.run)
                XCTAssertLessThan(median(runs.map { $0.rateFromOne(during: course.events[0]) }), 0.02, "\(mode) \(jitter)")
                let relock = runs.compactMap { $0.relockTime(after: course.events[1]) }
                XCTAssertGreaterThanOrEqual(relock.count, runs.count - 1, "\(mode) \(jitter)")
                XCTAssertLessThan(median(relock), relockMedian, "\(mode) \(jitter)")
                XCTAssertLessThan(relock.max() ?? 99, relockWorst, "\(mode) \(jitter)")
            }
        }
    }

    func testStopAndGoAtTrafficLights() {
        for mode in [SyncOutputMode.music, .grid] {
            for (jitter, relockMedian, relockWorst) in [(0.010, 5.5, 10.0), (0.025, 6.0, 15.0), (0.040, 9.0, 28.0)] {
                let course = FootfallCourses.stopAndGo(mode: mode, jitter: jitter)
                let runs = courseRuns(course).map(\.run)
                var relock: [Double] = []
                for run in runs {
                    assertInsideLimits(run, course.name)
                    // Standing still: within 3 s the rate is back at 1.0 and stays, and the reason is given.
                    for stop in course.stops {
                        let standing = run.commands(from: stop.lowerBound + 3, to: stop.upperBound)
                        XCTAssertFalse(standing.isEmpty)
                        XCTAssertTrue(standing.allSatisfy { $0.command.rate == 1.0 && !$0.command.locked
                                && $0.command.state == .waiting && $0.command.reason == .strikesStopped }, "\(mode) \(jitter)")
                    }
                    relock += course.events.compactMap { run.relockTime(after: $0) }
                }
                XCTAssertGreaterThanOrEqual(relock.count, 2 * runs.count - 1, "\(mode) \(jitter)")
                XCTAssertLessThan(median(relock), relockMedian, "\(mode) \(jitter)")
                XCTAssertLessThan(relock.max() ?? 99, relockWorst, "\(mode) \(jitter)")
            }
        }
    }

    func testTenMinutesOfSlowDriftIsFollowedWithoutFalseAlarms() {
        for (jitter, rmsLimit, falseAlarms) in [(0.010, 0.0125, 0), (0.025, 0.016, 4), (0.040, 0.024, 45)] {
            let course = FootfallCourses.longDrift(mode: .music, jitter: jitter)
            let all = courseRuns(course)
            let rms = all.compactMap { $0.run.rms(from: 20) }
            XCTAssertLessThan(median(rms), rmsLimit, "\(jitter)")
            // No worse than v1 over the same ten minutes.
            XCTAssertLessThanOrEqual(median(rms), median(v1Runs(course).compactMap { $0.rms(from: 20) }) + 0.001, "\(jitter)")
            // Starting over for nothing (a "cadence change" that wasn't, a
            // walk break that wasn't): none with a clean sensor, about one
            // per run-of-ten-minutes with a typical one... and honestly a
            // few per ten minutes at 40 ms of jitter.
            let alarms = all.map { $0.controller.stats.cadenceChanges + $0.controller.stats.gapRestarts + $0.controller.stats.walkBreaks }
            XCTAssertLessThanOrEqual(alarms.reduce(0, +), falseAlarms, "\(jitter)")
            XCTAssertEqual(all.map(\.controller.stats.giveUps).reduce(0, +), 0, "\(jitter)")
            for item in all {
                assertInsideLimits(item.run, course.name)
                XCTAssertGreaterThan(item.run.lockedFlagShare, jitter > 0.03 ? 0.6 : 0.85, "\(jitter)")
            }
        }
    }

    // MARK: - API

    func testOldCodeStillCompilesAndV1NeverSetsAReason() {
        // The old initialiser (no `reason`) still works.
        let old = SyncCommand(rate: 1, locked: false, phaseError: 0, state: .waiting)
        XCTAssertNil(old.reason)
        XCTAssertFalse(old.isReacquiring)
        let run = FootfallSimulator.run(FootfallScenarios.standard(mode: .music)[4], seed: 3, controller: PLLFootfallController())
        XCTAssertTrue(run.commands.allSatisfy { $0.command.reason == nil })
    }

    func testStartsLikeV1AndResets() {
        var controller = FootfallSyncV2.controller(mode: .music)
        XCTAssertFalse(controller.config.gridJump)
        XCTAssertNil(controller.idle(now: 5), "nothing has happened yet: nothing to say")
        let beats = BeatSchedule(anchorTime: 100, period: 60.0 / 172)
        var t = 100.1
        for i in 0..<4 {
            let command = controller.update(footstrike: t, beats: beats, now: t + 0.08)
            XCTAssertEqual(command.rate, 1.0, "strike \(i)")
            XCTAssertEqual(command.state, .waiting)
            XCTAssertFalse(command.locked)
            XCTAssertNil(command.phaseJump)
            XCTAssertNil(command.reason)
            t += 60.0 / 170
        }
        var rate = 1.0
        var grid = beats
        for _ in 0..<30 {
            let command = controller.update(footstrike: t, beats: grid, now: t + 0.08)
            grid = command.applied(to: grid, previousRate: rate, now: t + 0.08)
            rate = command.rate
            XCTAssertNil(controller.idle(now: t + 0.2), "strikes are arriving: idle has nothing to say")
            t += 60.0 / 170
        }
        XCTAssertNotEqual(rate, 1.0)
        // Strikes stop: idle takes the rate back to exactly 1.0 at the slew limit.
        var now = t
        var sawStopped = false
        for _ in 0..<40 {
            now += 0.25
            if let command = controller.idle(now: now) {
                XCTAssertLessThanOrEqual(abs(command.rate - rate), 0.03 * 0.5 + 1e-9)
                rate = command.rate
                XCTAssertEqual(command.state, .waiting)
                XCTAssertEqual(command.reason, .strikesStopped)
                sawStopped = true
            }
        }
        XCTAssertTrue(sawStopped)
        XCTAssertEqual(rate, 1.0)
        controller.reset()
        let command = controller.update(footstrike: now + 1, beats: beats, now: now + 1.08)
        XCTAssertEqual(command.rate, 1.0)
        XCTAssertEqual(command.state, .waiting)
        XCTAssertNil(command.reason)
    }

    func testBeatEveryOtherStepStillWorks() {
        let scenario = FootfallScenarios.standard(mode: .music)[5]
        let run = FootfallSimulator.run(scenario, seed: FootfallSeeds.standard[0], controller: FootfallSyncV2.music())
        XCTAssertEqual(run.commands.last?.command.stepsPerBeat, 2)
        XCTAssertNotNil(run.timeToLock)
    }

    func testWorksFromFakeAccelerometerThroughTheRealDetector() {
        for (sampleRate, wrist) in [(50.0, true), (100.0, false)] {
            var scenario = FootfallScenario(name: "detector \(sampleRate) Hz", jitter: 0.020, tempoMismatch: 0.01)
            scenario.source = .accelerometer(sampleRate: sampleRate, batch: 10, wrist: wrist)
            let runs = FootfallSeeds.standard.prefix(8).map { FootfallSimulator.run(scenario, seed: $0, controller: FootfallSyncV2.music()) }
            XCTAssertEqual(runs.compactMap(\.timeToLock).count, runs.count)
            XCTAssertLessThan(median(runs.compactMap(\.timeToLock)), 8)
            XCTAssertLessThan(median(runs.compactMap(\.steadyRMS)), 0.017)
        }
    }
}
