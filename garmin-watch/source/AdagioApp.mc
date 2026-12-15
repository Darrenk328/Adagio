import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;
import Toybox.Activity;
import Toybox.ActivityRecording;
import Toybox.Position;
import Toybox.System;
import Toybox.Communications;
import Toybox.Timer;
import Toybox.Time;

// Adagio's Connect IQ Watch App entry point. Owns the
// ActivityRecording.Session lifecycle: recording starts when the app opens
// (it's opened to run, often straight from the phone's "Open Adagio?"
// prompt), and ends through finish() — the back-button Save/Discard menu
// (AdagioDelegate), the phone's "stop" message, or the app being closed.
//
// Saved runs carry a real GPS track (SPORT_RUNNING / SUB_SPORT_GENERIC
// with location events on), so they get distance/pace/map in Garmin
// Connect like a native Run, and ride Garmin Connect's own Strava sync.
// The :name is the attribution lever we control: it becomes the activity
// title in Garmin Connect.
//
// Pool swim: the app still opens straight into a run. A swimmer chooses
// Swim from the run screen in the first minute (AdagioDelegate.offerSwim);
// the run is then closed by closeRunForSwim() and AdagioSwimSession takes
// over with its own recording. Nothing in the run path changes otherwise.
class AdagioApp extends Application.AppBase {

    // Anything shorter is an accidental open or a test, not a run: it's
    // discarded instead of cluttering Garmin Connect.
    const MIN_SAVE_MS = 60000;

    private var mSession as ActivityRecording.Session?;
    private var mStartedAt as Number = 0;
    // Exit fallback if the "ended" message never completes.
    private var mExitTimer as Timer.Timer?;
    // Wall-clock start (epoch s), to spot a stale phone "stop" (see onPhoneMessage).
    private var mStartedEpoch as Number = 0;
    // Set once the run is ending, so extra button presses do nothing.
    private var mEnding as Boolean = false;
    // Kept for the app's whole life and used for every transmit. A listener
    // created inline can be freed before its send completes, and the watch
    // then crashes with "Error in comm callback" (real runs, 2026-10-18).
    private var mTransmitListener as AdagioTransmitListener;

    function initialize() {
        AppBase.initialize();
        mTransmitListener = new AdagioTransmitListener();
    }

    function onStart(state as Dictionary?) as Void {
        // Explicit GPS (Positioning permission). Recording a running session
        // happened to get GPS on the Forerunner 55 without this, but Garmin
        // documents location events as the supported way, so turn them on
        // for every device. The callback also drives "Waiting for GPS".
        Position.enableLocationEvents(Position.LOCATION_CONTINUOUS, method(:onPosition));

        mSession = ActivityRecording.createSession({
            :name => "Run with Adagio",
            :sport => Activity.SPORT_RUNNING,
            :subSport => Activity.SUB_SPORT_GENERIC,
        });
        mSession.start();
        mStartedAt = System.getTimer();
        mStartedEpoch = Time.now().value();

        AdagioState.pulse = new AdagioPulse();

        // Target / pace setup, Pulse Mode settings and cues, and the "End
        // workout" command come from the phone (GarminCadenceModule).
        Communications.registerForPhoneAppMessages(method(:onPhoneMessage));

        // Tell the phone a run started here. If the phone has no workout
        // going (the runner started on the watch), it asks them to set one
        // up. Harmless when the phone started it (it ignores this then).
        Communications.transmit({ "event" => "started" }, null, mTransmitListener);

        // A swim summary the phone never confirmed (it was out of range at
        // the pool) is offered again. Caught so that nothing about swimming
        // can ever stop a run from starting.
        try {
            if (AdagioSwim.supported()) {
                AdagioSwim.sendPending();
            }
        } catch (e) {
            System.println("Adagio: a waiting swim summary could not be sent: " + e.getErrorMessage());
        }
    }

    function onPosition(info as Position.Info) as Void {
        var ready = info.accuracy != null && info.accuracy >= Position.QUALITY_USABLE;
        if (ready != AdagioState.gpsReady) {
            AdagioState.gpsReady = ready;
            WatchUi.requestUpdate();
        }
    }

    // {"target": Number|null, "tolerance": Number, "paceUnit": "mi"|"km",
    //  "targetPaceSeconds": Number|null, "pulse"?: Dictionary}
    //  — or {"pulse": Dictionary} — or {"cue": String} — or {"command": "stop"}.
    // Any exception in here crashes the app ("Error in comm callback"), so
    // unexpected data from the phone is caught and ignored.
    function onPhoneMessage(msg as Communications.PhoneAppMessage) as Void {
        try {
            handlePhoneMessage(msg.data);
        } catch (e) {
            System.println("Adagio: ignored a phone message that failed: " + e.getErrorMessage());
        }
    }

