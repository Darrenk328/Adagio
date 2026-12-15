import Foundation
@testable import AdagioCore

// A pretend runner, a pretend sensor and a pretend music player, so the
// footfall-sync controllers can be tested on a Mac with `swift test`.
//
// Everything random comes from `SeededRandom`, so the same seed always gives
// exactly the same run.

/// Small, fast, repeatable random numbers (SplitMix64).
struct SeededRandom {
    private var state: UInt64

    init(seed: UInt64) {
        state = seed &* 0x9E37_79B9_7F4A_7C15 &+ 0x1234_5678_9ABC_DEF1
    }

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }

    /// 0..<1
    mutating func uniform() -> Double {
        Double(next() >> 11) / Double(1 << 53)
    }

    mutating func uniform(_ low: Double, _ high: Double) -> Double {
        low + (high - low) * uniform()
    }

    /// Bell curve, mean 0, standard deviation 1.
    mutating func gaussian() -> Double {
        let u1 = max(uniform(), 1e-12)
        let u2 = uniform()
        return (-2 * log(u1)).squareRoot() * cos(2 * Double.pi * u2)
    }
}

/// One made-up run.
struct FootfallScenario {
    /// Where the controller's footstrikes come from.
    enum Source {
        /// Straight from the true footfalls, with jitter / misses / doubles added.
        case statistical
        /// Fake accelerometer samples pushed through the real `FootstrikeDetector`.
        case accelerometer(sampleRate: Double, batch: Int, wrist: Bool)
    }

    var name: String
    var mode: SyncOutputMode = .music
    /// Seconds of running.
    var duration = 60.0
    /// Steps per minute at the start.
    var cadence = 170.0
    /// Slow change in cadence, steps per minute gained per minute.
    var cadenceDriftPerMinute = 0.0
    /// A sudden change: at `at` seconds the cadence becomes `to`.
    var cadenceStep: (at: Double, to: Double)?
    /// How uneven the runner's real steps are (seconds, standard deviation per step).
    var strideNoise = 0.004
    /// Sensor timing error on each footstrike (seconds, standard deviation).
    var jitter = 0.025
    /// Share of steps the sensor misses, and share it reports twice.
    var missRate = 0.0
    var doubleRate = 0.0
    /// How long after a footstrike the app hears about it (seconds).
    var latency = 0.08
    /// How much faster the untouched beat tempo is than the cadence (0.02 = 2% faster).
    var tempoMismatch = 0.0
    /// Fixed beat tempo instead of `tempoMismatch`.
    var beatBPM: Double?
    /// 1 = a beat every step, 2 = a beat every other step.
    var stepsPerBeat = 1
    /// Where in the beat the first footfall lands (0..<1). Nil = random.
    var startPhase: Double?
    var source: Source = .statistical
}

/// The result of one simulated run.
struct FootfallSimulation {
    /// One entry per TRUE footfall (what the runner feels, not what the sensor said).
    struct Sample {
        /// Seconds since the first footfall.
        var time: Double
        /// True footfall minus nearest beat (seconds).
        var error: Double
        var rate: Double
        var locked: Bool
    }

    /// One entry per controller call.
    struct Command {
        var time: Double
        var command: SyncCommand
        /// What the sensor's strike measured against the grid (seconds); nil for idle calls.
        var measured: Double?
    }

    var samples: [Sample] = []
    var commands: [Command] = []
    var lockWindow = 0.030
    /// "Sustained" = every footfall for this many seconds.
    var sustain = 4.0

    // MARK: Metrics

    /// Start of the first stretch, at or after `from`, where every true
    /// footfall for `sustain` seconds is within the lock window. Nil = never.
    func firstSustainedLock(from: Double = 0) -> Double? {
        guard let end = samples.last?.time else { return nil }
        for (i, start) in samples.enumerated() where start.time >= from {
            if start.time + sustain > end { return nil }
            var ok = true
            for later in samples[i...] {
                if later.time > start.time + sustain { break }
                if abs(later.error) >= lockWindow { ok = false; break }
            }
            if ok { return start.time }
        }
        return nil
    }

    /// Seconds from the first footfall to the first sustained lock.
    var timeToLock: Double? { firstSustainedLock() }

