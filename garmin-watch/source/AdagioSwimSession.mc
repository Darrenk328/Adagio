import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Application;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;
import Toybox.WatchUi;

// One pool swim, from the start screen to the summary: the recording, the
// lap count, the rests and the wrist taps.
//
// Laps are counted by button press. Connect IQ gives a watch app no lap or
// stroke events for a swim, so the swimmer presses BACK/LAP at the wall
// (details and what was checked: docs/overnight/2.0-move/notes/garmin-swim.md).
//
// Buttons (physical buttons only once swimming: a wet touchscreen taps itself):
//   start screen   START begins the swim, BACK returns to the run screen
//   swimming       BACK/LAP counts a lap, START/STOP starts a rest
//   resting        START/STOP pushes off again, BACK opens Save / Discard / Resume
//   summary        any button closes the app
//
// The recording carries on through rests (like Garmin's own pool swim), so
// "time" is the whole session; strokes per minute use swimming time only.
class AdagioSwimSession {

    // A second press this soon after a lap is a double press, not a lap.
    private const LAP_DEBOUNCE_MS = 3000;
    // Seconds between tries at sending the summary while it is on screen.
    private const RESEND_EVERY_SEC = 15;

    var state as Number = AdagioSwim.STATE_READY;
    var laps as Number = 0;
    var lapsInSet as Number = 0;
    // Set when the swim ends.
    var saved as Boolean = false;
    var tooShort as Boolean = false;
    // The watch refused to record: the swim still runs, nothing reaches Garmin Connect.
    var recordingFailed as Boolean = false;

    // What the watch's own activity data said, read each second. Not used
    // for the summary: it is shown on the summary's second page so a pool
    // test can tell whether the watch fills these in for an app's swim.
    var watchDistance as Float? = null;
    var watchCadence as Number? = null;
    var watchSwolf as Number? = null;

    private var mRecording as ActivityRecording.Session?;
    private var mPulse as AdagioSwimPulse;
    private var mStrokes as AdagioStrokeSource;
    private var mStartedAt as Number = 0;
    private var mStartedEpoch as Number = 0;
    // Swimming time so far, not counting the stretch under way.
    private var mSwimMs as Number = 0;
    private var mStretchStartedAt as Number = 0;
    private var mRestStartedAt as Number = 0;
    // When the rest countdown ends; null for an open-ended rest.
    private var mRestEndsAt as Number? = null;
    private var mLastLapAt as Number? = null;
    private var mTotalMs as Number = 0;
    private var mFinalStrokes as Number? = null;
    private var mSecondsSinceSend as Number = 0;

    function initialize() {
        mPulse = new AdagioSwimPulse();
        mStrokes = new AdagioStrokeSource();
    }

    // ---- Buttons ----

    function onStartButton() as Void {
        if (state == AdagioSwim.STATE_READY) {
            begin();
        } else if (state == AdagioSwim.STATE_SWIMMING) {
            startRest();
        } else if (state == AdagioSwim.STATE_RESTING) {
            resumeSwim(System.getTimer(), true);
        }
        WatchUi.requestUpdate();
    }

    function onLapButton() as Void {
        if (state != AdagioSwim.STATE_SWIMMING) {
            return;
        }
        var now = System.getTimer();
        var lastLapAt = mLastLapAt;
        if (lastLapAt != null && now - lastLapAt < LAP_DEBOUNCE_MS) {
            return;
        }
        mLastLapAt = now;
        laps += 1;
        lapsInSet += 1;
        var cue = AdagioSwimMath.lapCue(lapsInSet, AdagioSwim.setLaps);
        if (cue == AdagioSwimMath.CUE_REST) {
            lapsInSet = 0;
            startRest(); // the set is done: rest (its own tap, and its own lap mark)
        } else {
            markLap();
            mPulse.play(cue == AdagioSwimMath.CUE_LAST_LAP ? "lastLap" : "lap", 0);
        }
        WatchUi.requestUpdate();
    }

    // ---- The swim ----

