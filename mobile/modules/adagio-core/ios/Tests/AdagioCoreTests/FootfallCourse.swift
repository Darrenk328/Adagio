import Foundation
@testable import AdagioCore

// Simulator extensions for sync v2: runs where the cadence changes on
// purpose (a hill, a surge, a walk break, traffic lights, slow drift).
// It reuses v1's `FootfallSimulation` so every v1 metric still works, and
// adds two: time to lock again after each event, and how far the rate was
// dragged while the cadence was changing.

/// Seeds for the v2 tests.
///
/// v1's seeds were 1...12. `SeededRandom` turns seed s into a starting point
/// s steps along ONE long list of random numbers, so seeds 1 and 3 give the
/// same sensor noise, just two numbers later: the "12 runs" were close to one
/// run repeated. These seeds are scattered far apart along the list instead,
/// so every run really is different.
enum FootfallSeeds {
    static func independent(_ count: Int) -> [UInt64] {
        (1...UInt64(count)).map { index in
            var z = index &* 0xD6E8_FEB8_6659_FD93
            z = (z ^ (z >> 32)) &* 0xD6E8_FEB8_6659_FD93
            return z ^ (z >> 32)
        }
    }

    /// The seeds the v2 tests and tables use.
    static let standard = independent(16)
}

/// Something that happens during a course, for the metrics.
struct CourseEvent {
    var name: String
    /// The cadence is changing between these two times (seconds from the start).
    var from: Double
    var to: Double
    /// From this time on a lock is possible again; nil if it is not expected (the hill's way down).
    var relockFrom: Double?
    /// Which way the cadence moves away from the beat: +1 faster, -1 slower, 0 = not moving away
    /// (coming back, or standing still).
    var away = 0.0
}

/// One made-up run with a cadence plan.
struct FootfallCourse {
    var name: String
    var mode: SyncOutputMode = .music
    var duration = 120.0
    /// The cadence plan: straight lines between (seconds, steps per minute) points.
    var cadence: [(t: Double, spm: Double)] = [(0, 170)]
    /// Standing still: no footfalls at all between these times.
    var stops: [ClosedRange<Double>] = []
    var strideNoise = 0.004
    var jitter = 0.025
    var missRate = 0.03
    var doubleRate = 0.03
    var latency = 0.08
    /// The beat's own tempo. It never changes: the pretend app does no re-matching.
    var beatBPM = 170.0
    var startPhase: Double?
    var events: [CourseEvent] = []
    /// How often the pretend app calls `idle` (seconds).
    var idleTick = 0.25

    func spm(at seconds: Double) -> Double {
        guard var previous = cadence.first else { return 170 }
        if seconds <= previous.t { return previous.spm }
        for point in cadence.dropFirst() {
            if seconds <= point.t {
                let share = (seconds - previous.t) / max(1e-9, point.t - previous.t)
                return previous.spm + share * (point.spm - previous.spm)
            }
            previous = point
        }
        return previous.spm
    }
}

enum FootfallCourses {
    /// A hill: cadence slides down 6% over 20 s, stays there for 60 s, slides back.
    static func hill(mode: SyncOutputMode, jitter: Double) -> FootfallCourse {
        FootfallCourse(name: "hill (-6% over 20 s, 60 s, back)", mode: mode, duration: 185,
                       cadence: [(0, 170), (40, 170), (60, 159.8), (120, 159.8), (140, 170)], jitter: jitter,
                       events: [CourseEvent(name: "down", from: 40, to: 60, relockFrom: nil, away: -1),
                                CourseEvent(name: "back", from: 120, to: 140, relockFrom: 140)])
    }

    /// A surge: 8% faster for 30 s (each change takes 2 s).
    static func surge(mode: SyncOutputMode, jitter: Double) -> FootfallCourse {
        FootfallCourse(name: "surge (+8% for 30 s)", mode: mode, duration: 115,
                       cadence: [(0, 170), (40, 170), (42, 183.6), (70, 183.6), (72, 170)], jitter: jitter,
                       events: [CourseEvent(name: "start", from: 40, to: 46, relockFrom: nil, away: 1),
                                CourseEvent(name: "end", from: 70, to: 76, relockFrom: 72)])
    }

    /// A 30 s walk break at 115 steps a minute. The sensor still reports the walking steps.
    static func walkBreak(mode: SyncOutputMode, jitter: Double) -> FootfallCourse {
        FootfallCourse(name: "walk break (30 s at 115)", mode: mode, duration: 115,
                       cadence: [(0, 170), (40, 170), (42, 115), (70, 115), (73, 170)], jitter: jitter,
                       events: [CourseEvent(name: "walk", from: 40, to: 46, relockFrom: nil, away: -1),
                                CourseEvent(name: "resume", from: 70, to: 76, relockFrom: 73)])
    }