    func rms(from: Double, to: Double = .infinity) -> Double? {
        let errors = samples.filter { $0.time >= from && $0.time <= to }.map(\.error)
        guard !errors.isEmpty else { return nil }
        return (errors.reduce(0) { $0 + $1 * $1 } / Double(errors.count)).squareRoot()
    }

    /// RMS error from the first lock to the end (nil if it never locked).
    var steadyRMS: Double? { timeToLock.flatMap { rms(from: $0) } }

    /// Share of footfalls after the first lock that are inside the lock window.
    var shareInsideAfterLock: Double? {
        guard let start = timeToLock else { return nil }
        let after = samples.filter { $0.time >= start }
        guard !after.isEmpty else { return nil }
        return Double(after.filter { abs($0.error) < lockWindow }.count) / Double(after.count)
    }

    /// Furthest the rate got from 1.0.
    var maxRateDeviation: Double { commands.map { abs($0.command.rate - 1) }.max() ?? 0 }
    var minRate: Double { commands.map(\.command.rate).min() ?? 1 }
    var maxRate: Double { commands.map(\.command.rate).max() ?? 1 }

    /// Fastest rate change between two commands, per second.
    var maxSlew: Double {
        var worst = 0.0
        var previous: (time: Double, rate: Double) = (0, 1)
        for (i, entry) in commands.enumerated() {
            if i > 0, entry.time > previous.time {
                worst = max(worst, abs(entry.command.rate - previous.rate) / (entry.time - previous.time))
            } else if i > 0, entry.command.rate != previous.rate {
                worst = .infinity
            }
            previous = (entry.time, entry.command.rate)
        }
        return worst
    }

    /// Biggest swing of the rate inside any one-second stretch.
    var maxRateChangeInOneSecond: Double {
        var worst = 0.0
        var start = 0
        for end in commands.indices {
            while commands[end].time - commands[start].time > 1.0 { start += 1 }
            let rates = commands[start...end].map(\.command.rate)
            worst = max(worst, (rates.max() ?? 1) - (rates.min() ?? 1))
        }
        return worst
    }

    /// How many times the rate turned round (went up then down, or down then
    /// up) by more than `threshold`, from `from` seconds on. Many = hunting.
    func rateReversals(from: Double = 0, threshold: Double = 0.002) -> Int {
        var count = 0
        var direction = 0
        var extreme = Double.nan
        for entry in commands where entry.time >= from {
            let rate = entry.command.rate
            if extreme.isNaN { extreme = rate; continue }
            if direction == 0 {
                // Not moving yet: wait for a real move (bigger than `threshold`).
                if abs(rate - extreme) > threshold { direction = rate > extreme ? 1 : -1; extreme = rate }
            } else if (rate - extreme) * Double(direction) > 0 {
                extreme = rate // still going the same way
            } else if abs(rate - extreme) > threshold {
                count += 1
                direction = -direction
                extreme = rate
            }
        }
        return count
    }

    /// How much the rate moves from one footstrike to the next once locked
    /// (RMS, as a fraction). This is the "does the music wobble" number.
    var rateWobbleAfterLock: Double? {
        guard let start = timeToLock else { return nil }
        let rates = commands.filter { $0.time >= start }.map(\.command.rate)
        guard rates.count > 1 else { return nil }
        let steps = zip(rates.dropFirst(), rates).map { $0 - $1 }
        return (steps.reduce(0) { $0 + $1 * $1 } / Double(steps.count)).squareRoot()
    }

    var jumps: [Double] { commands.compactMap(\.command.phaseJump) }
    var jumpCount: Int { jumps.count }
    var largestJump: Double { jumps.map { abs($0) }.max() ?? 0 }

    /// Share of controller calls that said `locked`.
    var lockedFlagShare: Double {
        guard !commands.isEmpty else { return 0 }
        return Double(commands.filter(\.command.locked).count) / Double(commands.count)
    }

    /// How many times the `locked` flag changed.
    var lockFlagFlips: Int {
        zip(commands.dropFirst(), commands).filter { $0.command.locked != $1.command.locked }.count
    }

    // MARK: Pictures