    // START on the start screen. The run that began when the app opened is
    // closed first (only one recording can exist at a time).
    private function begin() as Void {
        (Application.getApp() as AdagioApp).closeRunForSwim();
        AdagioSwim.active = true;
        try {
            mRecording = ActivityRecording.createSession({
                :name => "Adagio Swim",
                :sport => Activity.SPORT_SWIMMING,
                :subSport => Activity.SUB_SPORT_LAP_SWIMMING,
                // Required for lap swimming (ActivityRecording.createSession docs).
                :poolLength => AdagioSwimMath.poolMeters(AdagioSwim.poolId),
            });
            (mRecording as ActivityRecording.Session).start();
        } catch (e) {
            mRecording = null;
            recordingFailed = true;
        }
        var now = System.getTimer();
        mStartedAt = now;
        mStartedEpoch = Time.now().value();
        mStretchStartedAt = now;
        state = AdagioSwim.STATE_SWIMMING;
        mStrokes.start();
        mPulse.play("pushOff", 0);
        startBeat(now + AdagioSwimPulse.PUSH_OFF_GO_MS);
    }

    // The beat picks up one period after "go" (the third push-off tap).
    private function startBeat(goAt as Number) as Void {
        var period = AdagioSwimMath.beatPeriodMs(AdagioSwim.targetSpm);
        if (period != null) {
            mPulse.startBeat(period, goAt + (period + 0.5d).toNumber());
        }
    }

    private function startRest() as Void {
        var now = System.getTimer();
        mSwimMs += now - mStretchStartedAt;
        state = AdagioSwim.STATE_RESTING;
        mRestStartedAt = now;
        mStrokes.setCounting(false);
        mPulse.stopBeat(); // no beat while resting
        mPulse.clearCues();
        mPulse.play("rest", 0);
        if (AdagioSwim.restSeconds > 0) {
            // Countdown: the three push-off taps finish exactly as it ends.
            mRestEndsAt = now + AdagioSwim.restSeconds * 1000;
            mPulse.play("pushOff", AdagioSwim.restSeconds * 1000 - AdagioSwimPulse.PUSH_OFF_GO_MS);
        } else {
            mRestEndsAt = null;
        }
        markLap();
    }

    // byButton: the swimmer pressed START (tap now). Otherwise the countdown
    // ran out and its taps have already played.
    private function resumeSwim(at as Number, byButton as Boolean) as Void {
        state = AdagioSwim.STATE_SWIMMING;
        mStretchStartedAt = at;
        mRestEndsAt = null;
        mStrokes.setCounting(true);
        if (byButton) {
            mPulse.clearCues();
            mPulse.play("pushOff", 0);
            startBeat(at + AdagioSwimPulse.PUSH_OFF_GO_MS);
        } else {
            startBeat(at);
        }
        markLap();
    }

    // The End menu is opening: stop the countdown so nothing taps or
    // restarts behind the menu. Resume returns to an open-ended rest.
    function holdRest() as Void {
        if (state == AdagioSwim.STATE_RESTING) {
            mRestEndsAt = null;
            mPulse.clearCues();
        }
    }

    // A lap mark in the recording, so Garmin Connect shows each lap and
    // each rest as its own row.
    private function markLap() as Void {
        var recording = mRecording;
        if (recording != null && recording.isRecording()) {
            recording.addLap();
        }
    }

    // Once a second, from the swim screen's timer.
    function tick() as Void {
        var restEndsAt = mRestEndsAt;
        if (state == AdagioSwim.STATE_RESTING && restEndsAt != null && System.getTimer() >= restEndsAt) {
            resumeSwim(restEndsAt, false);
        }
        if (state == AdagioSwim.STATE_SWIMMING || state == AdagioSwim.STATE_RESTING) {
            readWatchData();
        } else if (state == AdagioSwim.STATE_ENDED && AdagioSwim.pendingCount > 0) {
            // The phone may come back in range while the summary is on screen.
            mSecondsSinceSend += 1;
            if (mSecondsSinceSend >= RESEND_EVERY_SEC) {
                mSecondsSinceSend = 0;
                AdagioSwim.sendPending();
            }
        }
    }

