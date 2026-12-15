import Foundation

// Footfall sync v2.
//
// v1 (`PLLFootfallController`) steers the playback rate so beats land on
// footfalls. v2 keeps that idea and the same protocol, and adds:
//
// A. Faster locking. It uses the fitted line through the first strikes as
//    its starting phase (v1 threw that away and waited three more strikes),
//    it pulls harder while catching the beat and relaxes once locked, it
//    listens less to each strike when the sensor is noisy, and it is quicker
//    to go "the long way round" when that is the faster way. In `.grid` mode
//    it can also do ONE phase jump at the start (the "hybrid").
// B. A clean give-up band. Every tempo ends up either locked or
//    `.unlockable`; none is left sitting at the limit for ever.
// C. Cadence changes. A change of more than 5% (a surge, a walk break, a
//    stop) drops the lock at once, lets the rate glide back to 1.0, waits
//    for the new cadence to settle, and locks again. `SyncCommand.reason`
//    says why.
//
// Sign rules are the same as v1 (see the top of FootfallSync.swift).

/// A controller that also wants to hear "nothing happened". Call `idle`
/// from a timer (about four times a second is plenty). It returns a command
/// only when footstrikes have stopped coming; apply it like any other.
public protocol FootfallSyncIdling: FootfallSyncController {
    mutating func idle(now: Double) -> SyncCommand?
}

/// One-line way to get a v2 controller:
///
///     private var controller = FootfallSyncV2.controller(mode: .music)
///
/// It has the same `update` / `reset` calls as `PLLFootfallController`.
public enum FootfallSyncV2 {
    /// The recommended v2 settings for a mode. Never jumps the grid, so a
    /// call site that only applies `command.rate` keeps working unchanged.
    public static func controller(mode: SyncOutputMode, limits: SyncLimits = SyncLimits()) -> FootfallSyncV2Controller {
        FootfallSyncV2Controller(mode: mode, limits: limits, config: .v2(mode: mode))
    }

    /// For local music: rate changes only, never a jump.
    public static func music(limits: SyncLimits = SyncLimits()) -> FootfallSyncV2Controller {
        controller(mode: .music, limits: limits)
    }

    /// For the metronome / haptic grid. With `initialJump` the controller
    /// moves the grid once when it first knows where the feet are (and once
    /// more after each walk break, stop or big cadence change), then carries
    /// on as a normal PLL. The caller MUST then apply `command.phaseJump`.
    public static func grid(initialJump: Bool = false, limits: SyncLimits = SyncLimits()) -> FootfallSyncV2Controller {
        var config = FootfallSyncV2Controller.Config.v2(mode: .grid)
        config.gridJump = initialJump
        return FootfallSyncV2Controller(mode: .grid, limits: limits, config: config)
    }
}

public struct FootfallSyncV2Controller: FootfallSyncIdling {
    public struct Config: Equatable {
        // MARK: The loop

        /// Rate change per second of error while catching the beat.
        /// 1.0 means an error of 30 ms asks for the full 3%.
        public var acquireGain = 1.0
        /// The same once locked. Lower = smoother rate, slower to follow the runner.
        public var trackGain = 0.5
        /// Not locked yet: errors under `gentleInside` (seconds) already get
        /// the gentle gain, errors over `hardOutside` the full acquire gain,
        /// with a smooth change in between.
        public var gentleInside = 0.030
        public var hardOutside = 0.060
        /// How fast the slow "I" correction grows, and its cap.
        public var integralGain = 0.06
        public var integralLimit = 0.015
        /// How much of each new strike is believed is `trustScale / jitter`,
        /// kept between `minTrust` and `maxTrust`. A noisy sensor gets
        /// averaged over more strikes; a clean one is followed closely.
        public var trustScale = 0.0075
        public var minTrust = 0.2
        public var maxTrust = 0.35
        /// When not locked, go round the other way if that is this many times quicker.
        public var wrapAdvantage = 1.2
        /// Errors smaller than this are always closed directly.
        public var wrapMinimum = 0.045
        /// After a first lock, slipping a little is not a reason to go all the
        /// way round: only do it when the error is past this share of a beat.
        public var wrapAfterLock = 0.3
        /// A tempo estimate this far outside the limits still counts as reachable.
        public var reachGrace = 0.005
        /// How careful to be about that: the speed room is worked out as if
        /// the tempo estimate were wrong by this many times its own doubt.
        public var wrapCaution = 0.25
        /// The slow "I" correction also runs before lock once the error is
        /// under this (seconds), so a wrong tempo estimate can't hold the
        /// beat just outside the lock window.
        public var integralZone = 0.06
        /// Smoothing time (seconds) of the match rate.
        public var matchSmoothing = 1.0
        /// Before measuring, how far from 1.0 we expect the match rate to be.
        public var matchPriorSpread = 0.015
        /// Strikes in the three line fits: the probe (cadence-change detection
        /// only), the short fit (is there a cadence at all) and the long fit (match rate).
        public var probeWindow = 8
        public var shortWindow = 12
        public var longWindow = 32