    /// One line per `every` seconds: the true error drawn on a ±scale ruler, plus the rate.
    func trace(every: Double = 2, until: Double = 40, scale: Double = 0.180) -> String {
        var lines = ["  t(s)  error  -\(Int(scale * 1000))ms" + String(repeating: " ", count: 11) + "0" + String(repeating: " ", count: 11) + "+\(Int(scale * 1000))ms   rate   locked"]
        var t = 0.0
        while t <= until {
            guard let sample = samples.min(by: { abs($0.time - t) < abs($1.time - t) }) else { break }
            let half = 15
            var ruler = Array(repeating: Character("."), count: 2 * half + 1)
            ruler[half] = "|"
            let position = half + Int((sample.error / scale * Double(half)).rounded())
            ruler[min(2 * half, max(0, position))] = "*"
            let error = String(format: "%+5.0f", sample.error * 1000)
            lines.append(String(format: "%6.1f %@ms   %@   %.4f  %@", t, error, String(ruler), sample.rate, sample.locked ? "yes" : "no"))
            t += every
        }
        return lines.joined(separator: "\n")
    }
}

enum FootfallSimulator {
    /// Host time the pretend run starts at. Deliberately large and odd, so a
    /// controller that secretly assumes "time starts at zero" fails.
    static let startTime = 48_213.37

    static func run<C: FootfallSyncController>(_ scenario: FootfallScenario, seed: UInt64, controller: C,
                                               limits: SyncLimits = SyncLimits()) -> FootfallSimulation {
        var controller = controller
        var random = SeededRandom(seed: seed)
        let t0 = startTime

        // 1. The runner's real footfalls.
        var footfalls: [Double] = []
        var t = t0
        while t < t0 + scenario.duration {
            footfalls.append(t)
            t += 60.0 / cadence(scenario, at: t - t0) + scenario.strideNoise * random.gaussian()
        }

        // 2. What the sensor reports, and when the app hears about it.
        let deliveries = detections(scenario, footfalls: footfalls, random: &random)

        // 3. The beat grid, at a random place in the beat.
        let stepPeriod = 60.0 / scenario.cadence
        let nominal = scenario.beatBPM.map { 60.0 / $0 }
            ?? Double(scenario.stepsPerBeat) * stepPeriod / (1 + scenario.tempoMismatch)
        let phase = scenario.startPhase ?? random.uniform()
        // The first footfall lands `phase` of a target interval after a target.
        var grid = BeatSchedule(anchorTime: t0 - phase * nominal / Double(scenario.stepsPerBeat), period: nominal)
        var rate = 1.0
        var locked = false

        // 4. Play it through in time order.
        var result = FootfallSimulation()
        result.lockWindow = limits.lockWindow
        var nextFootfall = 0
        var nextDelivery = 0
        while nextFootfall < footfalls.count || nextDelivery < deliveries.count {
            let footTime = nextFootfall < footfalls.count ? footfalls[nextFootfall] : Double.infinity
            let deliverTime = nextDelivery < deliveries.count ? deliveries[nextDelivery].deliver : Double.infinity
            if footTime <= deliverTime {
                let error = FootfallBeatMapping.phaseError(footstrike: footTime, beats: grid,
                                                           stepsPerBeat: Double(scenario.stepsPerBeat))
                result.samples.append(.init(time: footTime - t0, error: error, rate: rate, locked: locked))
                nextFootfall += 1
            } else {
                let strike = deliveries[nextDelivery].strike
                let command = controller.update(footstrike: strike, beats: grid, now: deliverTime)
                grid = command.applied(to: grid, previousRate: rate, now: deliverTime)
                rate = command.rate
                locked = command.locked
                result.commands.append(.init(time: deliverTime - t0, command: command))
                nextDelivery += 1
            }
        }
        return result
    }

    static func cadence(_ scenario: FootfallScenario, at seconds: Double) -> Double {
        var spm = scenario.cadence
        if let step = scenario.cadenceStep, seconds >= step.at { spm = step.to }
        return spm + scenario.cadenceDriftPerMinute * seconds / 60.0
    }

