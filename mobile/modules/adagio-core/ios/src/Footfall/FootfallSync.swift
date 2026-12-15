import Foundation

// Footfall sync: making beats land on the runner's feet.
//
// Sign rules used everywhere in this folder:
// - "phase error" = footstrike time minus nearest beat time, in seconds.
//   Positive: the foot landed AFTER the beat (the beat is early).
//   Negative: the foot landed BEFORE the beat (the beat is late).
// - "rate" is a playback-speed multiplier. 1.0 = unchanged, 1.02 = 2% faster
//   (beats come 2% closer together).
// - "phase jump" is seconds to move the whole beat grid: positive = later.

/// What is being steered.
public enum SyncOutputMode: Equatable {
    /// A local music file played through AVAudioUnitTimePitch. Only the speed
    /// may change, and only smoothly: a jump would be heard as a skip.
    case music
    /// The metronome / haptic beat grid (Apple Music and companion mode, where
    /// the song itself can't be touched). The grid may be moved directly.
    case grid
}

/// Hard limits every controller must stay inside.
public struct SyncLimits: Equatable {
    /// Slowest and fastest allowed playback-rate multiplier (±3%).
    public var minRate = 0.97
    public var maxRate = 1.03
    /// The most the rate may change in one second. 0.03 means going from
    /// 1.00 to 1.03 takes a full second, so pitch-corrected audio never lurches.
    public var maxSlewPerSecond = 0.03
    /// "Locked" means the beat is within this many seconds of the footfall.
    public var lockWindow = 0.030

    public init() {}
}

/// What a controller wants done after one footstrike.
public struct SyncCommand: Equatable {
    public enum State: Equatable {
        /// Not enough steps seen yet to know the cadence.
        case waiting
        /// Working on lining the beat up.
        case acquiring
        /// Beat and foot are together.
        case locked
        /// The tempo is more than the limits allow away from the cadence.
        /// The controller has given up (rate goes back to 1.0) until that changes.
        case unlockable
    }

    /// Playback-rate multiplier, always inside `SyncLimits` and slew-limited.
    /// For music: `timePitch.rate = baseRate * rate`. For the grid: see `applied(to:previousRate:now:)`.
    public var rate: Double
    /// Move the beat grid by this many seconds, once (positive = later). Nil = don't.
    /// Only ever set in `.grid` mode.
    public var phaseJump: Double?
    /// True when the controller believes beats are landing on footfalls.
    public var locked: Bool
    /// The controller's current (smoothed) estimate of footstrike minus beat, in seconds.
    public var phaseError: Double
    /// More detail than `locked`, for the UI and for debugging.
    public var state: State
    /// Steps per beat the controller is assuming: 1 (a beat every step),
    /// 2 (a beat every other step) or 0.5 (two beats per detected strike).
    public var stepsPerBeat: Double

    /// Why the controller is starting over (added for sync v2).
    public enum Reason: Equatable {
        /// The cadence jumped by more than the limit (a surge, a steep hill).
        case cadenceChange
        /// The steps look like walking, not running.
        case walkBreak
        /// No footstrikes are arriving (standing at a traffic light).
        case strikesStopped
        /// Running again after a walk break or a stop.
        case resumed
    }

    /// Set while the controller is "re-acquiring": it had (or was working on)
    /// a lock, something changed, and it is finding the beat again. Nil in
    /// normal running, and always nil from the v1 controllers. `state` keeps
    /// its four old values, so code that switches over `state` still compiles;
    /// this field only adds detail.
    public var reason: Reason?
    /// True while `reason` is set.
    public var isReacquiring: Bool { reason != nil }

    public init(rate: Double, phaseJump: Double? = nil, locked: Bool, phaseError: Double,
                state: State, stepsPerBeat: Double = 1, reason: Reason? = nil) {
        self.reason = reason
        self.rate = rate
        self.phaseJump = phaseJump
        self.locked = locked
        self.phaseError = phaseError
        self.state = state
        self.stepsPerBeat = stepsPerBeat
    }

    /// The beat grid after this command is carried out at host time `now`.
    ///
    /// `previousRate` is the rate that was in force until now (the last
    /// command's rate, or 1.0 at the start). The beat that is in progress
    /// keeps its place: only the spacing after `now` changes, so there is no
    /// skip. Then the optional phase jump moves the grid.
    ///
    /// The metronome can call this directly. For music, the app has to keep
    /// its own `BeatSchedule` of where the song's beats fall on the host
    /// clock, and this is the right way to update it after a rate change.
    public func applied(to beats: BeatSchedule, previousRate: Double, now: Double) -> BeatSchedule {
        var grid = beats
        if rate != previousRate, rate > 0 {
            grid = grid.retimedKeepingPhase(period: beats.period * previousRate / rate, at: now)
        }
        if let jump = phaseJump { grid = grid.shifted(by: jump) }
        return grid
    }
}

