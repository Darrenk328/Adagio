// COPY of mobile/modules/adagio-core/ios/src/SwimRhythm.swift — do not edit here.
// Edit the original, then run: sh mobile/scripts/sync-core-to-watch.sh

import Foundation

// Swim rhythm: the pure arithmetic behind the Apple Watch swim workout.
//
// The Watch's workout builder reports a running TOTAL of strokes (HealthKit's
// swimmingStrokeCount, which counts strokes of the arm wearing the Watch)
// and lap events (one per pool length). This file turns those into:
//
//   - strokes per minute right now, over a rolling window, ignoring rests;
//   - strokes and time for each lap;
//   - the session averages for the post-swim summary;
//   - a small rest-interval timer ("rest", "push off", "last lap").
//
// Foundation only: no HealthKit, no WatchKit. That is what lets it run under
// `swift test` on a Mac (see Package.swift) and be copied into the Watch app
// (scripts/sync-core-to-watch.sh).
//
// Everything here is tested against made-up data only. How often the Watch
// really reports strokes, and how late lap events arrive, NEEDS A POOL TEST;
// the numbers in SwimRhythmSettings are the ones to tune afterwards.
//
// Times are seconds on any one clock (the Watch app uses seconds since 1970,
// because HealthKit hands it Dates).

/// Where the swim happens. Raw values are the ones sent to the iPhone.
public enum SwimLocation: String, Equatable {
    case pool
    case openWater
}

/// The tunable numbers behind the live strokes-per-minute reading.
public struct SwimRhythmSettings: Equatable {
    /// How far back the live rate looks, in seconds. Longer is steadier but
    /// slower to follow a change of rhythm. Strokes are whole numbers, so
    /// over 30 s one stroke more or less moves the reading by 2 per minute.
    public var rateWindow: Double
    /// No new strokes for longer than this means "resting": the live rate
    /// is nil and the time is not counted as swimming.
    public var restAfter: Double
    /// The shortest stretch of swimming a live rate is worked out from.
    /// Shorter than this and one stroke changes the number too much.
    public var minimumRateSpan: Double

    public init(rateWindow: Double = 30, restAfter: Double = 8, minimumRateSpan: Double = 10) {
        self.rateWindow = rateWindow
        self.restAfter = restAfter
        self.minimumRateSpan = minimumRateSpan
    }
}

/// One finished lap (one pool length, the way Apple Watch counts laps).
public struct SwimLap: Equatable {
    public var start: Double
    public var end: Double
    /// Strokes counted between `start` and `end`.
    public var strokes: Int

    public var duration: Double { end - start }

    public init(start: Double, end: Double, strokes: Int) {
        self.start = start
        self.end = end
        self.strokes = strokes
    }
}

/// What the Watch shows after a swim and sends to the iPhone.
public struct SwimSummary: Equatable {
    /// The key the Watch's WCSession.transferUserInfo dictionary uses.
    public static let userInfoKey = "adagioSwimSummary"

    /// Milliseconds since 1970.
    public var startedAtMs: Double
    /// Workout time, not counting pauses.
    public var durationSec: Double
    /// Time spent actually swimming (see SwimRhythm.summary).
    public var swimmingSec: Double
    public var location: SwimLocation
    /// nil for open water.
    public var poolLengthMeters: Double?
    public var laps: Int
    public var distanceMeters: Double
    public var strokes: Int
    /// nil when there was too little swimming to say.
    public var avgStrokesPerMin: Double?
    /// nil when the swimmer chose "no target, just count".
    public var targetStrokesPerMin: Int?
    public var lapDetails: [SwimLap]

    public init(startedAtMs: Double, durationSec: Double, swimmingSec: Double, location: SwimLocation,
                poolLengthMeters: Double?, laps: Int, distanceMeters: Double, strokes: Int,
                avgStrokesPerMin: Double?, targetStrokesPerMin: Int?, lapDetails: [SwimLap]) {
        self.startedAtMs = startedAtMs
        self.durationSec = durationSec
        self.swimmingSec = swimmingSec
        self.location = location
        self.poolLengthMeters = poolLengthMeters
        self.laps = laps
        self.distanceMeters = distanceMeters
        self.strokes = strokes
        self.avgStrokesPerMin = avgStrokesPerMin
        self.targetStrokesPerMin = targetStrokesPerMin
        self.lapDetails = lapDetails
    }

