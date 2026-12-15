import Toybox.WatchUi;
import Toybox.Graphics;
import Toybox.Activity;
import Toybox.Application;
import Toybox.Timer;
import Toybox.Lang;
import Toybox.Communications;
import Toybox.System;

// The on-watch workout screen: live cadence, target and off-pace delta,
// and pace in the runner's unit (with target pace and delta for "By
// pace" setups) — the same numbers the phone's Now Playing card shows.
// Target / unit / target pace come from the phone via AdagioState.
//
// Redraws every second; transmits to the phone at most every
// TRANSMIT_INTERVAL_SEC. Payload is a dictionary (it used to be a bare
// cadence number — GarminCadenceModule still accepts that form):
//   {"cadence": Number?, "speedMps": Float?, "distance": Float?, "hasTarget": Boolean}
// (cadence omitted until the watch has one), plus one-off events from
// AdagioApp: {"event": "started"} and {"event": "ended", "saved": Boolean}.
// hasTarget lets the phone notice a watch app that was (re)opened after
// the target was sent, and send it again.
//
// Units: Activity.Info.currentCadence already returns full steps/min for
// a Running-sport session — confirmed empirically (see
// garmin-cadence-prototype's testing/). No *2 adjustment, unlike raw FIT.
class AdagioCadenceView extends WatchUi.View {

    private const TRANSMIT_INTERVAL_SEC = 3;

    private var mTimer as Timer.Timer?;
    private var mListener as AdagioTransmitListener;
    private var mCadence as Number?;
    private var mSpeed as Float?;
    private var mDistance as Float?;
    // Starts past the threshold so the first reading goes out immediately.
    private var mSecondsSinceTransmit as Number = TRANSMIT_INTERVAL_SEC;

    private var mWaitingForGps as String;
    private var mVibrationOff as String;
    // "Swim? Hold MENU" (or this watch's equivalent): shown on the bottom
    // line in the first minute, on watches that can swim, while that line
    // has nothing else to say.
    private var mSwimHint as String;

    // Pulse Mode colour zone, with the same 2-reading hysteresis as the
    // phone (cadenceCoach.ts zoneReading) so it doesn't flicker at the edge.
    private const ZONE_NONE = 0;
    private const ZONE_ON = 1;
    private const ZONE_SLOW = 2;
    private const ZONE_FAST = 3;
    private var mZone as Number = 0;
    private var mZoneCandidate as Number = 0;
    private var mZoneCandidateCount as Number = 0;

    function initialize() {
        View.initialize();
        mListener = new AdagioTransmitListener();
        mWaitingForGps = WatchUi.loadResource(Rez.Strings.WaitingForGps) as String;
        mVibrationOff = WatchUi.loadResource(Rez.Strings.VibrationOff) as String;
        mSwimHint = "";
        if (AdagioSwim.supported()) {
            mSwimHint = WatchUi.loadResource(AdagioSwim.hintResource()) as String;
        }
    }

    function onLayout(dc as Graphics.Dc) as Void {
        // No layout resource — drawn directly in onUpdate.
    }

    // One timer for the app's whole life. It keeps running while the End
    // menu covers this view, so updates keep reaching the phone; stopping it
    // on hide made the phone think the watch app had closed after 10 s.
    function onShow() as Void {
        if (mTimer == null) {
            mTimer = new Timer.Timer();
            mTimer.start(method(:onTimerTick), 1000, true);
        }
    }

    function onHide() as Void {
    }

    function onTimerTick() as Void {
        if (AdagioSwim.active) {
            // A pool swim has taken over (the run was closed): this screen
            // is no longer a cadence source, so it stops reading and sending.
            if (mTimer != null) {
                mTimer.stop();
            }
            return;
        }
        var info = Activity.getActivityInfo();
        if (info != null) {
            mCadence = info.currentCadence;
            mSpeed = info.currentSpeed;
            mDistance = info.elapsedDistance;
        }
        mSecondsSinceTransmit += 1;
        updateZone();

        // Sent every few seconds even before there's a cadence (Garmin
        // reports none until you're moving), so the phone shows the watch is
        // connected straight away instead of "Waiting…".
        if (mSecondsSinceTransmit >= TRANSMIT_INTERVAL_SEC) {
            var payload = {
                "hasTarget" => AdagioState.targetCadence != null
            };
            if (mCadence != null) { payload["cadence"] = mCadence; }
            if (mSpeed != null) { payload["speedMps"] = mSpeed; }
            if (mDistance != null) { payload["distance"] = mDistance; }
            Communications.transmit(payload, null, mListener);
            mSecondsSinceTransmit = 0;
        }

        WatchUi.requestUpdate();
    }

