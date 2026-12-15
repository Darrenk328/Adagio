import Foundation

/// Phase-locked loop: steers the playback rate a little, all the time, so
/// the beat slides onto the footfall and stays there. It never jumps.
///
/// On every footstrike:
/// 1. Measure the phase error (footstrike minus nearest beat).
/// 2. Start from the rate that makes the beat time equal the step time
///    ("match rate", from the cadence).
/// 3. Add a correction proportional to the error (the "P" part), plus a
///    small slowly-growing correction for any error that refuses to go away
///    (the "I" part).
/// 4. Clamp to ±3% and limit how fast the rate may change.
///
/// Extra tricks that turned out to matter in the simulator:
/// - While not locked yet it pulls harder (`acquireGain`); once locked it
///   relaxes (`trackGain`) so sensor jitter is averaged out, not followed.
/// - A beat that is 150 ms early is also 200 ms late. Before locking, the
///   controller picks whichever direction it can close faster given how
///   much speed-up and slow-down room is left inside ±3%.
/// - It predicts where the error will be (it knows how fast it is playing)
///   instead of waiting for the next noisy measurement, and it starts
///   easing off early enough to arrive without overshooting ("braking").
public struct PLLFootfallController: FootfallSyncController {
    public struct Gains: Equatable {
        /// Rate change per second of error while still catching the beat.
        /// 1.0 means an error of 30 ms asks for 3% (the most allowed).
        public var acquireGain = 1.0
        /// The same once locked. Lower = smoother rate, slower to follow the runner.
        public var trackGain = 0.5
        /// How fast the "I" part grows (per second, per second of error).
        public var integralGain = 0.06
        /// The "I" part can never ask for more than this much rate change.
        public var integralLimit = 0.015
        /// How much of each new error measurement is believed (0...1).
        /// Lower = smoother. 0.3 means roughly "average the last 5 strikes".
        public var errorSmoothing = 0.3
        /// Only think about "going the long way round" when the error is more
        /// than this share of a beat. Small errors are always closed directly.
        public var wrapThreshold = 0.3
        /// Strikes used to measure the step time. More = steadier match rate,
        /// slower to notice a cadence change.
        public var trackerWindow = 12
        /// Smoothing time (seconds) of the match rate.
        public var matchSmoothing = 2.0

        public init() {}
    }

    /// Same behaviour in both modes: a PLL only ever changes the rate.
    public let mode: SyncOutputMode
    public var limits: SyncLimits
    public var gains: Gains

    private var observer: FootfallObserver
    private var shaper: RateShaper
    private var lock: LockDetector
    /// Smoothed error that is allowed to be more than half a beat, so the
    /// controller can deliberately go "the long way round".
    private var unwrapped: Double?
    private var integral = 0.0
    private var measurements = 0
    private var lastStrike: Double?

    public init(mode: SyncOutputMode = .music, limits: SyncLimits = SyncLimits(), gains: Gains = Gains()) {
        self.mode = mode
        self.limits = limits
        self.gains = gains
        var tracker = FootfallPhaseTracker.Config()
        tracker.window = gains.trackerWindow
        observer = FootfallObserver(limits: limits, tracker: tracker)
        observer.matchSmoothing = gains.matchSmoothing
        shaper = RateShaper(limits: limits)
        lock = LockDetector(window: limits.lockWindow)
    }

    public mutating func reset() {
        self = PLLFootfallController(mode: mode, limits: limits, gains: gains)
    }