    /// The dictionary sent to the iPhone under `userInfoKey`.
    ///
    /// WatchConnectivity and UserDefaults only carry property-list values,
    /// and a property list has no "null". So the three fields that can be
    /// null (poolLengthMeters, avgStrokesPerMin, targetStrokesPerMin) are
    /// LEFT OUT when they have no value; the iPhone side puts the nulls back
    /// before handing the summary to JavaScript.
    public var payload: [String: Any] {
        var dict: [String: Any] = [
            "startedAtMs": startedAtMs.rounded(),
            "durationSec": Self.tenths(durationSec),
            "swimmingSec": Self.tenths(swimmingSec),
            "location": location.rawValue,
            "laps": laps,
            // To the centimetre: a 25 yd length is 22.86 m.
            "distanceMeters": (distanceMeters * 100).rounded() / 100,
            "strokes": strokes,
            "lapDetails": lapDetails.map { lap -> [String: Any] in
                ["durationSec": Self.tenths(lap.duration), "strokes": lap.strokes]
            },
        ]
        if let poolLengthMeters { dict["poolLengthMeters"] = poolLengthMeters }
        if let avgStrokesPerMin { dict["avgStrokesPerMin"] = Self.tenths(avgStrokesPerMin) }
        if let targetStrokesPerMin { dict["targetStrokesPerMin"] = targetStrokesPerMin }
        return dict
    }

    private static func tenths(_ value: Double) -> Double { (value * 10).rounded() / 10 }
}

/// Turns stroke totals and lap events into live and summary numbers.
public struct SwimRhythm {
    public let settings: SwimRhythmSettings

    private struct Point {
        var time: Double
        var total: Int
    }

    /// Every stroke total seen, in time order (used for per-lap counts).
    private var history: [Point] = []
    /// The recent points of the current stretch of swimming (the rolling window).
    private var recent: [Point] = []
    /// Data time of the last new stroke, or of the last "swimming started" mark.
    private var lastActiveTime: Double?
    /// When the Watch last learned of a new stroke (its own clock), or the
    /// last "swimming started" mark. Decides "resting".
    private var lastActiveSeenAt: Double?
    private var lapSpans: [(start: Double, end: Double)] = []

    /// The latest stroke total.
    public private(set) var totalStrokes = 0
    /// Seconds of swimming between stroke readings no more than `restAfter` apart.
    public private(set) var strokeSwimmingSeconds: Double = 0
    /// The strokes counted during `strokeSwimmingSeconds`.
    public private(set) var strokesWhileSwimming = 0

    public init(settings: SwimRhythmSettings = SwimRhythmSettings()) {
        self.settings = settings
    }

    // MARK: Inputs

    /// Call when swimming starts or starts again (workout start, resume after
    /// a pause, push-off after a planned rest). Until `restAfter` passes with
    /// no strokes the swimmer counts as swimming, and the first strokes after
    /// this are timed from here.
    public mutating func markSwimmingStarted(at time: Double) {
        let time = max(time, history.last?.time ?? time)
        if let last = lastActiveTime, time - last <= settings.restAfter {
            // Already swimming: keep the rolling window, just note the time.
            lastActiveSeenAt = max(lastActiveSeenAt ?? time, time)
            return
        }
        lastActiveTime = time
        lastActiveSeenAt = time
        let point = Point(time: time, total: totalStrokes)
        history.append(point)
        recent = [point]
    }

    /// A new running total of strokes.
    ///
    /// - Parameters:
    ///   - time: when the strokes were counted up to (the data's own time).
    ///   - totalStrokes: strokes since the workout started.
    ///   - receivedAt: when the Watch app got to hear of it, if later than
    ///     `time`. Used only to decide "resting", so that a reading delivered
    ///     a few seconds late doesn't look like a rest.
    public mutating func addStrokeSample(time: Double, totalStrokes newTotal: Int, receivedAt: Double? = nil) {
        // A total that hasn't grown carries no news; one that shrank is ignored.
        guard newTotal > totalStrokes else { return }
        // Keep time moving forwards even if readings arrive out of order.
        let time = max(time, history.last?.time ?? time)
        let added = newTotal - totalStrokes
        let point = Point(time: time, total: newTotal)

        if let last = lastActiveTime, time - last <= settings.restAfter {
            // Still the same stretch of swimming.
            strokeSwimmingSeconds += time - last
            strokesWhileSwimming += added
            recent.append(point)
            // Keep one point at or before the start of the window, so the
            // rate is measured over (about) the whole window.
            while recent.count > 2, recent[1].time <= time - settings.rateWindow {
                recent.removeFirst()
            }
        } else {
            // First strokes after a rest (or ever). When exactly they were
            // swum isn't known, so they count towards the total but not
            // towards the rate, and the new stretch is timed from here.
            recent = [point]
        }

        history.append(point)
        totalStrokes = newTotal
        lastActiveTime = time
        lastActiveSeenAt = max(receivedAt ?? time, time)
    }

