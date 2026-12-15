// COPY of mobile/modules/adagio-core/ios/src/BeatSchedule.swift — do not edit here.
// Edit the original, then run: sh mobile/scripts/sync-core-to-watch.sh

import Foundation

/// A beat grid on one monotonic clock.
///
/// All times are seconds on the device's "host" clock: the one behind
/// `ProcessInfo.systemUptime`, `CACurrentMediaTime()`, `mach_absolute_time`,
/// `DispatchTime.uptimeNanoseconds`, `UITouch.timestamp` and
/// `AVAudioTime(hostTime:)`. Using one clock for taps, haptics and audio is
/// what lets them line up.
///
/// A beat's time is always computed as `anchorTime + (n - anchorIndex) * period`,
/// never by adding intervals one after another, and the period is never
/// rounded to whole milliseconds. That is why the grid cannot drift: at
/// 170 spm a period rounded to 353 ms is 0.06 ms too long, which adds up to
/// about 0.3 s over a 30-minute run.
public struct BeatSchedule: Equatable {
    /// Host time (seconds) of beat number `anchorIndex`.
    public var anchorTime: Double
    /// The beat number that lands on `anchorTime`.
    public var anchorIndex: Int
    /// Seconds per beat. Exact, never rounded.
    public var period: Double

    public init(anchorTime: Double, anchorIndex: Int = 0, period: Double) {
        precondition(period > 0, "A beat period must be positive")
        self.anchorTime = anchorTime
        self.anchorIndex = anchorIndex
        self.period = period
    }

    /// Beats per minute of this grid.
    public var bpm: Double { 60.0 / period }

    /// Host time of beat `n` (negative `n` is fine: beats before the anchor).
    public func time(ofBeat n: Int) -> Double {
        anchorTime + Double(n - anchorIndex) * period
    }

    /// The first beat at or after host time `t`.
    public func nextBeatIndex(atOrAfter t: Double) -> Int {
        // The tiny epsilon keeps a beat that is "now" (within a nanosecond of
        // rounding error) from being skipped.
        anchorIndex + Int(((t - anchorTime) / period - 1e-9).rounded(.up))
    }

    /// The beat closest to host time `t`.
    public func nearestBeatIndex(to t: Double) -> Int {
        anchorIndex + Int(((t - anchorTime) / period).rounded())
    }

    /// Where `t` falls between two beats: 0 on a beat, 0.5 halfway, always in 0..<1.
    public func phase(at t: Double) -> Double {
        let beats = (t - anchorTime) / period
        let phase = beats - beats.rounded(.down)
        return phase >= 1 ? 0 : phase
    }

    /// Signed distance (seconds) from `t` to the nearest beat: negative when
    /// `t` is before the beat (early), positive when after (late).
    /// Always within ±period/2.
    public func error(at t: Double) -> Double {
        t - time(ofBeat: nearestBeatIndex(to: t))
    }

    /// The same grid at a new tempo, taking over at beat `n`.
    ///
    /// Beat `n` keeps its time, so there is no jump or double beat when the
    /// tempo changes mid-run (a new song, or the next interval segment):
    /// beats up to `n` are spaced by the old period, beats after it by the new one.
    public func retimed(period newPeriod: Double, fromBeat n: Int) -> BeatSchedule {
        BeatSchedule(anchorTime: time(ofBeat: n), anchorIndex: n, period: newPeriod)
    }

    /// The same grid moved later by `seconds` (earlier when negative).
    public func shifted(by seconds: Double) -> BeatSchedule {
        BeatSchedule(anchorTime: anchorTime + seconds, anchorIndex: anchorIndex, period: period)
    }

    /// The same tempo, moved by the smallest amount so that a beat lands
    /// exactly on host time `t` ("tap to the beat"). Beat numbers carry on,
    /// so nothing is replayed or skipped.
    public func aligned(toBeatAt t: Double) -> BeatSchedule {
        shifted(by: error(at: t))
    }
}

/// One thing that plays a beat (the phone's Taptic Engine, the click sound,
/// a watch), and how long it takes from "play" to the runner feeling or hearing it.
public struct BeatOutputTiming: Equatable {
    /// Seconds between asking the output to play and the runner perceiving it.
    public var latency: Double
    /// The runner's own "Timing nudge": positive plays later, negative earlier.
    public var nudge: Double

    public init(latency: Double = 0, nudge: Double = 0) {
        self.latency = latency
        self.nudge = nudge
    }

    /// When to ask the output to play so that beat lands (is perceived) at
    /// `beatTime + nudge`.
    public func commandTime(forBeatAt beatTime: Double) -> Double {
        beatTime + nudge - latency
    }
}