        // MARK: The one jump (grid mode only)

        /// Allow one phase jump per "getting on the beat" (start, resume,
        /// after a cadence change). Off by default: see `FootfallSyncV2.grid`.
        public var gridJump = false
        /// Don't bother jumping for less than this (seconds).
        public var minimumJump = 0.020

        // MARK: Giving up (B)

        /// Give up when the tempo needed is outside the limits by more than
        /// `giveUpMargin` for `giveUpSeconds` in total (time inside counts back down).
        public var giveUpMargin = 0.001
        public var giveUpSeconds = 6.0
        /// ...or outside by `fastGiveUpMargin` for `fastGiveUpSeconds` in a row...
        public var fastGiveUpMargin = 0.003
        public var fastGiveUpSeconds = 4.0
        /// ...or far outside (`farMargin`) for `farSeconds`: no need to wait for a precise fit.
        public var farMargin = 0.025
        public var farSeconds = 1.5
        /// ...or stuck at the rate limit, not locked, with the tempo at the
        /// very edge (within `edgeBand` of the limit) for this long.
        public var pinnedSeconds = 15.0
        public var edgeBand = 0.002
        /// Strikes the fit needs before the slow rules may decide.
        public var giveUpMinStrikes = 20
        /// Try again when the tempo has been inside the limits by `rearmInset` for `rearmSeconds`.
        public var rearmInset = 0.004
        public var rearmSeconds = 4.0
        public var rearmMinStrikes = 20

        // MARK: Cadence changes (C)

        /// A cadence change bigger than this (0.05 = 5%) drops the lock.
        public var cadenceChangeThreshold = 0.05
        /// ...once it has shown on this many strikes in a row.
        public var cadenceChangeStrikes = 3
        /// The change is measured against a slow-moving "usual" step time.
        /// It needs this many strikes before it is trusted, and then follows
        /// the measured step time by this share per strike.
        public var referenceMinStrikes = 16
        public var referenceFollow = 0.02
        /// While locked, the size of each strike's surprise (measured error
        /// minus expected error) is added up, in units of the sensor jitter.
        /// Past this level the rate is frozen for `suspectHold` strikes, so a
        /// cadence change is not chased before it is understood.
        public var suspectLevel = 4.0
        public var suspectHold = 6
        /// A strike this far (share of a step) from the fitted line is an outlier.
        /// v1 used 0.25; a little more stops a noisy sensor restarting the fit.
        public var fitTolerance = 0.30
        /// The gap safety net: the middle one of the last `gapWindow` gaps
        /// between strikes may not differ from the fitted step time by more
        /// than this share (unless it is twice as long: that is just the
        /// sensor seeing every other step).
        public var gapWindow = 8
        public var gapMismatch = 0.3
        /// ...and over twice as many gaps, the fit may not be off by this share.
        public var aliasMismatch = 0.12
        /// Strikes at the new cadence before locking again.
        public var settleStrikes = 8
        /// Below this many steps per minute (and far from the beat) it is a walk break.
        public var walkCadence = 130.0
        /// "Far from the beat" for the walk test.
        public var walkMismatch = 0.10
        /// No strike for this long (seconds) = stopped. Only acted on by `idle(now:)`.
        public var stallAfter = 1.5

        public init() {}