    /// Traffic lights: stand still for 15 s, then 10 s.
    static func stopAndGo(mode: SyncOutputMode, jitter: Double) -> FootfallCourse {
        FootfallCourse(name: "stop and go (15 s, 10 s)", mode: mode, duration: 125,
                       stops: [35...50, 80...90], jitter: jitter,
                       events: [CourseEvent(name: "go 1", from: 35, to: 50, relockFrom: 50),
                                CourseEvent(name: "go 2", from: 80, to: 90, relockFrom: 90)])
    }

    /// Ten minutes in which the cadence creeps from 168 to 173 (3%); the beat sits in the middle.
    static func longDrift(mode: SyncOutputMode, jitter: Double) -> FootfallCourse {
        FootfallCourse(name: "10 min drift (168 -> 173)", mode: mode, duration: 600,
                       cadence: [(0, 168), (600, 173)], jitter: jitter, beatBPM: 170.5)
    }

    static func all(mode: SyncOutputMode, jitter: Double) -> [FootfallCourse] {
        [hill(mode: mode, jitter: jitter), surge(mode: mode, jitter: jitter), walkBreak(mode: mode, jitter: jitter),
         stopAndGo(mode: mode, jitter: jitter), longDrift(mode: mode, jitter: jitter)]
    }

    static let jitters = [0.010, 0.025, 0.040]
}

extension FootfallSimulation {
    /// Seconds from `event.relockFrom` until every footfall is inside the lock window for `sustain` seconds.
    func relockTime(after event: CourseEvent) -> Double? {
        guard let from = event.relockFrom, let again = firstSustainedLock(from: from) else { return nil }
        return again - from
    }

    /// "Rate dragged": the furthest the rate got from 1.0 while the cadence was changing.
    /// Small = the music was not pulled along after a change that was about to be let go.
    func rateFromOne(during event: CourseEvent) -> Double {
        commands.filter { $0.time >= event.from && $0.time <= event.to }.map { abs($0.command.rate - 1) }.max() ?? 0
    }

    func commands(from: Double, to: Double) -> [Command] {
        commands.filter { $0.time >= from && $0.time <= to }
    }

}

extension FootfallSimulator {
    /// Runs a course. `idle` is how the pretend app tells the controller that
    /// time is passing with no strikes (v1 has no such call: pass nil).
    static func run<C: FootfallSyncController>(_ course: FootfallCourse, seed: UInt64, controller: C,
                                               idle: ((inout C, Double) -> SyncCommand?)? = nil,
                                               limits: SyncLimits = SyncLimits()) -> FootfallSimulation {
        runKeeping(course, seed: seed, controller: controller, idle: idle, limits: limits).run
    }