    private function handlePhoneMessage(data) as Void {
        if (!(data instanceof Dictionary)) {
            return;
        }
        if (AdagioSwim.active) {
            // Swimming: the run is closed. Targets, Pulse cues and "stop"
            // belong to a phone run and must not buzz or end the swim.
            return;
        }
        if ("stop".equals(data["command"])) {
            // Connect IQ keeps phone messages sent while the app is closed and
            // delivers them on the next launch. A "stop" from a workout that
            // already ended would close this new run the moment it opens
            // (real bug, 2026-10-18). Only obey a stop sent after this run
            // started; the phone stamps it with sentAt (epoch s).
            var sentAt = data["sentAt"];
            if (!(sentAt instanceof Number) || (sentAt as Number) < mStartedEpoch - 5) {
                return;
            }
            // Ended on the phone: keep the run (unless it's under a minute)
            // and close, the same as Save from the menu. Never System.exit()
            // inside this message callback: the watch treats that as a crash
            // ("Error in comm callback", real run 2026-10-18).
            if (!mEnding) {
                mEnding = true;
                finish(true);
                showEndedAndExit(true);
            }
            return;
        }
        var pulse = AdagioState.pulse;
        if (data["cue"] instanceof String) {
            if (pulse != null) {
                pulse.handleCue(data["cue"] as String);
            }
            return;
        }
        if (data["pulse"] instanceof Dictionary && pulse != null) {
            pulse.applyConfig(data["pulse"] as Dictionary);
        }
        if (data.hasKey("target")) {
            AdagioState.targetCadence = data["target"] as Number?;
        }
        if (data["tolerance"] instanceof Number) {
            AdagioState.tolerance = data["tolerance"] as Number;
        }
        if (data["paceUnit"] instanceof String) {
            AdagioState.paceUnit = data["paceUnit"] as String;
        }
        if (data.hasKey("targetPaceSeconds")) {
            AdagioState.targetPaceSeconds = data["targetPaceSeconds"] as Number?;
        }
        if (pulse != null) {
            pulse.updateMetronome(); // the beat follows the target
        }
        WatchUi.requestUpdate();
    }

    /** Milliseconds since recording started. */
    function elapsedMs() as Number {
        return mSession == null ? 0 : System.getTimer() - mStartedAt;
    }

    function isShortRun() as Boolean {
        return elapsedMs() < MIN_SAVE_MS;
    }

    // Ends the recording once; safe to call again (onStop runs after
    // System.exit too). save=false, or a run under a minute, discards it.
    function finish(save as Boolean) as Void {
        if (mSession == null) {
            return;
        }
        var keep = save && !isShortRun();
        if (mSession.isRecording()) {
            mSession.stop();
        }
        if (keep) {
            mSession.save();
        } else {
            mSession.discard();
        }
        mSession = null;
        Position.enableLocationEvents(Position.LOCATION_DISABLE, method(:onPosition));
        if (AdagioState.pulse != null) {
            AdagioState.pulse.stop();
        }
    }

    // Ended on the watch: save or discard the recording, tell the phone
    // (reason "save" / "discard" from the menu, "short" = Back within the
    // first minute), show SAVED / DISCARDED, and close a moment later.
    // The phone ends its workout the same way for save/discard and keeps
    // going for "short" (an accidental open shouldn't throw away its run).
    function endFromWatch(save as Boolean, reason as String) as Void {
        if (mEnding) {
            return; // already ending: ignore extra presses
        }
        mEnding = true;
        var saved = save && !isShortRun();
        finish(save);
        Communications.transmit({ "event" => "ended", "saved" => saved, "reason" => reason }, null,
            mTransmitListener);
        showEndedAndExit(saved);
    }

    // The ONE way this app closes itself: a single timer, never from inside
    // a message callback (that crashed with "Error in comm callback"), and
    // never twice (a second exit path crashed with "Failed invoking
    // <symbol>"). The pause gives the "ended" message time to reach the
    // phone and shows the runner what happened.
    private function showEndedAndExit(saved as Boolean) as Void {
        AdagioState.endedLabel = saved ? "SAVED" : "DISCARDED";
        WatchUi.requestUpdate();
        if (mExitTimer == null) {
            mExitTimer = new Timer.Timer();
            mExitTimer.start(method(:exitNow), 1500, false);
        }
    }

    function exitNow() as Void {
        System.exit();
    }

    // ---- Pool swim ----

    // Whether Swim can be chosen right now: only on watches that support it,
    // and only in the run's first minute, while Back would still discard the
    // run without asking. After that the run is a real run and stays one.
    function swimOfferable() as Boolean {
        return !mEnding && mSession != null && isShortRun() && !AdagioSwim.active && AdagioSwim.supported();
    }

    // The swimmer pressed START on the swim start screen: close the run that
    // began when the app opened, so the swim can record (one recording at a
    // time). The phone is told the way an accidental open is ("short"): it
    // stops using the watch as a cadence source and keeps any workout of
    // its own going.
    function closeRunForSwim() as Void {
        if (mEnding) {
            return;
        }
        mEnding = true; // the run is over: nothing else may end it again
        finish(false);
        Communications.transmit({ "event" => "ended", "saved" => false, "reason" => "short" }, null,
            mTransmitListener);
    }

    function onStop(state as Dictionary?) as Void {
        // Closed by the system or by exiting: keep anything a minute or longer.
        finish(true);
        var swim = AdagioSwim.session;
        if (swim != null) {
            swim.finish(true);
        }
    }

    function getInitialView() as [Views] or [Views, InputDelegates] {
        return [new AdagioCadenceView(), new AdagioDelegate()];
    }
}