/// Beat arithmetic that isn't tied to one grid.
public enum BeatMath {
    /// Seconds between metronome beats for a cadence in steps per minute:
    /// one beat per step, or one every other step (one foot).
    public static func stepPeriod(spm: Double, everyStep: Bool) -> Double {
        (everyStep ? 60.0 : 120.0) / spm
    }

    /// The beat period to use when following a song.
    ///
    /// A song's beat can be felt at half or double speed, so this picks the
    /// song period times a power of two (…¼, ½, 1, 2, 4…) that is closest to
    /// the period the runner wants. Example: a 85 BPM song for a runner who
    /// wants a beat every step at 170 spm gives 170 beats per minute.
    /// The shortest beat any output accepts when following music, in seconds.
    public static let minimumMusicPeriod = 0.3

    public static func musicPeriod(songBpm: Double, wantedPeriod: Double) -> Double {
        guard songBpm > 0, wantedPeriod > 0 else { return wantedPeriod }
        let songPeriod = 60.0 / songBpm
        let octaves = (log2(wantedPeriod / songPeriod)).rounded()
        var period = songPeriod * pow(2.0, octaves)
        // Never faster than the outputs can play (the Apple Watch needs
        // 0.3 s between taps): drop to the slower octave instead.
        while period < minimumMusicPeriod { period *= 2 }
        return period
    }

    /// Result of lining a grid up with a runner's taps.
    public struct TapAlignment: Equatable {
        /// Host time of a beat near the last tap.
        public var beatTime: Double
        /// How consistent the taps were: the typical distance (seconds) of a
        /// tap from the fitted beat. Small is good.
        public var spread: Double
        /// Taps used.
        public var count: Int
    }

    /// Fits a beat grid of a known `period` to tap times (host seconds).
    ///
    /// Uses the circular mean of the taps' phases, so it doesn't matter
    /// which beats were tapped, whether some were skipped, or whether the
    /// taps straddle the "0" point. Returns nil with fewer than `minimumTaps`.
    public static func alignTaps(_ taps: [Double], period: Double, minimumTaps: Int = 4) -> TapAlignment? {
        guard period > 0, taps.count >= minimumTaps, let last = taps.last else { return nil }
        var sumSin = 0.0
        var sumCos = 0.0
        for tap in taps {
            let angle = 2 * Double.pi * (tap / period)
            sumSin += sin(angle)
            sumCos += cos(angle)
        }
        let n = Double(taps.count)
        let meanAngle = atan2(sumSin / n, sumCos / n) // -π...π
        let offset = meanAngle / (2 * Double.pi) * period // a beat lands at offset + k·period
        let grid = BeatSchedule(anchorTime: offset, period: period)
        let beatTime = grid.time(ofBeat: grid.nearestBeatIndex(to: last))
        // Mean resultant length R: 1 = perfectly consistent, 0 = random.
        let r = min(1, (sumSin * sumSin + sumCos * sumCos).squareRoot() / n)
        // Circular standard deviation, converted from radians to seconds.
        let spread = r > 0 ? (-2 * log(r)).squareRoot() / (2 * Double.pi) * period : period / 2
        return TapAlignment(beatTime: beatTime, spread: spread, count: taps.count)
    }

    /// Tempo (BPM) from tap times: the median gap between taps, which shrugs
    /// off one missed or doubled tap. Nil with fewer than 3 taps.
    public static func tapTempo(_ taps: [Double]) -> Double? {
        guard taps.count >= 3 else { return nil }
        let gaps = zip(taps.dropFirst(), taps).map { $0 - $1 }.filter { $0 > 0 }.sorted()
        guard !gaps.isEmpty else { return nil }
        let mid = gaps.count / 2
        let median = gaps.count % 2 == 1 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2
        return median > 0 ? 60.0 / median : nil
    }
}

/// Decides which beats to hand to an output on each wake-up
/// ("look-ahead scheduling").
///
/// A timer can't be trusted to wake exactly on the beat: the thread may be
/// busy, and React Native's JavaScript timers are worse still. Instead a
/// coarse timer wakes every few tens of milliseconds and schedules every
/// beat that falls inside the next `horizon` seconds on the output's own
/// precise clock (Core Haptics engine time, the audio render clock).
/// Late wake-ups then cost nothing, as long as they are shorter than the horizon.
public struct BeatLookahead {
    public private(set) var schedule: BeatSchedule
    public var timing: BeatOutputTiming
    /// How far ahead to schedule, in seconds.
    public var horizon: Double
    /// Beats left to play, or nil for "until stopped".
    public private(set) var remaining: Int?
    /// The last beat already handed to the output.
    public private(set) var lastScheduled: Int?
    /// When that beat lands (kept separately, because the grid can be replaced).
    public private(set) var lastScheduledTime: Double?
    /// Never play a beat before this one (the grid itself extends both ways).
    private let firstBeat: Int