    /// A finished lap. Returns false (and changes nothing) for a lap already
    /// added: the Watch re-reads the whole list of workout events each time.
    @discardableResult
    public mutating func addLap(start: Double, end: Double) -> Bool {
        guard end > start else { return false }
        if lapSpans.contains(where: { abs($0.start - start) < 0.5 }) { return false }
        let index = lapSpans.firstIndex(where: { $0.start > start }) ?? lapSpans.count
        lapSpans.insert((start: start, end: end), at: index)
        return true
    }

    // MARK: Live readings

    /// True when no new stroke has been heard of for more than `restAfter`
    /// (or nothing has started yet).
    public func isResting(at now: Double) -> Bool {
        guard let seen = lastActiveSeenAt else { return true }
        return now - seen > settings.restAfter
    }

    /// Strokes per minute over the rolling window, or nil while resting or
    /// before there is enough swimming to measure.
    public func strokesPerMinute(at now: Double) -> Double? {
        guard !isResting(at: now), let first = recent.first, let last = recent.last else { return nil }
        let span = last.time - first.time
        guard span >= settings.minimumRateSpan, span > 0 else { return nil }
        return Double(last.total - first.total) / span * 60
    }

    /// The stroke total as it stood at `time`.
    public func strokes(at time: Double) -> Int {
        // Binary search for the last point at or before `time`.
        var low = 0
        var high = history.count
        while low < high {
            let mid = (low + high) / 2
            if history[mid].time <= time { low = mid + 1 } else { high = mid }
        }
        return low == 0 ? 0 : history[low - 1].total
    }

    // MARK: Laps and averages

    public var lapCount: Int { lapSpans.count }

    /// Laps in time order, each with the strokes counted during it. Worked
    /// out afresh each time, so stroke readings that arrive after the lap
    /// event still land in the right lap.
    public var laps: [SwimLap] {
        lapSpans.map { span in
            SwimLap(start: span.start, end: span.end, strokes: max(0, strokes(at: span.end) - strokes(at: span.start)))
        }
    }

    /// Time spent swimming and the strokes counted in that time.
    ///
    /// With lap events (pool swims) it is the laps themselves: their times
    /// come from the Watch's own turn detection and don't depend on how
    /// often strokes are reported. Without laps (open water) it is the time
    /// between stroke readings that were no more than `restAfter` apart.
    public var swimming: (seconds: Double, strokes: Int) {
        let laps = self.laps
        if !laps.isEmpty {
            return (laps.reduce(0) { $0 + $1.duration }, laps.reduce(0) { $0 + $1.strokes })
        }
        return (strokeSwimmingSeconds, strokesWhileSwimming)
    }

    /// Average strokes per minute while swimming; nil with under
    /// `minimumRateSpan` seconds of swimming or no strokes.
    public var averageStrokesPerMinute: Double? {
        let (seconds, strokes) = swimming
        guard seconds >= settings.minimumRateSpan, strokes > 0 else { return nil }
        return Double(strokes) / seconds * 60
    }

    /// The post-swim summary.
    ///
    /// - Parameters:
    ///   - durationSec: workout time not counting pauses.
    ///   - poolLengthMeters: the length of the pool; ignored for open water.
    ///   - reportedDistanceMeters: the distance HealthKit measured, if any.
    ///     Open water uses it as is. A pool swim uses laps × pool length, and
    ///     falls back to this only when no lap was recorded.
    ///   - targetStrokesPerMin: the swimmer's target; nil or 0 = no target.
    public func summary(startedAtMs: Double, durationSec: Double, location: SwimLocation,
                        poolLengthMeters: Double?, reportedDistanceMeters: Double?,
                        targetStrokesPerMin: Int?) -> SwimSummary {
        let laps = self.laps
        let poolLength = location == .pool ? poolLengthMeters : nil
        let distance: Double
        if let poolLength, !laps.isEmpty {
            distance = Double(laps.count) * poolLength
        } else {
            distance = max(0, reportedDistanceMeters ?? 0)
        }
        let duration = max(0, durationSec)
        return SwimSummary(
            startedAtMs: startedAtMs,
            durationSec: duration,
            swimmingSec: min(swimming.seconds, duration),
            location: location,
            poolLengthMeters: poolLength,
            laps: laps.count,
            distanceMeters: distance,
            strokes: totalStrokes,
            avgStrokesPerMin: averageStrokesPerMinute,
            targetStrokesPerMin: targetStrokesPerMin.flatMap { $0 > 0 ? $0 : nil },
            lapDetails: laps
        )
    }
}

