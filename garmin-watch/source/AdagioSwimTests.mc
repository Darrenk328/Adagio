import Toybox.Lang;
import Toybox.Math;
import Toybox.Test;

// Unit tests for the pool swim sums (AdagioSwimMath) and, when it is built
// in, the stroke estimate. Only compiled into test builds:
//   monkeyc -t -f monkey.jungle -d fr55 -o bin/AdagioTest.prg -y keys/developer_key.der
//   monkeydo bin/AdagioTest.prg fr55 -t        (needs the simulator running)
//
// The stroke-estimate tests feed it made-up signals. They show the maths
// does what it says; they do not show it counts real strokes. NEEDS A POOL TEST.

(:test)
function testSwimPoolAndDistance(logger as Test.Logger) as Boolean {
    Test.assertEqual(AdagioSwimMath.poolMeters(AdagioSwim.POOL_25M), 25.0);
    Test.assertEqual(AdagioSwimMath.poolMeters(AdagioSwim.POOL_50M), 50.0);
    Test.assertEqual(AdagioSwimMath.poolMeters(AdagioSwim.POOL_25YD), 22.86);
    Test.assertEqual(AdagioSwimMath.distanceMeters(0, AdagioSwim.POOL_25M), 0.0);
    Test.assertEqual(AdagioSwimMath.distanceMeters(12, AdagioSwim.POOL_25M), 300.0);
    Test.assertEqual(AdagioSwimMath.distanceMeters(8, AdagioSwim.POOL_50M), 400.0);
    // 10 x 25 yd = 250 yd = 228.6 m
    var yards = AdagioSwimMath.distanceMeters(10, AdagioSwim.POOL_25YD);
    Test.assert((yards - 228.6).abs() < 0.01);
    Test.assertEqual(AdagioSwim.distanceLabel(12, AdagioSwim.POOL_25M), "300 m");
    Test.assertEqual(AdagioSwim.distanceLabel(10, AdagioSwim.POOL_25YD), "250 yd");
    return true;
}

(:test)
function testSwimTargetLimits(logger as Test.Logger) as Boolean {
    Test.assertEqual(AdagioSwimMath.clampTarget(0), 0);    // no target stays no target
    Test.assertEqual(AdagioSwimMath.clampTarget(-5), 0);
    Test.assertEqual(AdagioSwimMath.clampTarget(1), AdagioSwim.TARGET_SPM_MIN);
    Test.assertEqual(AdagioSwimMath.clampTarget(24), 24);
    Test.assertEqual(AdagioSwimMath.clampTarget(500), AdagioSwim.TARGET_SPM_MAX);
    // The default is "no target", and the defaults are on their own lists.
    Test.assertEqual(AdagioSwim.TARGET_SPM_DEFAULT, 0);
    Test.assert(AdagioSwim.restChoices().indexOf(AdagioSwim.REST_SECONDS_DEFAULT) >= 0);
    Test.assert(AdagioSwim.setChoices().indexOf(AdagioSwim.SET_LAPS_DEFAULT) >= 0);
    return true;
}

(:test)
function testSwimBeatPeriod(logger as Test.Logger) as Boolean {
    Test.assert(AdagioSwimMath.beatPeriodMs(0) == null);
    var at24 = AdagioSwimMath.beatPeriodMs(24) as Double;
    Test.assert((at24 - 2500.0d).abs() < 0.0001d);
    // 70 per minute is 857.14 ms: kept exact, not cut to 857.
    var at70 = AdagioSwimMath.beatPeriodMs(70) as Double;
    Test.assert((at70 - 857.142857d).abs() < 0.001d);
    return true;
}

(:test)
function testSwimStrokesPerMin(logger as Test.Logger) as Boolean {
    Test.assert(AdagioSwimMath.strokesPerMin(null, 600000) == null); // not measured
    Test.assert(AdagioSwimMath.strokesPerMin(5, 9000) == null);      // too little swimming
    var steady = AdagioSwimMath.strokesPerMin(24, 60000) as Float;
    Test.assert((steady - 24.0).abs() < 0.01);
    // 110 strokes in 4 min 30 s of swimming = 24.44 -> 24.4
    var rounded = AdagioSwimMath.strokesPerMin(110, 270000) as Float;
    Test.assert((rounded - 24.4).abs() < 0.01);
    var none = AdagioSwimMath.strokesPerMin(0, 60000) as Float;
    Test.assert(none.abs() < 0.01);
    return true;
}

(:test)
function testSwimLapCue(logger as Test.Logger) as Boolean {
    // No sets: every lap is a plain "lap counted".
    Test.assertEqual(AdagioSwimMath.lapCue(1, 0), AdagioSwimMath.CUE_LAP);
    Test.assertEqual(AdagioSwimMath.lapCue(40, 0), AdagioSwimMath.CUE_LAP);
    // Sets of 4: laps 1 and 2 plain, 3 says "last lap", 4 starts the rest.
    Test.assertEqual(AdagioSwimMath.lapCue(1, 4), AdagioSwimMath.CUE_LAP);
    Test.assertEqual(AdagioSwimMath.lapCue(2, 4), AdagioSwimMath.CUE_LAP);
    Test.assertEqual(AdagioSwimMath.lapCue(3, 4), AdagioSwimMath.CUE_LAST_LAP);
    Test.assertEqual(AdagioSwimMath.lapCue(4, 4), AdagioSwimMath.CUE_REST);
    // Sets of 2: the first lap is already the one before last.
    Test.assertEqual(AdagioSwimMath.lapCue(1, 2), AdagioSwimMath.CUE_LAST_LAP);
    Test.assertEqual(AdagioSwimMath.lapCue(2, 2), AdagioSwimMath.CUE_REST);
    return true;
}

