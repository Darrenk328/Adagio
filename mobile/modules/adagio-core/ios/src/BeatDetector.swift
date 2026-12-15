import Foundation
#if canImport(Accelerate)
import Accelerate
#endif

/// What the beat detector found in a piece of audio.
///
/// All times are seconds from the first sample that was analysed. If you
/// analysed an excerpt that starts 30 s into a song, add 30 s yourself.
public struct BeatAnalysis: Equatable {
    /// Tempo in beats per minute. Not rounded: 150.3 stays 150.3, because a
    /// grid built from a rounded tempo slides off the music within a minute.
    /// 0 when nothing was found.
    public var bpm: Double
    /// How sure we are, 0 (no idea: silence, noise, no steady pulse) to 1.
    public var confidence: Double
    /// Time of the first beat of the music. A quiet intro is skipped, so this
    /// is where the beat actually starts, not just the first grid line.
    public var firstBeat: Double
    /// Every beat from `firstBeat` to the end of the analysed audio. The grid
    /// has a constant tempo: `beatTimes[n] == firstBeat + n * period`.
    public var beatTimes: [Double]
    /// Other tempos the same music could be counted at (half and double).
    /// A detector cannot know if you tap your foot to every kick or every
    /// other kick, so the app should let the runner pick.
    public var alternatives: [Double]

    public init(bpm: Double, confidence: Double, firstBeat: Double, beatTimes: [Double], alternatives: [Double]) {
        self.bpm = bpm
        self.confidence = confidence
        self.firstBeat = firstBeat
        self.beatTimes = beatTimes
        self.alternatives = alternatives
    }

    /// "Found nothing": used for silence, clips that are too short, and so on.
    public static let none = BeatAnalysis(bpm: 0, confidence: 0, firstBeat: 0, beatTimes: [], alternatives: [])

    /// Seconds per beat (0 when nothing was found).
    public var period: Double { bpm > 0 ? 60.0 / bpm : 0 }

    /// Time of beat `n`, counted from `firstBeat`. Works past the end of the
    /// analysed audio too (and for negative `n`), which is how a 90 s excerpt
    /// can drive the haptics for a whole song.
    public func beatTime(_ n: Int) -> Double { firstBeat + Double(n) * period }
}

/// "How much new sound started here?", measured about 200 times a second.
///
/// Drum hits and note starts make tall spikes; steady sound makes nothing.
/// The beat detector only ever looks at this curve, never at the raw audio.
public struct OnsetEnvelope: Equatable {
    /// One value per frame, never negative.
    public var values: [Float]
    /// Frames per second (about 200; exactly `sampleRate / hop`).
    public var frameRate: Double

    public init(values: [Float], frameRate: Double) {
        self.values = values
        self.frameRate = frameRate
    }

    /// Length of the analysed audio in seconds.
    public var duration: Double { frameRate > 0 ? Double(values.count) / frameRate : 0 }
}

/// Finds the tempo and the beat grid of a piece of music, on the device.
///
/// The steps, in plain words:
///  1. Onset envelope: split the sound into four rough pitch bands and note
///     where each band suddenly gets louder.
///  2. Tempo: compare the envelope with a delayed copy of itself
///     (autocorrelation). It matches best when the delay is one beat long.
///  3. Fine tempo: steps 1-2 are only good to about 0.2 %. That sounds small
///     but is 0.3 s after three minutes, so we then fit the tempo against
///     every onset in the whole clip, which is good to about 0.001 %.
///  4. Phase: fold all the onsets onto one beat length and see where they
///     pile up. That is where the beat sits.
///  5. Straight-line fit through the onsets that sit on the grid, to polish
///     both tempo and phase.
///
/// Pure Swift. Accelerate is used for one inner loop when it is available,
/// with a plain-Swift fallback, so this builds anywhere.
public enum BeatDetector {
    public struct Options: Equatable {
        /// Slowest and fastest tempo the detector will report.
        public var minBPM: Double = 50
        public var maxBPM: Double = 220
        /// When two tempos fit equally well (say 85 and 170) the one closer
        /// to this wins. 120 is the middle of the 70-200 range most music
        /// lives in.
        public var preferredBPM: Double = 120
        /// How strongly `preferredBPM` pulls, as a width in octaves. Bigger
        /// means a weaker pull.
        public var preferenceWidthOctaves: Double = 0.75

