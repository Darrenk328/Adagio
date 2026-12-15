import Foundation

// Footfall-aligned haptics on a watch that can't share the phone's clock
// (the Garmin). Pure logic, phone side only.
//
// The problem: the watch buzzes on its own beat grid, timed by its own
// millisecond timer. The phone knows where the feet are, but a message to
// the watch takes tens to hundreds of milliseconds, and never the same
// amount twice. So the phone must NOT send beats ("buzz now").
//
// The scheme:
// 1. `ClockOffsetEstimator`: a few ping/pong round trips tell the phone what
//    the watch's timer reads "now", and how unsure that is.
// 2. `RemoteGridTracker`: the phone remembers exactly which grid it last
//    told the watch to use (in the WATCH's time), so it always knows where
//    the watch's beats are, without asking.
// 3. `RemoteNudgePlanner`: compares that with where the beats should be and
//    decides whether a correction is worth a message. A correction is a whole
//    new grid ("beats every P ms, one of them at watch time A"), so it means
//    the same thing whether it arrives after 30 ms or 3 s, and a lost one
//    does no harm.
// 4. `RemoteHapticSync` ties the three together behind four calls.
//
// Times: phone times are host-clock seconds (like everywhere else in this
// folder). Watch times are `System.getTimer()` milliseconds in messages and
// seconds inside the maths. "Offset" is always watch time minus phone time.

// MARK: - Messages

/// The messages, exactly as they go over the Garmin link (a dictionary of
/// strings and numbers each way).
public enum RemoteBeatMessage: Equatable {
    /// Phone -> watch: "tell me your time". `["fs": "ping", "id": 7]`
    case ping(id: Int)
    /// Watch -> phone: `["fs": "pong", "id": 7, "rx": 5021337, "tx": 5021341]`
    /// (`rx` = watch timer when the ping arrived, `tx` = when this reply was handed to the radio).
    case pong(id: Int, receivedMs: Double, sentMs: Double)
    /// Phone -> watch: "use this beat grid from now on".
    /// `["fs": "grid", "seq": 3, "p": 352.94, "a": 5024001]`
    /// (`p` = milliseconds between beats, `a` = watch timer value of any one beat).
    /// `a` is sent as a whole number on purpose: Monkey C would read a
    /// fraction as a 32-bit Float, which can't hold a big timer value exactly.
    case grid(seq: Int, periodMs: Double, anchorMs: Double)
    /// Watch -> phone: "grid 3 is in use". `["fs": "ack", "seq": 3, "rx": 5024100, "tx": 5024103]`
    case ack(seq: Int, receivedMs: Double, sentMs: Double)
    /// Phone -> watch: "go back to your own free-running beat". `["fs": "free"]`
    case free

    public var dictionary: [String: Any] {
        switch self {
        case let .ping(id): return ["fs": "ping", "id": id]
        case let .pong(id, rx, tx): return ["fs": "pong", "id": id, "rx": rx, "tx": tx]
        case let .grid(seq, period, anchor): return ["fs": "grid", "seq": seq, "p": period, "a": Int(anchor.rounded())]
        case let .ack(seq, rx, tx): return ["fs": "ack", "seq": seq, "rx": rx, "tx": tx]
        case .free: return ["fs": "free"]
        }
    }

    /// Reads a message; nil if it is not one of ours or a field is missing.
    public init?(dictionary: [String: Any]) {
        func number(_ key: String) -> Double? {
            if let value = dictionary[key] as? Double { return value }
            if let value = dictionary[key] as? Int { return Double(value) }
            if let value = dictionary[key] as? NSNumber { return value.doubleValue }
            return nil
        }
        guard let kind = dictionary["fs"] as? String else { return nil }
        switch kind {
        case "ping":
            guard let id = number("id") else { return nil }
            self = .ping(id: Int(id))
        case "pong":
            guard let id = number("id"), let rx = number("rx"), let tx = number("tx") else { return nil }
            self = .pong(id: Int(id), receivedMs: rx, sentMs: tx)
        case "grid":
            guard let seq = number("seq"), let period = number("p"), let anchor = number("a"), period > 0 else { return nil }
            self = .grid(seq: Int(seq), periodMs: period, anchorMs: anchor)
        case "ack":
            guard let seq = number("seq"), let rx = number("rx"), let tx = number("tx") else { return nil }
            self = .ack(seq: Int(seq), receivedMs: rx, sentMs: tx)
        case "free":
            self = .free
        default:
            return nil
        }
    }
}