(:test)
function testSwimClock(logger as Test.Logger) as Boolean {
    Test.assertEqual(AdagioSwimMath.clock(0), "0:00");
    Test.assertEqual(AdagioSwimMath.clock(-50), "0:00");
    Test.assertEqual(AdagioSwimMath.clock(59999), "0:59");
    Test.assertEqual(AdagioSwimMath.clock(754000), "12:34");
    Test.assertEqual(AdagioSwimMath.clock(3723000), "1:02:03");
    return true;
}

// ---- Stroke estimate (only when built with the stroke sensor) ----

// Made-up accelerometer readings (a module, so the test runner does not
// take the helper for a test).
(:test, :strokeSensor)
module AdagioSwimFake {

    // Feeds the estimator `seconds` of an arm swing, one second (25
    // readings) at a time as the watch would: gravity moving round the x
    // and z axes `perMin` times a minute (z at `zShare` of x's size), plus
    // a steady share on y.
    function swing(estimator as AdagioStrokeEstimator, perMin as Number, seconds as Number,
            swingMg as Float, zShare as Float) as Void {
        var hz = 25;
        for (var s = 0; s < seconds; s++) {
            var x = [] as Array<Number>;
            var y = [] as Array<Number>;
            var z = [] as Array<Number>;
            for (var i = 0; i < hz; i++) {
                var t = s + i / 25.0;
                var angle = 2 * Math.PI * perMin / 60.0 * t;
                x.add((swingMg * Math.sin(angle)).toNumber());
                y.add(300);
                z.add((swingMg * zShare * Math.cos(angle)).toNumber());
            }
            estimator.add(x, y, z);
        }
    }
}

(:test, :strokeSensor)
function testSwimStrokeEstimateSteady(logger as Test.Logger) as Boolean {
    // 24 arm cycles a minute for 2 minutes = 48; a stroke or two may be
    // missed while the averages settle at the start.
    var estimator = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(estimator, 24, 120, 900.0, 0.5);
    logger.debug("24/min for 120 s counted " + estimator.strokes());
    Test.assert(estimator.strokes() >= 46 && estimator.strokes() <= 48);

    var quick = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(quick, 60, 60, 900.0, 0.5);
    logger.debug("60/min for 60 s counted " + quick.strokes());
    Test.assert(quick.strokes() >= 58 && quick.strokes() <= 60);

    // The top of the allowed range, and a weaker swing.
    var fast = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(fast, 80, 60, 600.0, 0.5);
    logger.debug("80/min for 60 s counted " + fast.strokes());
    Test.assert(fast.strokes() >= 77 && fast.strokes() <= 80);
    return true;
}

(:test, :strokeSensor)
function testSwimStrokeEstimateTwoAxesAlike(logger as Test.Logger) as Boolean {
    // Two axes swinging equally, a quarter-turn apart (the hardest case for
    // choosing an axis): still one count per arm cycle, never two or none.
    var estimator = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(estimator, 24, 120, 900.0, 1.0);
    logger.debug("equal axes, 24/min for 120 s counted " + estimator.strokes());
    Test.assert(estimator.strokes() >= 45 && estimator.strokes() <= 49);
    return true;
}

(:test, :strokeSensor)
function testSwimStrokeEstimateAxisTakesOver(logger as Test.Logger) as Boolean {
    // The swing starts mostly on x, then the arm turns so it is mostly on z.
    // The count carries on (a stroke or two may go missing at the change).
    var estimator = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(estimator, 30, 60, 900.0, 0.2);
    var first = estimator.strokes();
    AdagioSwimFake.swing(estimator, 30, 60, 150.0, 6.0);
    logger.debug("axis change: " + first + " then " + estimator.strokes());
    Test.assert(first >= 29 && first <= 30);
    Test.assert(estimator.strokes() >= 54 && estimator.strokes() <= 61);
    return true;
}

(:test, :strokeSensor)
function testSwimStrokeEstimateIgnoresSmallMovement(logger as Test.Logger) as Boolean {
    // Holding the wall: a steady arm with small wobbles counts nothing.
    var still = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(still, 24, 60, 0.0, 1.0);
    Test.assertEqual(still.strokes(), 0);
    var wobble = new AdagioStrokeEstimator();
    AdagioSwimFake.swing(wobble, 40, 60, 100.0, 1.0);
    Test.assertEqual(wobble.strokes(), 0);
    return true;
}

(:test, :strokeSensor)
function testSwimStrokeMathsPieces(logger as Test.Logger) as Boolean {
    Test.assertEqual(AdagioSwimMath.smooth(0.0, 100.0, 0.5), 50.0);
    Test.assertEqual(AdagioSwimMath.smooth(80.0, 80.0, 0.25), 80.0);
    // The switch only flips beyond the swing, either way.
    Test.assert(AdagioSwimMath.swingHigh(false, 300.0, 250.0));
    Test.assert(!AdagioSwimMath.swingHigh(false, 200.0, 250.0));
    Test.assert(AdagioSwimMath.swingHigh(true, -200.0, 250.0));
    Test.assert(!AdagioSwimMath.swingHigh(true, -300.0, 250.0));
    return true;
}
