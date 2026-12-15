import XCTest
@testable import AdagioCore

/// Prints the v1-against-v2 tables for the notes. Only does work when the
/// environment variable FOOTFALL_REPORT is set:
///
///     FOOTFALL_REPORT=1 swift test --filter FootfallV2ReportTests
final class FootfallV2ReportTests: XCTestCase {
    /// v1's 12 seeds plus 16 independent ones for v1's scenarios; the 16 for the courses.
    private let v1Seeds = FootfallScenarios.seeds + FootfallSeeds.standard
    private let seeds = FootfallSeeds.standard
    private var on: Bool { ProcessInfo.processInfo.environment["FOOTFALL_REPORT"] != nil }

    private func pair(_ values: [Double], _ format: String = "%.1f") -> String {
        values.isEmpty ? "-" : String(format: "\(format) / \(format)", FootfallReport.median(values), values.max() ?? 0)
    }

    private func cell(_ runs: [FootfallSimulation]) -> String {
        let locks = runs.compactMap(\.timeToLock)
        let rms = runs.compactMap(\.steadyRMS).map { $0 * 1000 }
        let wobble = runs.compactMap(\.rateWobbleAfterLock).map { $0 * 100 }
        return "\(locks.count)/\(runs.count) | \(pair(locks)) | \(pair(rms)) | "
            + (wobble.isEmpty ? "-" : String(format: "%.2f%%", FootfallReport.median(wobble)))
    }

