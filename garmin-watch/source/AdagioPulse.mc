import Toybox.Attention;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// Pulse Mode on the Garmin: plays the cue vibrations the phone asks for,
// plus guide beats / the continuous metronome, which run here (sending
// every beat over Bluetooth would make it wobble).
//
// Every cue is built from separate single buzzes on one Timer, not from a
// multi-profile VibeProfile pattern: Garmin's docs say Forerunners don't
// support vibration patterns (fixed duty cycle). Count and length still
// work everywhere. Keep in sync with mobile/src/pulse/patterns.ts:
//   faster   two quick taps       slower  one long buzz
//   onTarget one medium tap       segment three quick taps
//   beat     one very short tap (metronome)
//
// Timers: the view uses one, this uses one (devices allow at least 3).
class AdagioPulse {

    private const GUIDE_BEATS = 8;
    private const GUIDE_DELAY_MS = 900;
    private const MIN_BEAT_MS = 300;
    private const CUE_TEXT_MS = 5000;

    // Pending buzzes as [atMs, lengthMs], sorted by time (System.getTimer()).
    private var mQueue as Array<Array<Number> > = [] as Array<Array<Number> >;
    private var mTimer as Timer.Timer?;
    private var mTimerRunning as Boolean = false;
    // Next continuous-metronome beat time, or null when it isn't running.
    private var mNextBeatAt as Number? = null;

    function initialize() {
    }

    // Whether this watch can vibrate right now: hardware + the user's
    // System > Sounds & Alerts > Vibration setting.
    static function vibrationAvailable() as Boolean {
        if (!(Attention has :vibrate)) {
            return false;
        }
        var settings = System.getDeviceSettings();
        return !(settings has :vibrateOn) || settings.vibrateOn;
    }

    // {"enabled", "metronome", "everyStep", "visuals", "backOnTarget"}
    function applyConfig(config as Dictionary) as Void {
        AdagioState.pulseEnabled = config["enabled"] == true;
        if (config["metronome"] instanceof String) {
            AdagioState.metronome = config["metronome"] as String;
        }
        AdagioState.everyStep = config["everyStep"] == true;
        AdagioState.pulseVisuals = config["visuals"] != false;
        AdagioState.backOnTarget = config["backOnTarget"] != false;
        updateMetronome();
    }

    // "faster" | "slower" | "onTarget" | "segment", or "test:<pattern>".
    function handleCue(cue as String) as Void {
        if (cue.find("test:") == 0) {
            enqueuePattern(cue.substring(5, cue.length()) as String, 0);
            return;
        }
        if (!AdagioState.pulseEnabled) {
            return;
        }
        if (cue.equals("onTarget") && !AdagioState.backOnTarget) {
            return;
        }
        enqueuePattern(cue, 0);
        AdagioState.cueText = cue;
        AdagioState.cueTextUntil = System.getTimer() + CUE_TEXT_MS;
        if (AdagioState.metronome.equals("guide") && (cue.equals("faster") || cue.equals("slower"))) {
            var interval = beatInterval();
            if (interval != null && mNextBeatAt == null) {
                for (var i = 0; i < GUIDE_BEATS; i++) {
                    enqueuePattern("beat", GUIDE_DELAY_MS + i * interval);
                }
            }
        }
        WatchUi.requestUpdate();
    }

    // Target or settings changed: start/stop/retime the continuous metronome.
    function updateMetronome() as Void {
        var interval = beatInterval();
        var wanted = AdagioState.pulseEnabled && AdagioState.metronome.equals("continuous") && interval != null;
        if (wanted && mNextBeatAt == null) {
            mNextBeatAt = System.getTimer();
            schedule();
        } else if (!wanted) {
            mNextBeatAt = null;
        }
    }

    function stop() as Void {
        mQueue = [] as Array<Array<Number> >;
        mNextBeatAt = null;
        if (mTimer != null) {
            mTimer.stop();
        }
        mTimerRunning = false;
    }

    // Milliseconds between beats at the current target; null without one.
    private function beatInterval() as Number? {
        var target = AdagioState.targetCadence;
        if (target == null || target <= 0) {
            return null;
        }
        var bpm = AdagioState.everyStep ? target : target / 2.0;
        var ms = (60000.0 / bpm).toNumber();
        return ms < MIN_BEAT_MS ? MIN_BEAT_MS : ms;
    }

    private function buzzesFor(pattern as String) as Array<Array<Number> > {
        if (pattern.equals("faster")) {
            return [[0, 120], [300, 120]] as Array<Array<Number> >;
        } else if (pattern.equals("slower")) {
            return [[0, 700]] as Array<Array<Number> >;
        } else if (pattern.equals("onTarget")) {
            return [[0, 220]] as Array<Array<Number> >;
        } else if (pattern.equals("segment")) {
            return [[0, 120], [250, 120], [500, 120]] as Array<Array<Number> >;
        }
        return [[0, 80]] as Array<Array<Number> >; // beat
    }

    private function enqueuePattern(pattern as String, delayMs as Number) as Void {
        var now = System.getTimer();
        var buzzes = buzzesFor(pattern);
        for (var i = 0; i < buzzes.size(); i++) {
            insert([now + delayMs + buzzes[i][0], buzzes[i][1]] as Array<Number>);
        }
        schedule();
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
    // next metronome beat.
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
        if (due != null) {
            buzz(due[1]);
        } else if (mNextBeatAt != null && mNextBeatAt <= now + 20) {
            buzz(80);
        }
        if (mNextBeatAt != null && mNextBeatAt <= now + 20) {
            var interval = beatInterval();
            mNextBeatAt = interval != null ? now + interval : null;
        }
        schedule();
    }

    private function buzz(lengthMs as Number) as Void {
        if (!vibrationAvailable()) {
            return;
        }
        Attention.vibrate([new Attention.VibeProfile(100, lengthMs)] as Array<Attention.VibeProfile>);
    }
}