// MARK: - Clock offset

/// Works out "watch time minus phone time" from ping/pong round trips.
///
/// One round trip gives four times: phone sent (t0), watch received (t1),
/// watch replied (t2), phone received (t3). The ping can't arrive before it
/// was sent, and the reply can't arrive before it was sent, so:
///
///     t2 - t3  <=  offset  <=  t1 - t0
///
/// Every round trip gives one such pair of walls. A message that happened
/// to travel fast gives a tight wall, and the tightest wall on each side
/// wins. The two sides are judged separately, so it does not matter if the
/// link is fast one way and slow the other on any one trip, or if one
/// direction is jittery: only the luckiest trip each way counts. The
/// estimate is the middle between the walls and the uncertainty is half the
/// gap: a hard limit, not a guess, as long as the link is never faster than
/// `minOneWayLatency` and the clocks don't drift apart faster than `maxDrift`.
///
/// What it can NOT see: if the fastest possible trip is longer one way than
/// the other (say 20 ms out, 60 ms back), the middle is off by half the
/// difference (20 ms). The uncertainty still covers it.
public struct ClockOffsetEstimator: Equatable {
    public struct Config: Equatable {
        /// No message is ever faster than this one way (seconds). Bluetooth
        /// through the Garmin phone app cannot beat about 10 ms.
        public var minOneWayLatency = 0.010
        /// The two clocks may drift apart by this much per second (50 parts
        /// per million = 3 ms per minute). Old walls are moved out by this.
        public var maxDrift = 50e-6
        /// Round trips needed before there is an estimate.
        public var minRoundTrips = 3
        /// Walls older than this (seconds) are forgotten.
        public var maxAge = 600.0
        /// Ignore a reply that took longer than this to come back: it tells us nothing.
        public var maxRoundTrip = 5.0

        public init() {}
    }

    public struct Estimate: Equatable {
        /// Watch time minus phone time, seconds.
        public var offset: Double
        /// The true offset is within this many seconds of `offset`.
        public var uncertainty: Double
        /// Round trips behind it.
        public var roundTrips: Int
        /// The quickest round trip seen (seconds), for the log.
        public var bestRoundTrip: Double
        /// The classic NTP answer (middle of the round trips' own midpoints),
        /// for comparison in the log. Fooled by a link that is slower one way.
        public var ntpMedianOffset: Double

        /// A phone time as the watch's timer would show it, in milliseconds.
        public func watchMs(forPhoneTime t: Double) -> Double { (t + offset) * 1000 }
        /// A watch timer value (milliseconds) as a phone time.
        public func phoneTime(forWatchMs ms: Double) -> Double { ms / 1000 - offset }
    }

    private struct Wall: Equatable {
        var value: Double
        var at: Double
    }

    public var config: Config
    private var upper: [Wall] = []
    private var lower: [Wall] = []
    private var ntp: [Double] = []
    private var roundTrips = 0
    private var bestRoundTrip = Double.infinity
    /// Times the walls contradicted each other and the old ones were thrown away
    /// (the watch app restarted, or its timer jumped).
    public private(set) var resets = 0

    public init(config: Config = Config()) {
        self.config = config
    }

    public mutating func reset() {
        self = ClockOffsetEstimator(config: config)
    }

    /// One complete round trip. Phone times in seconds, watch times in milliseconds.
    public mutating func addRoundTrip(phoneSent t0: Double, watchReceivedMs: Double, watchSentMs: Double, phoneReceived t3: Double) {
        let t1 = watchReceivedMs / 1000
        let t2 = watchSentMs / 1000
        let roundTrip = (t3 - t0) - (t2 - t1)
        guard t3 >= t0, t2 >= t1, roundTrip >= 0, roundTrip <= config.maxRoundTrip else { return }
        roundTrips += 1
        bestRoundTrip = min(bestRoundTrip, roundTrip)
        ntp.append(((t1 - t0) + (t2 - t3)) / 2)
        if ntp.count > 15 { ntp.removeFirst() }
        addWall(upper: t1 - t0 - config.minOneWayLatency, at: t0)
        addWall(lower: t2 - t3 + config.minOneWayLatency, at: t3)
    }