        /// The tuned v2 settings. The grid's jump is switched on separately
        /// (`FootfallSyncV2.grid(initialJump:)`).
        public static func v2(mode: SyncOutputMode) -> Config {
            var config = Config()
            // A metronome click can follow the feet more tightly than music
            // should: tiny tempo changes in a click can't be heard.
            if mode == .grid {
                config.trackGain = 0.7
                config.maxTrust = 0.4
            }
            return config
        }
    }

    private enum Phase: Equatable {
        /// No cadence yet, nothing has happened before.
        case waiting
        /// Something changed; the rate is gliding to 1.0 while the new cadence settles.
        case settling
        /// The loop is running (catching the beat or locked).
        case tracking
        /// Tempo out of reach.
        case unlockable
        /// Walk break.
        case walking
    }

    public let mode: SyncOutputMode
    public var limits: SyncLimits
    public var config: Config

    /// Counters for tests and for tuning on a real device.
    public struct Stats: Equatable {
        /// Times the short fit threw its line away (a pause or a big change).
        public var fitRestarts = 0
        /// Times a cadence change of more than the threshold was declared.
        public var cadenceChanges = 0
        /// Times the gap safety net threw the fits away.
        public var gapRestarts = 0
        public var walkBreaks = 0
        public var giveUps = 0
        public var jumps = 0
    }

    public private(set) var stats = Stats()

    private var probe: FootfallPhaseTracker
    private var fast: FootfallPhaseTracker
    private var long: FootfallPhaseTracker
    private var shaper: RateShaper
    private var lock: LockDetector
    private var phase = Phase.waiting
    private var reason: SyncCommand.Reason?

    // The loop's memory.
    private var unwrapped: Double?
    private var integral = 0.0
    private var measurements = 0
    private var lastMeasured: Double?
    private var matchRate: Double?
    private var matchAt: Double?
    private var mapping = 1.0
    private var jumpArmed = false
    /// True once this stretch of tracking has been locked at least once.
    private var everLocked = false

    // Cadence-change detection.
    /// The step time the lock was made at (follows slow drift while locked).
    private var referenceStep: Double?
    private var changeCount = 0
    private var holding = false
    private var holdCount = 0
    /// True while fitting again after a spontaneous restart of the short fit.
    private var refitting = false
    /// "Is the error suddenly running away?" detector (see `Config.suspectLevel`).
    private var surpriseUp = 0.0
    private var surpriseDown = 0.0
    private var suspectStrikes = 0

    // Give-up clocks (all in strike time).
    private var lastJudged: Double?
    private var outsideTotal = 0.0
    private var outsideSince: Double?
    private var farSince: Double?
    private var pinnedSince: Double?
    private var insideSince: Double?

    // Stops.
    private var lastStrike: Double?
    /// The newest raw strike times (for the gap safety net).
    private var recent: [Double] = []
    private var lastUpdateNow: Double?
    private var stalled = false

    public init(mode: SyncOutputMode = .music, limits: SyncLimits = SyncLimits(), config: Config? = nil) {
        let config = config ?? .v2(mode: mode)
        self.mode = mode
        self.limits = limits
        self.config = config
        var short = FootfallPhaseTracker.Config()
        short.window = config.shortWindow
        short.tolerance = config.fitTolerance
        fast = FootfallPhaseTracker(config: short)
        var wide = short
        wide.window = config.longWindow
        long = FootfallPhaseTracker(config: wide)
        var narrow = short
        narrow.window = config.probeWindow
        probe = FootfallPhaseTracker(config: narrow)
        shaper = RateShaper(limits: limits)
        lock = LockDetector(window: limits.lockWindow)
    }

    public mutating func reset() {
        self = FootfallSyncV2Controller(mode: mode, limits: limits, config: config)
    }

    // MARK: - No strikes

    public mutating func idle(now: Double) -> SyncCommand? {
        guard let last = lastUpdateNow, now - last > config.stallAfter else { return nil }
        if !stalled {
            stalled = true
            forgetPhase()
            if phase != .waiting || reason != nil || shaper.rate != 1 {
                phase = .settling
                reason = .strikesStopped
            }
        }
        // Nothing to say if nothing was ever going on.
        guard reason == .strikesStopped else { return nil }
        let rate = shaper.move(toward: 1.0, now: now)
        return SyncCommand(rate: rate, locked: false, phaseError: 0, state: .waiting, stepsPerBeat: mapping,
                           reason: .strikesStopped)
    }