        public init() {}
    }

    // MARK: Public entry points

    /// Analyse mono audio. `samples` are plain floats (any loudness),
    /// `sampleRate` is in Hz. 11025 Hz is plenty and keeps it fast.
    public static func analyse(samples: [Float], sampleRate: Double, options: Options = Options()) -> BeatAnalysis {
        analyse(envelope: onsetEnvelope(samples: samples, sampleRate: sampleRate), options: options)
    }

    /// Analyse an onset envelope you already have.
    ///
    /// `tempoHint` lets something else (another library, the song's metadata,
    /// the runner tapping) supply a rough tempo. We then skip our own tempo
    /// guess, look only within ±4 % of the hint, and still do the fine tempo
    /// fit and the phase search ourselves.
    public static func analyse(envelope: OnsetEnvelope, tempoHint: Double? = nil, options: Options = Options()) -> BeatAnalysis {
        let env = envelope.values
        let rate = envelope.frameRate
        let n = env.count
        // Under 3 seconds there are too few beats to say anything honest.
        guard rate > 0, n >= Int(3 * rate), let peak = env.max(), peak > 0 else { return .none }

        // --- Tempo, rough ---------------------------------------------------
        // Blur the envelope a little first. A click is a one-frame spike, and
        // two one-frame spikes only "match" if the delay is exactly right;
        // blurring makes near misses count too.
        let smooth = removeMean(blur(blur(env)))
        let slowestPeriod = 60 * rate / options.minBPM   // in frames
        let fastestPeriod = 60 * rate / options.maxBPM
        let maxLag = min(n / 2, Int(4 * slowestPeriod) + 2)
        let acf = autocorrelation(smooth, maxLag: maxLag)
        guard acf[0] > 0 else { return .none }

        var lo = fastestPeriod, hi = slowestPeriod
        if let hint = tempoHint, hint > 0 {
            let p = 60 * rate / hint
            lo = p / 1.04
            hi = p * 1.04
        }
        let step = 0.125 // frames; fine enough that 4 beats later we are still on the peak
        var scores: [Double] = []
        var periods: [Double] = []
        var p = lo
        while p <= hi {
            var s = tempoScore(acf, period: p)
            if tempoHint == nil {
                let octaves = log2((60 * rate / p) / options.preferredBPM) / options.preferenceWidthOctaves
                s *= exp(-0.5 * octaves * octaves)
            }
            scores.append(s)
            periods.append(p)
            p += step
        }
        guard let best = scores.indices.max(by: { scores[$0] < scores[$1] }) else { return .none }
        var period = periods[best]
        if best > 0, best < scores.count - 1 {
            period += step * parabolaOffset(scores[best - 1], scores[best], scores[best + 1])
        }

        // --- Tempo, fine + phase ---------------------------------------------
        let peaks = pickPeaks(env, rate: rate)
        guard peaks.count >= 4 else { return .none }
        period = refinePeriod(peaks: peaks, period: period, span: Double(n))
        var phase = foldPhase(peaks: peaks, period: period)
        (period, phase) = fitLine(peaks: peaks, period: period, phase: phase)

        // --- Confidence -------------------------------------------------------
        // How well does the music match itself one, two, three, four beats
        // later? Clean drums score near 1, real songs 0.2-0.6, noise near 0.
        let on = comb(acf, period: period).on
        let confidence = min(1, max(0, 1.6 * on - 0.05))

        // --- Grid ---------------------------------------------------------------
        let secondsPerFrame = 1 / rate
        let periodSeconds = period * secondsPerFrame
        let bpm = 60 / periodSeconds
        let first = firstRealBeat(env, period: period, phase: phase)
        let firstBeat = (phase + Double(first) * period) * secondsPerFrame
        let duration = envelope.duration
        var beats: [Double] = []
        beats.reserveCapacity(Int(duration / periodSeconds) + 1)
        var k = 0
        while true {
            // Multiply, never add up: adding 500 periods one by one would let
            // tiny rounding errors pile up (see BeatSchedule).
            let t = firstBeat + Double(k) * periodSeconds
            if t >= duration { break }
            beats.append(t)
            k += 1
        }
        return BeatAnalysis(bpm: bpm, confidence: confidence, firstBeat: firstBeat, beatTimes: beats,
                            alternatives: [bpm / 2, bpm * 2])
    }

