import Toybox.Attention;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;

// The wrist taps for a pool swim: a steady beat at the target stroke rate
// while swimming, and a few gentle signals at the wall.
//
// Same timing approach as AdagioPulse (which is left untouched so runs
// behave exactly as before): every signal is built from separate single
// buzzes on one Timer, because Garmin's docs say Forerunners don't support
// vibration patterns, and the beat comes from a fixed grid (anchor + n x
// period, as Doubles) so a late timer tick never pushes later beats back.
//
// The signals differ by count and length only, so they can be told apart
// on any watch:
//   beat      one very short tap     (each stroke of the watch arm)
//   lap       one medium tap         (lap counted)
//   lastLap   two medium taps        (one lap left in this set)
//   rest      one long buzz          (rest now)
//   pushOff   three quick taps       (go on the third)
// NEEDS A POOL TEST: whether each of these can be felt, and told apart,
// underwater while the arm is moving.
//
// Timers: the swim screen uses one, this uses one (devices allow at least 3).
class AdagioSwimPulse {

    private const BEAT_MS = 100;
    // No beat this close before a signal, or this soon after it, so the
    // signal is not blurred into the beat.
    private const QUIET_BEFORE_MS = 250;
    private const QUIET_AFTER_MS = 400;
    // When the third push-off tap starts, measured from the first.
    static const PUSH_OFF_GO_MS = 600;

    // Pending buzzes as [atMs, lengthMs], sorted by time (System.getTimer()).
    private var mQueue as Array<Array<Number> > = [] as Array<Array<Number> >;
    private var mTimer as Timer.Timer?;
    private var mTimerRunning as Boolean = false;
    // The beat's grid: beat n is at mBeatAnchor + n * mBeatPeriod.
    private var mBeatAnchor as Double = 0.0d;
    private var mBeatPeriod as Double? = null;
    private var mBeatCount as Number = 0;
    // Next beat time, or null when the beat isn't running.
    private var mNextBeatAt as Number? = null;
    // The latest signal's span: beats inside it are skipped (the grid carries on).
    private var mQuietFrom as Number = 0;
    private var mQuietUntil as Number = 0;

    function initialize() {
    }

    private function buzzesFor(pattern as String) as Array<Array<Number> > {
        if (pattern.equals("lap")) {
            return [[0, 200]] as Array<Array<Number> >;
        } else if (pattern.equals("lastLap")) {
            return [[0, 200], [450, 200]] as Array<Array<Number> >;
        } else if (pattern.equals("rest")) {
            return [[0, 600]] as Array<Array<Number> >;
        }
        // pushOff
        return [[0, 120], [300, 120], [PUSH_OFF_GO_MS, 120]] as Array<Array<Number> >;
    }

    // Plays "lap" | "lastLap" | "rest" | "pushOff", starting delayMs from now.
    function play(pattern as String, delayMs as Number) as Void {
        var startAt = System.getTimer() + delayMs;
        var buzzes = buzzesFor(pattern);
        var last = buzzes[buzzes.size() - 1];
        for (var i = 0; i < buzzes.size(); i++) {
            insert([startAt + buzzes[i][0], buzzes[i][1]] as Array<Number>);
        }
        mQuietFrom = startAt - QUIET_BEFORE_MS;
        mQuietUntil = startAt + last[0] + last[1] + QUIET_AFTER_MS;
        schedule();
    }

    // Starts (or retimes) the beat: one tap every periodMs, the first at firstAt.
    function startBeat(periodMs as Double, firstAt as Number) as Void {
        mBeatAnchor = firstAt.toDouble();
        mBeatPeriod = periodMs;
        mBeatCount = 0;
        mNextBeatAt = firstAt;
        schedule();
    }

    function stopBeat() as Void {
        mNextBeatAt = null;
        mBeatPeriod = null;
        schedule();
    }

    // Drops any signal that has not played yet (the beat is not touched).
    function clearCues() as Void {
        mQueue = [] as Array<Array<Number> >;
        mQuietFrom = 0;
        mQuietUntil = 0;
        schedule();
    }

    function stop() as Void {
        mQueue = [] as Array<Array<Number> >;
        mNextBeatAt = null;
        mBeatPeriod = null;
        if (mTimer != null) {
            mTimer.stop();
        }
        mTimerRunning = false;
    }

    private function insert(item as Array<Number>) as Void {
        var i = 0;
        while (i < mQueue.size() && mQueue[i][0] <= item[0]) {
            i++;
        }
        var next = mQueue.slice(0, i);
        next.add(item);
        mQueue = next.addAll(mQueue.slice(i, null)) as Array<Array<Number> >;
    }

    // One-shot timer to whichever comes first: the next queued buzz or the
    // next beat.
    private function schedule() as Void {
        var nextAt = mQueue.size() > 0 ? mQueue[0][0] : null;
        if (mNextBeatAt != null && (nextAt == null || mNextBeatAt < nextAt)) {
            nextAt = mNextBeatAt;
        }
        if (mTimer == null) {
            mTimer = new Timer.Timer();
        }
        if (mTimerRunning) {
            mTimer.stop();
            mTimerRunning = false;
        }
        if (nextAt == null) {
            return;
        }
        var delay = nextAt - System.getTimer();
        if (delay < 50) {
            delay = 50; // Timer minimum on most devices
        }
        mTimer.start(method(:onTimer), delay, false);
        mTimerRunning = true;
    }

    function onTimer() as Void {
        mTimerRunning = false;
        var now = System.getTimer();
        // Play everything that's due (catching up never stacks buzzes: one vibrate per tick).
        var due = null;
        while (mQueue.size() > 0 && mQueue[0][0] <= now + 20) {
            due = mQueue[0];
            mQueue = mQueue.slice(1, null);
        }
        var beatDue = mNextBeatAt != null && mNextBeatAt <= now + 20;
        if (due != null) {
            buzz(due[1]);
        } else if (beatDue && (now < mQuietFrom || now > mQuietUntil)) {
            buzz(BEAT_MS);
        }
        if (beatDue) {
            // The next beat comes from the grid, not from "now + period".
            // Beats whose time has passed are skipped, by division rather
            // than a loop (a loop could run very long after a timer stall).
            var period = mBeatPeriod;
            if (period == null) {
                mNextBeatAt = null;
            } else {
                var behind = ((now + 20 - mBeatAnchor) / period).toNumber();
                if (behind + 1 > mBeatCount + 1) {
                    mBeatCount = behind + 1;
                } else {
                    mBeatCount += 1;
                }
                var next = mBeatAnchor + mBeatCount * period;
                if (next <= now + 20) {
                    mBeatCount += 1;
                    next = mBeatAnchor + mBeatCount * period;
                }
                mNextBeatAt = (next + 0.5d).toNumber();
            }
        }
        schedule();
    }

    private function buzz(lengthMs as Number) as Void {
        if (!AdagioPulse.vibrationAvailable()) {
            return;
        }
        Attention.vibrate([new Attention.VibeProfile(100, lengthMs)] as Array<Attention.VibeProfile>);
    }
}
