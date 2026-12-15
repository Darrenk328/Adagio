import Foundation

/// Turns a stream of footstrike times into "how long is a step" and
/// "when does the next foot land".
///
/// Single strike times are noisy (a wrist sensor is easily 20-40 ms off) and
/// the detector sometimes misses a step or reports one twice. So instead of
/// trusting the last strike, this fits a straight line through the last
/// dozen: strike number on one axis, time on the other. The slope of the
/// line is the step time; the line itself says where each step "really" was
/// and where the next will be.
///
/// - A strike that comes too soon after the last one is thrown away ("doubled").
/// - A gap of about two step times is counted as two steps ("missed").
/// - A strike far from the line is ignored; four of those in a row mean the
///   runner really did change, and the tracker starts again from them.
public struct FootfallPhaseTracker {
    public struct Config: Equatable {
        /// How many recent strikes the line is fitted through. More = steadier
        /// but slower to follow a cadence change. 12 strikes is about 4 seconds.
        public var window = 12
        /// Shortest and longest step time we believe (seconds): 230 and 80 steps per minute.
        public var minPeriod = 60.0 / 230.0
        public var maxPeriod = 60.0 / 80.0
        /// A strike further than this share of a step from the line is an outlier.
        public var tolerance = 0.25
        /// Strikes needed before `isReady`.
        public var minStrikes = 5
        /// No strike for this long (seconds) = the runner stopped; start again.
        public var staleAfter = 2.5
        /// This many outliers in a row = the old line is wrong; start again.
        public var restartAfterRejects = 4

        public init() {}
    }

    /// What `add(strike:)` did with the strike.
    public enum Verdict: Equatable {
        /// Used in the fit.
        case accepted
        /// Too soon after the previous strike: thrown away.
        case doubled
        /// Too far from where a step should be: ignored (for now).
        case outlier
        /// The tracker threw away its old fit and is starting again.
        case restarted
    }

    public var config: Config

    /// Seconds per step, or nil until enough strikes have been seen.
    public private(set) var period: Double?
    /// Typical distance (seconds) of a strike from the fitted line: a measure of sensor jitter.
    public private(set) var residualRMS: Double = 0

    private var points: [(index: Int, time: Double)] = []
    private var boot: [Double] = []
    private var rejected: [Double] = []
    private var intercept = 0.0
    private var periodHistory: [Double] = []

    public init(config: Config = Config()) {
        self.config = config
    }

    public mutating func reset() {
        self = FootfallPhaseTracker(config: config)
    }

    /// Steps per minute, or nil until known.
    public var cadence: Double? { period.map { 60.0 / $0 } }

    /// Strikes currently in the fit.
    public var strikeCount: Int { points.count }

    /// True once there is a fit through at least `minStrikes` strikes.
    public var isReady: Bool { period != nil && points.count >= config.minStrikes }

    /// True when the step time has stopped moving: safe to line a beat up with it.
    public var isSteady: Bool {
        guard isReady, let p = period, periodHistory.count >= 4,
              let low = periodHistory.min(), let high = periodHistory.max() else { return false }
        return (high - low) / p < 0.015 && residualRMS < 0.15 * p
    }

    /// Where the fitted line puts the most recent step. Less jittery than the raw strike time.
    public var latestFittedStrike: Double? {
        guard let p = period, let last = points.last else { return nil }
        return intercept + p * Double(last.index)
    }

    /// The first predicted foot landing after host time `t`.
    public func predictedStrike(after t: Double) -> Double? {
        guard let p = period else { return nil }
        let n = ((t - intercept) / p).rounded(.down) + 1
        return intercept + n * p
    }

    /// Signed distance (seconds) from `t` to the nearest predicted landing.
    public func offsetFromStep(at t: Double) -> Double? {
        guard let p = period else { return nil }
        let steps = (t - intercept) / p
        return (steps - steps.rounded()) * p
    }

    /// Feed one footstrike time (host seconds, oldest first).
    @discardableResult
    public mutating func add(strike t: Double) -> Verdict {
        guard let p = period, let last = points.last else { return bootstrap(t) }

        if t - last.time > config.staleAfter {
            restart(with: [t])
            return .restarted
        }
        let n = Int(((t - intercept) / p).rounded())
        if n <= last.index || t - last.time < 0.5 * p { return .doubled }
        let residual = t - (intercept + Double(n) * p)
        if abs(residual) > config.tolerance * p {
            rejected.append(t)
            if rejected.count >= config.restartAfterRejects {
                restart(with: rejected)
                return .restarted
            }
            return .outlier
        }
        rejected.removeAll()
        points.append((n, t))
        if points.count > config.window { points.removeFirst(points.count - config.window) }
        fit()
        return .accepted
    }

    private mutating func restart(with strikes: [Double]) {
        let keep = config
        self = FootfallPhaseTracker(config: keep)
        for strike in strikes { _ = bootstrap(strike) }
    }

    /// Before there is a fit: collect strikes until four of them agree on a step time.
    private mutating func bootstrap(_ t: Double) -> Verdict {
        if let last = boot.last {
            if t - last > config.staleAfter { boot.removeAll() }
            else if t - last < 0.6 * config.minPeriod { return .doubled }
        }
        boot.append(t)
        guard boot.count >= 4 else { return .accepted }

        let gaps = zip(boot.dropFirst(), boot).map { $0 - $1 }
        let base = FootstrikeDetector.median(gaps)
        var indices = [0]
        var consistent = base >= config.minPeriod && base <= config.maxPeriod
        for gap in gaps where consistent {
            let steps = max(1, (gap / base).rounded())
            if abs(gap - steps * base) > config.tolerance * base { consistent = false }
            indices.append(indices[indices.count - 1] + Int(steps))
        }
        guard consistent else {
            // These don't agree yet. Drop the oldest and wait for another.
            boot.removeFirst()
            return .accepted
        }
        points = zip(indices, boot).map { ($0, $1) }
        boot.removeAll()
        period = base
        fit()
        return .accepted
    }

    /// Least-squares straight line through (step number, time).
    private mutating func fit() {
        let n = Double(points.count)
        guard points.count >= 2 else { return }
        let meanIndex = points.reduce(0.0) { $0 + Double($1.index) } / n
        let meanTime = points.reduce(0.0) { $0 + $1.time } / n
        var top = 0.0
        var bottom = 0.0
        for point in points {
            let di = Double(point.index) - meanIndex
            top += di * (point.time - meanTime)
            bottom += di * di
        }
        guard bottom > 0 else { return }
        let slope = min(config.maxPeriod, max(config.minPeriod, top / bottom))
        period = slope
        intercept = meanTime - slope * meanIndex
        var squares = 0.0
        for point in points {
            let r = point.time - (intercept + slope * Double(point.index))
            squares += r * r
        }
        residualRMS = (squares / n).squareRoot()
        periodHistory.append(slope)
        if periodHistory.count > 5 { periodHistory.removeFirst() }
    }
}