    public struct Due: Equatable {
        public var beat: Int
        /// Host time to ask the output to play.
        public var commandTime: Double
    }

    public init(schedule: BeatSchedule, timing: BeatOutputTiming = .init(), horizon: Double = 0.2, count: Int? = nil) {
        self.schedule = schedule
        self.timing = timing
        self.horizon = horizon
        self.remaining = count
        self.firstBeat = schedule.anchorIndex
    }

    public var isFinished: Bool { remaining == 0 }
    /// A fixed number of beats (a guide burst), not a beat that runs until stopped.
    public var isCounted: Bool { remaining != nil }

    /// Changes tempo at the next beat that hasn't been scheduled yet, so
    /// already-queued beats still play and the grid never jumps.
    public mutating func setPeriod(_ newPeriod: Double, now: Double) {
        guard newPeriod > 0, newPeriod != schedule.period else { return }
        // The boundary beat keeps its time; every gap after it is the new period.
        // It is the last beat already queued, or the next beat if none is.
        let boundary = lastScheduled ?? schedule.nextBeatIndex(atOrAfter: now)
        schedule = schedule.retimed(period: newPeriod, fromBeat: boundary)
    }

    /// Replaces the grid outright. For when several outputs must share
    /// exactly one grid and the owner has already worked out the new one
    /// (see BeatClockRunner). Beats already queued are never repeated.
    public mutating func setSchedule(_ newSchedule: BeatSchedule) {
        schedule = newSchedule
    }

    /// Moves to a different grid (new tempo and/or new beat positions) and
    /// carries on from the beats already queued: the new grid's beat nearest
    /// the last queued one takes its number, so the next beat played is the
    /// new grid's following beat. Never repeats a beat, never skips more
    /// than the change itself requires, and never plays two beats less than
    /// half a period apart.
    public mutating func resync(to grid: BeatSchedule, now: Double) {
        guard let last = lastScheduled, let lastTime = lastScheduledTime else {
            // Nothing queued yet: number the new grid from its next beat.
            let next = grid.nextBeatIndex(atOrAfter: now)
            schedule = BeatSchedule(anchorTime: grid.time(ofBeat: next), anchorIndex: max(next, firstBeat), period: grid.period)
            return
        }
        var follower = grid.nearestBeatIndex(to: lastTime) + 1
        while grid.time(ofBeat: follower) - lastTime < grid.period * 0.5 { follower += 1 }
        schedule = BeatSchedule(anchorTime: grid.time(ofBeat: follower), anchorIndex: last + 1, period: grid.period)
    }

    /// Re-aligns the grid so a beat lands on `beatTime` ("tap to the beat").
    /// Beats already queued are left alone; the next ones follow the new grid.
    public mutating func align(toBeatAt beatTime: Double) {
        let previous = schedule
        schedule = schedule.aligned(toBeatAt: beatTime)
        if let last = lastScheduled {
            // Don't schedule a beat that would land almost on top of one already queued.
            let lastTime = previous.time(ofBeat: last)
            var next = last + 1
            while schedule.time(ofBeat: next) - lastTime < schedule.period * 0.5 { next += 1 }
            lastScheduled = next - 1
        }
    }

    /// Moves the whole grid later (or earlier) by `seconds`.
    public mutating func shift(by seconds: Double) {
        schedule = schedule.shifted(by: seconds)
    }

    /// Beats to hand to the output now. Call on every wake-up with the current host time.
    public mutating func due(now: Double) -> [Due] {
        guard remaining != 0 else { return [] }
        var result: [Due] = []
        // Work in "command time": a beat is due when the moment to ask for it
        // is inside the look-ahead window. Beats whose moment has already
        // passed (a very late wake-up, or the app was in the background) are
        // skipped rather than played late in a burst.
        let offset = timing.nudge - timing.latency
        var n = max(schedule.nextBeatIndex(atOrAfter: now - offset), firstBeat)
        if let last = lastScheduled { n = max(n, last + 1) }
        while remaining != 0 {
            let command = timing.commandTime(forBeatAt: schedule.time(ofBeat: n))
            if command > now + horizon { break }
            result.append(Due(beat: n, commandTime: max(command, now)))
            lastScheduled = n
            lastScheduledTime = schedule.time(ofBeat: n)
            if let left = remaining { remaining = left - 1 }
            n += 1
        }
        return result
    }
}