    func testPrintV1AgainstV2OnV1Scenarios() {
        guard on else { return }
        var scenarios: [FootfallScenario] = []
        for jitter in [0.010, 0.025, 0.040] {
            scenarios.append(FootfallScenario(name: "matched tempo, \(Int(jitter * 1000)) ms", jitter: jitter,
                                              missRate: 0.05, doubleRate: 0.05))
        }
        for mode in [SyncOutputMode.music, .grid] {
            print("\n### v1 scenarios, \(mode)\n")
            print("| Scenario | v1 locked | v1 lock med/worst (s) | v1 RMS med/worst (ms) | v1 wobble | v2 locked | v2 lock med/worst (s) | v2 RMS med/worst (ms) | v2 wobble |")
            print("|---|---|---|---|---|---|---|---|---|")
            for var scenario in FootfallScenarios.standard(mode: mode) + scenarios {
                scenario.mode = mode
                let v1 = v1Seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: PLLFootfallController(mode: mode)) }
                let v2 = v1Seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: V2.make(mode)) }
                print("| \(scenario.name) | \(cell(v1)) | \(cell(v2)) |")
                if scenario.cadenceStep != nil {
                    func relock(_ runs: [FootfallSimulation]) -> [Double] { runs.compactMap { $0.firstSustainedLock(from: 30.5).map { $0 - 30 } } }
                    func later(_ runs: [FootfallSimulation]) -> [Double] { runs.compactMap { $0.rms(from: 55) }.map { $0 * 1000 } }
                    print("| ...E: time to lock again after the change / RMS from 55 s | | \(pair(relock(v1))) | \(pair(later(v1))) | | | \(pair(relock(v2))) | \(pair(later(v2))) | |")
                }
            }
        }
    }

    /// The give-up band: what happens to tempos around the ±3% limit.
    func testPrintGiveUpBand() {
        guard on else { return }
        print("\n### Give-up band (music mode, 120 s runs)\n")
        print("| Jitter | Tempo off by | Rate needed | Gave up (runs) | Gave up at: median / worst (s) | At the end: given up / locked | Most give-up/retry flips |")
        print("|---|---|---|---|---|---|---|")
        for jitter in [0.010, 0.025, 0.040] {
            for mismatch in [0.025, 0.027, 0.029, 0.031, 0.033, 0.036, 0.045, -0.025, -0.029, -0.031, -0.036] {
                var scenario = FootfallScenario(name: "band", jitter: jitter, missRate: 0.03, doubleRate: 0.03, tempoMismatch: mismatch)
                scenario.duration = 120
                let runs = v1Seeds.map { FootfallSimulator.run(scenario, seed: $0, controller: V2.make(.music)) }
                let gaveUpAt = runs.compactMap { run in run.commands.first(where: { $0.command.state == .unlockable })?.time }
                let endUnlockable = runs.filter { $0.commands.last?.command.state == .unlockable }.count
                let endLocked = runs.filter { $0.commands.last?.command.state == .locked }.count
                let flips = runs.map { run in zip(run.commands.dropFirst(), run.commands).filter { ($0.command.state == .unlockable) != ($1.command.state == .unlockable) }.count }.max() ?? 0
                print(String(format: "| %.0f ms | %+.1f%% | %.4f | %d/%d | %@ | %d / %d | %d |", jitter * 1000, mismatch * 100, 1 / (1 + mismatch),
                             gaveUpAt.count, runs.count, pair(gaveUpAt), endUnlockable, endLocked, flips))
            }
        }
    }

    /// One line per `every` seconds between `from` and `to`: the true error on a ruler, the rate, and what the controller said.
    private func window(_ run: FootfallSimulation, from: Double, to: Double, every: Double, scale: Double = 0.180) -> String {
        var lines = ["  t(s)  error  -180ms           0           +180ms   rate    said"]
        var t = from
        while t <= to {
            guard let sample = run.samples.min(by: { abs($0.time - t) < abs($1.time - t) }) else { break }
            let command = run.commands.last(where: { $0.time <= t })?.command
            let half = 15
            var ruler = Array(repeating: Character("."), count: 2 * half + 1)
            ruler[half] = "|"
            ruler[min(2 * half, max(0, half + Int((sample.error / scale * Double(half)).rounded())))] = "*"
            var said = command.map { "\($0.state)" } ?? "-"
            if let reason = command?.reason { said += " (\(reason))" }
            if abs(sample.time - t) > 1 { said += "  [no footfalls]" }
            lines.append(String(format: "%6.1f %+5.0fms   %@   %.4f  %@", t, sample.error * 1000, String(ruler), command?.rate ?? 1, said))
            t += every
        }
        return lines.joined(separator: "\n")
    }

    func testPrintTraces() {
        guard on else { return }
        let seed = FootfallSeeds.standard[2]
        var start = FootfallScenario(name: "start", mode: .grid, jitter: 0.025, missRate: 0.05, doubleRate: 0.05, tempoMismatch: 0.01)
        start.startPhase = 0.45
        print("\nTrace 1a: v1 PLL, start 45% of a beat out, 25 ms jitter, tempo +1%\n```")
        print(window(FootfallSimulator.run(start, seed: seed, controller: PLLFootfallController(mode: .grid)), from: 0, to: 14, every: 1))
        print("```\nTrace 1b: v2 music mode (no jump), same run\n```")
        print(window(FootfallSimulator.run(start, seed: seed, controller: FootfallSyncV2.music()), from: 0, to: 14, every: 1))
        print("```\nTrace 1c: v2 grid mode with the one jump, same run\n```")
        let jumped = FootfallSimulator.run(start, seed: seed, controller: FootfallSyncV2.grid(initialJump: true))
        print(window(jumped, from: 0, to: 14, every: 1))
        print("```\njumps: \(jumped.jumps.map { Int(($0 * 1000).rounded()) }) ms\n")
        for (name, course, from, to) in [("surge +8% from 40 s to 70 s", FootfallCourses.surge(mode: .music, jitter: 0.025), 36.0, 86.0),
                                         ("walk break from 40 s to 70 s", FootfallCourses.walkBreak(mode: .music, jitter: 0.025), 36.0, 84.0),
                                         ("traffic light: stop from 35 s to 50 s", FootfallCourses.stopAndGo(mode: .music, jitter: 0.025), 32.0, 60.0)] {
            print("Trace: v1, \(name), music mode, 25 ms jitter\n```")
            print(window(FootfallSimulator.run(course, seed: seed, controller: PLLFootfallController(mode: .music)), from: from, to: to, every: 2))
            print("```\nTrace: v2, same run\n```")
            print(window(FootfallSimulator.runV2(course, seed: seed), from: from, to: to, every: 2))
            print("```\n")
        }
    }

    func testPrintCourses() {
        guard on else { return }
        for mode in [SyncOutputMode.music, .grid] {
            print("\n### Courses, \(mode)\n")
            print("| Course | Jitter | Event | v1 relock med/worst (s) | v2 relock med/worst (s) | v1 max rate change from 1.0 during the change, med/worst | v2 the same |")
            print("|---|---|---|---|---|---|---|")
            for jitter in FootfallCourses.jitters {
                for course in FootfallCourses.all(mode: mode, jitter: jitter) {
                    let v1 = seeds.map { FootfallSimulator.run(course, seed: $0, controller: PLLFootfallController(mode: mode)) }
                    let v2 = seeds.map { FootfallSimulator.runV2(course, seed: $0) }
                    if course.events.isEmpty {
                        let r1 = v1.compactMap { $0.rms(from: 20) }.map { $0 * 1000 }
                        let r2 = v2.compactMap { $0.rms(from: 20) }.map { $0 * 1000 }
                        print("| \(course.name) | \(Int(jitter * 1000)) ms | RMS after 20 s (ms) | \(pair(r1)) | \(pair(r2)) | - | - |")
                    }
                    for event in course.events {
                        let t1 = v1.compactMap { $0.relockTime(after: event) }
                        let t2 = v2.compactMap { $0.relockTime(after: event) }
                        let d1 = v1.map { $0.rateFromOne(during: event) * 100 }
                        let d2 = v2.map { $0.rateFromOne(during: event) * 100 }
                        let relock1 = event.relockFrom == nil ? "-" : "\(pair(t1)) (\(t1.count)/\(v1.count))"
                        let relock2 = event.relockFrom == nil ? "-" : "\(pair(t2)) (\(t2.count)/\(v2.count))"
                        let drag = event.away != 0 ? "\(pair(d1, "%.2f%%")) | \(pair(d2, "%.2f%%"))" : "- | -"
                        print("| \(course.name) | \(Int(jitter * 1000)) ms | \(event.name) | \(relock1) | \(relock2) | \(drag) |")
                    }
                }
            }
        }
    }
}