    static func detections(_ scenario: FootfallScenario, footfalls: [Double],
                           random: inout SeededRandom) -> [(strike: Double, deliver: Double)] {
        switch scenario.source {
        case .statistical:
            var strikes: [Double] = []
            for footfall in footfalls {
                if random.uniform() < scenario.missRate { continue }
                let strike = footfall + scenario.jitter * random.gaussian()
                strikes.append(strike)
                if random.uniform() < scenario.doubleRate {
                    strikes.append(strike + random.uniform(0.08, 0.2))
                }
            }
            return strikes.sorted().map { ($0, $0 + scenario.latency) }

        case let .accelerometer(sampleRate, batch, wrist):
            // The impacts the sensor feels are the true footfalls plus jitter.
            let impacts = footfalls.map { $0 + scenario.jitter * random.gaussian() }
            let samples = accelerometer(impacts: impacts, stepPeriod: 60.0 / scenario.cadence,
                                        sampleRate: sampleRate, wrist: wrist, random: &random)
            var detector = FootstrikeDetector()
            var out: [(strike: Double, deliver: Double)] = []
            var index = 0
            while index < samples.count {
                let chunk = Array(samples[index..<min(samples.count, index + batch)])
                index += batch
                guard let arrived = chunk.last?.t else { break }
                for strike in detector.process(chunk) {
                    out.append((strike.time, arrived + scenario.latency))
                }
            }
            return out
        }
    }

    /// Fake accelerometer data: gravity, a short bump at every impact, the
    /// slow arm-swing wave if on the wrist, and a little noise.
    static func accelerometer(impacts: [Double], stepPeriod: Double, sampleRate: Double, wrist: Bool,
                              random: inout SeededRandom) -> [AccelerometerSample] {
        guard let first = impacts.first, let last = impacts.last else { return [] }
        var samples: [AccelerometerSample] = []
        let width = 0.018 // seconds: how wide one impact bump is
        let heights = impacts.map { _ in 1.2 * (1 + 0.15 * random.gaussian()) }
        let swingPhase = random.uniform(0, 2 * Double.pi)
        var nearest = 0
        var n = 0
        while true {
            let t = first - 1.0 + Double(n) / sampleRate
            if t > last + 0.5 { break }
            n += 1
            while nearest + 1 < impacts.count, abs(impacts[nearest + 1] - t) < abs(impacts[nearest] - t) { nearest += 1 }
            var m = 1.0 + 0.02 * random.gaussian()
            for k in max(0, nearest - 1)...min(impacts.count - 1, nearest + 1) {
                let d = (t - impacts[k]) / width
                m += heights[k] * exp(-0.5 * d * d)
            }
            if wrist {
                // One arm swing takes two steps.
                m += 0.30 * sin(2 * Double.pi * t / (2 * stepPeriod) + swingPhase)
            }
            // Spread over the axes as if the device were tilted; only the size matters.
            samples.append(AccelerometerSample(t: t, x: 0.6 * m, y: 0, z: 0.8 * m))
        }
        return samples
    }
}

// MARK: - Shared scenarios and report

enum FootfallScenarios {
    /// The scenarios both controllers are judged on.
    static func standard(mode: SyncOutputMode) -> [FootfallScenario] {
        [
            FootfallScenario(name: "A clean (10 ms jitter, tempo +0.5%)", mode: mode, jitter: 0.010, tempoMismatch: 0.005),
            FootfallScenario(name: "B typical (25 ms, tempo -2%, 5% missed/doubled)", mode: mode, jitter: 0.025,
                             missRate: 0.05, doubleRate: 0.05, tempoMismatch: -0.02),
            FootfallScenario(name: "C rough (40 ms, tempo +2.5%, 5% missed/doubled)", mode: mode, jitter: 0.040,
                             missRate: 0.05, doubleRate: 0.05, latency: 0.12, tempoMismatch: 0.025),
            FootfallScenario(name: "D slow drift (25 ms, +3 spm per minute)", mode: mode, cadenceDriftPerMinute: 3,
                             jitter: 0.025, tempoMismatch: 0),
            FootfallScenario(name: "E sudden change 168->176 at 30 s (25 ms, beat 172)", mode: mode, duration: 75,
                             cadence: 168, cadenceStep: (30, 176), jitter: 0.025, beatBPM: 172),
            FootfallScenario(name: "F beat every other step (25 ms, tempo +1.5%)", mode: mode, jitter: 0.025,
                             tempoMismatch: 0.015, stepsPerBeat: 2),
        ]
    }

