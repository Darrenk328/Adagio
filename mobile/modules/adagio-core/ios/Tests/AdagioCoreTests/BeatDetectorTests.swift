import XCTest
@testable import AdagioCore

/// The shared exam every beat detector has to sit. `BeatDetectorTests` runs
/// it on our own detector; any other detector (a library, say) can subclass
/// this and override `analyse` to sit exactly the same exam.
class BeatDetectorExam: XCTestCase {
    /// The tempos we test at. The odd ones (82.5, 150.3) are there on
    /// purpose: a detector that secretly rounds to whole BPM fails them.
    static let tempos: [Double] = [82.5, 100, 120, 128, 150.3, 170, 174, 180]
    let sr = BeatSynth.sampleRate

    /// Stops XCTest running the exam a second time under this parent class's
    /// own name; it only runs through the subclasses.
    override class var defaultTestSuite: XCTestSuite {
        self == BeatDetectorExam.self ? XCTestSuite(name: "BeatDetectorExam (runs via subclasses)") : super.defaultTestSuite
    }

    /// The detector under test.
    func analyse(_ samples: [Float], _ sampleRate: Double) -> BeatAnalysis {
        BeatDetector.analyse(samples: samples, sampleRate: sampleRate)
    }

    // MARK: Marking helpers

    /// BPM within ±0.5 %.
    func assertTempo(_ a: BeatAnalysis, _ bpm: Double, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(a.bpm, bpm, accuracy: bpm * 0.005, "tempo, \(what)", file: file, line: line)
    }

    /// First beat within 25 ms, and every reported beat within 25 ms of a
    /// real one.
    func assertGrid(_ a: BeatAnalysis, bpm: Double, firstBeat: Double, seconds: Double, _ what: String,
                    file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(a.firstBeat, firstBeat, accuracy: 0.025, "first beat, \(what)", file: file, line: line)
        XCTAssertEqual(a.beatTimes.first ?? -1, a.firstBeat, accuracy: 1e-9, "grid starts at firstBeat, \(what)", file: file, line: line)
        let expectedCount = Int(((seconds - firstBeat) * bpm / 60).rounded(.up))
        XCTAssertLessThanOrEqual(abs(a.beatTimes.count - expectedCount), 1, "beat count, \(what)", file: file, line: line)
        var worst = 0.0
        for (n, t) in a.beatTimes.enumerated() {
            worst = max(worst, abs(t - (firstBeat + Double(n) * 60 / bpm)))
        }
        XCTAssertLessThan(worst, 0.025, "worst beat error, \(what)", file: file, line: line)
    }

    func check(_ pattern: BeatSynth.Pattern, bpm: Double, seconds: Double = 60, firstBeat: Double = 0.137,
               noise: Float = 0, file: StaticString = #filePath, line: UInt = #line) {
        let x = BeatSynth.track(bpm: bpm, seconds: seconds, pattern: pattern, firstBeat: firstBeat, noise: noise)
        let a = analyse(x, sr)
        let what = "\(pattern.rawValue) at \(bpm) BPM, noise \(noise)"
        assertTempo(a, bpm, what, file: file, line: line)
        assertGrid(a, bpm: bpm, firstBeat: firstBeat, seconds: seconds, what, file: file, line: line)
        XCTAssertGreaterThan(a.confidence, 0.6, "confidence, \(what)", file: file, line: line)
    }

    // MARK: Tempo and phase

    func testClickOnEveryBeat() {
        for bpm in Self.tempos { check(.clicks, bpm: bpm) }
    }

    func testClicksWithAccentOnBeatOne() {
        for bpm in Self.tempos { check(.accents, bpm: bpm) }
    }

    func testClicksUnderHiss() {
        // Hiss at 1/8 of the click's loudness, the whole way through.
        for bpm in Self.tempos { check(.clicks, bpm: bpm, noise: 0.1) }
    }

    func testQuietIntroBeforeTheFirstBeat() {
        // 3.3 s of nothing (or of hiss), then the beat comes in. The first
        // beat must be the first real one, not a grid line in the intro.
        for bpm in [82.5, 128, 150.3, 174] {
            check(.clicks, bpm: bpm, firstBeat: 3.3)
            check(.kickSnareHat, bpm: bpm == 82.5 ? 100 : bpm, firstBeat: 3.3, noise: 0.02)
        }
    }