    // MARK: - One footstrike

    public mutating func update(footstrike time: Double, beats: BeatSchedule, now: Double) -> SyncCommand {
        let gap = lastStrike.map { time - $0 } ?? 0
        lastStrike = time
        lastUpdateNow = now
        let wasStalled = stalled
        stalled = false

        var verdict = fast.add(strike: time)
        let longVerdict = long.add(strike: time)
        let probeVerdict = probe.add(strike: time)

        // A safety net under the line fits. When the steps change a lot (a
        // run turning into a walk), every second or third new strike can land
        // near the OLD line by chance, and the fit never notices. So also
        // watch the plain gaps between strikes: if their middle value is far
        // from the fitted step time, throw the fits away and start from the
        // newest strikes.
        recent.append(time)
        if recent.count > 2 * config.gapWindow + 1 { recent.removeFirst() }
        var bigChange = false
        if verdict != .restarted, recent.count > config.gapWindow, let step = fast.period {
            // Gaps under half a step are doubled strikes: not counted. A gap
            // of about one step is normal, about two steps is a missed
            // strike. Anything else is "odd"; mostly odd gaps = a new rhythm.
            let all = zip(recent.dropFirst(), recent).map { $0 - $1 }.filter { $0 > 0.5 * step }
            let gaps = Array(all.suffix(config.gapWindow))
            let odd = gaps.filter { abs($0 / step - 1) > config.gapMismatch && abs($0 / step - 2) > config.gapMismatch }
            var wrong = odd.count >= config.gapWindow - 3 && gaps.count >= config.gapWindow - 1
            // A quieter kind of wrong: the fit has settled on a step time
            // that is 10-25% off (it can happen when it starts from a doubled
            // strike). Then both the middle gap and the average gap, over
            // twice as many strikes, disagree with it the same way.
            // A fit like that never gives a lock, so only look when not locked.
            if !wrong, all.count >= 2 * config.gapWindow - 2, !lock.locked {
                let middle = FootstrikeDetector.median(all) / step
                let single = all.filter { $0 < 1.6 * FootstrikeDetector.median(all) }
                let average = single.reduce(0, +) / Double(max(1, single.count)) / step
                wrong = min(middle, average) > 1 + config.aliasMismatch || max(middle, average) < 1 - config.aliasMismatch
            }
            if wrong, all.allSatisfy({ $0 < fast.config.staleAfter }) {
                // Start again from the newest strikes, without the doubled ones.
                let usual = FootstrikeDetector.median(gaps)
                var fresh = FootfallPhaseTracker(config: fast.config)
                var last = -Double.infinity
                for strike in recent.suffix(7) where strike - last > 0.5 * usual {
                    fresh.add(strike: strike)
                    last = strike
                }
                fast = fresh
                long = resized(fresh, to: config.longWindow)
                probe = resized(fresh, to: config.probeWindow)
                verdict = .restarted
                bigChange = true
                // The old gaps belong to the old rhythm: don't judge the new fit by them.
                recent = Array(recent.suffix(5))
            }
        } else if verdict == .restarted {
            recent = Array(recent.suffix(4))
        }

        if bigChange {
            stats.gapRestarts += 1
            let wasWalking = phase == .walking
            if phase != .waiting || reason != nil { beginSettling(wasWalking ? .resumed : .cadenceChange) }
        } else if verdict == .restarted {
            stats.fitRestarts += 1
            // The short fit threw its line away: either a pause, or the
            // steps really changed. Either way everything starts again.
            long = resized(fast, to: config.longWindow)
            let paused = wasStalled || gap > fast.config.staleAfter || phase == .walking
            if paused {
                if phase != .waiting || reason != nil { beginSettling(.resumed) }
            } else if phase == .tracking {
                // Four odd strikes in a row with no pause. With a noisy sensor
                // this happens now and then by itself, and a real cadence
                // change is caught by the probe below. So just fit again and
                // carry on (the rate is held meanwhile); `reason` stays as it was.
                let keep = reason
                beginSettling(.resumed)
                reason = keep
                refitting = true
            } else if phase == .unlockable {
                // Given up, and now the steps have changed: look again.
                beginSettling(.cadenceChange)
            }
        } else if longVerdict == .restarted, phase == .unlockable {
            // Given up, and the long fit says the steps have changed: look again.
            long = resized(fast, to: config.longWindow)
            beginSettling(.cadenceChange)
        } else if longVerdict == .restarted {
            // The long fit lost the plot but the short one kept up: a modest
            // cadence change. Keep the loop running, but measure the tempo afresh.
            matchRate = nil
            clearGiveUpClocks()
            jumpArmed = config.gridJump && mode == .grid
        }
        if wasStalled, phase == .settling, reason == .strikesStopped { reason = .resumed }

        guard fast.isReady, let step = fast.period else {
            // Cadence not known (yet, or any more): leave the music at normal speed.
            return command(toward: refitting ? shaper.rate : 1.0, now: now, state: phase == .waiting ? .waiting : .acquiring)
        }

        // The tempo: which grid the feet should land on, and the rate that
        // would make its spacing equal the step time.
        let nominal = beats.period * shaper.rate
        let stepsPerBeat = FootfallBeatMapping.stepsPerBeat(beatPeriod: nominal, stepPeriod: step)
        if stepsPerBeat != mapping { matchRate = nil }
        mapping = stepsPerBeat
        let footGrid = FootfallBeatMapping.footfallGrid(for: beats, stepsPerBeat: stepsPerBeat)
        let period = footGrid.period

        // The long fit has every strike the short one has (and more) unless
        // it has just started again.
        let fit = long.period != nil && long.strikeCount >= fast.strikeCount ? long : fast
        let fitStep = fit.period ?? step
        let raw = nominal / (fitStep * stepsPerBeat)
        let n = Double(max(3, fit.strikeCount))
        let jitter = max(0.004, fit.residualRMS * (n / (n - 2)).squareRoot())
        /// How unsure the measured tempo is, as a fraction (0.01 = 1%).
        let doubt = jitter * (12 / (n * (n * n - 1))).squareRoot() / fitStep
        // Blend the measurement with "the tempo is already right" by how
        // sure each is (the same idea as v1): five noisy strikes can be 2% out.
        let prior = config.matchPriorSpread * config.matchPriorSpread
        let wanted = 1 + prior / (prior + doubt * doubt) * (raw - 1)
        if let old = matchRate, let at = matchAt {
            if verdict == .accepted {
                matchRate = old + (1 - exp(-max(0, time - at) / config.matchSmoothing)) * (wanted - old)
            }
        } else {
            matchRate = wanted
        }
        if verdict == .accepted { matchAt = time }
        let match = matchRate ?? wanted

        // How far outside the limits the tempo is (negative = inside).
        let outBy = max(raw - limits.maxRate, limits.minRate - raw)

        // Walking? Slow steps that the beat can't be matched to.
        if 60.0 / step < config.walkCadence, abs(raw - 1) > config.walkMismatch {
            if phase != .walking {
                forgetPhase()
                stats.walkBreaks += 1
                phase = .walking
                reason = .walkBreak
            }
            return command(toward: 1.0, now: now, state: .waiting)
        } else if phase == .walking {
            beginSettling(.resumed)
        }

        // A sudden cadence change? Compare the short fit with the step time
        // the lock was made at.
        holding = false
        if phase == .tracking || phase == .unlockable, verdict == .accepted {
            if fit.strikeCount < config.referenceMinStrikes || referenceStep == nil {
                // Still learning the cadence: nothing to compare with yet.
                referenceStep = fitStep
                changeCount = 0
            } else if let reference = referenceStep, probe.isReady, let probeStep = probe.period {
                let count = Double(probe.strikeCount)
                let probeDoubt = jitter * (12 / (count * (count * count - 1))).squareRoot() / probeStep
                let change = abs(probeStep / reference - 1)
                // "Clearly more than the threshold": also more than the noise in the probe.
                if probeVerdict == .accepted {
                    if change > max(config.cadenceChangeThreshold, 3 * probeDoubt) { changeCount += 1 } else { changeCount = 0 }
                }
                // Something may be happening: don't chase it with the rate until we know.
                holding = change > max(0.6 * config.cadenceChangeThreshold, 2.5 * probeDoubt)
                holdCount = holding ? holdCount + (probeVerdict == .accepted ? 1 : 0) : 0
                if changeCount >= config.cadenceChangeStrikes {
                    // The probe already sits on the new cadence: start the other fits from it.
                    stats.cadenceChanges += 1
                    fast = resized(probe, to: config.shortWindow)
                    long = resized(probe, to: config.longWindow)
                    beginSettling(.cadenceChange)
                } else if holding, change < config.cadenceChangeThreshold,
                          holdCount >= config.probeWindow || (holdCount >= 4 && probe.isSteady) {
                    // The cadence did move, but by less than the threshold,
                    // and it has stopped moving. Take it as the new normal:
                    // measure the tempo from the probe and keep the loop running.
                    fast = resized(probe, to: config.shortWindow)
                    long = resized(probe, to: config.longWindow)
                    referenceStep = probeStep
                    matchRate = nil
                    holding = false
                    holdCount = 0
                    changeCount = 0
                    clearGiveUpClocks()
                    jumpArmed = config.gridJump && mode == .grid && !lock.locked
                } else if !holding {
                    // Let the reference follow slow drift (a tired runner), not sudden changes.
                    referenceStep = reference + config.referenceFollow * (fitStep - reference)
                }
            }
        }

        var justStarted = false
        if phase == .settling {
            // After a stop the runner wants the beat back fast: go as soon as
            // the cadence is known. After a cadence change, wait until it has
            // stopped moving (or, with a sensor too noisy to tell, a few strikes longer).
            let wasRefit = refitting
            let settled = reason == .resumed || refitting
                ? true
                : fast.strikeCount >= min(config.settleStrikes, config.shortWindow)
                    && (fast.isSteady || fast.strikeCount >= min(config.settleStrikes + 4, config.shortWindow))
            guard settled else { return command(toward: 1.0, now: now, state: .acquiring) }
            refitting = false
            let limit = max(0.01, 3 * doubt)
            if outBy > limit {
                phase = .unlockable
                referenceStep = nil
            } else if reason == .cadenceChange, outBy > -doubt, fit.strikeCount < config.settleStrikes + 12 {
                // The new tempo may or may not be in reach: a few more
                // strikes will tell. Until then, don't start chasing it.
                refitting = false
                return command(toward: 1.0, now: now, state: .acquiring)
            } else {
                startTracking(step: step, footGrid: footGrid)
                // A plain refit is not a new start: no jump for it.
                if wasRefit { jumpArmed = false }
                justStarted = true
            }
        } else if phase == .waiting {
            startTracking(step: step, footGrid: footGrid)
            justStarted = true
        }

        if phase == .unlockable {
            // Out of reach. Sit at normal speed; come back once the tempo has
            // been clearly inside the limits for a while.
            if verdict == .accepted {
                if outBy < -config.rearmInset, fit.strikeCount >= config.rearmMinStrikes {
                    let since = insideSince ?? time
                    insideSince = since
                    if time - since >= config.rearmSeconds {
                        startTracking(step: step, footGrid: footGrid)
                        justStarted = true
                    }
                } else {
                    insideSince = nil
                }
            }
            if phase == .unlockable {
                return command(toward: 1.0, now: now, state: .unlockable)
            }
        }

        // From here on: the loop.
        let drift = shaper.rate / match - 1
        // "Reachable" with a little grace: a tempo estimate that is a hair
        // outside the limits is usually just noise, and the loop should keep
        // working on the phase (from the limit) rather than sit and wait.
        let nearest = min(limits.maxRate, max(limits.minRate, match))
        let reachable = abs(match - nearest) < config.reachGrace

        if verdict == .accepted, !justStarted {
            let error = footGrid.error(at: time)
            lock.add(error: error)
            var value: Double
            if let previous = unwrapped, let last = lastMeasured {
                // Predict where the error should be by now (we know how fast
                // we are playing), then move that toward the measurement.
                let predicted = previous + drift * (time - last)
                let continued = error + period * ((predicted - error) / period).rounded()
                if lock.locked {
                    // Add up surprises that all point the same way. A run of
                    // them means the cadence has probably just changed.
                    let surprise = continued - predicted
                    surpriseUp = max(0, surpriseUp + surprise - 0.5 * jitter)
                    surpriseDown = max(0, surpriseDown - surprise - 0.5 * jitter)
                    if max(surpriseUp, surpriseDown) > config.suspectLevel * jitter {
                        suspectStrikes = config.suspectHold
                        surpriseUp = 0
                        surpriseDown = 0
                    }
                } else {
                    surpriseUp = 0
                    surpriseDown = 0
                }
                let scheduled = min(config.maxTrust, max(config.minTrust, config.trustScale / jitter))
                let trust = max(scheduled, 1 / Double(measurements + 1))
                value = predicted + trust * (continued - predicted)
            } else {
                value = error
                measurements = 0
            }
            measurements += 1
            unwrapped = value
            if lock.locked || abs(value) < config.integralZone, let last = lastMeasured {
                integral += config.integralGain * value * min(1.0, max(0, time - last))
                integral = min(config.integralLimit, max(-config.integralLimit, integral))
            }
            lastMeasured = time

            if shouldGiveUp(outBy: outBy, strikes: fit.strikeCount, time: time) {
                forgetPhase()
                stats.giveUps += 1
                phase = .unlockable
                clearGiveUpClocks()
                return command(toward: 1.0, now: now, state: .unlockable)
            }
        }

        if lock.locked {
            // On the beat: the story of how we got here is over.
            everLocked = true
            reason = nil
            jumpArmed = false
        } else if reachable, var value = unwrapped,
                  abs(value) > (everLocked ? max(config.wrapMinimum, config.wrapAfterLock * period) : config.wrapMinimum) {
            // Not locked and a fair way out: would going round the other way be quicker?
            // Only when it is quicker even if the tempo estimate is as wrong
            // as it could reasonably be, so a noisy start can't send us the
            // long way for nothing.
            let other = value - (value > 0 ? period : -period)
            let slack = config.wrapCaution * doubt
            if secondsToClose(other, matchRate: match, slack: -slack) * config.wrapAdvantage
                < secondsToClose(value, matchRate: match, slack: slack) {
                value = other
                unwrapped = value
            }
        }

        // The one jump (grid mode, if switched on): move the grid onto the
        // feet in one go instead of sliding there.
        var jump: Double?
        if jumpArmed, mode == .grid, !lock.locked, measurements >= 3, let value = unwrapped {
            var wrapped = value - period * (value / period).rounded()
            if let last = lastMeasured { wrapped += drift * max(0, now - last) }
            jumpArmed = false
            if abs(wrapped) > config.minimumJump {
                jump = wrapped
                stats.jumps += 1
                unwrapped = value - period * (value / period).rounded() - wrapped
                lock.gridMoved(by: wrapped)
            }
        }

        // The error as it will be once the rate has had time to get back to
        // the match rate ("braking distance"), as in v1.
        var error = unwrapped ?? 0
        if let last = lastMeasured, jump == nil { error += drift * max(0, now - last) }
        error += drift * abs(drift) / (2 * limits.maxSlewPerSecond)

        let confidence = min(1, Double(measurements - 1) / 3)
        // Gain scheduling: pull hard while the beat is far away, gently once
        // it is close (whether or not "locked" has been declared yet), so the
        // last few milliseconds are not chased through sensor noise.
        var strength = config.trackGain
        if !lock.locked, config.acquireGain > config.trackGain {
            let far = min(1, max(0, (abs(unwrapped ?? 0) - config.gentleInside) / max(0.001, config.hardOutside - config.gentleInside)))
            strength += far * (config.acquireGain - config.trackGain)
        }
        let gain = strength * max(0, confidence)
        var target = reachable ? nearest * (1 - gain * error - integral) : match
        if suspectStrikes > 0 {
            if verdict == .accepted { suspectStrikes -= 1 }
            holding = true
        }
        if holding { target = shaper.rate }
        return command(toward: target, now: now, state: lock.locked ? .locked : .acquiring, jump: jump)
    }