    private mutating func addWall(upper value: Double? = nil, lower other: Double? = nil, at time: Double) {
        if let value { upper.append(Wall(value: value, at: time)) }
        if let other { lower.append(Wall(value: other, at: time)) }
        prune(now: time)
        // If the newest wall is on the wrong side of an older one, the old
        // ones describe a clock that no longer exists. Keep only the newest.
        if let low = tightestLower(at: time), let high = tightestUpper(at: time), low > high {
            resets += 1
            let cut = time - 5
            upper.removeAll { $0.at < cut }
            lower.removeAll { $0.at < cut }
            if let low = tightestLower(at: time), let high = tightestUpper(at: time), low > high {
                upper = upper.suffix(1)
                lower = lower.suffix(1)
            }
            roundTrips = min(roundTrips, max(upper.count, lower.count))
            ntp = Array(ntp.suffix(max(1, roundTrips)))
        }
    }

    private mutating func prune(now: Double) {
        upper.removeAll { now - $0.at > config.maxAge }
        lower.removeAll { now - $0.at > config.maxAge }
        // Only walls that could still be the tightest are worth keeping; 40 is plenty.
        if upper.count > 40 { upper.removeFirst(upper.count - 40) }
        if lower.count > 40 { lower.removeFirst(lower.count - 40) }
    }

    private func tightestUpper(at now: Double) -> Double? {
        upper.map { $0.value + config.maxDrift * max(0, now - $0.at) }.min()
    }

    private func tightestLower(at now: Double) -> Double? {
        lower.map { $0.value - config.maxDrift * max(0, now - $0.at) }.max()
    }

    /// The estimate as of phone time `now`, or nil until there are enough round trips.
    public func estimate(at now: Double) -> Estimate? {
        guard roundTrips >= config.minRoundTrips, let high = tightestUpper(at: now), let low = tightestLower(at: now),
              high >= low else { return nil }
        let sorted = ntp.sorted()
        return Estimate(offset: (high + low) / 2, uncertainty: (high - low) / 2, roundTrips: roundTrips,
                        bestRoundTrip: bestRoundTrip, ntpMedianOffset: sorted.isEmpty ? (high + low) / 2 : sorted[sorted.count / 2])
    }
}

// MARK: - The phone's model of the watch's grid

/// What the phone knows about the beat grid the watch is buzzing on.
///
/// The phone only ever tells the watch complete grids in the watch's own
/// time, and the watch confirms each one. So the model is exact: there is
/// nothing to estimate here except the clock offset, which the caller passes in.
public struct RemoteGridTracker: Equatable {
    public struct Grid: Equatable {
        public var seq: Int
        /// Milliseconds between beats.
        public var periodMs: Double
        /// Watch timer value (milliseconds) of one beat.
        public var anchorMs: Double
        /// The clock offset (seconds) the phone believed when it built this grid.
        public var offsetUsed: Double
    }

    /// The grid the watch has confirmed it is using. Nil = the watch is on
    /// its own free-running beat and we know nothing about its phase.
    public private(set) var confirmed: Grid?
    /// A grid that was sent and not confirmed yet, and when it was sent (phone seconds).
    public private(set) var pending: (grid: Grid, sentAt: Double)?
    public private(set) var lastSentAt: Double?
    public private(set) var sentCount = 0
    public private(set) var lostCount = 0

    public init() {}

    public static func == (a: RemoteGridTracker, b: RemoteGridTracker) -> Bool {
        a.confirmed == b.confirmed && a.pending?.grid == b.pending?.grid && a.pending?.sentAt == b.pending?.sentAt
            && a.lastSentAt == b.lastSentAt
    }

    public mutating func reset() {
        self = RemoteGridTracker()
    }

    public mutating func sent(_ grid: Grid, at now: Double) {
        pending = (grid, now)
        lastSentAt = now
        sentCount += 1
    }

    /// The watch confirmed grid `seq`. Returns when that grid was sent
    /// (useful as the first half of a clock round trip), or nil if it is not the one we are waiting for.
    @discardableResult
    public mutating func acknowledged(seq: Int) -> Double? {
        guard let waiting = pending, waiting.grid.seq == seq else { return nil }
        confirmed = waiting.grid
        pending = nil
        return waiting.sentAt
    }

