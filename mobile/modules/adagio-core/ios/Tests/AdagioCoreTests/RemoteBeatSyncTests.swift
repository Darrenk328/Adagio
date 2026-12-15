import XCTest
@testable import AdagioCore

// A pretend Garmin: its own clock (a different zero, running slightly fast
// or slow), a Bluetooth link with random delays each way, and the same
// little bit of logic the real watch would need (see the Monkey C in
// docs/overnight/notes/footfall-v2.md).

/// The link: every message takes `floor` plus a random extra (seconds).
struct PretendLink {
    var floorUp = 0.025
    var extraUp = 0.055
    var floorDown = 0.025
    var extraDown = 0.055
    /// Share of messages that never arrive.
    var loss = 0.0

    /// "80 ms mean, 40 ms jitter" each way: 25 ms at best, 80 ms on average, standard deviation 39 ms.
    static let typical = PretendLink()
    /// Slow and uneven on the way back (watch -> phone), as Garmin links often are.
    static let lopsided = PretendLink(floorUp: 0.030, extraUp: 0.040, floorDown: 0.060, extraDown: 0.150)
    /// Hopeless: a quarter of a second at best, often over half a second.
    static let hopeless = PretendLink(floorUp: 0.250, extraUp: 0.300, floorDown: 0.250, extraDown: 0.300)

    /// The extra is the sum of two exponentials: mostly short, sometimes long.
    func delay(up: Bool, random: inout SeededRandom) -> Double {
        let mean = up ? extraUp : extraDown
        let extra = -(mean / 2) * (log(max(random.uniform(), 1e-12)) + log(max(random.uniform(), 1e-12)))
        return (up ? floorUp : floorDown) + extra
    }
}

/// The watch: answers pings, takes grids, and knows when it would buzz.
struct PretendWatch {
    /// Watch timer (seconds) = phone time * (1 + drift) + offset.
    var offset = 5021.337
    var drift = 20e-6
    /// The grid it is buzzing on, in its own milliseconds. Starts free-running.
    var periodMs = 60_000.0 / 170
    var anchorMs = 0.0
    var gridsTaken = 0

    func timerMs(atPhoneTime t: Double) -> Double { (t * (1 + drift) + offset) * 1000 }
    func phoneTime(forTimerMs ms: Double) -> Double { (ms / 1000 - offset) / (1 + drift) }

    /// What the Monkey C does with a message; returns the reply, if any.
    mutating func receive(_ message: RemoteBeatMessage, atPhoneTime t: Double) -> RemoteBeatMessage? {
        let now = timerMs(atPhoneTime: t)
        switch message {
        case let .ping(id):
            return .pong(id: id, receivedMs: now, sentMs: now + 2)
        case let .grid(seq, period, anchor):
            periodMs = period
            anchorMs = anchor
            gridsTaken += 1
            return .ack(seq: seq, receivedMs: now, sentMs: now + 2)
        case .free, .pong, .ack:
            return nil
        }
    }

    /// The watch's beats as a grid on the phone's clock (the truth, which the phone never sees).
    var beatsOnPhoneClock: BeatSchedule {
        BeatSchedule(anchorTime: phoneTime(forTimerMs: anchorMs), period: periodMs / 1000 / (1 + drift))
    }
}

struct RemoteRun {
    struct Sample {
        var time: Double
        /// Watch beat minus wanted beat (seconds): the part this scheme is responsible for.
        var gridError: Double
        /// What the estimator said its uncertainty was (nil = no estimate yet).
        var uncertainty: Double?
        /// The estimator's real error (estimate minus truth), seconds.
        var clockError: Double?
        /// True once the watch has taken a grid from the phone.
        var synced: Bool
    }

    var samples: [Sample] = []
    /// When each grid message was sent, and how far it moved the beat.
    var grids: [(time: Double, nudge: Double?)] = []
    var pings = 0
    var holds: [RemoteNudgePlanner.Hold: Int] = [:]
    var finalEstimate: ClockOffsetEstimator.Estimate?

    func after(_ t: Double) -> [Sample] { samples.filter { $0.time >= t && $0.synced } }
    func rms(after t: Double) -> Double {
        let errors = after(t).map(\.gridError)
        return errors.isEmpty ? .nan : (errors.reduce(0) { $0 + $1 * $1 } / Double(errors.count)).squareRoot()
    }
}

enum RemoteSimulator {
    static let startTime = 48_213.37

