import XCTest
@testable import AdagioCore

final class BeatScheduleTests: XCTestCase {
    // MARK: Grid

    func testBeatTimesAreExactMultiplesOfThePeriod() {
        let period = BeatMath.stepPeriod(spm: 170, everyStep: true) // 0.35294… s
        let grid = BeatSchedule(anchorTime: 1000, period: period)
        XCTAssertEqual(grid.time(ofBeat: 0), 1000)
        XCTAssertEqual(grid.time(ofBeat: 1), 1000 + period, accuracy: 1e-12)
        XCTAssertEqual(grid.time(ofBeat: -3), 1000 - 3 * period, accuracy: 1e-12)
        XCTAssertEqual(grid.bpm, 170, accuracy: 1e-9)
    }

    /// The reason BeatClock exists: 30 minutes at 170 spm must end exactly
    /// where the maths says, not 0.3 s late like a period rounded to 353 ms.
    func testNoDriftOverThirtyMinutes() {
        let spm = 170.0
        let period = BeatMath.stepPeriod(spm: spm, everyStep: true)
        let grid = BeatSchedule(anchorTime: 5_000.123, period: period)
        let beats = Int(spm * 30) // 5,100 beats
        let expectedEnd = 5_000.123 + 30 * 60
        XCTAssertEqual(grid.time(ofBeat: beats), expectedEnd, accuracy: 1e-6)

        // For comparison, the old way (whole milliseconds, added up) is far off.
        let roundedMs = (period * 1000).rounded() // 353
        let oldEnd = 5_000.123 + Double(beats) * roundedMs / 1000
        XCTAssertGreaterThan(abs(oldEnd - expectedEnd), 0.25)
    }

    func testNextNearestPhaseAndError() {
        let grid = BeatSchedule(anchorTime: 10, period: 0.5)
        XCTAssertEqual(grid.nextBeatIndex(atOrAfter: 10), 0)
        XCTAssertEqual(grid.nextBeatIndex(atOrAfter: 10.01), 1)
        XCTAssertEqual(grid.nextBeatIndex(atOrAfter: 9.99), 0)
        XCTAssertEqual(grid.nextBeatIndex(atOrAfter: 11.0), 2)
        XCTAssertEqual(grid.nearestBeatIndex(to: 10.24), 0)
        XCTAssertEqual(grid.nearestBeatIndex(to: 10.26), 1)
        XCTAssertEqual(grid.phase(at: 10.25), 0.5, accuracy: 1e-9)
        XCTAssertEqual(grid.phase(at: 9.9), 0.8, accuracy: 1e-9)
        XCTAssertEqual(grid.error(at: 10.1), 0.1, accuracy: 1e-9)
        XCTAssertEqual(grid.error(at: 10.4), -0.1, accuracy: 1e-9)
    }

    // MARK: Tempo changes

    func testRetimeKeepsTheBoundaryBeatAndChangesLaterGaps() {
        let old = BeatSchedule(anchorTime: 0, period: 0.4)
        let new = old.retimed(period: 0.3, fromBeat: 10)
        XCTAssertEqual(new.time(ofBeat: 10), old.time(ofBeat: 10), accuracy: 1e-12)
        XCTAssertEqual(new.time(ofBeat: 11) - new.time(ofBeat: 10), 0.3, accuracy: 1e-12)
        XCTAssertEqual(new.time(ofBeat: 20), 4.0 + 10 * 0.3, accuracy: 1e-12)
    }

    func testAlignedMovesByTheSmallestAmount() {
        let grid = BeatSchedule(anchorTime: 0, period: 0.5)
        let tappedLate = grid.aligned(toBeatAt: 3.1) // nearest beat was 3.0
        XCTAssertEqual(tappedLate.anchorTime, 0.1, accuracy: 1e-9)
        XCTAssertEqual(tappedLate.error(at: 3.1), 0, accuracy: 1e-9)
        let tappedEarly = grid.aligned(toBeatAt: 3.4) // nearest beat was 3.5
        XCTAssertEqual(tappedEarly.anchorTime, -0.1, accuracy: 1e-9)
    }

    // MARK: BeatMath

    func testStepPeriod() {
        XCTAssertEqual(BeatMath.stepPeriod(spm: 180, everyStep: true), 1.0 / 3, accuracy: 1e-12)
        XCTAssertEqual(BeatMath.stepPeriod(spm: 180, everyStep: false), 2.0 / 3, accuracy: 1e-12)
    }