    // MARK: - Helpers

    private mutating func command(toward target: Double, now: Double, state: SyncCommand.State,
                                  jump: Double? = nil) -> SyncCommand {
        let rate = shaper.move(toward: target, now: now)
        let tracking = state == .locked || state == .acquiring
        return SyncCommand(rate: rate, phaseJump: jump, locked: state == .locked,
                           phaseError: tracking ? lock.smoothedError : 0, state: state, stepsPerBeat: mapping,
                           reason: reason)
    }

    /// Start the loop from the line fitted through the strikes so far.
    private mutating func startTracking(step: Double, footGrid: BeatSchedule) {
        forgetPhase()
        clearGiveUpClocks()
        phase = .tracking
        everLocked = false
        changeCount = 0
        jumpArmed = config.gridJump && mode == .grid
        // The line says where the latest foot "really" landed, using every
        // strike so far, so this first value is already an average.
        if let fitted = fast.latestFittedStrike {
            let error = footGrid.error(at: fitted)
            unwrapped = error
            lastMeasured = fitted
            measurements = 4
            lock.add(error: error)
        }
    }

    private mutating func beginSettling(_ why: SyncCommand.Reason) {
        forgetPhase()
        clearGiveUpClocks()
        phase = .settling
        reason = why
        matchRate = nil
        referenceStep = nil
        changeCount = 0
        holding = false
        holdCount = 0
        refitting = false
        suspectStrikes = 0
        surpriseUp = 0
        surpriseDown = 0
    }