    /// Runs the phone side against the pretend watch. `target` gives the
    /// grid the beats should be on at each moment (phone clock).
    static func run(duration: Double, link: PretendLink, seed: UInt64, watch: PretendWatch = PretendWatch(),
                    sync: RemoteHapticSync = RemoteHapticSync(), tick: Double = 0.1,
                    target: (Double) -> BeatSchedule?,
                    watchGridProbe: ((BeatSchedule?) -> Void)? = nil) -> RemoteRun {
        var random = SeededRandom(seed: seed)
        var watch = watch
        var sync = sync
        var result = RemoteRun()
        // Messages in flight: (arrives at, going up to the watch?, message).
        var inFlight: [(at: Double, up: Bool, message: RemoteBeatMessage)] = []
        var t = startTime
        // The free-running watch grid starts somewhere unrelated to the feet.
        watch.anchorMs = watch.timerMs(atPhoneTime: t) + random.uniform(0, watch.periodMs)
        while t < startTime + duration {
            // Deliver what has arrived, in order.
            inFlight.sort { $0.at < $1.at }
            while let first = inFlight.first, first.at <= t {
                inFlight.removeFirst()
                if first.up {
                    if let reply = watch.receive(first.message, atPhoneTime: first.at), random.uniform() >= link.loss {
                        inFlight.append((first.at + 0.002 + link.delay(up: false, random: &random), false, reply))
                        inFlight.sort { $0.at < $1.at }
                    }
                } else {
                    sync.receive(first.message, now: first.at)
                }
            }
            // (For the end-to-end test: the watch's real beats, if it has taken a grid.)
            watchGridProbe?(watch.gridsTaken > 0 ? watch.beatsOnPhoneClock : nil)
            let wanted = target(t)
            for message in sync.tick(target: wanted, now: t) {
                if case .ping = message { result.pings += 1 }
                if case .grid = message { result.grids.append((t - startTime, sync.lastNudge)) }
                if random.uniform() >= link.loss {
                    inFlight.append((t + link.delay(up: true, random: &random), true, message))
                }
            }
            if let why = sync.lastHold { result.holds[why, default: 0] += 1 }
            if let wanted {
                let beat = wanted.time(ofBeat: wanted.nearestBeatIndex(to: t))
                let estimate = sync.estimate(at: t)
                let trueOffset = watch.timerMs(atPhoneTime: t) / 1000 - t
                result.samples.append(.init(time: t - startTime, gridError: -watch.beatsOnPhoneClock.error(at: beat),
                                            uncertainty: estimate?.uncertainty,
                                            clockError: estimate.map { $0.offset - trueOffset },
                                            synced: watch.gridsTaken > 0))
            }
            t += tick
        }
        result.finalEstimate = sync.estimate(at: t)
        return result
    }
}

final class RemoteBeatSyncTests: XCTestCase {
    private let seeds = FootfallSeeds.independent(20)
    private let steady = BeatSchedule(anchorTime: RemoteSimulator.startTime + 0.123, period: 60.0 / 170)

    // MARK: Messages

    func testMessagesRoundTripThroughDictionaries() {
        let all: [RemoteBeatMessage] = [.ping(id: 7), .pong(id: 7, receivedMs: 5_021_337, sentMs: 5_021_341),
                                        .grid(seq: 3, periodMs: 352.94, anchorMs: 5_024_001),
                                        .ack(seq: 3, receivedMs: 5_024_100, sentMs: 5_024_103), .free]
        for message in all {
            XCTAssertEqual(RemoteBeatMessage(dictionary: message.dictionary), message)
        }
        XCTAssertEqual(RemoteBeatMessage.grid(seq: 3, periodMs: 352.94, anchorMs: 10).dictionary["fs"] as? String, "grid")
        XCTAssertEqual(RemoteBeatMessage.grid(seq: 3, periodMs: 352.94, anchorMs: 10).dictionary["p"] as? Double, 352.94)
        // The anchor goes out as a whole number of milliseconds.
        XCTAssertEqual(RemoteBeatMessage.grid(seq: 3, periodMs: 352.94, anchorMs: 5_024_000.6).dictionary["a"] as? Int, 5_024_001)
        // The watch sends whole numbers as integers: they must be read too.
        XCTAssertEqual(RemoteBeatMessage(dictionary: ["fs": "pong", "id": 2, "rx": 100, "tx": 104]),
                       .pong(id: 2, receivedMs: 100, sentMs: 104))
        // Not ours, or broken: ignored, never a crash.
        XCTAssertNil(RemoteBeatMessage(dictionary: ["cue": "faster"]))
        XCTAssertNil(RemoteBeatMessage(dictionary: ["fs": "pong", "id": 2]))
        XCTAssertNil(RemoteBeatMessage(dictionary: ["fs": "grid", "seq": 1, "p": 0, "a": 5]))
    }