    func testBeatStartingExactlyAtTimeZero() {
        check(.clicks, bpm: 120, firstBeat: 0)
        check(.kickSnareHat, bpm: 174, firstBeat: 0)
    }

    func testKickWithOffBeatHiHat() {
        // 82.5 is in the octave test below: with a hi-hat between every kick
        // it is honestly ambiguous between 82.5 and 165.
        for bpm in Self.tempos where bpm != 82.5 {
            check(.kickHat, bpm: bpm)
            check(.kickHat, bpm: bpm, noise: 0.05)
        }
    }

    func testKickSnareAndHiHat() {
        for bpm in Self.tempos where bpm != 82.5 {
            check(.kickSnareHat, bpm: bpm)
            check(.kickSnareHat, bpm: bpm, noise: 0.05)
        }
    }

    /// The one place "double or half the real tempo" counts as right.
    /// Slow drums with hi-hats between the kicks really can be counted both
    /// ways, so we only insist that (a) the answer is the true tempo or
    /// exactly 2x / 0.5x it, (b) the true tempo is the answer or one of the
    /// offered alternatives, and (c) the true beats still sit on the grid.
    func testSlowDrumsUpToOctaveEquivalence() {
        for pattern in [BeatSynth.Pattern.kickHat, .kickSnareHat] {
            for bpm in [82.5, 75, 90] {
                let x = BeatSynth.track(bpm: bpm, seconds: 60, pattern: pattern)
                let a = analyse(x, sr)
                let what = "\(pattern.rawValue) at \(bpm)"
                let ratio = a.bpm / bpm
                let octave = [0.5, 1, 2].min { abs($0 - ratio) < abs($1 - ratio) }!
                XCTAssertEqual(ratio, octave, accuracy: 0.005 * octave, "tempo up to octave, \(what)")
                let offered = [a.bpm] + a.alternatives
                XCTAssertTrue(offered.contains { abs($0 - bpm) < bpm * 0.005 }, "true tempo is offered, \(what)")
                if octave >= 1 {
                    // Every real beat is still a grid line (the grid just has
                    // extra lines in between).
                    for n in stride(from: 0, to: 80, by: 7) {
                        let err = BeatSynth.gridError((a.firstBeat, a.period), at: 0.137 + Double(n) * 60 / bpm)
                        XCTAssertLessThan(err, 0.025, "beat \(n), \(what)")
                    }
                }
            }
        }
    }

    /// A drummer who lands up to 10 ms early or late on every hit. The grid
    /// should run through the middle of the wobble.
    func testHumanTimingWobble() {
        for bpm in [100, 128, 150.3, 174] {
            for pattern in [BeatSynth.Pattern.accents, .kickSnareHat] {
                let x = BeatSynth.track(bpm: bpm, seconds: 60, pattern: pattern, noise: 0.02, jitter: 0.010)
                let a = analyse(x, sr)
                let what = "wobbly \(pattern.rawValue) at \(bpm)"
                assertTempo(a, bpm, what)
                let lastIndex = Int((60 - 0.137) * bpm / 60)
                XCTAssertEqual(a.beatTime(lastIndex), 0.137 + Double(lastIndex) * 60 / bpm, accuracy: 0.025, what)
                XCTAssertGreaterThan(a.confidence, 0.4, what)
            }
        }
    }

    // MARK: Staying in time for a whole song

    /// Analyse all three minutes; the last beat must still be within 40 ms.
    func testGridIsStillOnTheBeatAfterThreeMinutes() {
        for bpm in Self.tempos {
            for pattern in [BeatSynth.Pattern.clicks, .kickSnareHat] where !(pattern == .kickSnareHat && bpm == 82.5) {
                let x = BeatSynth.track(bpm: bpm, seconds: 180, pattern: pattern, noise: 0.03)
                let a = analyse(x, sr)
                assertTempo(a, bpm, "\(pattern.rawValue) \(bpm)")
                let lastIndex = Int((180 - 0.137) * bpm / 60)
                let lastBeat = 0.137 + Double(lastIndex) * 60 / bpm
                XCTAssertLessThan(abs(a.beatTime(lastIndex) - lastBeat), 0.040, "end of 3 min, \(pattern.rawValue) \(bpm)")
            }
        }
    }

