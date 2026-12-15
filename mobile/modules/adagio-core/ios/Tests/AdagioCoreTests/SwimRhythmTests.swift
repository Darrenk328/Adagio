import XCTest
@testable import AdagioCore

/// All of this is made-up data: a swimmer that strokes like a clock, read
/// the way the Watch's workout builder is expected to report it (a running
/// total every couple of seconds). Real pool data may arrive differently;
/// see "needs a pool test" in docs/overnight/2.0-move/notes/watch-swim.md.
final class SwimRhythmTests: XCTestCase {
    // MARK: A made-up swimmer

    /// Swims from `start` for `seconds` at `strokesPerMinute`, reporting the
    /// running total every `every` seconds. Returns the total at the end.
    @discardableResult
    private func swim(_ rhythm: inout SwimRhythm, from start: Double, seconds: Double, strokesPerMinute: Double,
                      startingTotal: Int, every: Double = 2.5, delay: Double = 0) -> Int {
        var t = start + every
        var total = startingTotal
        while t <= start + seconds + 1e-9 {
            total = startingTotal + Int(((t - start) * strokesPerMinute / 60).rounded(.down))
            rhythm.addStrokeSample(time: t, totalStrokes: total, receivedAt: t + delay)
            t += every
        }
        return total
    }

    // MARK: Live strokes per minute