    // MARK: Clock offset

    /// Feeds `count` round trips over a link and returns the estimate and its true error.
    private func estimate(link: PretendLink, count: Int, seed: UInt64, drift: Double = 20e-6)
        -> (estimate: ClockOffsetEstimator.Estimate?, error: Double) {
        var random = SeededRandom(seed: seed)
        let watch = PretendWatch(drift: drift)
        var estimator = ClockOffsetEstimator()
        var t = RemoteSimulator.startTime
        for _ in 0..<count {
            let arrive = t + link.delay(up: true, random: &random)
            let reply = arrive + 0.002
            let back = reply + link.delay(up: false, random: &random)
            estimator.addRoundTrip(phoneSent: t, watchReceivedMs: watch.timerMs(atPhoneTime: arrive),
                                   watchSentMs: watch.timerMs(atPhoneTime: reply), phoneReceived: back)
            t += 1
        }
        let result = estimator.estimate(at: t)
        let truth = watch.timerMs(atPhoneTime: t) / 1000 - t
        return (result, (result?.offset ?? .nan) - truth)
    }

    func testOffsetEstimateIsAlwaysInsideItsOwnUncertainty() {
        // The uncertainty is a hard limit, so this must hold for every seed
        // and every link, lopsided ones included.
        for link in [PretendLink.typical, .lopsided, .hopeless] {
            for count in [3, 6, 12, 40] {
                for seed in seeds {
                    let (result, error) = estimate(link: link, count: count, seed: seed)
                    guard let result else { XCTFail("no estimate after \(count) round trips"); continue }
                    XCTAssertLessThanOrEqual(abs(error), result.uncertainty + 1e-9, "\(link) \(count)")
                }
            }
        }
    }

    func testOffsetUncertaintyOnATypicalLink() {
        // 80 ms mean / 40 ms jitter each way. After the six-ping burst the
        // estimate is good to about +-25 ms (hard limit) and is really
        // within about 10 ms; forty pings bring the limit under 20 ms.
        func stats(_ count: Int) -> (uncertainty: Double, error: Double, worst: Double) {
            let all = seeds.map { estimate(link: .typical, count: count, seed: $0) }
            return (FootfallReport.median(all.compactMap { $0.estimate?.uncertainty }),
                    FootfallReport.median(all.map { abs($0.error) }), all.map { abs($0.error) }.max() ?? 1)
        }
        let six = stats(6)
        XCTAssertLessThan(six.uncertainty, 0.032)
        XCTAssertLessThan(six.error, 0.010)
        XCTAssertLessThan(six.worst, 0.030)
        let forty = stats(40)
        XCTAssertLessThan(forty.uncertainty, 0.023)
        XCTAssertLessThan(forty.error, 0.005)
        XCTAssertLessThan(forty.uncertainty, six.uncertainty)
    }

    func testBoundsBeatPlainNTPOnALopsidedLink() {
        // Slow, jittery replies fool the classic "middle of the round trip"
        // answer by half the difference between the two directions. The
        // walls only care about the luckiest trip each way.
        let all = seeds.map { estimate(link: .lopsided, count: 12, seed: $0) }
        let truthErrors = all.map { abs($0.error) }
        let ntpErrors = all.compactMap { item in item.estimate.map { abs($0.ntpMedianOffset - ($0.offset - item.error)) } }
        XCTAssertLessThan(FootfallReport.median(truthErrors), 0.6 * FootfallReport.median(ntpErrors))
        XCTAssertGreaterThan(FootfallReport.median(ntpErrors), 0.040)
    }

