import Toybox.Lang;

// The sums behind a pool swim, as plain functions with no watch calls in
// them, so each one can be read and tested on its own (tests are in
// AdagioSwimTests.mc). Nothing in here measures anything: it only turns
// counts and times into the numbers the swimmer sees.
module AdagioSwimMath {

    // What one lap press should feel like (see lapCue).
    const CUE_LAP = 0;
    const CUE_LAST_LAP = 1;
    const CUE_REST = 2;

    // An average over less swimming than this would be noise, not a rate.
    const MIN_RATE_MS = 10000;

    // Pool length in metres. 25 yards is exactly 22.86 m.
    function poolMeters(poolId as Number) as Float {
        if (poolId == AdagioSwim.POOL_50M) {
            return 50.0;
        } else if (poolId == AdagioSwim.POOL_25YD) {
            return 22.86;
        }
        return 25.0;
    }

    function distanceMeters(laps as Number, poolId as Number) as Float {
        return laps * poolMeters(poolId);
    }

    // 0 (or less) means "no target". Anything else is held inside the
    // limits in AdagioSwim, so a stored or typed value can never go past them.
    function clampTarget(spm as Number) as Number {
        if (spm <= 0) {
            return 0;
        } else if (spm < AdagioSwim.TARGET_SPM_MIN) {
            return AdagioSwim.TARGET_SPM_MIN;
        } else if (spm > AdagioSwim.TARGET_SPM_MAX) {
            return AdagioSwim.TARGET_SPM_MAX;
        }
        return spm;
    }

    // Milliseconds between taps at a target; null when there is no target.
    // A Double, never cut to whole milliseconds (the same reason as
    // AdagioPulse.beatInterval: rounding drifts over a long session).
    function beatPeriodMs(spm as Number) as Double? {
        if (spm <= 0) {
            return null;
        }
        return 60000.0d / spm;
    }

    // Average strokes per minute over the time spent swimming (rests left
    // out), to one decimal. null when strokes were not counted or there was
    // too little swimming to average.
    function strokesPerMin(strokes as Number?, swimMs as Number) as Float? {
        if (strokes == null || swimMs < MIN_RATE_MS) {
            return null;
        }
        var perMin = strokes * 60000.0 / swimMs;
        return ((perMin * 10.0 + 0.5).toNumber()) / 10.0;
    }

    // The tap for a lap press, given the laps now done in this set:
    // the lap that fills the set starts a rest, the one before it says
    // "last lap", any other is a plain "lap counted". No sets = always plain.
    function lapCue(lapsInSet as Number, setLaps as Number) as Number {
        if (setLaps <= 0) {
            return CUE_LAP;
        } else if (lapsInSet >= setLaps) {
            return CUE_REST;
        } else if (lapsInSet == setLaps - 1) {
            return CUE_LAST_LAP;
        }
        return CUE_LAP;
    }

    // "m:ss", or "h:mm:ss" from an hour up.
    function clock(ms as Number) as String {
        var total = ms < 0 ? 0 : ms / 1000;
        var hours = total / 3600;
        var minutes = (total % 3600) / 60;
        var seconds = total % 60;
        if (hours > 0) {
            return hours.format("%d") + ":" + minutes.format("%02d") + ":" + seconds.format("%02d");
        }
        return minutes.format("%d") + ":" + seconds.format("%02d");
    }

    // ---- Stroke ESTIMATE maths (only built with the stroke sensor, see
    // AdagioStrokeSensor.mc). NEEDS A POOL TEST: written against made-up
    // signals, never run in water. ----

    // One step of a simple smoothing filter: move a fraction of the way
    // from the previous value towards the new sample.
    (:strokeSensor)
    function smooth(previous as Float, sample as Float, fraction as Float) as Float {
        return previous + fraction * (sample - previous);
    }

    // A two-threshold switch. Given whether the signal was last "high",
    // and how far it now sits from its own average: it turns high only
    // above +swing and low only below -swing. Small wobbles in between
    // change nothing, so one arm cycle gives exactly one low-to-high flip.
    (:strokeSensor)
    function swingHigh(wasHigh as Boolean, fromAverage as Float, swing as Float) as Boolean {
        if (fromAverage > swing) {
            return true;
        } else if (fromAverage < -swing) {
            return false;
        }
        return wasHigh;
    }
}