/// A beat-to-footfall controller.
///
/// Call `update` once for every footstrike the detector reports, in order.
///
/// - `time`: host time the foot hit the ground (the detector's `Footstrike.time`,
///   NOT the time the sample arrived: sensor data can be 50-150 ms late).
/// - `beats`: the beat grid as it is playing right now on the host clock,
///   with the last command already applied to it.
/// - `now`: the current host time. The returned command is expected to be
///   applied straight away.
///
/// "Rate 1.0" means the tempo `beats` would have if the controller did
/// nothing. The controller works that out itself as
/// `beats.period * (the rate it last asked for)`, which is why the last
/// command must have been applied before the next call. If the app changes
/// the tempo itself (new song, new target cadence), nothing special is
/// needed: the controller sees the new grid on the next call.
public protocol FootfallSyncController {
    mutating func update(footstrike time: Double, beats: BeatSchedule, now: Double) -> SyncCommand
    /// Forget everything and go back to rate 1.0 (run paused, song changed, strikes stopped).
    mutating func reset()
}

extension BeatSchedule {
    /// The same grid at a new tempo, changing at host time `t` (which may be
    /// between beats). The fraction of the beat already played at `t` is
    /// kept, so beats before `t` do not move and nothing skips.
    public func retimedKeepingPhase(period newPeriod: Double, at t: Double) -> BeatSchedule {
        let elapsed = (t - anchorTime) / period
        let whole = elapsed.rounded(.down)
        let fraction = elapsed - whole
        return BeatSchedule(anchorTime: t - fraction * newPeriod,
                            anchorIndex: anchorIndex + Int(whole),
                            period: newPeriod)
    }
}

/// How footsteps map onto a beat grid.
public enum FootfallBeatMapping {
    /// Steps per beat for a grid of `beatPeriod` and a step time of `stepPeriod`:
    /// 1 when they are about equal, 2 when the beat is about two steps long
    /// (a beat every other step), 0.5 when there are two beats per detected
    /// strike (the detector only sees every other step).
    public static func stepsPerBeat(beatPeriod: Double, stepPeriod: Double) -> Double {
        guard beatPeriod > 0, stepPeriod > 0 else { return 1 }
        let octaves = min(1, max(-1, log2(beatPeriod / stepPeriod).rounded()))
        return pow(2.0, octaves)
    }

    /// The grid footfalls should land on. With a beat every other step this
    /// is the beat grid plus the half-way points, so both feet have a target.
    public static func footfallGrid(for beats: BeatSchedule, stepsPerBeat: Double) -> BeatSchedule {
        guard stepsPerBeat > 1 else { return beats }
        return BeatSchedule(anchorTime: beats.anchorTime, anchorIndex: 0, period: beats.period / stepsPerBeat)
    }

    /// Footstrike minus nearest target, in seconds (see the sign rules at the top).
    public static func phaseError(footstrike: Double, beats: BeatSchedule, stepsPerBeat: Double) -> Double {
        footfallGrid(for: beats, stepsPerBeat: stepsPerBeat).error(at: footstrike)
    }

    /// Average of phase errors that respects the wrap-around (an error of
    /// +170 ms and one of -170 ms on a 350 ms grid are close together, not opposite).
    public static func circularMean(_ errors: [Double], period: Double) -> Double {
        guard !errors.isEmpty, period > 0 else { return 0 }
        var sumSin = 0.0
        var sumCos = 0.0
        for error in errors {
            let angle = 2 * Double.pi * error / period
            sumSin += sin(angle)
            sumCos += cos(angle)
        }
        return atan2(sumSin, sumCos) / (2 * Double.pi) * period
    }
}

/// Keeps a rate inside the limits and stops it changing too fast.
/// Every controller sends its wished-for rate through one of these.
public struct RateShaper: Equatable {
    public var limits: SyncLimits
    /// The rate last handed out.
    public private(set) var rate = 1.0
    private var lastNow: Double?

    public init(limits: SyncLimits = SyncLimits()) {
        self.limits = limits
    }