    /// Gives up on an unconfirmed grid after `timeout` seconds. True if one was dropped.
    @discardableResult
    public mutating func expirePending(now: Double, timeout: Double) -> Bool {
        guard let waiting = pending, now - waiting.sentAt >= timeout else { return false }
        pending = nil
        lostCount += 1
        return true
    }

    /// The watch's confirmed grid on the PHONE's clock, given the current offset (watch minus phone, seconds).
    public func beats(offset: Double) -> BeatSchedule? {
        guard let grid = confirmed else { return nil }
        return BeatSchedule(anchorTime: grid.anchorMs / 1000 - offset, period: grid.periodMs / 1000)
    }

    /// Watch beat minus wanted beat (seconds, nearest pair) at phone time `now`.
    /// Positive = the watch buzzes late.
    public func error(against target: BeatSchedule, at now: Double, offset: Double) -> Double? {
        guard let watch = beats(offset: offset) else { return nil }
        let wanted = target.time(ofBeat: target.nearestBeatIndex(to: now))
        return -watch.error(at: wanted)
    }
}

// MARK: - Deciding when to send

/// Decides when a new grid is worth a message.
///
/// It sends when:
/// - the watch has no grid from us yet, or
/// - the WANTED beat has moved away from the grid the watch has (the runner
///   drifted, the tempo changed) by more than `gridTolerance`. That part of
///   the error is known exactly, clock or no clock, so it is always worth fixing; or
/// - the CLOCK estimate has moved since the last grid was sent, by more than
///   its current uncertainty plus `margin`. Below that, the "error" is
///   inside what we can't measure, and chasing it would only shake the grid about.
///
/// It never sends more often than `minInterval`, never while the last grid is
/// unconfirmed (until `ackTimeout`), and never at all while the clock
/// uncertainty is above `maxUsefulUncertainty`: a buzz that could be 60 ms
/// out either way is worse than the watch's own steady free-running beat.
public struct RemoteNudgePlanner: Equatable {
    public struct Config: Equatable {
        /// Shortest time between two grid messages (seconds).
        public var minInterval = 4.0
        /// Above this clock uncertainty (seconds) nothing is sent at all.
        public var maxUsefulUncertainty = 0.040
        /// The clock estimate must have moved by its uncertainty plus this (seconds).
        public var margin = 0.005
        /// The wanted beat must have moved this far (seconds) from the watch's grid.
        /// (12 ms and 25 ms were tried too: the same accuracy, a few more or fewer messages.)
        public var gridTolerance = 0.018
        /// ...or the tempo must differ by this share (0.008 = 0.8%, which is 8 ms of slip every second).
        public var periodTolerance = 0.008
        /// An unconfirmed grid counts as lost after this long (seconds).
        public var ackTimeout = 6.0
        /// The wanted grid is averaged over this many seconds before it is sent,
        /// so the watch gets the runner's steady rhythm, not the phone's last small correction.
        public var smoothing = 6.0

        public init() {}
    }

    public enum Hold: Equatable {
        /// No clock estimate yet.
        case noClock
        /// The link is too jittery for this to help.
        case tooUncertain
        /// The last grid has not been confirmed yet.
        case waitingForAck
        /// Too soon after the last message.
        case rateLimited
        /// The watch is close enough already.
        case closeEnough
        /// Not enough of the wanted grid seen yet to average it.
        case learning
    }

    public enum Decision: Equatable {
        /// Send this grid. `nudge` is how far it moves the watch's beat
        /// (seconds, positive = later); nil for the first grid.
        case send(RemoteGridTracker.Grid, nudge: Double?)
        case hold(Hold)
    }

    public var config: Config
    private var history: [(index: Int, time: Double, at: Double)] = []
    private var nextSeq = 1

    public init(config: Config = Config()) {
        self.config = config
    }

    public static func == (a: RemoteNudgePlanner, b: RemoteNudgePlanner) -> Bool {
        a.config == b.config && a.nextSeq == b.nextSeq && a.history.count == b.history.count
    }

    public mutating func reset() {
        self = RemoteNudgePlanner(config: config)
    }