    /// Tempo too far from the cadence to ever lock inside ±3%.
    static func impossible(mode: SyncOutputMode) -> [FootfallScenario] {
        [
            FootfallScenario(name: "G too far (25 ms, tempo +4.5%)", mode: mode, jitter: 0.025,
                             missRate: 0.05, doubleRate: 0.05, tempoMismatch: 0.045),
            FootfallScenario(name: "H too far (25 ms, tempo -6%)", mode: mode, jitter: 0.025, tempoMismatch: -0.06),
        ]
    }

    static let seeds: [UInt64] = Array(1...12)
}

/// Turns many runs of one scenario into one row of the comparison table.
enum FootfallReport {
    static let header = """
    | Scenario | Locked runs | Time to lock: median / worst (s) | RMS after lock: median / worst (ms) | Inside 30 ms after lock | Max rate change from 1.0 | Fastest rate change (per s) | Rate wobble per step after lock | Phase jumps per run (largest) | `locked` flag on |
    |---|---|---|---|---|---|---|---|---|---|
    """

    static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted()
        guard !sorted.isEmpty else { return .nan }
        let mid = sorted.count / 2
        return sorted.count % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }

    static func row(_ name: String, _ runs: [FootfallSimulation]) -> String {
        let lockTimes = runs.compactMap(\.timeToLock)
        let rms = runs.compactMap(\.steadyRMS).map { $0 * 1000 }
        let inside = runs.compactMap(\.shareInsideAfterLock)
        let jumps = Double(runs.map(\.jumpCount).reduce(0, +)) / Double(max(1, runs.count))
        let largest = runs.map(\.largestJump).max() ?? 0
        let wobble = runs.compactMap(\.rateWobbleAfterLock)
        let flag = runs.map(\.lockedFlagShare).reduce(0, +) / Double(max(1, runs.count))
        func pair(_ values: [Double], _ format: String) -> String {
            values.isEmpty ? "-" : String(format: "\(format) / \(format)", median(values), values.max() ?? 0)
        }
        return "| \(name) | \(lockTimes.count)/\(runs.count) | \(pair(lockTimes, "%.1f")) | \(pair(rms, "%.1f")) | "
            + (inside.isEmpty ? "-" : String(format: "%.0f%%", 100 * inside.reduce(0, +) / Double(inside.count)))
            + String(format: " | %.2f%% | %.2f%% | ", 100 * (runs.map(\.maxRateDeviation).max() ?? 0),
                     100 * (runs.map(\.maxSlew).max() ?? 0))
            + (wobble.isEmpty ? "-" : String(format: "%.2f%%", 100 * median(wobble)))
            + String(format: " | %.1f (%.0f ms) | %.0f%% |", jumps, largest * 1000, 100 * flag)
    }

    /// Prints the table and a few traces for a controller. Only does work when
    /// the environment variable FOOTFALL_REPORT is set, so normal test runs stay quiet.
    static func printReport<C: FootfallSyncController>(title: String, make: (SyncOutputMode) -> C) {
        guard ProcessInfo.processInfo.environment["FOOTFALL_REPORT"] != nil else { return }
        for mode in [SyncOutputMode.music, .grid] {
            print("\n### \(title), \(mode == .music ? "music mode (rate only)" : "grid mode (metronome / haptics)")\n")
            print(header)
            for scenario in FootfallScenarios.standard(mode: mode) + FootfallScenarios.impossible(mode: mode) {
                let runs = FootfallScenarios.seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: make(mode)) }
                print(row(scenario.name, runs))
            }
            let all = FootfallScenarios.standard(mode: mode)
            for (scenario, until) in [(all[1], 30.0), (all[4], 60.0)] {
                var fixed = scenario
                fixed.startPhase = 0.45
                let run = FootfallSimulator.run(fixed, seed: 3, controller: make(mode))
                print("\nTrace: \(title), \(mode), \(scenario.name), seed 3, first footfall 45% of a beat late\n")
                print("```")
                print(run.trace(every: until > 40 ? 3 : 2, until: until))
                print("```")
            }
        }
    }
}

/// A controller that does nothing. Used to check the simulator itself.
struct HoldController: FootfallSyncController {
    mutating func update(footstrike time: Double, beats: BeatSchedule, now: Double) -> SyncCommand {
        SyncCommand(rate: 1, locked: false, phaseError: 0, state: .waiting)
    }
    mutating func reset() {}
}