    private mutating func forgetPhase() {
        unwrapped = nil
        measurements = 0
        integral = 0
        lastMeasured = nil
        lock.drop()
    }

    private mutating func clearGiveUpClocks() {
        lastJudged = nil
        outsideTotal = 0
        outsideSince = nil
        farSince = nil
        pinnedSince = nil
        insideSince = nil
    }

    /// The four give-up rules (see `Config`). Called once per accepted strike while the loop runs.
    private mutating func shouldGiveUp(outBy: Double, strikes: Int, time: Double) -> Bool {
        let dt = lastJudged.map { min(1.0, max(0, time - $0)) } ?? 0
        lastJudged = time

        // Far outside: obvious even from a short fit.
        if outBy > config.farMargin {
            let since = farSince ?? time
            farSince = since
            if time - since >= config.farSeconds { return true }
        } else {
            farSince = nil
        }

        // Stuck at the limit, not locked, tempo at the very edge.
        let pinned = shaper.rate >= limits.maxRate - 1e-6 || shaper.rate <= limits.minRate + 1e-6
        if pinned, !lock.locked, outBy > -config.edgeBand {
            let since = pinnedSince ?? time
            pinnedSince = since
            if time - since >= config.pinnedSeconds { return true }
        } else {
            pinnedSince = nil
        }

        guard strikes >= config.giveUpMinStrikes else { return false }
        // Clearly outside for a few seconds in a row (v1's rule). A "lock"
        // here is only the beat sliding past the feet; it can't last.
        if outBy > config.fastGiveUpMargin {
            let since = outsideSince ?? time
            outsideSince = since
            if time - since >= config.fastGiveUpSeconds { return true }
        } else {
            outsideSince = nil
        }
        // Closer to the edge than that, a lock is better proof than any
        // tempo estimate: while the beat really is on the feet, don't give
        // up. If the tempo is out of reach the lock slips, and then the
        // slow rule below gets its turn.
        if lock.locked {
            outsideTotal = max(0, outsideTotal - dt)
            return false
        }
        // Just outside: add up the time spent outside, take away time spent
        // inside. A tempo that is truly out of reach always gets there.
        outsideTotal = max(0, outsideTotal + (outBy > config.giveUpMargin ? dt : -dt))
        return outsideTotal >= config.giveUpSeconds
    }

    private func resized(_ tracker: FootfallPhaseTracker, to window: Int) -> FootfallPhaseTracker {
        var copy = tracker
        copy.config.window = window
        return copy
    }

    /// Roughly how long it takes to remove `error` at full correction.
    /// `slack` is added to the speed room (use a minus sign to be pessimistic).
    private func secondsToClose(_ error: Double, matchRate: Double, slack: Double) -> Double {
        let room = (error > 0 ? matchRate - limits.minRate : limits.maxRate - matchRate) + slack
        return abs(error) / max(room, 0.002)
    }
}