    // MARK: Step 1 - onset envelope

    /// Turn audio into "how much new sound started here", ~200 times a second.
    ///
    /// No FFT. The sound is split into four bands with three very cheap
    /// filters (below 200 Hz, 200-800, 800-3200, above 3200), so a kick drum
    /// is not hidden by a loud synth pad sitting in a different band. In each
    /// band we measure loudness every ~5 ms, take the logarithm (ears hear
    /// loudness that way, and it makes quiet and loud songs behave the same),
    /// and keep only the increases.
    public static func onsetEnvelope(samples: [Float], sampleRate: Double) -> OnsetEnvelope {
        let hop = max(1, Int((sampleRate / 200).rounded()))
        let rate = sampleRate / Double(hop)
        let frames = samples.count / hop
        guard sampleRate > 0, frames > 2 else { return OnsetEnvelope(values: [], frameRate: rate) }

        // One-pole low-pass: y += a * (x - y). A cutoff the sample rate cannot
        // carry gets a = 1, which simply leaves the band above it empty.
        func alpha(_ cutoff: Double) -> Float {
            cutoff < sampleRate * 0.45 ? Float(1 - exp(-2 * Double.pi * cutoff / sampleRate)) : 1
        }
        let a0 = alpha(200), a1 = alpha(800), a2 = alpha(3200)
        let bands = 4
        var energy = [Float](repeating: 0, count: bands * frames)
        samples.withUnsafeBufferPointer { x in
            energy.withUnsafeMutableBufferPointer { e in
                var l0: Float = 0, l1: Float = 0, l2: Float = 0
                for f in 0..<frames {
                    var e0: Float = 0, e1: Float = 0, e2: Float = 0, e3: Float = 0
                    let base = f * hop
                    for j in 0..<hop {
                        let v = x[base + j]
                        l0 += a0 * (v - l0)
                        l1 += a1 * (v - l1)
                        l2 += a2 * (v - l2)
                        let b1 = l1 - l0, b2 = l2 - l1, b3 = v - l2
                        e0 += l0 * l0
                        e1 += b1 * b1
                        e2 += b2 * b2
                        e3 += b3 * b3
                    }
                    e[f] = e0
                    e[frames + f] = e1
                    e[2 * frames + f] = e2
                    e[3 * frames + f] = e3
                }
            }
        }

        // Bass needs a longer look: one wave of a 50 Hz kick lasts 20 ms, so
        // 5 ms slices of it wobble up and down and would look like many tiny
        // onsets. Averaging the last few slices irons that out. The average
        // only looks backwards, so an onset still shows up in the slice where
        // it really started.
        let lookBack = [4, 2, 1, 1]
        let gain: Float = 20
        var out = [Float](repeating: 0, count: frames)
        // Every band is measured against the loudness of the WHOLE song, not
        // its own. That way a quiet hi-hat stays a small bump next to a kick
        // drum instead of being blown up to the same size.
        var total: Double = 0
        for v in energy { total += Double(v) }
        let mean = Float(total / Double(frames))
        guard mean > 1e-14, mean.isFinite else { return OnsetEnvelope(values: out, frameRate: rate) } // silence
        for b in 0..<bands {
            let offset = b * frames
            let len = lookBack[b]
            var running: Float = 0
            var previous: Float = 0 // "silence before the clip"
            for f in 0..<frames {
                running += energy[offset + f]
                if f >= len { running -= energy[offset + f - len] }
                let level = log(1 + gain * max(0, running) / (Float(len) * mean))
                let rise = level - previous
                if rise > 0 { out[f] += rise }
                previous = level
            }
        }
        return OnsetEnvelope(values: out, frameRate: rate)
    }