    func testMusicPeriodPicksTheNearestOctave() {
        let everyStep170 = BeatMath.stepPeriod(spm: 170, everyStep: true)
        // 85 BPM song, beat wanted on every step at 170: double time.
        XCTAssertEqual(60 / BeatMath.musicPeriod(songBpm: 85, wantedPeriod: everyStep170), 170, accuracy: 1e-9)
        // 172 BPM song: used as is (the beat follows the song, 172, not the 170 target).
        XCTAssertEqual(60 / BeatMath.musicPeriod(songBpm: 172, wantedPeriod: everyStep170), 172, accuracy: 1e-9)
        // Every other step at 170 (85 beats a minute) with a 172 BPM song: half time.
        let otherStep170 = BeatMath.stepPeriod(spm: 170, everyStep: false)
        XCTAssertEqual(60 / BeatMath.musicPeriod(songBpm: 172, wantedPeriod: otherStep170), 86, accuracy: 1e-9)
        // Nonsense in: fall back to what was wanted.
        XCTAssertEqual(BeatMath.musicPeriod(songBpm: 0, wantedPeriod: 0.4), 0.4)
        // 110 BPM for every step at 170 would be 220 a minute (0.27 s): too fast
        // for the Watch, so it stays at the song's own 110.
        XCTAssertEqual(60 / BeatMath.musicPeriod(songBpm: 110, wantedPeriod: everyStep170), 110, accuracy: 1e-9)
        XCTAssertGreaterThanOrEqual(BeatMath.musicPeriod(songBpm: 239, wantedPeriod: 0.2), BeatMath.minimumMusicPeriod)
    }

    func testAlignTapsFindsThePhaseEvenWithSkippedBeatsAndJitter() {
        let period = 60.0 / 128
        let truePhase = 0.137 // seconds after each multiple of the period
        // Taps on beats 0, 1, 2, 4, 5, 7 (two skipped), each a few ms off.
        let jitter = [0.004, -0.006, 0.002, -0.003, 0.005, -0.002]
        let beats = [0, 1, 2, 4, 5, 7]
        let base = 2_000.0
        let anchor = (base / period).rounded(.up) * period + truePhase
        let taps = zip(beats, jitter).map { anchor + Double($0) * period + $1 }
        let fit = BeatMath.alignTaps(taps, period: period)!
        XCTAssertEqual(fit.count, 6)
        // The fitted beat is within a couple of ms of the true beat nearest the last tap.
        XCTAssertEqual(fit.beatTime, anchor + 7 * period, accuracy: 0.003)
        XCTAssertLessThan(fit.spread, 0.01)
    }

    func testAlignTapsHandlesTapsAroundThePhaseWrap() {
        // Taps just before and just after the grid's "zero": a plain average
        // of phases would land half a beat off; the circular mean must not.
        let period = 0.5
        let taps = [10.0 - 0.01, 10.5 + 0.01, 11.0 - 0.01, 11.5 + 0.01]
        let fit = BeatMath.alignTaps(taps, period: period)!
        XCTAssertEqual(fit.beatTime, 11.5, accuracy: 0.001)
    }

    func testAlignTapsNeedsEnoughTapsAndReportsMessyTapping() {
        XCTAssertNil(BeatMath.alignTaps([1, 1.5, 2], period: 0.5))
        let messy = BeatMath.alignTaps([1.0, 1.13, 1.61, 1.87, 2.3], period: 0.5)!
        XCTAssertGreaterThan(messy.spread, 0.05)
    }

    func testTapTempo() {
        XCTAssertNil(BeatMath.tapTempo([1, 1.5]))
        XCTAssertEqual(BeatMath.tapTempo([0, 0.5, 1.0, 1.5, 2.0])!, 120, accuracy: 1e-9)
        // One missed tap doesn't throw the median off.
        XCTAssertEqual(BeatMath.tapTempo([0, 0.5, 1.0, 2.0, 2.5, 3.0])!, 120, accuracy: 1e-9)
    }

    // MARK: Output timing

    func testCommandTimeAppliesLatencyAndNudge() {
        let phone = BeatOutputTiming(latency: 0.005, nudge: 0)
        XCTAssertEqual(phone.commandTime(forBeatAt: 100), 99.995, accuracy: 1e-12)
        let headphones = BeatOutputTiming(latency: 0.180, nudge: 0.050)
        XCTAssertEqual(headphones.commandTime(forBeatAt: 100), 99.870, accuracy: 1e-12)
    }
}

