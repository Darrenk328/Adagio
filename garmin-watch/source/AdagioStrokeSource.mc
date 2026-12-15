import Toybox.Lang;

// Where a swim's stroke count comes from.
//
// THIS build: nowhere. Connect IQ gives a watch app no stroke count for a
// swim (see docs/overnight/2.0-move/notes/garmin-swim.md), so strokes() is
// always null and the summary says "not measured".
//
// The other version of this class is in AdagioStrokeSensor.mc: an ESTIMATE
// from the raw accelerometer. It is left out of the build by
// base.excludeAnnotations in monkey.jungle, because it needs the Sensor
// permission (a new permission on the store listing) and has never been
// in a pool. To switch it on, see the top of that file.
(:noStrokeSensor)
class AdagioStrokeSource {

    function initialize() {
    }

    function start() as Void {
    }

    // Only count while swimming, not while resting at the wall.
    function setCounting(counting as Boolean) as Void {
    }

    function stop() as Void {
    }

    // Strokes so far, or null when they are not being measured.
    function strokes() as Number? {
        return null;
    }

    // Whether strokes() is an estimate (true for the accelerometer version).
    function isEstimate() as Boolean {
        return false;
    }
}