    // MARK: Step 2 - rough tempo

    /// [1 2 1] / 4 blur.
    static func blur(_ x: [Float]) -> [Float] {
        let n = x.count
        guard n > 2 else { return x }
        var y = x
        for i in 1..<(n - 1) { y[i] = 0.25 * x[i - 1] + 0.5 * x[i] + 0.25 * x[i + 1] }
        return y
    }

    static func removeMean(_ x: [Float]) -> [Float] {
        guard !x.isEmpty else { return x }
        var total: Double = 0
        for v in x { total += Double(v) }
        let mean = Float(total / Double(x.count))
        return x.map { $0 - mean }
    }

    /// How well `x` matches itself when shifted by 0...maxLag frames.
    /// Scaled so that a shift of 0 scores exactly 1.
    static func autocorrelation(_ x: [Float], maxLag: Int) -> [Float] {
        let n = x.count
        var out = [Float](repeating: 0, count: maxLag + 1)
        x.withUnsafeBufferPointer { p in
            guard let base = p.baseAddress else { return }
            for lag in 0...maxLag {
                let len = n - lag
                var sum: Float = 0
                #if canImport(Accelerate)
                vDSP_dotpr(base, 1, base + lag, 1, &sum, vDSP_Length(len))
                #else
                for i in 0..<len { sum += base[i] * base[i + lag] }
                #endif
                // Divide by how many pairs there were, so long shifts are not
                // marked down just for having fewer samples to compare.
                out[lag] = sum / Float(len)
            }
        }
        let zero = out[0]
        guard zero > 0 else { return out }
        return out.map { $0 / zero }
    }

    /// Read the autocorrelation at a shift that is not a whole number.
    static func value(_ acf: [Float], at lag: Double) -> Double {
        let i = Int(lag)
        guard lag >= 0, i + 1 < acf.count else { return 0 }
        let frac = lag - Double(i)
        return Double(acf[i]) * (1 - frac) + Double(acf[i + 1]) * frac
    }

    /// For a guessed beat length, the average match after
    ///  - 1, 2, 3, 4 beats ("on"),
    ///  - 0.5, 1.5, 2.5, 3.5 beats ("half"),
    ///  - 1/3, 2/3, 4/3, 5/3 beats ("third").
    static func comb(_ acf: [Float], period: Double) -> (on: Double, half: Double, third: Double) {
        var on = 0.0, half = 0.0, count = 0.0
        for k in 1...4 {
            let lag = Double(k) * period
            if lag + 1 >= Double(acf.count), k > 1 { break }
            on += value(acf, at: lag)
            half += value(acf, at: lag - 0.5 * period)
            count += 1
        }
        var third = 0.0
        for k in [1.0, 2.0, 4.0, 5.0] { third += value(acf, at: k * period / 3) }
        return (on / count, half / count, third / 4)
    }

    /// How good a guess is this beat length? (Before the "which tempo do
    /// people usually mean" preference is applied.)
    ///
    /// Music matches itself after one beat, but also after 2 beats, 1.5
    /// beats (if there are hi-hats between the kicks) and so on, so "on"
    /// alone cannot tell those apart. The two penalties do:
    ///  - If the music ALSO matches half-way between our beats, our beats are
    ///    probably two real beats long. (Squared, because hi-hats between
    ///    kicks cause a partial match and should cost much less than a full
    ///    one.)
    ///  - If it matches at thirds of our beat, our beat is really 1.5 or 3
    ///    real beats. This is the classic "120 reported as 80" mistake.
    static func tempoScore(_ acf: [Float], period: Double) -> Double {
        let c = comb(acf, period: period)
        let half = max(0, c.half), third = max(0, c.third)
        return c.on - 0.5 * half * half - third
    }

    /// Given three neighbouring scores with the middle one highest, how far
    /// (in steps, -0.5...0.5) the true top is from the middle one.
    static func parabolaOffset(_ a: Double, _ b: Double, _ c: Double) -> Double {
        let d = a - 2 * b + c
        guard d < 0 else { return 0 }
        return max(-0.5, min(0.5, 0.5 * (a - c) / d))
    }