    // "By pace" runs (the phone sent a target pace): the colour follows PACE,
    // same as the phone's cues (±15 s per mile/km). Otherwise cadence.
    private function nextZone() as Number {
        var targetPace = AdagioState.targetPaceSeconds;
        if (targetPace != null) {
            var pace = AdagioState.paceSeconds(mSpeed);
            if (pace == null || !AdagioState.gpsReady) {
                return ZONE_NONE;
            }
            var d = pace - targetPace; // positive = slower than target
            return d.abs() <= 15 ? ZONE_ON : (d > 0 ? ZONE_SLOW : ZONE_FAST);
        }
        var target = AdagioState.targetCadence;
        // Below 60 spm the runner is standing or walking: no colour.
        if (mCadence == null || target == null || mCadence < 60) {
            return ZONE_NONE;
        }
        var delta = mCadence - target;
        return delta.abs() <= AdagioState.tolerance ? ZONE_ON : (delta < 0 ? ZONE_SLOW : ZONE_FAST);
    }

    private function updateZone() as Void {
        var next = nextZone();
        if (next == ZONE_NONE) {
            mZone = ZONE_NONE;
            mZoneCandidateCount = 0;
            return;
        }
        if (next == mZone) {
            mZoneCandidate = next;
            mZoneCandidateCount = 0;
        } else if (mZone == ZONE_NONE) {
            mZone = next;
        } else {
            if (next == mZoneCandidate) {
                mZoneCandidateCount += 1;
            } else {
                mZoneCandidate = next;
                mZoneCandidateCount = 1;
            }
            if (mZoneCandidateCount >= 2) {
                mZone = next;
                mZoneCandidateCount = 0;
            }
        }
    }

    private function cueLabel(cue as String) as String {
        if (cue.equals("faster")) {
            return WatchUi.loadResource(Rez.Strings.SpeedUp) as String;
        } else if (cue.equals("slower")) {
            return WatchUi.loadResource(Rez.Strings.SlowDown) as String;
        } else if (cue.equals("onTarget")) {
            return WatchUi.loadResource(Rez.Strings.OnTarget) as String;
        }
        return WatchUi.loadResource(Rez.Strings.NewInterval) as String;
    }

    // Small up/down triangle drawn next to the zone word (fonts have no arrows).
    private function drawArrow(dc as Graphics.Dc, x as Number, y as Number, up as Boolean) as Void {
        var s = 9;
        if (up) {
            dc.fillPolygon([[x - s, y + s / 2], [x + s, y + s / 2], [x, y - s]] as Array<[Numeric, Numeric]>);
        } else {
            dc.fillPolygon([[x - s, y - s / 2], [x + s, y - s / 2], [x, y + s]] as Array<[Numeric, Numeric]>);
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        // Run over: just say so until the app closes.
        var ended = AdagioState.endedLabel;
        if (ended != null) {
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
            dc.clear();
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h / 2, Graphics.FONT_MEDIUM, ended, center);
            return;
        }
        var target = AdagioState.targetCadence;

        // Pulse Mode: the whole screen takes the zone's colour (blue = speed
        // up, orange = slow down, green = on target; never red, never
        // flashing), and the delta line becomes an arrow + word.
        var pulseVisual = AdagioState.pulseEnabled && AdagioState.pulseVisuals && mZone != ZONE_NONE;
        var bg = Graphics.COLOR_BLACK;
        var fg = Graphics.COLOR_WHITE;
        var dim = Graphics.COLOR_LT_GRAY;
        if (pulseVisual) {
            if (mZone == ZONE_SLOW) {
                bg = Graphics.COLOR_DK_BLUE; // pure blue: white text 8.6:1 (COLOR_BLUE is too light)
                fg = Graphics.COLOR_WHITE;
                dim = Graphics.COLOR_WHITE;
            } else if (mZone == ZONE_FAST) {
                bg = Graphics.COLOR_ORANGE;
                fg = Graphics.COLOR_BLACK;
                dim = Graphics.COLOR_BLACK;
            } else {
                bg = Graphics.COLOR_GREEN;
                fg = Graphics.COLOR_BLACK;
                dim = Graphics.COLOR_BLACK;
            }
        }
        dc.setColor(bg, bg);
        dc.clear();

        // Top line: the latest Pulse cue for a few seconds, else the target.
        var cue = AdagioState.cueText;
        var topText = target != null ? "TARGET " + target.format("%d") + " SPM" : "SPM";
        if (cue != null && System.getTimer() < AdagioState.cueTextUntil) {
            topText = cueLabel(cue);
        }
        dc.setColor(dim, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.16, Graphics.FONT_XTINY, topText, center);

        // Live cadence
        dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.36, Graphics.FONT_NUMBER_MEDIUM,
            mCadence != null ? mCadence.format("%d") : "--", center);