    /// The harder version, and what the app will really do: listen to only
    /// the first 90 s, then trust the grid out to 3 minutes.
    func testGridFromANinetySecondExcerptHoldsToThreeMinutes() {
        for bpm in Self.tempos {
            let x = BeatSynth.track(bpm: bpm, seconds: 90, pattern: .accents, noise: 0.03)
            let a = analyse(x, sr)
            let lastIndex = Int((180 - 0.137) * bpm / 60)
            let lastBeat = 0.137 + Double(lastIndex) * 60 / bpm
            XCTAssertLessThan(abs(a.beatTime(lastIndex) - lastBeat), 0.040, "90 s excerpt stretched to 3 min, \(bpm)")
        }
    }

    // MARK: Things that are not music

    func testSilenceGivesNoBeatAndZeroConfidence() {
        let a = analyse([Float](repeating: 0, count: Int(30 * sr)), sr)
        XCTAssertEqual(a.confidence, 0)
        XCTAssertEqual(a.bpm, 0)
        XCTAssertTrue(a.beatTimes.isEmpty)
    }

    func testPureNoiseGivesLowConfidence() {
        for seed in [UInt32(7), 99, 2024] {
            var rng = BeatSynth.Noise(seed: seed)
            let x = (0..<Int(60 * sr)).map { _ in 0.3 * rng.next() }
            let a = analyse(x, sr)
            XCTAssertLessThan(a.confidence, 0.2, "noise seed \(seed)")
            XCTAssertTrue(a.bpm.isFinite)
        }
    }

    func testEmptyAndVeryShortInputDoNotCrash() {
        XCTAssertEqual(analyse([], sr).confidence, 0)
        XCTAssertEqual(analyse([0.5], sr).confidence, 0)
        XCTAssertEqual(analyse(BeatSynth.track(bpm: 120, seconds: 1, pattern: .clicks), sr).confidence, 0)
        // A steady tone has no onsets after the very first sample.
        let tone = (0..<Int(20 * sr)).map { Float(sin(2 * Double.pi * 440 * Double($0) / sr)) * 0.5 }
        XCTAssertLessThan(analyse(tone, sr).confidence, 0.2)
    }
}

/// Our own detector sits the shared exam (inherited), plus a few tests about
/// its own extra features.
final class BeatDetectorTests: BeatDetectorExam {
    func testLoudnessDoesNotMatter() {
        let x = BeatSynth.track(bpm: 150.3, seconds: 60, pattern: .kickSnareHat, noise: 0.02)
        let loud = BeatDetector.analyse(samples: x, sampleRate: sr)
        let quiet = BeatDetector.analyse(samples: x.map { $0 * 0.001 }, sampleRate: sr)
        XCTAssertEqual(loud.bpm, quiet.bpm, accuracy: 0.01)
        XCTAssertEqual(loud.firstBeat, quiet.firstBeat, accuracy: 0.002)
    }

    func testOtherSampleRates() {
        // Same click track written at 22.05 kHz and 44.1 kHz (and 8 kHz, too
        // low for the top filter band, which must simply be skipped).
        for rate in [8000.0, 22050, 44100] {
            var x = [Float](repeating: 0, count: Int(40 * rate))
            let bpm = 128.0
            var n = 0
            while true {
                let start = Int(((0.2 + Double(n) * 60 / bpm) * rate).rounded())
                if start + 40 >= x.count { break }
                for j in 0..<40 { x[start + j] = j % 2 == 0 ? 0.7 : -0.7 }
                n += 1
            }
            let a = BeatDetector.analyse(samples: x, sampleRate: rate)
            XCTAssertEqual(a.bpm, bpm, accuracy: bpm * 0.005, "rate \(rate)")
            XCTAssertEqual(a.firstBeat, 0.2, accuracy: 0.025, "rate \(rate)")
        }
    }