    // MARK: Steps 3-5 - fine tempo and phase, from a list of onsets

    /// One onset: when (in frames, may be fractional) and how strong.
    struct Peak {
        var time: Double
        var weight: Double
    }

    /// The strongest spikes of the envelope, at most 8 per second.
    static func pickPeaks(_ env: [Float], rate: Double) -> [Peak] {
        let n = env.count
        let seconds = Double(n) / rate
        // "A typical strong onset": the value that is exceeded once every two
        // seconds. Using this instead of the single biggest spike means one
        // freak bang cannot make every normal beat look tiny.
        let sorted = env.sorted(by: >)
        let typical = Double(sorted[min(n - 1, max(4, Int(seconds * 0.5)))])
        guard typical > 0 else { return [] }
        let floor = 0.1 * typical
        var peaks: [Peak] = []
        for i in 0..<n {
            let b = Double(env[i])
            guard b > floor else { continue }
            let a = i > 0 ? Double(env[i - 1]) : 0
            let c = i < n - 1 ? Double(env[i + 1]) : 0
            guard b > a, b >= c else { continue }
            // Frame i covers the time from i to i+1, so its middle is i+0.5.
            peaks.append(Peak(time: Double(i) + 0.5 + parabolaOffset(a, b, c), weight: min(b, 2 * typical)))
        }
        let cap = max(16, Int(seconds * 8))
        if peaks.count > cap {
            peaks.sort { $0.weight > $1.weight }
            peaks.removeLast(peaks.count - cap)
            peaks.sort { $0.time < $1.time }
        }
        return peaks
    }

    /// Fine tempo. Imagine a wheel that turns once per beat, and stick each
    /// onset on the rim where the wheel is when it happens. If the wheel
    /// turns at exactly the right speed all the onsets land in one clump; if
    /// it is slightly off they smear around the rim. We try speeds within
    /// ±0.8 % and keep the one with the tightest clump. Wheels turning 2, 3
    /// and 4 times per beat are added in because they are 2-4x pickier.
    static func refinePeriod(peaks: [Peak], period: Double, span: Double) -> Double {
        let f0 = 1 / period
        let range = 0.008 * f0
        let df = 1 / (16 * span)
        let steps = max(2, Int((range / df).rounded(.up)))
        func clump(_ f: Double) -> Double {
            var re = [0.0, 0.0, 0.0, 0.0], im = [0.0, 0.0, 0.0, 0.0]
            for pk in peaks {
                let angle = 2 * Double.pi * f * pk.time
                let c = cos(angle), s = sin(angle)
                // cos/sin of 2x, 3x, 4x the angle from the 1x values.
                let c2 = c * c - s * s, s2 = 2 * c * s
                let c3 = c2 * c - s2 * s, s3 = s2 * c + c2 * s
                let c4 = c2 * c2 - s2 * s2, s4 = 2 * c2 * s2
                re[0] += pk.weight * c;  im[0] += pk.weight * s
                re[1] += pk.weight * c2; im[1] += pk.weight * s2
                re[2] += pk.weight * c3; im[2] += pk.weight * s3
                re[3] += pk.weight * c4; im[3] += pk.weight * s4
            }
            var total = 0.0
            for h in 0..<4 { total += (re[h] * re[h] + im[h] * im[h]).squareRoot() }
            return total
        }
        var bestF = f0, bestScore = -1.0
        for i in -steps...steps {
            let f = f0 + Double(i) * df
            let s = clump(f)
            if s > bestScore { bestScore = s; bestF = f }
        }
        // Two rounds of zooming in around the winner.
        var width = df
        for _ in 0..<2 {
            let a = clump(bestF - width), c = clump(bestF + width)
            bestF += width * parabolaOffset(a, bestScore, c)
            bestScore = clump(bestF)
            width /= 4
        }
        return 1 / bestF
    }