// MARK: - Rest intervals

/// A planned set: swim `lapsPerSet` laps, then rest `restSeconds`.
public struct SwimIntervalPlan: Equatable {
    public var lapsPerSet: Int
    public var restSeconds: Double

    public init(lapsPerSet: Int, restSeconds: Double) {
        self.lapsPerSet = max(1, lapsPerSet)
        self.restSeconds = max(0, restSeconds)
    }
}

/// The three moments the Watch marks with a haptic pattern.
public enum SwimIntervalSignal: String, Equatable {
    /// The set is done: rest now.
    case rest
    /// The rest is over: push off.
    case pushOff
    /// The lap about to start is the last of the set.
    case lastLap
}

/// Follows a swimmer through sets and rests. Fed with lap events and the
/// time; answers with the signals to play.
public struct SwimIntervalTimer: Equatable {
    public enum Phase: Equatable {
        /// Swimming, with this many laps of the current set done.
        case swimming(lapsDone: Int)
        /// Resting until `until`; the rest began (the set ended) at `since`.
        case resting(since: Double, until: Double)
    }

    /// New strokes that mean "the swimmer pushed off before the rest was up".
    public static let earlyPushOffStrokes = 3

    public let plan: SwimIntervalPlan
    public private(set) var phase: Phase = .swimming(lapsDone: 0)
    public private(set) var setsCompleted = 0

    public init(plan: SwimIntervalPlan) {
        self.plan = plan
    }

    public var isResting: Bool {
        if case .resting = phase { return true }
        return false
    }

    /// Seconds of rest left at `now`; nil when not resting.
    public func restRemaining(at now: Double) -> Double? {
        guard case let .resting(_, until) = phase else { return nil }
        return max(0, until - now)
    }

    /// A lap finished at `end`. `now` may be later: lap events can arrive
    /// some seconds after the turn, and the rest is timed from the turn.
    public mutating func lapCompleted(end: Double, now: Double) -> [SwimIntervalSignal] {
        // A lap during a rest means the swimmer set off early: it is the
        // first lap of the next set.
        let done: Int
        if case let .swimming(lapsDone) = phase { done = lapsDone + 1 } else { done = 1 }

        if done >= plan.lapsPerSet {
            setsCompleted += 1
            let restEnd = end + plan.restSeconds
            guard plan.restSeconds > 0, restEnd > now else {
                // No rest planned, or the news came after the rest was over.
                phase = .swimming(lapsDone: 0)
                return []
            }
            phase = .resting(since: end, until: restEnd)
            return [.rest]
        }
        phase = .swimming(lapsDone: done)
        return done == plan.lapsPerSet - 1 ? [.lastLap] : []
    }

    /// Call about once a second. Ends the rest when its time is up.
    public mutating func tick(now: Double) -> [SwimIntervalSignal] {
        guard case let .resting(_, until) = phase, now >= until else { return [] }
        phase = .swimming(lapsDone: 0)
        return [.pushOff]
    }

    /// Strokes counted since the rest began (leave out the first few seconds
    /// after the turn, where late readings from the lap itself can land).
    /// Enough of them and the swimmer has clearly set off: the rest ends
    /// quietly, with no "push off" signal. Returns whether it did.
    @discardableResult
    public mutating func strokesDuringRest(_ strokes: Int) -> Bool {
        guard isResting, strokes >= Self.earlyPushOffStrokes else { return false }
        phase = .swimming(lapsDone: 0)
        return true
    }

    /// Ends a rest with no signal (the workout was paused and resumed).
    public mutating func endRest() {
        if isResting { phase = .swimming(lapsDone: 0) }
    }
}
