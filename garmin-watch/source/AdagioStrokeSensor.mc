import Toybox.Lang;
import Toybox.Sensor;

// A stroke count ESTIMATE from the raw accelerometer. NEEDS A POOL TEST.
//
// NOT IN THE BUILD BY DEFAULT. To switch it on, do both:
//   1. monkey.jungle:  base.excludeAnnotations = noStrokeSensor
//   2. manifest.xml:   add <iq:uses-permission id="Sensor"/>
// The Sensor permission is why it is off: the compiler refuses
// Toybox.Sensor without it, and adding it changes the permissions shown on
// the Connect IQ Store listing for every user, runners included. That is
// Darren's call, after a pool test.
//
// What it is: Connect IQ hands a watch app 25 accelerometer readings a
// second on every watch in manifest.xml (Sensor.registerSensorDataListener,
// API 2.3.0). As the arm goes round, gravity swings from one side of the
// watch to the other, so each reading rises and falls once per arm cycle.
// The maths (AdagioStrokeEstimator below, AdagioSwimMath.smooth/swingHigh)
// counts those swings. It was written against made-up signals only: it has
// never seen a real swim, it will miscount on kick sets, drills and
// breaststroke glides, and it must be labelled "estimate" wherever shown.
(:strokeSensor)
class AdagioStrokeSource {

    private const SAMPLE_HZ = 25;

    private var mEstimator as AdagioStrokeEstimator;
    private var mListening as Boolean = false;
    private var mCounting as Boolean = false;

    function initialize() {
        mEstimator = new AdagioStrokeEstimator();
    }

    function start() as Void {
        if (mListening || !(Toybox has :Sensor) || !(Sensor has :registerSensorDataListener)) {
            return;
        }
        try {
            Sensor.registerSensorDataListener(method(:onData), {
                :period => 1,
                :accelerometer => { :enabled => true, :sampleRate => SAMPLE_HZ },
            });
            mListening = true;
            mCounting = true;
        } catch (e) {
            // Another listener, or options this watch refuses: no estimate.
            mListening = false;
        }
    }

    // Only count while swimming, not while resting at the wall.
    function setCounting(counting as Boolean) as Void {
        mCounting = counting;
    }

    function stop() as Void {
        if (mListening) {
            Sensor.unregisterSensorDataListener();
            mListening = false;
        }
    }

    function onData(data as Sensor.SensorData) as Void {
        var accel = data.accelerometerData;
        if (accel != null && mCounting) {
            mEstimator.add(accel.x, accel.y, accel.z);
        }
    }

    // Estimated strokes so far, or null when the accelerometer never started.
    function strokes() as Number? {
        return mListening || mEstimator.strokes() > 0 ? mEstimator.strokes() : null;
    }

    function isEstimate() as Boolean {
        return true;
    }
}

// The counting itself: no Sensor calls, only numbers in and a count out, so
// it can be fed recorded or made-up readings (AdagioSwimTests.mc).
//
// Each axis is smoothed (to drop splashes and knocks) and compared with its
// own slow average (gravity's resting share on that axis). One axis is
// followed at a time: the one the arm's rotation shows up on most. Each
// time that axis flips from low to high (AdagioSwimMath.swingHigh) is one
// arm cycle = one stroke, with a shortest allowed gap so one cycle can
// never count twice. The followed axis only changes when another is
// clearly swinging more, so two axes swinging alike can't steal each
// other's strokes.
(:strokeSensor)
class AdagioStrokeEstimator {

    // Fraction per reading at 25 readings a second: about 0.15 s of smoothing.
    private const SMOOTH_FRACTION = 0.25;
    // About 5 s: slow enough to stay put through a whole arm cycle.
    private const AVERAGE_FRACTION = 0.008;
    // How quickly "which axis swings most" follows a change (about 4 s).
    private const SWING_SIZE_FRACTION = 0.01;
    // The signal must go this far (milli-g) each side of its average.
    private const SWING_MG = 250.0;
    // 15 readings = 0.6 s: nothing counts faster than 100 strokes a minute.
    private const MIN_GAP_READINGS = 15;
    // Another axis takes over only when it swings this many times as much.
    private const TAKE_OVER_FACTOR = 1.3;

    private var mSmooth as Array<Float> = [0.0, 0.0, 0.0] as Array<Float>;
    private var mAverage as Array<Float> = [0.0, 0.0, 0.0] as Array<Float>;
    private var mSwingSize as Array<Float> = [0.0, 0.0, 0.0] as Array<Float>;
    private var mHigh as Array<Boolean> = [false, false, false] as Array<Boolean>;
    private var mStarted as Boolean = false;
    // The axis being followed: 0 = x, 1 = y, 2 = z.
    private var mAxis as Number = 0;
    private var mSinceStroke as Number = MIN_GAP_READINGS;
    private var mStrokes as Number = 0;

    function initialize() {
    }

    function strokes() as Number {
        return mStrokes;
    }

    // One batch of readings (milli-g), the three arrays the same length.
    function add(x as Array<Number>, y as Array<Number>, z as Array<Number>) as Void {
        var n = x.size();
        if (y.size() < n) {
            n = y.size();
        }
        if (z.size() < n) {
            n = z.size();
        }
        for (var i = 0; i < n; i++) {
            addReading([x[i].toFloat(), y[i].toFloat(), z[i].toFloat()] as Array<Float>);
        }
    }

    private function addReading(reading as Array<Float>) as Void {
        if (!mStarted) {
            // Start from the first reading, so the start-up is not one big swing.
            for (var a = 0; a < 3; a++) {
                mSmooth[a] = reading[a];
                mAverage[a] = reading[a];
            }
            mStarted = true;
            return;
        }
        mSinceStroke += 1;
        var flipped = [false, false, false] as Array<Boolean>;
        for (var a = 0; a < 3; a++) {
            mSmooth[a] = AdagioSwimMath.smooth(mSmooth[a], reading[a], SMOOTH_FRACTION);
            mAverage[a] = AdagioSwimMath.smooth(mAverage[a], mSmooth[a], AVERAGE_FRACTION);
            var fromAverage = mSmooth[a] - mAverage[a];
            mSwingSize[a] = AdagioSwimMath.smooth(mSwingSize[a], fromAverage.abs(), SWING_SIZE_FRACTION);
            var high = AdagioSwimMath.swingHigh(mHigh[a], fromAverage, SWING_MG);
            flipped[a] = high && !mHigh[a];
            mHigh[a] = high;
        }
        for (var a = 0; a < 3; a++) {
            if (mSwingSize[a] > mSwingSize[mAxis] * TAKE_OVER_FACTOR) {
                mAxis = a;
            }
        }
        if (flipped[mAxis] && mSinceStroke >= MIN_GAP_READINGS) {
            mStrokes += 1;
            mSinceStroke = 0;
        }
    }
}