    func testNoEstimateBeforeThreeRoundTripsAndGarbageIsIgnored() {
        var estimator = ClockOffsetEstimator()
        XCTAssertNil(estimator.estimate(at: 10))
        estimator.addRoundTrip(phoneSent: 10, watchReceivedMs: 60_050, watchSentMs: 60_052, phoneReceived: 10.1)
        estimator.addRoundTrip(phoneSent: 11, watchReceivedMs: 61_040, watchSentMs: 61_042, phoneReceived: 11.09)
        XCTAssertNil(estimator.estimate(at: 12))
        // Reply "arrives" before it was sent, and a 30-second round trip: both ignored.
        estimator.addRoundTrip(phoneSent: 12, watchReceivedMs: 62_040, watchSentMs: 62_042, phoneReceived: 11.5)
        estimator.addRoundTrip(phoneSent: 12, watchReceivedMs: 62_040, watchSentMs: 62_042, phoneReceived: 42)
        XCTAssertNil(estimator.estimate(at: 13))
        estimator.addRoundTrip(phoneSent: 13, watchReceivedMs: 63_060, watchSentMs: 63_062, phoneReceived: 13.1)
        let result = estimator.estimate(at: 13.2)
        XCTAssertNotNil(result)
        // True offset is 50.0 s in this made-up data (latencies 40-60 ms out, 40-50 ms back).
        XCTAssertEqual(result?.offset ?? 0, 50.0, accuracy: 0.03)
        XCTAssertEqual(result?.roundTrips, 3)
    }

    func testUncertaintyGrowsWithAgeAndAWatchRestartIsNoticed() {
        var estimator = ClockOffsetEstimator()
        for i in 0..<5 {
            let t = 100.0 + Double(i)
            estimator.addRoundTrip(phoneSent: t, watchReceivedMs: (t + 50.03) * 1000, watchSentMs: (t + 50.032) * 1000,
                                   phoneReceived: t + 0.062)
        }
        let fresh = estimator.estimate(at: 105)
        let stale = estimator.estimate(at: 405)
        XCTAssertNotNil(fresh)
        // Five minutes at 50 parts per million = 15 ms more doubt.
        XCTAssertEqual((stale?.uncertainty ?? 0) - (fresh?.uncertainty ?? 0), 0.015, accuracy: 0.001)
        // The watch app restarts: its timer is now 20 s different. The old
        // walls contradict the new ones and must be dropped, not averaged in.
        for i in 0..<4 {
            let t = 410.0 + Double(i)
            estimator.addRoundTrip(phoneSent: t, watchReceivedMs: (t + 70.03) * 1000, watchSentMs: (t + 70.032) * 1000,
                                   phoneReceived: t + 0.062)
        }
        XCTAssertGreaterThanOrEqual(estimator.resets, 1)
        XCTAssertEqual(estimator.estimate(at: 414)?.offset ?? 0, 70.0, accuracy: 0.03)
    }

    // MARK: The whole scheme against the pretend watch

