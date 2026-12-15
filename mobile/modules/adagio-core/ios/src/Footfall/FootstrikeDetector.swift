import Foundation

/// One accelerometer reading.
///
/// `t` is seconds on the host clock (the same clock `BeatSchedule` uses).
/// On iOS/watchOS that is `CMAccelerometerData.timestamp`, which is already
/// "seconds since boot", so no conversion is needed. `x`, `y`, `z` are in g
/// (1 g = gravity), exactly as CoreMotion reports them.
public struct AccelerometerSample: Equatable {
    public var t: Double
    public var x: Double
    public var y: Double
    public var z: Double

    public init(t: Double, x: Double, y: Double, z: Double) {
        self.t = t
        self.x = x
        self.y = y
        self.z = z
    }

    /// Total acceleration, whichever way the device is turned.
    public var magnitude: Double { (x * x + y * y + z * z).squareRoot() }
}

/// One detected foot landing.
public struct Footstrike: Equatable {
    /// Host time of the impact peak. This is worked out *between* samples
    /// (a curve is fitted through the three samples around the peak), so it
    /// is finer than the 10-20 ms sample spacing.
    public var time: Double
    /// Height of the filtered peak, in g. Bigger = harder landing.
    public var strength: Double
    /// Steps per minute from the recent strikes, or nil until there are enough.
    public var cadence: Double?
    /// 0...1: how regular the recent strikes were. Low values mean "don't trust this yet".
    public var confidence: Double
}

/// Finds foot landings in a live stream of accelerometer samples.
///
/// How it works, in order:
/// 1. Take the *size* of the acceleration (so it doesn't matter how the
///    phone sits in the pocket or how the wrist is turned).
/// 2. Subtract a slow average. That removes gravity and most of the smooth
///    arm-swing wave, and leaves the sharp bump each landing makes.
/// 3. Smooth lightly, so one landing is one bump and not a jagged cluster.
/// 4. Pick peaks that are (a) tall enough compared with recent landings and
///    (b) not too soon after the last one (nobody runs at 400 steps a minute).
/// 5. Fit a curve through the top three samples to get the peak time.
///
/// It works on time stamps, not sample counts, so 50 Hz, 100 Hz and
/// samples arriving in batches all give the same answer.
///
/// Wrist note: on a watch the arm swings once for every *two* steps. If the
/// landings are too soft to see and only the swing shows up, the detector
/// reports half the real cadence. `FootfallPhaseTracker` and the sync
/// controllers cope with that (they treat it as "a strike every other step").
public struct FootstrikeDetector {
    public struct Config: Equatable {
        /// Slowest and fastest step rates we believe (steps per minute).
        /// 90-130 is walking, 130-220 is running.
        public var minCadence = 90.0
        public var maxCadence = 220.0
        /// How slowly the "gravity + arm swing" average follows the signal (seconds).
        public var gravityTimeConstant = 0.10
        /// Smoothing time (seconds). Applied twice.
        public var smoothingTimeConstant = 0.012
        /// A peak must reach this share of the recent typical peak height.
        public var thresholdFraction = 0.45
        /// ...and at least this many g, so sitting still (or just swinging an
        /// arm) gives no steps. Running landings are usually well over 1 g.
        public var minimumPeak = 0.25
        /// How fast the "typical peak" memory fades when no steps come (seconds).
        public var envelopeDecay = 3.0
        /// No new strike sooner than this share of the current step time.
        public var refractoryFraction = 0.6
        /// After a peak, wait this long for a taller one before reporting it.
        /// A landing often makes two bumps close together; we want the big one.
        public var holdWindow = 0.06
        /// Roughly how fast one landing bump wiggles (Hz). Only used to work out
        /// how early the gravity filter makes a bump look, so it can be undone.
        /// MUST be re-checked against real watch/phone recordings.
        public var impactFrequency = 5.0
        /// A gap between samples longer than this means the stream stopped; start again.
        public var maxSampleGap = 0.25

        public init() {}
    }

    public var config: Config

    /// Steps per minute from the recent strikes (nil until there are enough).
    public private(set) var cadence: Double?
    /// 0...1 regularity of the recent strikes.
    public private(set) var confidence: Double = 0

    private var lastT: Double?
    private var gravity = 1.0
    private var lp1 = 0.0
    private var lp2 = 0.0
    private var filterDelay = 0.0
    private var prev1: (t: Double, v: Double)?
    private var prev2: (t: Double, v: Double)?
    private var pending: (rawTime: Double, height: Double)?
    private var lastStrikeRaw: Double?
    private var lastStrikeTime: Double?
    private var peakHeights: [Double] = []
    private var intervals: [Double] = []

    public init(config: Config = Config()) {
        self.config = config
    }

    /// Forgets everything (call when a run starts).
    public mutating func reset() {
        self = FootstrikeDetector(config: config)
    }

    /// Feed a batch of samples (oldest first). Returns the strikes found.
    public mutating func process(_ samples: [AccelerometerSample]) -> [Footstrike] {
        var found: [Footstrike] = []
        for sample in samples {
            if let strike = process(sample) { found.append(strike) }
        }
        return found
    }