final class BeatLookaheadTests: XCTestCase {
    /// Simulates 30 minutes of an unreliable 50 ms timer (random lateness up
    /// to 120 ms) and checks every beat is scheduled exactly once, on the grid.
    func testThirtyMinutesWithALateTimerSchedulesEveryBeatOnceAndOnTime() {
        let period = BeatMath.stepPeriod(spm: 170, everyStep: true)
        let grid = BeatSchedule(anchorTime: 100, period: period)
        var lookahead = BeatLookahead(schedule: grid, timing: .init(latency: 0.005), horizon: 0.2)
        var generator = SeededGenerator(seed: 42)
        var now = 99.9
        var scheduled: [BeatLookahead.Due] = []
        while now < 100 + 30 * 60 {
            scheduled += lookahead.due(now: now)
            now += 0.05 + Double.random(in: 0...0.12, using: &generator)
        }
        XCTAssertGreaterThan(scheduled.count, 5_000)
        for (i, due) in scheduled.enumerated() {
            XCTAssertEqual(due.beat, i, "beat \(i) missing or duplicated")
            XCTAssertEqual(due.commandTime, grid.time(ofBeat: i) - 0.005, accuracy: 1e-9)
        }
        // The last beat is exactly where it should be after half an hour.
        let last = scheduled.last!
        XCTAssertEqual(grid.time(ofBeat: last.beat), 100 + Double(last.beat) * period, accuracy: 1e-9)
    }

    func testBpmChangeMidRunHasNoJumpDoubleOrGap() {
        let slow = BeatMath.stepPeriod(spm: 160, everyStep: true)
        let fast = BeatMath.stepPeriod(spm: 180, everyStep: true)
        var lookahead = BeatLookahead(schedule: BeatSchedule(anchorTime: 0, period: slow), horizon: 0.2)
        var times: [Double] = []
        var now = 0.0
        var changed = false
        while now < 20 {
            if !changed, now >= 10 {
                lookahead.setPeriod(fast, now: now)
                changed = true
            }
            times += lookahead.due(now: now).map(\.commandTime)
            now += 0.05
        }
        let gaps = zip(times.dropFirst(), times).map { $0 - $1 }
        // Every gap is exactly one of the two periods: no half beats, no doubles.
        for gap in gaps {
            XCTAssertTrue(abs(gap - slow) < 1e-9 || abs(gap - fast) < 1e-9, "unexpected gap \(gap)")
        }
        // Slow gaps first, then only fast ones.
        let firstFast = gaps.firstIndex { abs($0 - fast) < 1e-9 }!
        XCTAssertTrue(gaps[..<firstFast].allSatisfy { abs($0 - slow) < 1e-9 })
        XCTAssertTrue(gaps[firstFast...].allSatisfy { abs($0 - fast) < 1e-9 })
        // The change takes effect within one beat plus the look-ahead window.
        XCTAssertLessThan(times[firstFast], 10 + slow + 0.2 + 0.05)
    }

    func testGuideBurstPlaysExactlyTheRequestedBeats() {
        var lookahead = BeatLookahead(schedule: BeatSchedule(anchorTime: 1, period: 0.35), horizon: 0.2, count: 8)
        var beats: [Int] = []
        var now = 0.0
        while now < 10 {
            beats += lookahead.due(now: now).map(\.beat)
            now += 0.05
        }
        XCTAssertEqual(beats, Array(0..<8))
        XCTAssertTrue(lookahead.isFinished)
    }

    func testAfterALongStallOldBeatsAreSkippedNotPlayedInABurst() {
        var lookahead = BeatLookahead(schedule: BeatSchedule(anchorTime: 0, period: 0.4), horizon: 0.2)
        _ = lookahead.due(now: 0)
        // The app was in the background for 5 s.
        let due = lookahead.due(now: 5.03)
        XCTAssertEqual(due.count, 1)
        XCTAssertEqual(due[0].beat, 13) // 5.2 s: the next beat still ahead
        XCTAssertEqual(due[0].commandTime, 5.2, accuracy: 1e-9)
    }

    func testAlignDuringPlaybackNeverSchedulesTwoBeatsCloseTogether() {
        let period = 0.4
        var lookahead = BeatLookahead(schedule: BeatSchedule(anchorTime: 0, period: period), horizon: 0.2)
        var times: [Double] = []
        var now = 0.0
        var aligned = false
        while now < 8 {
            if !aligned, now >= 4 {
                lookahead.align(toBeatAt: 4.15) // the runner's taps say the beat is 150 ms later
                aligned = true
            }
            times += lookahead.due(now: now).map(\.commandTime)
            now += 0.05
        }
        let gaps = zip(times.dropFirst(), times).map { $0 - $1 }
        XCTAssertTrue(gaps.allSatisfy { $0 >= period * 0.5 - 1e-9 }, "two beats too close: \(gaps.min()!)")
        // After the change, beats sit on the tapped grid.
        let tapped = BeatSchedule(anchorTime: 4.15, period: period)
        XCTAssertEqual(tapped.error(at: times.last!), 0, accuracy: 1e-9)
    }