    func testTypicalLinkConvergesInsideTheUncertaintyAndThenStaysQuiet() {
        // A perfectly steady wanted grid, 80 ms mean / 40 ms jitter link.
        var settled: [Double] = []
        for seed in seeds {
            let run = RemoteSimulator.run(duration: 180, link: .typical, seed: seed) { _ in self.steady }
            XCTAssertFalse(run.grids.isEmpty, "the watch must get a grid")
            guard let first = run.grids.first else { continue }
            // The first grid goes out once the six-ping burst is in.
            XCTAssertLessThan(first.time, 25)
            XCTAssertNil(first.nudge)
            // From 5 s after the first grid arrives, to the end: the watch's
            // beat is never further from the wanted beat than the estimator's
            // own uncertainty at that moment.
            for sample in run.after(first.time + 5) {
                XCTAssertLessThanOrEqual(abs(sample.gridError), (sample.uncertainty ?? 0) + 0.001, "seed \(seed) t \(sample.time)")
            }
            settled.append(run.rms(after: 30))
            // It does not oscillate: after the first, corrections are few,
            // each smaller than the uncertainty allowed at the start...
            XCTAssertLessThanOrEqual(run.grids.count, 5, "seed \(seed): \(run.grids)")
            for later in run.grids.dropFirst() {
                XCTAssertLessThan(abs(later.nudge ?? 0), 0.040)
            }
            // ...and never two in a row that undo each other.
            let nudges = run.grids.compactMap(\.nudge)
            for (a, b) in zip(nudges, nudges.dropFirst()) where a * b < 0 {
                XCTAssertLessThan(abs(a + b), max(abs(a), abs(b)), "a correction reversed the one before: \(nudges)")
                XCTAssertGreaterThan(abs(a + b), 0.3 * min(abs(a), abs(b)), "ping-pong: \(nudges)")
            }
            // Rate limit: never two grid messages inside four seconds.
            for (a, b) in zip(run.grids, run.grids.dropFirst()) {
                XCTAssertGreaterThanOrEqual(b.time - a.time, 4.0 - 1e-9)
            }
            // Radio use: the burst, then a ping every 30 s.
            XCTAssertLessThanOrEqual(run.pings, 30 + 6)
        }
        if ProcessInfo.processInfo.environment["FOOTFALL_REPORT"] != nil {
            for (name, link) in [("typical", PretendLink.typical), ("lopsided", .lopsided), ("hopeless", .hopeless)] {
                let runs = seeds.map { seed in RemoteSimulator.run(duration: 180, link: link, seed: seed) { _ in self.steady } }
                let synced = runs.filter { !$0.grids.isEmpty }
                func mid(_ values: [Double]) -> Double { values.isEmpty ? .nan : FootfallReport.median(values) }
                print(String(format: "REMOTE %@: synced %d/%d, first grid at %.1f s (worst %.1f), grids per 3 min %.1f (most %d), pings %.0f, "
                             + "watch-vs-wanted RMS after 30 s %.1f ms (worst run %.1f, worst moment %.1f), uncertainty at end %.1f ms (worst %.1f), real clock error %.1f ms (worst %.1f)",
                             name, synced.count, runs.count, mid(synced.compactMap { $0.grids.first?.time }),
                             synced.compactMap { $0.grids.first?.time }.max() ?? .nan,
                             mid(synced.map { Double($0.grids.count) }), synced.map { $0.grids.count }.max() ?? 0,
                             mid(runs.map { Double($0.pings) }),
                             mid(synced.map { $0.rms(after: 30) }) * 1000, (synced.map { $0.rms(after: 30) }.max() ?? .nan) * 1000,
                             (synced.flatMap { $0.after(30).map { abs($0.gridError) } }.max() ?? .nan) * 1000,
                             mid(runs.compactMap { $0.finalEstimate?.uncertainty }) * 1000,
                             (runs.compactMap { $0.finalEstimate?.uncertainty }.max() ?? .nan) * 1000,
                             mid(runs.compactMap { $0.samples.last?.clockError }.map { abs($0) }) * 1000,
                             (runs.compactMap { $0.samples.last?.clockError }.map { abs($0) }.max() ?? .nan) * 1000))
            }
            for count in [3, 6, 12, 40] {
                let all = seeds.map { estimate(link: .typical, count: count, seed: $0) }
                print(String(format: "REMOTE clock after %d pings: uncertainty %.1f ms (worst %.1f), real error %.1f ms (worst %.1f)", count,
                             FootfallReport.median(all.compactMap { $0.estimate?.uncertainty }) * 1000,
                             (all.compactMap { $0.estimate?.uncertainty }.max() ?? 0) * 1000,
                             FootfallReport.median(all.map { abs($0.error) }) * 1000, (all.map { abs($0.error) }.max() ?? 0) * 1000))
            }
        }
        // In real numbers: about 5 ms RMS between the watch's beat and the wanted beat.
        XCTAssertLessThan(FootfallReport.median(settled), 0.010)
        XCTAssertLessThan(settled.max() ?? 1, 0.025)
    }

    func testHopelessJitterSendsNothing() {
        for seed in seeds {
            let run = RemoteSimulator.run(duration: 180, link: .hopeless, seed: seed) { _ in self.steady }
            XCTAssertTrue(run.grids.isEmpty, "seed \(seed): sent \(run.grids)")
            XCTAssertGreaterThan(run.holds[.tooUncertain] ?? 0, 1000)
            XCTAssertGreaterThan(run.finalEstimate?.uncertainty ?? 0, 0.2)
            // Still pinging now and then, in case the link gets better.
            XCTAssertGreaterThanOrEqual(run.pings, 30)
            XCTAssertLessThanOrEqual(run.pings, 30 + 6)
        }
    }

    func testLopsidedLinkIsEitherAccurateOrSilent() {
        // 30 ms at best going out, 60 ms at best (and very uneven) coming
        // back. The phone can't know those two numbers, so its honest
        // uncertainty is about 35 ms plus bad luck: right at the edge of
        // useful. Whatever it decides, the promise holds: if it sends, the
        // watch ends up inside the uncertainty it reported.
        for seed in seeds {
            let run = RemoteSimulator.run(duration: 180, link: .lopsided, seed: seed) { _ in self.steady }
            guard let first = run.grids.first else { continue }
            for sample in run.after(first.time + 5) {
                XCTAssertLessThanOrEqual(abs(sample.gridError), (sample.uncertainty ?? 0) + 0.001, "seed \(seed)")
            }
        }
    }