    func testBeatTimesAreAnExactGrid() {
        let a = BeatDetector.analyse(samples: BeatSynth.track(bpm: 174, seconds: 30, pattern: .clicks), sampleRate: sr)
        XCTAssertEqual(a.period, 60 / a.bpm, accuracy: 1e-12)
        for (n, t) in a.beatTimes.enumerated() {
            XCTAssertEqual(t, a.firstBeat + Double(n) * a.period, accuracy: 1e-9)
            XCTAssertEqual(t, a.beatTime(n), accuracy: 1e-9)
        }
        XCTAssertEqual(a.alternatives, [a.bpm / 2, a.bpm * 2])
    }

    func testTempoHintIsFollowedAndThenRefined() {
        let x = BeatSynth.track(bpm: 150.3, seconds: 60, pattern: .kickHat)
        let env = BeatDetector.onsetEnvelope(samples: x, sampleRate: sr)
        // A rough hint (a whole number, 0.5 % off) is polished to the real tempo.
        let hinted = BeatDetector.analyse(envelope: env, tempoHint: 151)
        XCTAssertEqual(hinted.bpm, 150.3, accuracy: 0.05)
        XCTAssertEqual(hinted.firstBeat, 0.137, accuracy: 0.025)
        // A hint of half the tempo is obeyed (the caller asked for that octave).
        let half = BeatDetector.analyse(envelope: env, tempoHint: 75)
        XCTAssertEqual(half.bpm, 75.15, accuracy: 0.05)
    }

    func testTempoPreferenceCanBeMoved() {
        // Slow kick + hi-hat is 82.5-or-165. Telling the detector we expect
        // slow music tips it to 82.5; telling it we expect running cadence
        // tips it to 165.
        let x = BeatSynth.track(bpm: 82.5, seconds: 60, pattern: .kickHat)
        var slow = BeatDetector.Options()
        slow.preferredBPM = 80
        slow.maxBPM = 130
        XCTAssertEqual(BeatDetector.analyse(samples: x, sampleRate: sr, options: slow).bpm, 82.5, accuracy: 0.4)
        var fast = BeatDetector.Options()
        fast.preferredBPM = 170
        XCTAssertEqual(BeatDetector.analyse(samples: x, sampleRate: sr, options: fast).bpm, 165, accuracy: 0.8)
    }

    /// Not a strict benchmark (tests run unoptimised, about 10x slower than
    /// the app). It prints the time and only fails if something is badly off.
    func testNinetySecondExcerptIsFast() {
        let x = BeatSynth.track(bpm: 128, seconds: 90, pattern: .kickSnareHat, noise: 0.05)
        var best = Double.infinity
        for _ in 0..<3 {
            let start = Date()
            _ = BeatDetector.analyse(samples: x, sampleRate: sr)
            best = min(best, Date().timeIntervalSince(start))
        }
        print(String(format: "BeatDetector: 90 s excerpt analysed in %.1f ms", best * 1000))
        XCTAssertLessThan(best, 3.0)
    }

    /// Prints the accuracy table used in docs/overnight/notes/beat-detect.md.
    func testPrintAccuracyTable() {
        var worstTempo = 0.0, worstFirst = 0.0, worstEnd = 0.0, cases = 0, octave = 0
        for pattern in BeatSynth.Pattern.allCases {
            for bpm in Self.tempos {
                for noise in [Float(0), 0.05] {
                    let a = analyse(BeatSynth.track(bpm: bpm, seconds: 90, pattern: pattern, noise: noise), sr)
                    cases += 1
                    if abs(a.bpm / bpm - 1) > 0.005 {
                        octave += 1
                        print("  not the nominal tempo: \(pattern.rawValue) \(bpm) -> \(a.bpm)")
                        continue
                    }
                    let lastIndex = Int((180 - 0.137) * bpm / 60)
                    worstTempo = max(worstTempo, abs(a.bpm / bpm - 1))
                    worstFirst = max(worstFirst, abs(a.firstBeat - 0.137))
                    worstEnd = max(worstEnd, abs(a.beatTime(lastIndex) - (0.137 + Double(lastIndex) * 60 / bpm)))
                }
            }
        }
        print(String(format: "ACCURACY %d cases, %d octave/other; worst tempo error %.4f %%, worst first-beat error %.2f ms, worst error at 3:00 from a 90 s excerpt %.2f ms",
                     cases, octave, worstTempo * 100, worstFirst * 1000, worstEnd * 1000))
    }
}