    private function readWatchData() as Void {
        var info = Activity.getActivityInfo();
        if (info != null) {
            if (info.elapsedDistance != null) {
                watchDistance = info.elapsedDistance;
            }
            if (info.averageCadence != null) {
                watchCadence = info.averageCadence;
            }
            if ((info has :swimSwolf) && info.swimSwolf != null) {
                watchSwolf = info.swimSwolf;
            }
        }
    }

    // Ends the swim once; safe to call again. save=false, or a swim under a
    // minute, discards the recording (the same rule as runs).
    function finish(save as Boolean) as Void {
        if (state != AdagioSwim.STATE_SWIMMING && state != AdagioSwim.STATE_RESTING) {
            return;
        }
        var now = System.getTimer();
        if (state == AdagioSwim.STATE_SWIMMING) {
            mSwimMs += now - mStretchStartedAt;
        }
        mTotalMs = now - mStartedAt;
        readWatchData();
        mFinalStrokes = mStrokes.strokes();
        mStrokes.stop();
        mPulse.stop();
        var keep = save && mTotalMs >= AdagioSwim.MIN_SAVE_MS;
        tooShort = save && !keep;
        var recording = mRecording;
        if (recording != null) {
            if (recording.isRecording()) {
                recording.stop();
            }
            if (keep) {
                recording.save();
            } else {
                recording.discard();
            }
            mRecording = null;
        }
        saved = keep;
        state = AdagioSwim.STATE_ENDED;
        if (keep) {
            AdagioSwim.addPending(summary());
            AdagioSwim.sendPending();
        }
        WatchUi.requestUpdate();
    }

    // ---- Numbers for the screen ----

    /** Milliseconds since the swim started, rests included (frozen once it ends). */
    function totalMs() as Number {
        if (state == AdagioSwim.STATE_READY) {
            return 0;
        } else if (state == AdagioSwim.STATE_ENDED) {
            return mTotalMs;
        }
        return System.getTimer() - mStartedAt;
    }

    /** Milliseconds spent swimming (rests left out). */
    function swimMs() as Number {
        if (state == AdagioSwim.STATE_SWIMMING) {
            var stretch = System.getTimer() - mStretchStartedAt;
            return mSwimMs + (stretch > 0 ? stretch : 0);
        }
        return mSwimMs;
    }

    /** Rest time to show: counting down when there is a countdown, else counting up. */
    function restClockMs() as Number {
        var now = System.getTimer();
        var restEndsAt = mRestEndsAt;
        if (restEndsAt != null) {
            // Rounded up, so the last second reads 0:01 rather than 0:00.
            return restEndsAt > now ? restEndsAt - now + 999 : 0;
        }
        return now - mRestStartedAt;
    }

    function restIsCountdown() as Boolean {
        return mRestEndsAt != null;
    }

    function strokes() as Number? {
        return state == AdagioSwim.STATE_ENDED ? mFinalStrokes : mStrokes.strokes();
    }

    function strokesAreEstimate() as Boolean {
        return mStrokes.isEstimate();
    }

    function avgStrokesPerMin() as Float? {
        return AdagioSwimMath.strokesPerMin(strokes(), swimMs());
    }

    // The message for the phone. "event" is there for phone builds older
    // than swimming: GarminCadenceModule routes anything with an "event"
    // string to its watch-event listeners, which ignore names they don't
    // know. Without it the same build would read this as a cadence update
    // and think a run had started on the watch.
    function summary() as Dictionary<String, Application.PropertyValueType> {
        var target = AdagioSwim.targetSpm;
        return {
            "type" => "swimSummary",
            "event" => "swimSummary",
            "startedAtSec" => mStartedEpoch,
            "durationSec" => mTotalMs / 1000,
            "poolLengthMeters" => AdagioSwimMath.poolMeters(AdagioSwim.poolId),
            "laps" => laps,
            "distanceMeters" => AdagioSwimMath.distanceMeters(laps, AdagioSwim.poolId),
            "strokes" => mFinalStrokes,
            "avgStrokesPerMin" => AdagioSwimMath.strokesPerMin(mFinalStrokes, mSwimMs),
            "targetStrokesPerMin" => target > 0 ? target : null,
        } as Dictionary<String, Application.PropertyValueType>;
    }
}