    func testKnowingTheLinksFloorMakesALopsidedLinkUsable() {
        // If a one-off measurement on the real watch shows that no message
        // is ever faster than 25 ms, telling the estimator so takes that
        // much doubt away, and the same link becomes usable.
        var clock = ClockOffsetEstimator.Config()
        clock.minOneWayLatency = 0.025
        var sent = 0
        for seed in seeds {
            let run = RemoteSimulator.run(duration: 180, link: .lopsided, seed: seed, sync: RemoteHapticSync(clock: clock)) { _ in self.steady }
            guard let first = run.grids.first else { continue }
            sent += 1
            for sample in run.after(first.time + 5) {
                // (Plus the planner's 5 ms margin: it leaves a clock correction
                // alone until it is bigger than the uncertainty by that much.)
                XCTAssertLessThanOrEqual(abs(sample.gridError), (sample.uncertainty ?? 0) + 0.006, "seed \(seed)")
            }
            // The middle of the walls is off by half the difference between the two floors (15 ms).
            XCTAssertLessThan(run.rms(after: 60), 0.035)
        }
        XCTAssertGreaterThanOrEqual(sent, seeds.count - 2)
    }

    func testLostMessagesAreSentAgainAndDoNoHarm() {
        var link = PretendLink.typical
        link.loss = 0.25
        for seed in seeds {
            let run = RemoteSimulator.run(duration: 240, link: link, seed: seed) { _ in self.steady }
            guard let first = run.grids.first else { XCTFail("nothing sent"); continue }
            // A lost grid or a lost ack costs one timeout (6 s) each time, so allow 40 s to settle.
            let late = run.after(max(40, first.time + 30))
            XCTAssertFalse(late.isEmpty, "seed \(seed): the watch never got a grid")
            for sample in late {
                XCTAssertLessThanOrEqual(abs(sample.gridError), (sample.uncertainty ?? 0) + 0.001, "seed \(seed) t \(sample.time)")
            }
        }
    }

    func testFollowsATempoChangeAndASlowlyDriftingRunner() {
        // The wanted grid speeds up by 2% at 60 s, and from 100 s creeps
        // later by 2 ms every second (a runner drifting off a fixed tempo).
        func wanted(_ t: Double) -> BeatSchedule {
            let seconds = t - RemoteSimulator.startTime
            var grid = steady
            if seconds >= 60 { grid = grid.retimedKeepingPhase(period: steady.period / 1.02, at: RemoteSimulator.startTime + 60) }
            if seconds >= 100 { grid = grid.shifted(by: 0.002 * (seconds - 100)) }
            return grid
        }
        for seed in seeds.prefix(10) {
            let run = RemoteSimulator.run(duration: 160, link: .typical, seed: seed, target: wanted)
            // 15 s after the tempo change the watch is on the new tempo...
            let afterChange = run.samples.filter { $0.time > 75 && $0.time < 100 && $0.synced }
            XCTAssertLessThan(afterChange.map { abs($0.gridError) }.max() ?? 1, 0.045, "seed \(seed)")
            // ...and during the drift it is corrected every few seconds, so
            // it never trails by much more than the tolerance plus the uncertainty.
            let drifting = run.samples.filter { $0.time > 110 && $0.synced }
            XCTAssertLessThan(drifting.map { abs($0.gridError) }.max() ?? 1, 0.050, "seed \(seed)")
            // (One message is enough for the drift: the new grid's tempo has the drift in it.)
            XCTAssertGreaterThanOrEqual(run.grids.filter { $0.time > 60 }.count, 2, "seed \(seed)")
        }
    }

    func testStopSendsFreeOnlyIfAGridWasEverSent() {
        var sync = RemoteHapticSync()
        XCTAssertNil(sync.stop())
        var watch = PretendWatch()
        var t = 1000.0
        // Six clean round trips, 30 ms each way.
        while sync.tracker.confirmed == nil, t < 1030 {
            for message in sync.tick(target: BeatSchedule(anchorTime: 1000, period: 0.35), now: t) {
                if let reply = watch.receive(message, atPhoneTime: t + 0.03) { sync.receive(reply, now: t + 0.062) }
            }
            t += 0.25
        }
        XCTAssertNotNil(sync.tracker.confirmed)
        XCTAssertEqual(sync.stop(), .free)
        XCTAssertNil(sync.tracker.confirmed)
        XCTAssertNotNil(sync.estimate(at: t), "the clock estimate survives a stop")
    }