    func testSteadySwimmingGivesTheStrokeRate() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 60, strokesPerMinute: 30, startingTotal: 0)
        let rate = rhythm.strokesPerMinute(at: 60)
        XCTAssertNotNil(rate)
        XCTAssertEqual(rate ?? 0, 30, accuracy: 2)
        XCTAssertEqual(rhythm.totalStrokes, 30)
        XCTAssertFalse(rhythm.isResting(at: 60))
    }

    func testNoRateUntilThereIsEnoughSwimmingToMeasure() {
        var rhythm = SwimRhythm()
        XCTAssertNil(rhythm.strokesPerMinute(at: 0), "nothing has happened yet")
        XCTAssertTrue(rhythm.isResting(at: 0))
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 7.5, strokesPerMinute: 30, startingTotal: 0)
        XCTAssertNil(rhythm.strokesPerMinute(at: 7.5), "7.5 s is under the 10 s minimum")
        swim(&rhythm, from: 7.5, seconds: 5, strokesPerMinute: 30, startingTotal: rhythm.totalStrokes)
        XCTAssertNotNil(rhythm.strokesPerMinute(at: 12.5))
    }

    func testRateFollowsAChangeOfRhythmWithinTheWindow() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        let total = swim(&rhythm, from: 0, seconds: 60, strokesPerMinute: 24, startingTotal: 0)
        XCTAssertEqual(rhythm.strokesPerMinute(at: 60) ?? 0, 24, accuracy: 2)
        swim(&rhythm, from: 60, seconds: 40, strokesPerMinute: 36, startingTotal: total)
        // 40 s later the 30 s window holds only the new rhythm.
        XCTAssertEqual(rhythm.strokesPerMinute(at: 100) ?? 0, 36, accuracy: 2.5)
    }

    func testReadingsFiveSecondsApartStillGiveASteadyRate() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 90, strokesPerMinute: 27, startingTotal: 0, every: 5)
        XCTAssertEqual(rhythm.strokesPerMinute(at: 90) ?? 0, 27, accuracy: 2)
    }

    func testTheWindowNeverGrowsPastItsLength() {
        var rhythm = SwimRhythm(settings: SwimRhythmSettings(rateWindow: 20, restAfter: 8, minimumRateSpan: 10))
        rhythm.markSwimmingStarted(at: 0)
        // Ten minutes at 20, then a jump to 40: an ever-growing window would
        // still read about 21; a 20 s window reads 40.
        let total = swim(&rhythm, from: 0, seconds: 600, strokesPerMinute: 20, startingTotal: 0)
        swim(&rhythm, from: 600, seconds: 30, strokesPerMinute: 40, startingTotal: total)
        XCTAssertEqual(rhythm.strokesPerMinute(at: 630) ?? 0, 40, accuracy: 3)
    }

    // MARK: Rest

    func testRestingAfterEightSecondsWithoutStrokes() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 30, strokesPerMinute: 30, startingTotal: 0)
        XCTAssertFalse(rhythm.isResting(at: 37.9))
        XCTAssertNotNil(rhythm.strokesPerMinute(at: 37.9))
        XCTAssertTrue(rhythm.isResting(at: 38.1))
        XCTAssertNil(rhythm.strokesPerMinute(at: 38.1), "resting: no rate")
    }

    func testRestIsLeftOutOfTheRateAndTheSwimmingTime() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        var total = swim(&rhythm, from: 0, seconds: 30, strokesPerMinute: 30, startingTotal: 0)
        XCTAssertEqual(total, 15)
        // 30 s at the wall, then the first reading of the next length.
        rhythm.addStrokeSample(time: 62.5, totalStrokes: total + 1)
        total += 1
        XCTAssertFalse(rhythm.isResting(at: 62.5))
        XCTAssertNil(rhythm.strokesPerMinute(at: 62.5), "one reading after a rest is not a rate")
        // Swimming again at 40.
        swim(&rhythm, from: 62.5, seconds: 30, strokesPerMinute: 40, startingTotal: total)
        // If the rest leaked into the window this would read far below 40.
        XCTAssertEqual(rhythm.strokesPerMinute(at: 92.5) ?? 0, 40, accuracy: 2.5)
        // 30 s + 30 s of swimming; the 32.5 s gap is not swimming.
        XCTAssertEqual(rhythm.strokeSwimmingSeconds, 60, accuracy: 0.01)
        XCTAssertEqual(rhythm.totalStrokes, 36)
        // The single stroke reported straight after the rest has no known
        // duration, so it is in the total but not in the rate.
        XCTAssertEqual(rhythm.strokesWhileSwimming, 35)
    }

    func testAReadingDeliveredLateDoesNotLookLikeARest() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        // Each reading reaches the app 6 s after the strokes it describes.
        swim(&rhythm, from: 0, seconds: 30, strokesPerMinute: 30, startingTotal: 0, delay: 6)
        // 12 s after the last stroke's own time, but only 6 s after hearing of it.
        XCTAssertFalse(rhythm.isResting(at: 42))
        XCTAssertTrue(rhythm.isResting(at: 44.5))
        // The rate itself is worked out on the data's own times.
        XCTAssertEqual(rhythm.strokesPerMinute(at: 36) ?? 0, 30, accuracy: 2)
    }

    func testMarkSwimmingStartedGivesAGracePeriodAndTimesTheFirstStrokes() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 100)
        XCTAssertFalse(rhythm.isResting(at: 107), "just pushed off: counts as swimming")
        XCTAssertTrue(rhythm.isResting(at: 109), "but not for ever")

        rhythm.markSwimmingStarted(at: 200)
        rhythm.addStrokeSample(time: 204, totalStrokes: 2)
        // The first strokes are timed from the mark, so they count.
        XCTAssertEqual(rhythm.strokeSwimmingSeconds, 4, accuracy: 1e-9)
        XCTAssertEqual(rhythm.strokesWhileSwimming, 2)
    }

    func testMarkSwimmingStartedMidSwimKeepsTheWindow() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 30, strokesPerMinute: 30, startingTotal: 0)
        let before = rhythm.strokesPerMinute(at: 30)
        rhythm.markSwimmingStarted(at: 31)
        XCTAssertEqual(rhythm.strokesPerMinute(at: 31), before)
    }

    // MARK: Odd input

    func testTotalsThatDoNotGrowAreIgnored() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        rhythm.addStrokeSample(time: 3, totalStrokes: 2)
        rhythm.addStrokeSample(time: 5, totalStrokes: 2) // no news
        rhythm.addStrokeSample(time: 6, totalStrokes: 1) // went backwards
        XCTAssertEqual(rhythm.totalStrokes, 2)
        XCTAssertEqual(rhythm.strokeSwimmingSeconds, 3, accuracy: 1e-9)
        // "No news" must not push the rest back either.
        XCTAssertTrue(rhythm.isResting(at: 11.5))
    }

    func testReadingsOutOfOrderNeverRunTimeBackwards() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        rhythm.addStrokeSample(time: 5, totalStrokes: 3)
        rhythm.addStrokeSample(time: 4, totalStrokes: 4) // stamped earlier than the last
        XCTAssertEqual(rhythm.totalStrokes, 4)
        XCTAssertEqual(rhythm.strokeSwimmingSeconds, 5, accuracy: 1e-9)
        XCTAssertEqual(rhythm.strokes(at: 5), 4)
        XCTAssertEqual(rhythm.strokes(at: 4.9), 0)
    }

    // MARK: Laps

    func testEachLapGetsItsStrokesAndTime() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        // Lap 1: 0–30 s at 30/min = 15 strokes. Rest 20 s. Lap 2: 50–78 s at 36/min.
        let afterOne = swim(&rhythm, from: 0, seconds: 30, strokesPerMinute: 30, startingTotal: 0)
        XCTAssertTrue(rhythm.addLap(start: 0, end: 30))
        rhythm.markSwimmingStarted(at: 50)
        swim(&rhythm, from: 50, seconds: 28, strokesPerMinute: 36, startingTotal: afterOne, every: 2)
        XCTAssertTrue(rhythm.addLap(start: 50, end: 78))

        XCTAssertEqual(rhythm.lapCount, 2)
        XCTAssertEqual(rhythm.laps[0], SwimLap(start: 0, end: 30, strokes: 15))
        XCTAssertEqual(rhythm.laps[1].duration, 28, accuracy: 1e-9)
        XCTAssertEqual(rhythm.laps[1].strokes, 16) // 28 s × 36/min = 16.8 → 16 whole strokes
        XCTAssertEqual(rhythm.laps.reduce(0) { $0 + $1.strokes }, rhythm.totalStrokes)
    }

    func testTheSameLapTwiceCountsOnce() {
        var rhythm = SwimRhythm()
        XCTAssertTrue(rhythm.addLap(start: 10, end: 40))
        XCTAssertFalse(rhythm.addLap(start: 10, end: 40))
        XCTAssertFalse(rhythm.addLap(start: 10.2, end: 40.1), "the same lap, re-read")
        XCTAssertFalse(rhythm.addLap(start: 50, end: 50), "a lap needs a duration")
        XCTAssertEqual(rhythm.lapCount, 1)
    }

    func testLapsAreKeptInTimeOrder() {
        var rhythm = SwimRhythm()
        rhythm.addLap(start: 60, end: 90)
        rhythm.addLap(start: 0, end: 30)
        rhythm.addLap(start: 30, end: 58)
        XCTAssertEqual(rhythm.laps.map(\.start), [0, 30, 60])
    }

    func testStrokesReportedAfterTheLapEventStillLandInThatLap() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        rhythm.addStrokeSample(time: 10, totalStrokes: 5)
        // The lap event arrives before the last strokes of the lap do.
        rhythm.addLap(start: 0, end: 30)
        XCTAssertEqual(rhythm.laps[0].strokes, 5)
        rhythm.addStrokeSample(time: 18, totalStrokes: 9, receivedAt: 33)
        rhythm.addStrokeSample(time: 29, totalStrokes: 14, receivedAt: 34)
        XCTAssertEqual(rhythm.laps[0].strokes, 14)
    }

    // MARK: Session averages

    func testPoolSummaryUsesLapsForDistanceTimeAndAverage() {
        var rhythm = SwimRhythm()
        var total = 0
        var t = 0.0
        // 4 lengths of 30 s at 30 strokes/min, 20 s at the wall after each.
        for _ in 0..<4 {
            rhythm.markSwimmingStarted(at: t)
            total = swim(&rhythm, from: t, seconds: 30, strokesPerMinute: 30, startingTotal: total)
            rhythm.addLap(start: t, end: t + 30)
            t += 50
        }
        let summary = rhythm.summary(startedAtMs: 1_800_000_000_000, durationSec: 200, location: .pool,
                                     poolLengthMeters: 25, reportedDistanceMeters: 97, targetStrokesPerMin: 30)
        XCTAssertEqual(summary.laps, 4)
        XCTAssertEqual(summary.distanceMeters, 100, "laps × pool length, not HealthKit's figure")
        XCTAssertEqual(summary.strokes, 60)
        XCTAssertEqual(summary.durationSec, 200)
        XCTAssertEqual(summary.swimmingSec, 120, accuracy: 1e-9)
        XCTAssertEqual(summary.avgStrokesPerMin ?? 0, 30, accuracy: 1e-9)
        XCTAssertEqual(summary.targetStrokesPerMin, 30)
        XCTAssertEqual(summary.poolLengthMeters, 25)
        XCTAssertEqual(summary.lapDetails.map(\.strokes), [15, 15, 15, 15])
    }

    func testAYardPoolIsReportedInMeters() {
        var rhythm = SwimRhythm()
        rhythm.addLap(start: 0, end: 30)
        rhythm.addLap(start: 40, end: 70)
        let summary = rhythm.summary(startedAtMs: 0, durationSec: 80, location: .pool,
                                     poolLengthMeters: 22.86, reportedDistanceMeters: nil, targetStrokesPerMin: nil)
        XCTAssertEqual(summary.distanceMeters, 45.72, accuracy: 1e-9)
    }

    func testPoolSwimWithNoLapsFallsBackToTheMeasuredDistance() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        swim(&rhythm, from: 0, seconds: 60, strokesPerMinute: 30, startingTotal: 0)
        let summary = rhythm.summary(startedAtMs: 0, durationSec: 70, location: .pool,
                                     poolLengthMeters: 25, reportedDistanceMeters: 50, targetStrokesPerMin: 0)
        XCTAssertEqual(summary.laps, 0)
        XCTAssertEqual(summary.distanceMeters, 50)
        XCTAssertEqual(summary.swimmingSec, 60, accuracy: 0.01)
        XCTAssertEqual(summary.avgStrokesPerMin ?? 0, 30, accuracy: 1)
        XCTAssertNil(summary.targetStrokesPerMin, "0 means no target")
    }

    func testOpenWaterSummaryUsesStrokeTimeAndTheMeasuredDistance() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        var total = swim(&rhythm, from: 0, seconds: 120, strokesPerMinute: 28, startingTotal: 0)
        // Treading water for a minute, then on again.
        rhythm.markSwimmingStarted(at: 180)
        total = swim(&rhythm, from: 180, seconds: 120, strokesPerMinute: 28, startingTotal: total)
        let summary = rhythm.summary(startedAtMs: 5, durationSec: 300, location: .openWater,
                                     poolLengthMeters: 25, reportedDistanceMeters: 412.3, targetStrokesPerMin: nil)
        XCTAssertEqual(summary.location, .openWater)
        XCTAssertNil(summary.poolLengthMeters, "open water has no pool length")
        XCTAssertEqual(summary.laps, 0)
        XCTAssertEqual(summary.distanceMeters, 412.3)
        XCTAssertEqual(summary.swimmingSec, 240, accuracy: 0.01)
        XCTAssertEqual(summary.avgStrokesPerMin ?? 0, 28, accuracy: 0.5)
        XCTAssertEqual(summary.strokes, total)
    }

    func testAlmostNoSwimmingHasNoAverage() {
        var rhythm = SwimRhythm()
        rhythm.markSwimmingStarted(at: 0)
        rhythm.addStrokeSample(time: 4, totalStrokes: 2)
        let summary = rhythm.summary(startedAtMs: 0, durationSec: 5, location: .pool,
                                     poolLengthMeters: 50, reportedDistanceMeters: nil, targetStrokesPerMin: nil)
        XCTAssertNil(summary.avgStrokesPerMin)
        XCTAssertEqual(summary.strokes, 2)
        XCTAssertEqual(summary.distanceMeters, 0)
    }

    func testSwimmingTimeNeverExceedsTheWorkoutTime() {
        var rhythm = SwimRhythm()
        rhythm.addLap(start: 0, end: 40)
        let summary = rhythm.summary(startedAtMs: 0, durationSec: 30, location: .pool,
                                     poolLengthMeters: 25, reportedDistanceMeters: nil, targetStrokesPerMin: nil)
        XCTAssertEqual(summary.swimmingSec, 30)
    }

    // MARK: What goes to the iPhone

    func testPayloadHasExactlyTheAgreedKeys() throws {
        let summary = SwimSummary(
            startedAtMs: 1_800_000_000_123.4, durationSec: 615.26, swimmingSec: 480.04, location: .pool,
            poolLengthMeters: 25, laps: 2, distanceMeters: 50, strokes: 31, avgStrokesPerMin: 29.96,
            targetStrokesPerMin: 30,
            lapDetails: [SwimLap(start: 0, end: 30.04, strokes: 15), SwimLap(start: 50, end: 81, strokes: 16)]
        )
        let payload = summary.payload
        XCTAssertEqual(Set(payload.keys), [
            "startedAtMs", "durationSec", "swimmingSec", "location", "poolLengthMeters", "laps",
            "distanceMeters", "strokes", "avgStrokesPerMin", "targetStrokesPerMin", "lapDetails",
        ])
        XCTAssertEqual(payload["startedAtMs"] as? Double, 1_800_000_000_123)
        XCTAssertEqual(payload["durationSec"] as? Double, 615.3)
        XCTAssertEqual(payload["swimmingSec"] as? Double, 480)
        XCTAssertEqual(payload["location"] as? String, "pool")
        XCTAssertEqual(payload["poolLengthMeters"] as? Double, 25)
        XCTAssertEqual(payload["laps"] as? Int, 2)
        XCTAssertEqual(payload["distanceMeters"] as? Double, 50)
        XCTAssertEqual(payload["strokes"] as? Int, 31)
        XCTAssertEqual(payload["avgStrokesPerMin"] as? Double, 30)
        XCTAssertEqual(payload["targetStrokesPerMin"] as? Int, 30)
        let laps = try XCTUnwrap(payload["lapDetails"] as? [[String: Any]])
        XCTAssertEqual(laps.count, 2)
        XCTAssertEqual(Set(laps[0].keys), ["durationSec", "strokes"])
        XCTAssertEqual(laps[0]["durationSec"] as? Double, 30)
        XCTAssertEqual(laps[1]["strokes"] as? Int, 16)
        XCTAssertEqual(SwimSummary.userInfoKey, "adagioSwimSummary")
    }

    func testPayloadLeavesOutWhatHasNoValueAndIsAPropertyList() {
        let summary = SwimSummary(
            startedAtMs: 1, durationSec: 100, swimmingSec: 80, location: .openWater, poolLengthMeters: nil,
            laps: 0, distanceMeters: 150.04, strokes: 40, avgStrokesPerMin: nil, targetStrokesPerMin: nil,
            lapDetails: []
        )
        let payload = summary.payload
        XCTAssertNil(payload["poolLengthMeters"])
        XCTAssertNil(payload["avgStrokesPerMin"])
        XCTAssertNil(payload["targetStrokesPerMin"])
        XCTAssertEqual(payload["location"] as? String, "openWater")
        XCTAssertEqual(payload["distanceMeters"] as? Double, 150.04, "to the centimetre")
        // WCSession.transferUserInfo and UserDefaults both need this.
        let wrapped = [SwimSummary.userInfoKey: payload]
        XCTAssertTrue(PropertyListSerialization.propertyList(wrapped, isValidFor: .binary))
    }

    // MARK: Rest-interval timer

    func testASetOfFourLapsThenRestThenPushOff() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 4, restSeconds: 30))
        XCTAssertEqual(timer.lapCompleted(end: 30, now: 30), [])
        XCTAssertEqual(timer.lapCompleted(end: 60, now: 60), [])
        XCTAssertEqual(timer.lapCompleted(end: 90, now: 90), [.lastLap], "three done: the next is the last")
        XCTAssertFalse(timer.isResting)
        XCTAssertEqual(timer.lapCompleted(end: 120, now: 120), [.rest])
        XCTAssertTrue(timer.isResting)
        XCTAssertEqual(timer.setsCompleted, 1)
        XCTAssertEqual(timer.restRemaining(at: 130) ?? -1, 20, accuracy: 1e-9)
        XCTAssertEqual(timer.tick(now: 149), [])
        XCTAssertEqual(timer.tick(now: 150), [.pushOff])
        XCTAssertFalse(timer.isResting)
        XCTAssertNil(timer.restRemaining(at: 151))
        XCTAssertEqual(timer.tick(now: 151), [], "push off is signalled once")
        // The next set starts from zero.
        XCTAssertEqual(timer.lapCompleted(end: 180, now: 180), [])
        XCTAssertEqual(timer.phase, .swimming(lapsDone: 1))
    }

    func testTheRestIsTimedFromTheTurnNotFromWhenTheNewsArrived() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 1, restSeconds: 20))
        // The lap ended at 100; the event reached the app at 106.
        XCTAssertEqual(timer.lapCompleted(end: 100, now: 106), [.rest])
        XCTAssertEqual(timer.restRemaining(at: 106) ?? -1, 14, accuracy: 1e-9)
        XCTAssertEqual(timer.tick(now: 119.5), [])
        XCTAssertEqual(timer.tick(now: 120), [.pushOff])
    }

    func testALapEventThatArrivesAfterTheRestWouldBeOverStartsNoRest() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 2, restSeconds: 10))
        _ = timer.lapCompleted(end: 30, now: 30)
        XCTAssertEqual(timer.lapCompleted(end: 60, now: 75), [])
        XCTAssertFalse(timer.isResting)
        XCTAssertEqual(timer.setsCompleted, 1)
        XCTAssertEqual(timer.phase, .swimming(lapsDone: 0))
    }

    func testOneLapSetsRestEveryLapAndNeverSayLastLap() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 1, restSeconds: 15))
        XCTAssertEqual(timer.lapCompleted(end: 30, now: 30), [.rest])
        XCTAssertEqual(timer.tick(now: 45), [.pushOff])
        XCTAssertEqual(timer.lapCompleted(end: 75, now: 75), [.rest])
        XCTAssertEqual(timer.setsCompleted, 2)
    }

    func testTwoLapSetsSayLastLapAfterTheFirstLap() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 2, restSeconds: 15))
        XCTAssertEqual(timer.lapCompleted(end: 30, now: 30), [.lastLap])
        XCTAssertEqual(timer.lapCompleted(end: 60, now: 60), [.rest])
    }

    func testALapDuringTheRestIsTheFirstLapOfTheNextSet() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 2, restSeconds: 60))
        _ = timer.lapCompleted(end: 30, now: 30)
        XCTAssertEqual(timer.lapCompleted(end: 60, now: 60), [.rest])
        // The swimmer set off after 10 s instead of 60 and finished a lap.
        XCTAssertEqual(timer.lapCompleted(end: 100, now: 100), [.lastLap])
        XCTAssertEqual(timer.phase, .swimming(lapsDone: 1))
        XCTAssertEqual(timer.tick(now: 121), [], "the old rest is forgotten: no push off")
    }

    func testStrokesDuringARestEndItQuietly() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 1, restSeconds: 60))
        XCTAssertFalse(timer.strokesDuringRest(10), "not resting: nothing to end")
        _ = timer.lapCompleted(end: 30, now: 30)
        XCTAssertFalse(timer.strokesDuringRest(2), "a stroke or two is just settling at the wall")
        XCTAssertTrue(timer.isResting)
        XCTAssertTrue(timer.strokesDuringRest(3))
        XCTAssertFalse(timer.isResting)
        XCTAssertEqual(timer.tick(now: 90), [], "no push-off signal for someone already swimming")
    }

    func testNoRestPlannedStillSaysLastLap() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 3, restSeconds: 0))
        XCTAssertEqual(timer.lapCompleted(end: 30, now: 30), [])
        XCTAssertEqual(timer.lapCompleted(end: 60, now: 60), [.lastLap])
        XCTAssertEqual(timer.lapCompleted(end: 90, now: 90), [])
        XCTAssertFalse(timer.isResting)
        XCTAssertEqual(timer.setsCompleted, 1)
    }

    func testEndRestAndSillyPlans() {
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 0, restSeconds: -5))
        XCTAssertEqual(timer.plan, SwimIntervalPlan(lapsPerSet: 1, restSeconds: 0), "clamped to something usable")

        timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 1, restSeconds: 30))
        _ = timer.lapCompleted(end: 10, now: 10)
        timer.endRest()
        XCTAssertFalse(timer.isResting)
        XCTAssertEqual(timer.tick(now: 100), [])
    }

    // MARK: A whole made-up swim

    /// Two sets of 4 × 25 m with 30 s rest, the way SwimWorkoutManager drives
    /// the two pieces together: strokes into the rhythm, laps into both.
    func testAWholePoolSwimWithIntervals() {
        var rhythm = SwimRhythm()
        var timer = SwimIntervalTimer(plan: SwimIntervalPlan(lapsPerSet: 4, restSeconds: 30))
        var signals: [String] = []
        var total = 0
        var t = 0.0
        var restingSecondsSeen = 0

        rhythm.markSwimmingStarted(at: t)
        for set in 0..<2 {
            for lap in 0..<4 {
                // One length: 30 s at 26 strokes/min (13 strokes), read every 2.5 s.
                total = swim(&rhythm, from: t, seconds: 30, strokesPerMinute: 26, startingTotal: total)
                if lap == 2 {
                    // Mid-set, well into the swim: a live rate is showing.
                    XCTAssertEqual(rhythm.strokesPerMinute(at: t + 30) ?? 0, 26, accuracy: 3)
                }
                t += 30
                XCTAssertTrue(rhythm.addLap(start: t - 30, end: t))
                // The lap event reaches the app 2 s after the turn.
                signals += timer.lapCompleted(end: t, now: t + 2).map { "\(set):\($0.rawValue)" }
            }
            // At the wall: tick once a second until the rest is over.
            var now = t + 2
            while timer.isResting {
                if rhythm.isResting(at: now) { restingSecondsSeen += 1 }
                now += 1
                signals += timer.tick(now: now).map { "\(set):\($0.rawValue)" }
            }
            rhythm.markSwimmingStarted(at: now)
            t = now
        }

        XCTAssertEqual(signals, ["0:lastLap", "0:rest", "0:pushOff", "1:lastLap", "1:rest", "1:pushOff"])
        XCTAssertGreaterThan(restingSecondsSeen, 30, "no strokes at the wall: the metronome would be quiet")

        let summary = rhythm.summary(startedAtMs: 0, durationSec: t, location: .pool, poolLengthMeters: 25,
                                     reportedDistanceMeters: nil, targetStrokesPerMin: 26)
        XCTAssertEqual(summary.laps, 8)
        XCTAssertEqual(summary.distanceMeters, 200)
        XCTAssertEqual(summary.swimmingSec, 8 * 30, accuracy: 1e-6)
        XCTAssertEqual(summary.avgStrokesPerMin ?? 0, 26, accuracy: 1e-6)
        XCTAssertEqual(summary.lapDetails.count, 8)
        XCTAssertEqual(summary.lapDetails.reduce(0) { $0 + $1.strokes }, summary.strokes)
        for lap in summary.lapDetails {
            XCTAssertEqual(lap.duration, 30, accuracy: 1e-9)
            XCTAssertEqual(lap.strokes, 13)
        }
    }
}