    /// Moves toward `target` as far as the slew limit allows since the last call.
    public mutating func move(toward target: Double, now: Double) -> Double {
        let wanted = min(limits.maxRate, max(limits.minRate, target))
        // A long silence must not turn into one big step, so the time is capped.
        let dt = lastNow.map { min(0.5, max(0, now - $0)) } ?? 0
        lastNow = now
        let step = limits.maxSlewPerSecond * dt
        rate += min(step, max(-step, wanted - rate))
        rate = min(limits.maxRate, max(limits.minRate, rate))
        return rate
    }
}

/// Decides "locked" from noisy per-step errors.
///
/// One strike's error can be 40 ms off from sensor jitter alone, so this
/// looks at a running average: locked after the average has been inside the
/// lock window for several strikes in a row, unlocked after it has been
/// clearly outside for a few.
public struct LockDetector: Equatable {
    public var window: Double
    public private(set) var smoothedError = 0.0
    public private(set) var locked = false
    private var hasValue = false
    private var good = 0
    private var bad = 0

    public init(window: Double = 0.030) {
        self.window = window
    }

    public mutating func add(error: Double) {
        smoothedError = hasValue ? smoothedError + 0.3 * (error - smoothedError) : error
        hasValue = true
        if abs(smoothedError) < window {
            good += 1
            bad = 0
            if good >= 5 { locked = true }
        } else {
            good = 0
            if abs(smoothedError) > 1.5 * window { bad += 1 }
            if bad >= 3 { locked = false }
        }
    }

    public mutating func drop() {
        self = LockDetector(window: window)
    }

    /// Tell the detector the beat grid was just moved later by `seconds`
    /// (a phase jump), so its running average stays true without starting over.
    public mutating func gridMoved(by seconds: Double) {
        if hasValue { smoothedError -= seconds }
    }
}

/// The part both controllers share: feed it each footstrike and it reports
/// the step time, how the steps map to beats, the phase error, the playback
/// rate that would match the cadence, and whether a lock is possible at all.
public struct FootfallObserver {
    public struct Observation: Equatable {
        public var verdict: FootfallPhaseTracker.Verdict
        /// False until the cadence is known; the other numbers are not meaningful before that.
        public var ready = false
        /// True when the cadence has stopped changing.
        public var steady = false
        public var stepPeriod = 0.0
        /// Typical sensor timing error (seconds), measured from how far strikes sit from the fitted line.
        public var jitter = 0.0
        public var stepsPerBeat = 1.0
        /// Period of the grid footfalls are compared with (see `FootfallBeatMapping.footfallGrid`).
        public var targetPeriod = 0.0
        /// Footstrike minus nearest target (seconds); nil when this strike was thrown away.
        public var error: Double?
        /// The rate multiplier that makes the beat time equal the step time (smoothed).
        public var matchRate = 1.0
        /// False when `matchRate` is outside the limits: no lock is possible.
        public var lockable = false
    }

    public var limits: SyncLimits
    public private(set) var tracker: FootfallPhaseTracker
    /// A second, much longer fit (about 11 seconds of strikes). It is slow to
    /// react but measures the cadence to about 0.2%, which is what it takes
    /// to say "this tempo is outside ±3%" without being fooled by jitter.
    public private(set) var longTracker: FootfallPhaseTracker
    /// Smoothing time (seconds) for `matchRate`.
    public var matchSmoothing = 2.0
    /// Use the long fit's step time for `matchRate` once it has enough strikes.
    /// Steadier (less rate wobble); a little slower to follow a cadence change.
    public var useLongFitForMatchRate = true
    /// How far from 1.0 we expect the match rate to be before measuring it
    /// (as a fraction; 0.015 = "probably within a percent or two").
    public var matchPriorSpread = 0.015
    /// Strikes the long fit needs before it may declare "not lockable".
    public var lockableMinStrikes = 20
    /// After "not lockable", wait this long (seconds) inside the limits before trying again.
    public var relockDwell = 3.0

    private var matchRate: Double?
    private var mapping = 1.0
    private var lastStrike: Double?
    private var lockable = true
    private var lockableSince: Double?
    private var outsideSince: Double?
    /// The tempo must look out of reach for this long (seconds) before giving up.
    public var giveUpDwell = 4.0

    public init(limits: SyncLimits = SyncLimits(), tracker: FootfallPhaseTracker.Config = .init()) {
        self.limits = limits
        self.tracker = FootfallPhaseTracker(config: tracker)
        var long = tracker
        long.window = max(32, tracker.window)
        longTracker = FootfallPhaseTracker(config: long)
    }