    /// The same, also handing back the controller as it was at the end (for its counters).
    static func runKeeping<C: FootfallSyncController>(_ course: FootfallCourse, seed: UInt64, controller: C,
                                                      idle: ((inout C, Double) -> SyncCommand?)? = nil,
                                                      limits: SyncLimits = SyncLimits()) -> (run: FootfallSimulation, controller: C) {
        var controller = controller
        var random = SeededRandom(seed: seed)
        let t0 = startTime

        // 1. The real footfalls.
        var footfalls: [Double] = []
        var t = t0
        while t < t0 + course.duration {
            let seconds = t - t0
            if let stop = course.stops.first(where: { $0.contains(seconds) }) {
                t = t0 + stop.upperBound + random.uniform(0.01, 0.4)
                continue
            }
            footfalls.append(t)
            t += 60.0 / course.spm(at: seconds) + course.strideNoise * random.gaussian()
        }

        // 2. What the sensor reports.
        var strikes: [Double] = []
        for footfall in footfalls {
            if random.uniform() < course.missRate { continue }
            let strike = footfall + course.jitter * random.gaussian()
            strikes.append(strike)
            if random.uniform() < course.doubleRate { strikes.append(strike + random.uniform(0.08, 0.2)) }
        }
        strikes.sort()

        // 3. The beat grid, at a random place in the beat.
        let nominal = 60.0 / course.beatBPM
        let phase = course.startPhase ?? random.uniform()
        var grid = BeatSchedule(anchorTime: t0 - phase * nominal, period: nominal)
        var rate = 1.0
        var locked = false

        // 4. Play it through in time order: footfalls, strike deliveries, idle ticks.
        var result = FootfallSimulation()
        result.lockWindow = limits.lockWindow
        var nextFootfall = 0
        var nextStrike = 0
        var nextTick = t0 + course.idleTick
        func apply(_ command: SyncCommand, at now: Double, measured: Double? = nil, to result: inout FootfallSimulation,
                   grid: inout BeatSchedule, rate: inout Double, locked: inout Bool) {
            grid = command.applied(to: grid, previousRate: rate, now: now)
            rate = command.rate
            locked = command.locked
            result.commands.append(.init(time: now - t0, command: command, measured: measured))
        }
        while nextFootfall < footfalls.count || nextStrike < strikes.count {
            let footTime = nextFootfall < footfalls.count ? footfalls[nextFootfall] : Double.infinity
            let deliverTime = nextStrike < strikes.count ? strikes[nextStrike] + course.latency : Double.infinity
            if idle != nil, nextTick < min(footTime, deliverTime) {
                if let command = idle?(&controller, nextTick) {
                    apply(command, at: nextTick, to: &result, grid: &grid, rate: &rate, locked: &locked)
                }
                nextTick += course.idleTick
            } else if footTime <= deliverTime {
                result.samples.append(.init(time: footTime - t0, error: grid.error(at: footTime), rate: rate, locked: locked))
                nextFootfall += 1
            } else {
                let measured = grid.error(at: strikes[nextStrike])
                let command = controller.update(footstrike: strikes[nextStrike], beats: grid, now: deliverTime)
                apply(command, at: deliverTime, measured: measured, to: &result, grid: &grid, rate: &rate, locked: &locked)
                nextStrike += 1
            }
        }
        return (result, controller)
    }

    /// Runs a course with a v2 controller, idle calls included.
    static func runV2(_ course: FootfallCourse, seed: UInt64, jump: Bool? = nil) -> FootfallSimulation {
        runV2Keeping(course, seed: seed, jump: jump).run
    }

    static func runV2Keeping(_ course: FootfallCourse, seed: UInt64, jump: Bool? = nil)
        -> (run: FootfallSimulation, controller: FootfallSyncV2Controller) {
        var controller = course.mode == .grid
            ? FootfallSyncV2.grid(initialJump: jump ?? true)
            : FootfallSyncV2.music()
        controller.config = V2.tuned(controller.config)
        return runKeeping(course, seed: seed, controller: controller, idle: { $0.idle(now: $1) })
    }
}

/// v2 on v1's scenarios: grid mode uses the one jump.
enum V2 {
    static func make(_ mode: SyncOutputMode) -> FootfallSyncV2Controller {
        var controller = mode == .grid ? FootfallSyncV2.grid(initialJump: true) : FootfallSyncV2.music()
        controller.config = tuned(controller.config)
        return controller
    }

    /// Tuning aid: FF_TUNE="trackGain=0.4,minTrust=0.15" overrides settings for one test run.
    static func tuned(_ config: FootfallSyncV2Controller.Config) -> FootfallSyncV2Controller.Config {
        guard let text = ProcessInfo.processInfo.environment["FF_TUNE"] else { return config }
        var config = config
        for part in text.split(separator: ",") {
            let pair = part.split(separator: "=")
            guard pair.count == 2, let value = Double(pair[1]) else { continue }
            switch pair[0] {
            case "acquireGain": config.acquireGain = value
            case "trackGain": config.trackGain = value
            case "integralGain": config.integralGain = value
            case "integralLimit": config.integralLimit = value
            case "integralZone": config.integralZone = value
            case "trustScale": config.trustScale = value
            case "minTrust": config.minTrust = value
            case "maxTrust": config.maxTrust = value
            case "wrapAdvantage": config.wrapAdvantage = value
            case "wrapMinimum": config.wrapMinimum = value
            case "wrapCaution": config.wrapCaution = value
            case "matchSmoothing": config.matchSmoothing = value
            case "matchPriorSpread": config.matchPriorSpread = value
            case "suspectLevel": config.suspectLevel = value
            case "suspectHold": config.suspectHold = Int(value)
            case "cadenceChangeStrikes": config.cadenceChangeStrikes = Int(value)
            case "fitTolerance": config.fitTolerance = value
            case "minimumJump": config.minimumJump = value
            case "gentleInside": config.gentleInside = value
            case "hardOutside": config.hardOutside = value
            default: fatalError("unknown setting \(pair[0])")
            }
        }
        return config
    }
}
