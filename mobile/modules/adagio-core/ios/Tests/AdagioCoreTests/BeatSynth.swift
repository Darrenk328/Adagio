import Foundation

/// Makes fake music with a tempo we know exactly, so the beat detector can be
/// marked right or wrong. Nothing here is random between runs: the "noise"
/// comes from a fixed-seed generator, so a test that passes today passes
/// tomorrow.
enum BeatSynth {
    static let sampleRate = 11025.0

    enum Pattern: String, CaseIterable {
        /// The same click on every beat.
        case clicks
        /// A loud click on beat 1 of every bar of four, quieter on 2, 3, 4.
        case accents
        /// Kick drum on every beat, hi-hat halfway between beats.
        case kickHat
        /// Kick on 1 and 3, snare on 2 and 4, hi-hat on every half beat.
        case kickSnareHat
    }

    /// Tiny fixed-seed random number generator (xorshift), -1...1.
    struct Noise {
        var state: UInt32
        init(seed: UInt32) { state = seed == 0 ? 1 : seed }
        mutating func next() -> Float {
            state ^= state << 13
            state ^= state >> 17
            state ^= state << 5
            return Float(state) / Float(UInt32.max) * 2 - 1
        }
    }

    /// - Parameters:
    ///   - firstBeat: time of the first beat in seconds (silence before it).
    ///   - jitter: each beat is moved early or late by up to this many
    ///     seconds, like a human drummer who is not a machine.
    ///   - noise: loudness of constant hiss under everything (0 = none; the
    ///     clicks and kicks peak around 0.8).
    static func track(bpm: Double, seconds: Double, pattern: Pattern, firstBeat: Double = 0.137,
                      noise: Float = 0, jitter: Double = 0, seed: UInt32 = 12345) -> [Float] {
        let sr = sampleRate
        var x = [Float](repeating: 0, count: Int(seconds * sr))
        var rng = Noise(seed: seed)
        if noise > 0 { for i in x.indices { x[i] = noise * rng.next() } }
        let period = 60 / bpm

        func add(at time: Double, length: Double, _ make: (Double) -> Float) {
            let start = Int((time * sr).rounded())
            let count = Int(length * sr)
            for j in 0..<count where start + j < x.count && start + j >= 0 {
                x[start + j] += make(Double(j) / sr)
            }
        }
        func click(_ t: Double, _ amp: Float) {
            add(at: t, length: 0.012) { s in amp * Float(exp(-s / 0.002) * cos(2 * .pi * 1500 * s)) }
        }
        func kick(_ t: Double) {
            // A pitch that falls from about 130 Hz to 50 Hz, fading over ~0.1 s.
            add(at: t, length: 0.25) { s in
                let phase = 2 * Double.pi * (50 * s + 80 * 0.03 * (1 - exp(-s / 0.03)))
                return 0.8 * Float(exp(-s / 0.07) * sin(phase))
            }
        }
        func hat(_ t: Double, _ amp: Float) {
            var last: Float = 0
            add(at: t, length: 0.04) { s in
                let r = rng.next()
                let high = r - last // crude high-pass: keeps only the hiss
                last = r
                return amp * Float(exp(-s / 0.01)) * high
            }
        }
        func snare(_ t: Double) {
            add(at: t, length: 0.15) { s in
                0.5 * Float(exp(-s / 0.04)) * (rng.next() + Float(sin(2 * .pi * 190 * s)))
            }
        }

        var n = 0
        while true {
            let onGrid = firstBeat + Double(n) * period
            if onGrid >= seconds { break }
            let t = onGrid + (jitter > 0 ? jitter * Double(rng.next()) : 0)
            switch pattern {
            case .clicks:
                click(t, 0.8)
            case .accents:
                click(t, n % 4 == 0 ? 0.9 : 0.4)
            case .kickHat:
                kick(t)
                hat(t + period / 2, 0.25)
            case .kickSnareHat:
                if n % 2 == 0 { kick(t) } else { snare(t) }
                hat(t, 0.15)
                hat(t + period / 2, 0.15)
            }
            n += 1
        }
        return x
    }

    /// Distance from `time` to the nearest line of the grid
    /// `firstBeat + n * period`, with n allowed to be any whole number.
    static func gridError(_ analysis: (firstBeat: Double, period: Double), at time: Double) -> Double {
        guard analysis.period > 0 else { return .infinity }
        let beats = (time - analysis.firstBeat) / analysis.period
        return abs(beats - beats.rounded()) * analysis.period
    }
}
