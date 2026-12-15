import Toybox.Activity;
import Toybox.Application;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// Pool swim: the limits, the swimmer's saved choices, and the bit of state
// the run screen needs (has a swim taken over?). Module-level for the same
// reason as AdagioState: the app, the menus and the views share one copy.
//
// The swim lives beside the run code, not inside it. Opening the app still
// starts a run exactly as before; a swim only begins when the swimmer asks
// for it (see AdagioDelegate.offerSwim and AdagioSwimSession).
module AdagioSwim {

    // ------------------------------------------------------------------
    // GENTLE DEFAULTS. MUST be reviewed by a licensed physical therapist
    // before release.
    //
    // Nobody on the team is medically qualified. These numbers were chosen
    // to be cautious and are placeholders until that review. They mirror
    // SWIM in mobile/src/safety/gentleDefaults.ts (Monkey C cannot import
    // TypeScript): change both files together so one review covers both.
    // Adagio is a wellness app; nothing here is a medical recommendation.
    // ------------------------------------------------------------------

    // Target strokes per minute. One stroke = one pull of the arm wearing
    // the watch (the way watches count them). 0 = no target: no beat, the
    // watch only keeps laps and time. The default is no target.
    const TARGET_SPM_DEFAULT = 0;
    const TARGET_SPM_MIN = 10;
    const TARGET_SPM_MAX = 80;
    const TARGET_SPM_STEP = 2;

    // Rest timer in seconds. 0 = rest for as long as you like and press
    // START when ready (the default: a countdown can feel like being hurried).
    const REST_SECONDS_DEFAULT = 0;
    function restChoices() as Array<Number> {
        return [0, 15, 20, 30, 45, 60, 90, 120] as Array<Number>;
    }

    // Laps in one set, for the "last lap" tap. 0 = no sets (the default).
    const SET_LAPS_DEFAULT = 0;
    function setChoices() as Array<Number> {
        return [0, 2, 4, 6, 8, 10, 12, 16, 20] as Array<Number>;
    }

    // ---- End of the numbers a physical therapist must review. ----

    // Same rule as runs: anything shorter is an accidental start and is not saved.
    const MIN_SAVE_MS = 60000;

    // Pool lengths: 25 m, 50 m, 25 yd. The id is what Storage remembers.
    const POOL_25M = 0;
    const POOL_50M = 1;
    const POOL_25YD = 2;
    const POOL_COUNT = 3;

    // Where the swim is: on the start screen, swimming, resting at the wall, or over.
    const STATE_READY = 0;
    const STATE_SWIMMING = 1;
    const STATE_RESTING = 2;
    const STATE_ENDED = 3;

    // Storage keys.
    const KEY_POOL = "swimPool";
    const KEY_TARGET = "swimTarget";
    const KEY_REST = "swimRest";
    const KEY_SET = "swimSetLaps";
    // Swim summaries the phone has not confirmed yet (it is usually in a locker).
    const KEY_PENDING = "swimPending";
    const MAX_PENDING = 5;

    // The swimmer's choices, remembered between swims (load / save below).
    var poolId as Number = POOL_25M;
    var targetSpm as Number = TARGET_SPM_DEFAULT;
    var restSeconds as Number = REST_SECONDS_DEFAULT;
    var setLaps as Number = SET_LAPS_DEFAULT;

    // True from the moment a swim starts recording: the run has been closed,
    // the run screen stops its updates and phone run messages are ignored.
    var active as Boolean = false;
    // The swim on screen (ready, swimming, resting or ended); null for runs.
    var session as AdagioSwimSession? = null;
    // Summaries still waiting for the phone (kept in step with Storage).
    var pendingCount as Number = 0;
    var mSending as Boolean = false;
    // One listener for the app's whole life: a listener created per send can
    // be freed before its send completes, which crashes the watch (the same
    // lesson as AdagioApp.mTransmitListener).
    var mSummaryListener as AdagioSwimSummaryListener? = null;

    // Whether this watch can do a pool swim at all. Every watch in
    // manifest.xml passes (checked against the SDK's device files, see
    // docs/overnight/2.0-move/notes/garmin-swim.md); the checks are here so a
    // watch added later that lacks something is simply never offered Swim.
    function supported() as Boolean {
        return (Toybox has :ActivityRecording)
            && (Activity has :SPORT_SWIMMING)
            && (Activity has :SUB_SPORT_LAP_SWIMMING)
            && (Attention has :vibrate)
            && (Application has :Storage);
    }

    // Menu button (hold UP on five-button watches, hold the lower button on
    // Venu 3 / vivoactive 5). Watches without one use touch-and-hold instead.
    function hasMenuButton() as Boolean {
        var settings = System.getDeviceSettings();
        return (settings has :inputButtons)
            && (settings.inputButtons & System.BUTTON_INPUT_MENU) != 0;
    }

    // Five-button watches (UP / DOWN on the left) have START and BACK
    // printed on them. Two-button touch watches (Venu, vivoactive) have an
    // unlabelled top button and a BACK button.
    function hasUpButton() as Boolean {
        var settings = System.getDeviceSettings();
        return (settings has :inputButtons)
            && (settings.inputButtons & System.BUTTON_INPUT_UP) != 0;
    }