    /// The wanted grid, averaged over the last few seconds (nil until two seconds of it have been seen).
    public private(set) var smoothed: BeatSchedule?

    /// Call a few times a second (or on every footstrike) with the grid the
    /// beats SHOULD be on, on the phone's clock.
    public mutating func plan(target: BeatSchedule, now: Double, clock: ClockOffsetEstimator.Estimate?,
                              tracker: inout RemoteGridTracker) -> Decision {
        smooth(target, now: now)
        guard let clock else { return .hold(.noClock) }
        guard clock.uncertainty <= config.maxUsefulUncertainty else { return .hold(.tooUncertain) }
        guard let wanted = smoothed else { return .hold(.learning) }
        tracker.expirePending(now: now, timeout: config.ackTimeout)
        if tracker.pending != nil { return .hold(.waitingForAck) }
        if let last = tracker.lastSentAt, now - last < config.minInterval { return .hold(.rateLimited) }

        var nudge: Double?
        if let current = tracker.confirmed, let error = tracker.error(against: wanted, at: now, offset: clock.offset) {
            // Split the error: how much is the clock estimate having moved
            // (uncertain), and how much is the wanted beat having moved (certain)?
            // (A bigger offset estimate puts the watch's beats earlier on the phone's clock.)
            let clockPart = current.offsetUsed - clock.offset
            let gridPart = error - clockPart
            let tempoOff = abs(current.periodMs / 1000 / wanted.period - 1)
            let worthIt = abs(gridPart) > config.gridTolerance
                || abs(clockPart) > clock.uncertainty + config.margin
                || tempoOff > config.periodTolerance
            guard worthIt else { return .hold(.closeEnough) }
            nudge = -error
        }
        // A beat about a second ahead, so the anchor is near "now" on the watch.
        let beat = wanted.time(ofBeat: wanted.nextBeatIndex(atOrAfter: now + 1))
        let grid = RemoteGridTracker.Grid(seq: nextSeq, periodMs: wanted.period * 1000,
                                          anchorMs: clock.watchMs(forPhoneTime: beat).rounded(), offsetUsed: clock.offset)
        nextSeq += 1
        tracker.sent(grid, at: now)
        return .send(grid, nudge: nudge)
    }

    /// Straight line through the wanted grid's recent beats: its slope is
    /// the average beat time, and the line says where the beats are "on average".
    private mutating func smooth(_ target: BeatSchedule, now: Double) {
        let index = target.nearestBeatIndex(to: now)
        let time = target.time(ofBeat: index)
        if let last = history.last {
            // The grid was moved in one go (a jump, a new song): start again.
            let expected = last.time + Double(index - last.index) * target.period
            if abs(time - expected) > 0.25 * target.period || index < last.index { history.removeAll() }
        }
        if history.last?.index != index { history.append((index, time, now)) }
        history.removeAll { now - $0.at > config.smoothing }
        guard let first = history.first, let last = history.last, last.at - first.at >= min(2.0, config.smoothing / 2),
              history.count >= 3 else {
            if history.count < 2 { smoothed = nil }
            return
        }
        let n = Double(history.count)
        let meanIndex = history.reduce(0.0) { $0 + Double($1.index) } / n
        let meanTime = history.reduce(0.0) { $0 + $1.time } / n
        var top = 0.0
        var bottom = 0.0
        for point in history {
            let di = Double(point.index) - meanIndex
            top += di * (point.time - meanTime)
            bottom += di * di
        }
        guard bottom > 0, top / bottom > 0 else { return }
        let slope = top / bottom
        // The line gives the tempo; the phase comes from the newest beat,
        // pulled half-way toward the line (so a late correction on the phone
        // shows up on the watch without waiting for the whole average).
        let onLine = meanTime + slope * (Double(last.index) - meanIndex)
        smoothed = BeatSchedule(anchorTime: (onLine + last.time) / 2, anchorIndex: last.index, period: slope)
    }
}

// MARK: - All together