    /// Phase. Cut the clip into beat-long strips and lay them on top of each
    /// other. The spot where the onsets pile up highest is the beat.
    /// Returns frames in 0..<period.
    static func foldPhase(peaks: [Peak], period: Double) -> Double {
        let bins = 96
        var histogram = [Double](repeating: 0, count: bins)
        for pk in peaks {
            let turns = pk.time / period
            let frac = turns - turns.rounded(.down)
            histogram[min(bins - 1, Int(frac * Double(bins)))] += pk.weight
        }
        var best = 0, bestValue = -1.0
        for b in 0..<bins {
            let v = histogram[(b + bins - 1) % bins] + 2 * histogram[b] + histogram[(b + 1) % bins]
            if v > bestValue { bestValue = v; best = b }
        }
        let centre = (Double(best) + 0.5) / Double(bins) * period
        // Sharpen: weighted average of the onsets close to that spot.
        var sum = 0.0, weights = 0.0
        for pk in peaks {
            let d = distanceToGrid(pk.time, period: period, phase: centre)
            if abs(d) < 0.06 * period { sum += pk.weight * d; weights += pk.weight }
        }
        let phase = centre + (weights > 0 ? sum / weights : 0)
        return wrap(phase, period)
    }

    /// Final polish: give each on-grid onset its beat number and draw the
    /// best straight line through (beat number, time). The slope is the beat
    /// length and where the line crosses zero is the phase. Off-beat sounds
    /// (hi-hats between the kicks) are too far from the grid to be included.
    static func fitLine(peaks: [Peak], period: Double, phase: Double) -> (period: Double, phase: Double) {
        var period = period, phase = phase
        for _ in 0..<3 {
            var sw = 0.0, sn = 0.0, st = 0.0, used = 0
            var items: [(n: Double, t: Double, w: Double)] = []
            for pk in peaks {
                let beat = ((pk.time - phase) / period).rounded()
                if abs(pk.time - (phase + beat * period)) < 0.1 * period {
                    items.append((beat, pk.time, pk.weight))
                    sw += pk.weight; sn += pk.weight * beat; st += pk.weight * pk.time
                    used += 1
                }
            }
            guard used >= 8, sw > 0 else { break }
            let meanN = sn / sw, meanT = st / sw
            var num = 0.0, den = 0.0
            for it in items {
                num += it.w * (it.n - meanN) * (it.t - meanT)
                den += it.w * (it.n - meanN) * (it.n - meanN)
            }
            guard den > 0 else { break }
            let slope = num / den
            // The line fit is a polish, not a search. If it wants to move the
            // tempo by more than half a percent something is wrong; keep what
            // we had.
            guard abs(slope - period) < 0.005 * period else { break }
            period = slope
            phase = wrap(meanT - slope * meanN, period)
        }
        return (period, phase)
    }

    /// Signed distance from `t` to the nearest grid line.
    static func distanceToGrid(_ t: Double, period: Double, phase: Double) -> Double {
        let beats = (t - phase) / period
        return (beats - beats.rounded()) * period
    }

    static func wrap(_ x: Double, _ period: Double) -> Double {
        let r = x.truncatingRemainder(dividingBy: period)
        return r < 0 ? r + period : r
    }

    /// Which grid line is the first real beat? Songs often open with a quiet
    /// intro; we skip grid lines until one has an onset at least a quarter as
    /// strong as a normal beat in this song.
    static func firstRealBeat(_ env: [Float], period: Double, phase: Double) -> Int {
        let n = env.count
        let reach = Int((0.06 * period).rounded(.up)) + 1
        var strengths: [Float] = []
        var k = 0
        while true {
            let centre = Int(phase + Double(k) * period)
            if centre >= n { break }
            var best: Float = 0
            for i in max(0, centre - reach)...min(n - 1, centre + reach) where env[i] > best { best = env[i] }
            strengths.append(best)
            k += 1
        }
        guard !strengths.isEmpty else { return 0 }
        let median = strengths.sorted()[strengths.count / 2]
        guard median > 0 else { return 0 }
        return strengths.firstIndex { $0 >= 0.25 * median } ?? 0
    }
}