    public mutating func update(footstrike time: Double, beats: BeatSchedule, now: Double) -> SyncCommand {
        let seen = observer.observe(footstrike: time, beats: beats, currentRate: shaper.rate)
        if seen.verdict == .restarted { forgetPhase() }

        guard seen.ready else {
            // Cadence not known yet: leave the music alone.
            let rate = shaper.move(toward: shaper.rate, now: now)
            return SyncCommand(rate: rate, locked: false, phaseError: 0, state: .waiting)
        }
        guard seen.lockable else {
            // Tempo too far from the cadence. Let go and drift back to normal speed.
            forgetPhase()
            let rate = shaper.move(toward: 1.0, now: now)
            return SyncCommand(rate: rate, locked: false, phaseError: 0, state: .unlockable,
                               stepsPerBeat: seen.stepsPerBeat)
        }

        let period = seen.targetPeriod
        // How fast the error is moving right now because of the rate we are
        // playing at: seconds of error gained per second. (Playing 1% faster
        // than the feet makes every beat come 1% earlier, so the foot looks later.)
        let drift = shaper.rate / seen.matchRate - 1

        // If even the match rate is outside ±3% (as far as we can tell so far),
        // chasing the phase would only swing the rate from one limit to the
        // other. Sit at the nearest limit and wait for the observer's verdict.
        let reachable = seen.matchRate >= limits.minRate && seen.matchRate <= limits.maxRate

        if let error = seen.error {
            lock.add(error: error)
            var value: Double
            if let previous = unwrapped, let last = lastStrike {
                // Where we expected the error to be by now, then nudge that
                // toward the new measurement. Predicting first means the
                // smoothing does not lag behind while the rate is far from matched.
                let predicted = previous + drift * (time - last)
                // The measurement only knows the error up to whole beats:
                // take the copy (error, error ± one beat) nearest the prediction.
                let continued = error + period * ((predicted - error) / period).rounded()
                // The first few measurements are plainly averaged (1/2, 1/3, ...);
                // after that each new one counts for `errorSmoothing`.
                let trust = max(gains.errorSmoothing, 1 / Double(measurements + 1))
                value = predicted + trust * (continued - predicted)
            } else {
                value = error
                measurements = 0
            }
            measurements += 1
            if !lock.locked, reachable, abs(value) > gains.wrapThreshold * period {
                // Far out: would going round the other way be clearly quicker?
                let other = value - (value > 0 ? period : -period)
                if secondsToClose(other, matchRate: seen.matchRate) * 1.5 < secondsToClose(value, matchRate: seen.matchRate) {
                    value = other
                }
            }
            unwrapped = value
            if lock.locked, let last = lastStrike {
                integral += gains.integralGain * value * min(1.0, max(0, time - last))
                integral = min(gains.integralLimit, max(-gains.integralLimit, integral))
            }
            lastStrike = time
        }

        // The error as it will be once the rate has had time to get back to
        // the match rate: now (the strike is `now - time` old), plus the
        // "braking distance" at the slew limit. Without this the controller
        // arrives at full speed and overshoots.
        var error = unwrapped ?? 0
        if let last = lastStrike { error += drift * max(0, now - last) }
        error += drift * abs(drift) / (2 * limits.maxSlewPerSecond)

        // Foot after the beat (positive error) = the beat is early = slow down.
        // One measurement can be 40 ms wrong all by itself, so do nothing on
        // the first and work up to full strength by the fourth.
        let confidence = min(1, Double(measurements - 1) / 3)
        let gain = (lock.locked ? gains.trackGain : gains.acquireGain) * max(0, confidence)
        let target = reachable ? seen.matchRate * (1 - gain * error - integral) : seen.matchRate
        let rate = shaper.move(toward: target, now: now)
        return SyncCommand(rate: rate, locked: lock.locked, phaseError: lock.smoothedError,
                           state: lock.locked ? .locked : .acquiring, stepsPerBeat: seen.stepsPerBeat)
    }

    private mutating func forgetPhase() {
        unwrapped = nil
        measurements = 0
        integral = 0
        lastStrike = nil
        lock.drop()
    }

    /// Roughly how long it takes to remove `error` at full correction.
    private func secondsToClose(_ error: Double, matchRate: Double) -> Double {
        // Positive error needs a slower rate; negative needs a faster one.
        let room = error > 0 ? matchRate - limits.minRate : limits.maxRate - matchRate
        return abs(error) / max(room, 0.002)
    }
}
