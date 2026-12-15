import Toybox.Lang;

// Workout setup pushed from the phone (Adagio owns the setup; the watch
// just displays it). Module-level so the app (which receives phone
// messages) and the view (which draws) share one copy. All null until
// the phone sends something — the view shows "--" placeholders then.
module AdagioState {
    var targetCadence as Number? = null;
    var tolerance as Number = 5;
    // "mi" or "km": the unit the runner chose on the phone. Miles until told.
    var paceUnit as String = "mi";
    // Their typed target pace in seconds per paceUnit — only for "By pace" setups.
    var targetPaceSeconds as Number? = null;
    // Set from AdagioApp.onPosition: true once GPS accuracy is usable.
    var gpsReady as Boolean = false;

    // Pulse Mode settings from the phone (see AdagioPulse).
    var pulseEnabled as Boolean = false;
    // "off" | "guide" | "continuous"
    var metronome as String = "off";
    var everyStep as Boolean = false;
    var pulseVisuals as Boolean = true;
    var backOnTarget as Boolean = true;
    // Last cue, shown as text until cueTextUntil (System.getTimer()).
    var cueText as String? = null;
    var cueTextUntil as Number = 0;
    var pulse as AdagioPulse? = null;
    // Set when the run has ended ("SAVED" / "DISCARDED"): shown until the app closes.
    var endedLabel as String? = null;

    function metersPerUnit() as Float {
        return paceUnit.equals("km") ? 1000.0 : 1609.344;
    }

    // Seconds per paceUnit at the given speed; null when effectively stopped.
    function paceSeconds(speedMps as Float?) as Number? {
        if (speedMps == null || speedMps < 0.2) {
            return null;
        }
        return (metersPerUnit() / speedMps).toNumber();
    }

    function formatPace(seconds as Number) as String {
        return (seconds / 60).format("%d") + ":" + (seconds % 60).format("%02d");
    }
}