/// The whole phone side in four calls:
///
///     var sync = RemoteHapticSync()
///     // a few times a second:
///     for message in sync.tick(target: beats, now: now) { send(message.dictionary) }
///     // when a message arrives from the watch:
///     if let message = RemoteBeatMessage(dictionary: data) { sync.receive(message, now: now) }
///     // run paused / footfall sync off:
///     if let message = sync.stop() { send(message.dictionary) }
public struct RemoteHapticSync {
    public struct Config: Equatable {
        /// Pings at the start, this many seconds apart.
        public var burstCount = 6
        public var burstSpacing = 1.0
        /// ...carrying on up to this many while the clock is still too unsure to use.
        public var burstLimit = 30
        /// Then one ping every this many seconds, to follow clock drift.
        public var refreshInterval = 30.0
        /// A ping with no pong after this long is forgotten.
        public var pingTimeout = 10.0

        public init() {}
    }

    public var config: Config
    public var clock: ClockOffsetEstimator
    public var tracker = RemoteGridTracker()
    public var planner: RemoteNudgePlanner
    /// Why the last `tick` sent no grid (nil if it did).
    public private(set) var lastHold: RemoteNudgePlanner.Hold?
    /// How far the last grid moved the watch's beat (seconds).
    public private(set) var lastNudge: Double?

    private var pings: [Int: Double] = [:]
    private var nextPing = 1
    private var lastPingAt: Double?
    private var pingsSent = 0

    public init(config: Config = Config(), clock: ClockOffsetEstimator.Config = .init(),
                planner: RemoteNudgePlanner.Config = .init()) {
        self.config = config
        self.clock = ClockOffsetEstimator(config: clock)
        self.planner = RemoteNudgePlanner(config: planner)
    }

    /// The current clock estimate (for the UI / log).
    public func estimate(at now: Double) -> ClockOffsetEstimator.Estimate? { clock.estimate(at: now) }

    /// Messages to send right now (zero, one or two). `target` is the beat
    /// grid the watch should be on, on the phone's clock; pass nil while
    /// there is nothing to align to (pings still go out).
    public mutating func tick(target: BeatSchedule?, now: Double) -> [RemoteBeatMessage] {
        var out: [RemoteBeatMessage] = []
        pings = pings.filter { now - $0.value < config.pingTimeout }
        // Keep the quick pings going a while longer if the clock is still
        // too unsure to be useful: one lucky fast trip is often all it takes.
        let unsure = (clock.estimate(at: now)?.uncertainty ?? .infinity) > planner.config.maxUsefulUncertainty
        let quick = pingsSent < config.burstCount || (unsure && pingsSent < config.burstLimit)
        let spacing = quick ? config.burstSpacing : config.refreshInterval
        if lastPingAt.map({ now - $0 >= spacing }) ?? true {
            pings[nextPing] = now
            out.append(.ping(id: nextPing))
            nextPing += 1
            pingsSent += 1
            lastPingAt = now
        }
        guard let target else { return out }
        switch planner.plan(target: target, now: now, clock: clock.estimate(at: now), tracker: &tracker) {
        case let .send(grid, nudge):
            lastHold = nil
            lastNudge = nudge
            out.append(.grid(seq: grid.seq, periodMs: grid.periodMs, anchorMs: grid.anchorMs))
        case let .hold(why):
            lastHold = why
        }
        return out
    }

    /// A message from the watch arrived at phone time `now`.
    public mutating func receive(_ message: RemoteBeatMessage, now: Double) {
        switch message {
        case let .pong(id, rx, tx):
            guard let sent = pings.removeValue(forKey: id) else { return }
            clock.addRoundTrip(phoneSent: sent, watchReceivedMs: rx, watchSentMs: tx, phoneReceived: now)
        case let .ack(seq, rx, tx):
            // A confirmed grid is also a round trip: free clock information.
            guard let sent = tracker.acknowledged(seq: seq) else { return }
            clock.addRoundTrip(phoneSent: sent, watchReceivedMs: rx, watchSentMs: tx, phoneReceived: now)
        case .ping, .grid, .free:
            break
        }
    }

    /// Footfall sync switched off or the run paused: tell the watch to go
    /// back to its own beat (if it ever got a grid) and forget the grid.
    /// The clock estimate is kept.
    public mutating func stop() -> RemoteBeatMessage? {
        let hadGrid = tracker.confirmed != nil || tracker.pending != nil
        tracker.reset()
        planner.reset()
        return hadGrid ? .free : nil
    }
}