    /// Feed one sample. Returns a strike when one has just been confirmed.
    /// A strike is reported about 70 ms after it happened (one sample to see
    /// the peak, plus `holdWindow`); its `time` is still the real impact time.
    public mutating func process(_ sample: AccelerometerSample) -> Footstrike? {
        let m = sample.magnitude
        guard let previousT = lastT else {
            lastT = sample.t
            gravity = m
            return nil
        }
        let dt = sample.t - previousT
        if dt <= 0 { return nil } // out of order or repeated sample: ignore
        if dt > config.maxSampleGap {
            // The stream paused (app in background, watch link dropped).
            let keep = config
            self = FootstrikeDetector(config: keep)
            lastT = sample.t
            gravity = m
            return nil
        }
        lastT = sample.t

        // Steps 2 and 3. The filter strengths come from the real time between
        // samples, which is what makes 50 Hz and 100 Hz behave the same.
        gravity += (1 - exp(-dt / config.gravityTimeConstant)) * (m - gravity)
        let a = 1 - exp(-dt / config.smoothingTimeConstant)
        lp1 += a * (m - gravity - lp1)
        lp2 += a * (lp1 - lp2)
        // Smoothing makes every bump arrive a little late. This is how late
        // (two smoothing stages), so we can subtract it again.
        // The gravity filter does the opposite: it makes a bump peak a little
        // EARLY (about 10 ms for a typical landing), so that is taken off again.
        let w = 2 * Double.pi * config.impactFrequency * config.gravityTimeConstant
        let lead = atan(1 / w) / (2 * Double.pi * config.impactFrequency)
        filterDelay = 2 * dt * (1 - a) / a - lead

        var result: Footstrike?

        // Report a waiting peak once no taller one can replace it.
        if let waiting = pending, sample.t - waiting.rawTime >= config.holdWindow {
            result = emit(waiting)
            pending = nil
        }

        // Step 4: is the previous sample a peak?
        if let p1 = prev1, let p2 = prev2, p1.v > p2.v, p1.v >= lp2, p1.v > threshold(at: p1.t) {
            // Step 5: the top of the curve through the three samples.
            let denominator = p2.v - 2 * p1.v + lp2
            var offset = 0.0
            if denominator < 0 { offset = 0.5 * (p2.v - lp2) / denominator }
            offset = min(0.5, max(-0.5, offset))
            let rawTime = p1.t + offset * (offset < 0 ? p1.t - p2.t : sample.t - p1.t)
            let height = p1.v - 0.25 * (p2.v - lp2) * offset

            let tooSoon = lastStrikeRaw.map { rawTime - $0 < refractory } ?? false
            if !tooSoon {
                if let waiting = pending {
                    if height > waiting.height { pending = (rawTime, height) }
                } else {
                    pending = (rawTime, height)
                }
            }
        }
        prev2 = prev1
        prev1 = (sample.t, lp2)
        return result
    }

    /// Shortest believable time between two strikes right now.
    private var refractory: Double {
        let fastest = 60.0 / config.maxCadence
        let current = cadence.map { 60.0 / $0 } ?? fastest
        return config.refractoryFraction * max(fastest, current)
    }

    private func threshold(at t: Double) -> Double {
        guard !peakHeights.isEmpty, let last = lastStrikeRaw else { return config.minimumPeak }
        let typical = Self.median(peakHeights) * exp(-max(0, t - last) / config.envelopeDecay)
        return max(config.minimumPeak, config.thresholdFraction * typical)
    }

    private mutating func emit(_ peak: (rawTime: Double, height: Double)) -> Footstrike {
        let time = peak.rawTime - filterDelay
        if let last = lastStrikeTime {
            let gap = time - last
            // Up to one missed step in between still tells us something.
            if gap < 2.2 * 60.0 / config.minCadence {
                intervals.append(gap)
                if intervals.count > 8 { intervals.removeFirst() }
            } else {
                intervals.removeAll()
            }
        }
        lastStrikeTime = time
        lastStrikeRaw = peak.rawTime
        peakHeights.append(peak.height)
        if peakHeights.count > 5 { peakHeights.removeFirst() }
        updateCadence()
        return Footstrike(time: time, strength: peak.height, cadence: cadence, confidence: confidence)
    }

    private mutating func updateCadence() {
        guard intervals.count >= 3 else {
            cadence = nil
            confidence = 0
            return
        }
        // The median shrugs off one missed or doubled strike.
        let typical = Self.median(intervals)
        let spm = 60.0 / typical
        // Half the slowest cadence is allowed: that is the "arm swing only" case.
        guard spm >= config.minCadence / 2, spm <= config.maxCadence else {
            cadence = nil
            confidence = 0
            return
        }
        cadence = spm
        // How far a typical gap is from the median gap, as a share of it.
        let spread = Self.median(intervals.map { abs($0 - typical) }) / typical
        let regularity = max(0, 1 - spread / 0.15)
        let filled = min(1, Double(intervals.count) / 6)
        confidence = regularity * filled
    }

    static func median(_ values: [Double]) -> Double {
        let sorted = values.sorted()
        guard !sorted.isEmpty else { return 0 }
        let mid = sorted.count / 2
        return sorted.count % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    }
}