    public mutating func reset() {
        self = FootfallObserver(limits: limits, tracker: tracker.config)
    }

    /// `currentRate` is the rate multiplier that produced `beats` (the last command's rate).
    public mutating func observe(footstrike time: Double, beats: BeatSchedule, currentRate: Double) -> Observation {
        let verdict = tracker.add(strike: time)
        var result = Observation(verdict: verdict)
        if verdict == .restarted {
            matchRate = nil
            lastStrike = nil
            longTracker.reset()
            lockable = true
            lockableSince = nil
        }
        if longTracker.add(strike: time) == .restarted {
            // The long fit lost the plot (a real cadence change): judge afresh.
            lockable = true
            lockableSince = nil
        }
        guard tracker.isReady, let step = tracker.period else { return result }

        let nominal = beats.period * currentRate
        let stepsPerBeat = FootfallBeatMapping.stepsPerBeat(beatPeriod: nominal, stepPeriod: step)
        // Once the long fit has enough strikes its step time is about three
        // times steadier than the short one, so use it for the match rate.
        var bestStep = step
        var useLongFit = false
        if useLongFitForMatchRate, longTracker.strikeCount >= lockableMinStrikes, let longStep = longTracker.period {
            bestStep = longStep
            useLongFit = true
        }
        var wanted = nominal / (bestStep * stepsPerBeat)
        // How far to believe that number. From five noisy strikes the step
        // time can easily be 2% wrong, and acting on that would push a beat
        // that started in phase OUT of phase. So blend it with "the tempo is
        // already right" (rate 1.0), weighted by how sure each one is. With a
        // dozen strikes the measurement wins almost completely.
        let fit = useLongFit ? longTracker : tracker
        let n = Double(fit.strikeCount)
        if n > 2 {
            let jitter = fit.residualRMS * (n / (n - 2)).squareRoot()
            let doubt = jitter * (12 / (n * (n * n - 1))).squareRoot() / bestStep
            let weight = matchPriorSpread * matchPriorSpread / (matchPriorSpread * matchPriorSpread + doubt * doubt)
            wanted = 1 + weight * (wanted - 1)
        }
        if stepsPerBeat != mapping { matchRate = nil }
        mapping = stepsPerBeat

        // Smooth the matching rate: the step time from the tracker still
        // wobbles by up to a percent with every strike when the sensor is noisy.
        if let old = matchRate, let last = lastStrike {
            if verdict == .accepted {
                matchRate = old + (1 - exp(-max(0, time - last) / matchSmoothing)) * (wanted - old)
            }
        } else {
            matchRate = wanted
        }
        if verdict == .accepted { lastStrike = time }
        let match = matchRate ?? wanted

        // Give up outside the limits; come back only after staying clearly
        // inside for a while, so a tempo right on the edge can't flip-flop.
        // The small allowance (0.3%) is the accuracy of the long fit itself.
        if longTracker.strikeCount >= lockableMinStrikes, let longStep = longTracker.period {
            let slow = nominal / (longStep * stepsPerBeat)
            let span = limits.maxRate - 1
            let outside = slow > limits.maxRate + 0.003 || slow < limits.minRate - 0.003
            let wellInside = slow <= limits.maxRate - 0.1 * span && slow >= limits.minRate + 0.1 * span
            if lockable {
                if outside {
                    // It has to stay outside for a few seconds, not just dip out once.
                    let since = outsideSince ?? time
                    outsideSince = since
                    if time - since >= giveUpDwell { lockable = false; lockableSince = nil; outsideSince = nil }
                } else {
                    outsideSince = nil
                }
            } else if wellInside {
                let since = lockableSince ?? time
                lockableSince = since
                if time - since >= relockDwell { lockable = true }
            } else {
                lockableSince = nil
            }
        }

        result.ready = true
        result.steady = tracker.isSteady
        result.stepPeriod = step
        result.jitter = tracker.residualRMS
        result.stepsPerBeat = stepsPerBeat
        result.targetPeriod = FootfallBeatMapping.footfallGrid(for: beats, stepsPerBeat: stepsPerBeat).period
        result.matchRate = match
        result.lockable = lockable
        if verdict == .accepted {
            result.error = FootfallBeatMapping.phaseError(footstrike: time, beats: beats, stepsPerBeat: stepsPerBeat)
        }
        return result
    }
}