        // Off-pace delta, or in Pulse Mode the arrow + word
        if (mCadence != null && target != null) {
            var delta = mCadence - target;
            var onPace = delta.abs() <= AdagioState.tolerance;
            if (pulseVisual) {
                var word = mZone == ZONE_SLOW ? WatchUi.loadResource(Rez.Strings.SpeedUp) as String
                    : (mZone == ZONE_FAST ? WatchUi.loadResource(Rez.Strings.SlowDown) as String
                    : WatchUi.loadResource(Rez.Strings.OnTarget) as String);
                dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
                dc.drawText(cx, h * 0.555, Graphics.FONT_SMALL, word, center);
                if (mZone != ZONE_ON) {
                    var half = dc.getTextWidthInPixels(word, Graphics.FONT_SMALL) / 2;
                    drawArrow(dc, cx - half - 14, (h * 0.555).toNumber(), mZone == ZONE_SLOW);
                }
            } else {
                // Cadence difference. Says "target", not "pace": pace has its
                // own line below, and the two can disagree (long strides).
                var deltaText = (delta > 0 ? "+" : "") + delta.format("%d");
                var label = deltaText + (onPace ? " ON TARGET" : " OFF TARGET");
                if (dc.getTextWidthInPixels(label, Graphics.FONT_SMALL) > w * 0.85) {
                    label = deltaText + " SPM";
                }
                dc.setColor(onPace ? Graphics.COLOR_GREEN : Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
                dc.drawText(cx, h * 0.555, Graphics.FONT_SMALL, label, center);
            }
        }

        // Pace in the runner's unit, or "Waiting for GPS" until there's a fix
        // (pace and distance aren't meaningful before then).
        var pace = AdagioState.paceSeconds(mSpeed);
        if (AdagioState.gpsReady) {
            // Pace and distance side by side (distance is the activity's own
            // GPS distance, the same number that's saved to Garmin Connect).
            var paceText = (pace != null ? AdagioState.formatPace(pace) : "--:--") + " /" + AdagioState.paceUnit;
            var meters = mDistance != null ? mDistance : 0.0;
            var distText = (meters / AdagioState.metersPerUnit()).format("%.2f") + " " + AdagioState.paceUnit;
            var font = Graphics.FONT_SMALL;
            var gap = 12;
            if (dc.getTextWidthInPixels(paceText, font) + dc.getTextWidthInPixels(distText, font) + gap > w * 0.86) {
                font = Graphics.FONT_TINY;
            }
            var y = h * 0.715;
            dc.setColor(fg, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx - gap / 2, y, font, paceText, Graphics.TEXT_JUSTIFY_RIGHT | Graphics.TEXT_JUSTIFY_VCENTER);
            dc.drawText(cx + gap / 2, y, font, distText, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        } else {
            dc.setColor(pulseVisual ? fg : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.715, Graphics.FONT_XTINY, mWaitingForGps, center);
        }

        // Target pace + delta ("By pace" setups only)
        var targetPace = AdagioState.targetPaceSeconds;
        if (targetPace != null) {
            var text = "TGT " + AdagioState.formatPace(targetPace);
            var color = dim;
            if (pace != null && AdagioState.gpsReady) {
                var d = pace - targetPace;
                text += (d > 0 ? "  +" : (d < 0 ? "  -" : "  ")) + AdagioState.formatPace(d.abs());
                if (!pulseVisual) {
                    color = d.abs() <= 15 ? Graphics.COLOR_GREEN : Graphics.COLOR_RED;
                }
            }
            dc.setColor(color, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY, text, center);
        } else if (AdagioState.pulseEnabled && !AdagioPulse.vibrationAvailable()) {
            // Pulse Mode can't vibrate: say so instead of failing silently.
            dc.setColor(pulseVisual ? fg : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY, mVibrationOff, center);
        } else if (target == null && mSwimHint.length() > 0
                && (Application.getApp() as AdagioApp).swimOfferable()) {
            // No workout from the phone yet, first minute: how to choose Swim.
            dc.setColor(dim, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY, mSwimHint, center);
        }
    }
}