    // How to choose Swim from the run screen, in this watch's own terms.
    function hintResource() as ResourceId {
        if (!hasMenuButton()) {
            return Rez.Strings.SwimHintHold;
        }
        return hasUpButton() ? Rez.Strings.SwimHintMenu : Rez.Strings.SwimHintBack;
    }

    function load() as Void {
        poolId = storedNumber(KEY_POOL, POOL_25M);
        if (poolId < 0 || poolId >= POOL_COUNT) {
            poolId = POOL_25M;
        }
        targetSpm = AdagioSwimMath.clampTarget(storedNumber(KEY_TARGET, TARGET_SPM_DEFAULT));
        restSeconds = storedNumber(KEY_REST, REST_SECONDS_DEFAULT);
        if (restChoices().indexOf(restSeconds) < 0) {
            restSeconds = REST_SECONDS_DEFAULT;
        }
        setLaps = storedNumber(KEY_SET, SET_LAPS_DEFAULT);
        if (setChoices().indexOf(setLaps) < 0) {
            setLaps = SET_LAPS_DEFAULT;
        }
        pendingCount = pendingSummaries().size();
    }

    function save() as Void {
        Application.Storage.setValue(KEY_POOL, poolId);
        Application.Storage.setValue(KEY_TARGET, targetSpm);
        Application.Storage.setValue(KEY_REST, restSeconds);
        Application.Storage.setValue(KEY_SET, setLaps);
    }

    function storedNumber(key as String, fallback as Number) as Number {
        var value = Application.Storage.getValue(key);
        return value instanceof Number ? value as Number : fallback;
    }

    // ---- Labels (plain words, no jargon) ----

    function poolLabel(id as Number) as String {
        if (id == POOL_50M) {
            return "50 m";
        } else if (id == POOL_25YD) {
            return "25 yd";
        }
        return "25 m";
    }

    function targetLabel(spm as Number) as String {
        return spm <= 0 ? "Off" : spm.format("%d") + " per min";
    }

    function restLabel(seconds as Number) as String {
        return seconds <= 0 ? "Until I press START" : seconds.format("%d") + " s";
    }

    function setLabel(laps as Number) as String {
        return laps <= 0 ? "Off" : "Every " + laps.format("%d") + " laps";
    }

    // Laps x pool length in the pool's own unit: "300 m" or "325 yd".
    function distanceLabel(laps as Number, id as Number) as String {
        if (id == POOL_25YD) {
            return (laps * 25).format("%d") + " yd";
        }
        return (laps * (id == POOL_50M ? 50 : 25)).format("%d") + " m";
    }

    // ---- Summaries waiting for the phone ----
    //
    // The phone is usually in a locker during a swim, so a summary is kept in
    // Storage until the phone confirms it, and offered again each time the
    // app opens. The phone must use startedAtSec as the swim's id: the
    // same summary can arrive twice if the app closes mid-send.

    function pendingSummaries() as Array<Dictionary> {
        var stored = Application.Storage.getValue(KEY_PENDING);
        if (stored instanceof Array) {
            return stored as Array<Dictionary>;
        }
        return [] as Array<Dictionary>;
    }

    function addPending(summary as Dictionary) as Void {
        var list = pendingSummaries();
        list.add(summary);
        if (list.size() > MAX_PENDING) {
            list = list.slice(list.size() - MAX_PENDING, null);
        }
        Application.Storage.setValue(KEY_PENDING, list as Array<Application.PropertyValueType>);
        pendingCount = list.size();
    }

    // Sends the oldest waiting summary; the next one follows when the phone
    // confirms it (onSummarySent). Does nothing while a send is under way.
    function sendPending() as Void {
        if (mSending) {
            return;
        }
        var list = pendingSummaries();
        pendingCount = list.size();
        if (list.size() == 0) {
            return;
        }
        if (mSummaryListener == null) {
            mSummaryListener = new AdagioSwimSummaryListener();
        }
        mSending = true;
        Communications.transmit(list[0] as Dictionary<String, Communications.TransmitType>, null,
            mSummaryListener as AdagioSwimSummaryListener);
    }

    function onSummarySent() as Void {
        mSending = false;
        var list = pendingSummaries();
        if (list.size() > 0) {
            list = list.slice(1, null);
            Application.Storage.setValue(KEY_PENDING, list as Array<Application.PropertyValueType>);
        }
        pendingCount = list.size();
        sendPending();
        WatchUi.requestUpdate();
    }

    function onSummaryFailed() as Void {
        mSending = false; // stays in Storage for the next try
    }
}

// Confirms (or not) that a swim summary reached the phone.
class AdagioSwimSummaryListener extends Communications.ConnectionListener {

    function initialize() {
        Communications.ConnectionListener.initialize();
    }

    function onComplete() as Void {
        AdagioSwim.onSummarySent();
    }

    function onError() as Void {
        AdagioSwim.onSummaryFailed();
    }
}