    // MARK: Feet -> phone -> watch, end to end

    func testFootfallToWatchEndToEnd() {
        // Real chain: pretend runner -> noisy strikes -> v2 controller on the
        // phone's beat grid (grid mode, with the jump) -> this scheme -> watch.
        // Measured at every true footfall: how far is the WATCH's nearest
        // beat from the foot?
        var phoneRMS: [Double] = []
        var watchRMS: [Double] = []
        var uncertainty: [Double] = []
        var gridCounts: [Double] = []
        for seed in seeds.prefix(12) {
            var random = SeededRandom(seed: seed)
            let t0 = RemoteSimulator.startTime
            var footfalls: [Double] = []
            var t = t0 + 0.2
            while t < t0 + 150 {
                footfalls.append(t)
                t += 60.0 / 171 + 0.004 * random.gaussian()
            }
            let strikes = footfalls.map { $0 + 0.025 * random.gaussian() }
            var controller = FootfallSyncV2.grid(initialJump: true)
            var grid = BeatSchedule(anchorTime: t0 - random.uniform() * 0.35, period: 60.0 / 170)
            var rate = 1.0
            var nextStrike = 0
            var nextFoot = 0
            var phoneErrors: [Double] = []
            var watchErrors: [Double] = []
            var watchGrid: BeatSchedule?
            let run = RemoteSimulator.run(duration: 150, link: .typical, seed: seed &+ 1, tick: 0.05) { now in
                // Feed the controller every strike that has "arrived" (80 ms late).
                while nextStrike < strikes.count, strikes[nextStrike] + 0.08 <= now {
                    let at = strikes[nextStrike] + 0.08
                    let command = controller.update(footstrike: strikes[nextStrike], beats: grid, now: at)
                    grid = command.applied(to: grid, previousRate: rate, now: at)
                    rate = command.rate
                    nextStrike += 1
                }
                while nextFoot < footfalls.count, footfalls[nextFoot] <= now {
                    if footfalls[nextFoot] - t0 > 40 {
                        phoneErrors.append(grid.error(at: footfalls[nextFoot]))
                        if let watchGrid { watchErrors.append(watchGrid.error(at: footfalls[nextFoot])) }
                    }
                    nextFoot += 1
                }
                return grid
            } watchGridProbe: { watchGrid = $0 }
            func rms(_ values: [Double]) -> Double { (values.reduce(0) { $0 + $1 * $1 } / Double(max(1, values.count))).squareRoot() }
            XCTAssertGreaterThan(watchErrors.count, 200, "seed \(seed): the watch was never synced")
            phoneRMS.append(rms(phoneErrors))
            watchRMS.append(rms(watchErrors))
            uncertainty.append(run.finalEstimate?.uncertainty ?? 1)
            // The radio is not flooded: at most one grid every four seconds, usually far fewer.
            XCTAssertLessThanOrEqual(run.grids.count, 38)
            gridCounts.append(Double(run.grids.count))
        }
        let phone = FootfallReport.median(phoneRMS)
        let watch = FootfallReport.median(watchRMS)
        let doubt = FootfallReport.median(uncertainty)
        // The watch can't be better than the phone's own lock, and the clock
        // adds its share: the watch's foot-to-beat error stays inside
        // "phone's error plus the clock uncertainty".
        XCTAssertLessThan(watch, phone + doubt)
        XCTAssertLessThan(watch, 0.025)
        XCTAssertLessThan(watchRMS.max() ?? 1, 0.040)
        if ProcessInfo.processInfo.environment["FOOTFALL_REPORT"] != nil {
            print(String(format: "REMOTE end to end: phone RMS %.1f ms, watch RMS %.1f ms (worst %.1f), clock uncertainty %.1f ms, grid messages in 150 s: %.0f (most %.0f)",
                         phone * 1000, watch * 1000, (watchRMS.max() ?? 0) * 1000, doubt * 1000,
                         FootfallReport.median(gridCounts), gridCounts.max() ?? 0))
        }
    }
}