    /// Two outputs with different delays (haptic, Bluetooth click) are given
    /// one shared grid on a tempo change, and must stay exactly together.
    func testTwoOutputsShareOneGridAcrossATempoChange() {
        let start = BeatSchedule(anchorTime: 0, period: 0.4)
        var haptic = BeatLookahead(schedule: start, timing: .init(latency: 0.005), horizon: 0.2)
        var click = BeatLookahead(schedule: start, timing: .init(latency: 0.18), horizon: 0.2)
        var master = start
        var hapticBeats: [Int: Double] = [:]
        var clickBeats: [Int: Double] = [:]
        var now = 0.0
        var changed = false
        while now < 12 {
            if !changed, now >= 6 {
                let boundary = max(haptic.lastScheduled ?? Int.min, click.lastScheduled ?? Int.min)
                master = master.retimed(period: 0.35, fromBeat: boundary)
                haptic.setSchedule(master)
                click.setSchedule(master)
                changed = true
            }
            for due in haptic.due(now: now) { hapticBeats[due.beat] = due.commandTime + 0.005 }
            for due in click.due(now: now) { clickBeats[due.beat] = due.commandTime + 0.18 }
            now += 0.025
        }
        // Every beat both outputs played is perceived at the same moment.
        let shared = Set(hapticBeats.keys).intersection(clickBeats.keys)
        XCTAssertGreaterThan(shared.count, 25)
        for beat in shared {
            XCTAssertEqual(hapticBeats[beat]!, clickBeats[beat]!, accuracy: 1e-9, "beat \(beat)")
        }
        // No beat was played twice or skipped on either output.
        XCTAssertEqual(hapticBeats.keys.sorted(), Array(hapticBeats.keys.min()!...hapticBeats.keys.max()!))
        XCTAssertEqual(clickBeats.keys.sorted(), Array(clickBeats.keys.min()!...clickBeats.keys.max()!))
    }

    func testNudgeAndLatencyMoveTheCommandTime() {
        let grid = BeatSchedule(anchorTime: 10, period: 0.5)
        var late = BeatLookahead(schedule: grid, timing: .init(latency: 0, nudge: 0.1), horizon: 0.2)
        XCTAssertEqual(late.due(now: 9.95).first?.commandTime ?? -1, 10.1, accuracy: 1e-9)
        var bluetooth = BeatLookahead(schedule: grid, timing: .init(latency: 0.18, nudge: 0), horizon: 0.2)
        XCTAssertEqual(bluetooth.due(now: 9.7).first?.commandTime ?? -1, 9.82, accuracy: 1e-9)
    }
}

/// Deterministic random numbers, so a failing test can be reproduced.
struct SeededGenerator: RandomNumberGenerator {
    private var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
}

final class BeatLookaheadResyncTests: XCTestCase {
    /// Footfall sync replaces the grid many times a minute. Beats must stay
    /// on whatever grid is current, never doubled up, never bunched.
    func testReplacingTheGridRepeatedlyNeverDoublesABeat() {
        var grid = BeatSchedule(anchorTime: 0, period: 0.36)
        var lookahead = BeatLookahead(schedule: grid, horizon: 0.2)
        var times: [Double] = []
        var now = 0.0
        var step = 0
        while now < 30 {
            if step % 14 == 13 {
                // A new grid: slightly different tempo, phase moved by up to 40 ms.
                let period = 0.36 * (1 + 0.02 * sin(Double(step)))
                let shift = 0.04 * cos(Double(step) * 1.7)
                let next = grid.nextBeatIndex(atOrAfter: now)
                let fresh = BeatSchedule(anchorTime: grid.time(ofBeat: next) + shift, period: period)
                lookahead.resync(to: fresh, now: now)
                grid = fresh
            }
            for due in lookahead.due(now: now) {
                times.append(due.commandTime)
                // Each beat sits on the grid that was current when it was queued.
                XCTAssertEqual(grid.error(at: due.commandTime), 0, accuracy: 1e-9)
            }
            now += 0.025
            step += 1
        }
        let gaps = zip(times.dropFirst(), times).map { $0 - $1 }
        XCTAssertGreaterThan(times.count, 70)
        XCTAssertGreaterThanOrEqual(gaps.min()!, 0.36 * 0.5 - 1e-9)
        XCTAssertLessThanOrEqual(gaps.max()!, 0.36 * 1.6)
    }
}
