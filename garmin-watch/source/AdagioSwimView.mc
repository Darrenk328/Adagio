import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// The pool swim screen. One view for the whole swim, drawn from the
// session's state: start screen (with the water-safety line), swimming,
// resting, then the summary. Drawn directly, like AdagioCadenceView.
//
// Words, not abbreviations: "LAPS", "per min", "REST". The summary says
// "not measured" for strokes when nothing measured them, and "est." when
// the number is an estimate.
class AdagioSwimView extends WatchUi.View {

    private var mSession as AdagioSwimSession;
    private var mTimer as Timer.Timer?;
    private var mSafety as String;
    private var mVibrationOff as String;
    private var mTitle as String;
    // Summary only: the second page (what the watch itself reported).
    private var mShowWatchData as Boolean = false;
    // "START" where the watch has it printed, else "TOP BUTTON" (AdagioSwim.hasUpButton).
    private var mStartName as String;

    function initialize(session as AdagioSwimSession) {
        View.initialize();
        mSession = session;
        mSafety = WatchUi.loadResource(Rez.Strings.SwimSafety) as String;
        mVibrationOff = WatchUi.loadResource(Rez.Strings.VibrationOff) as String;
        mTitle = (WatchUi.loadResource(Rez.Strings.SwimTitle) as String).toUpper();
        mStartName = AdagioSwim.hasUpButton() ? "START" : "TOP BUTTON";
    }

    function onLayout(dc as Graphics.Dc) as Void {
        // No layout resource: drawn directly in onUpdate.
    }

    // Called once the swim begins (the start screen does not need a timer).
    // Runs until the app closes: it also drives the rest countdown and the
    // summary's "send to phone" retries.
    function startTicking() as Void {
        if (mTimer == null) {
            mTimer = new Timer.Timer();
            (mTimer as Timer.Timer).start(method(:onTick), 1000, true);
        }
    }

    function onTick() as Void {
        mSession.tick();
        WatchUi.requestUpdate();
    }

    function toggleWatchData() as Void {
        mShowWatchData = !mShowWatchData;
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();
        var state = mSession.state;
        if (state == AdagioSwim.STATE_READY) {
            drawReady(dc);
        } else if (state == AdagioSwim.STATE_SWIMMING) {
            drawSwimming(dc);
        } else if (state == AdagioSwim.STATE_RESTING) {
            drawResting(dc);
        } else if (mShowWatchData) {
            drawWatchData(dc);
        } else {
            drawSummary(dc);
        }
    }

    // ---- Start screen ----

    private function drawReady(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.14, Graphics.FONT_SMALL, mTitle, center);

        // The swimmer's choices, or a warning that the beat can't be felt.
        var target = AdagioSwim.targetSpm;
        if (target > 0 && !AdagioPulse.vibrationAvailable()) {
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.27, Graphics.FONT_XTINY, mVibrationOff, center);
        } else {
            var choices = AdagioSwim.poolLabel(AdagioSwim.poolId) + ", "
                + (target > 0 ? target.format("%d") + " per min" : "no beat");
            dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, h * 0.27, Graphics.FONT_XTINY, choices, center);
        }

        // Water safety, wrapped to the screen and centred on its middle.
        // Each sentence starts its own line.
        var font = Graphics.FONT_XTINY;
        var lines = [] as Array<String>;
        var rest = mSafety;
        while (rest.length() > 0) {
            var stop = rest.find(". ");
            var sentence = rest;
            if (stop != null) {
                sentence = rest.substring(0, stop + 1) as String;
                rest = rest.substring(stop + 2, rest.length()) as String;
            } else {
                rest = "";
            }
            lines.addAll(wrap(dc, sentence, font, (w * 0.84).toNumber()));
        }
        var lineHeight = dc.getFontHeight(font);
        var y = h * 0.53 - (lines.size() - 1) * lineHeight / 2.0;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < lines.size(); i++) {
            dc.drawText(cx, y + i * lineHeight, font, lines[i], center);
        }

        dc.setColor(Graphics.COLOR_GREEN, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.83, Graphics.FONT_XTINY, "Press " + mStartName, center);
    }

    // ---- Swimming ----

    private function drawSwimming(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        var top = "LAPS";
        if (AdagioSwim.setLaps > 0) {
            top = "LAPS, SET " + mSession.lapsInSet.format("%d") + " OF " + AdagioSwim.setLaps.format("%d");
        }
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.16, Graphics.FONT_XTINY, top, center);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.36, Graphics.FONT_NUMBER_MEDIUM, mSession.laps.format("%d"), center);
        dc.drawText(cx, h * 0.555, Graphics.FONT_SMALL,
            AdagioSwim.distanceLabel(mSession.laps, AdagioSwim.poolId), center);

        // Time, and the beat when there is one.
        var time = AdagioSwimMath.clock(mSession.totalMs());
        var target = AdagioSwim.targetSpm;
        var line = target > 0 ? time + "   " + target.format("%d") + " per min" : time;
        dc.drawText(cx, h * 0.715, fitFont(dc, line, Graphics.FONT_SMALL, w * 0.86), line, center);

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY,
            buttonHint(dc, "BACK: lap", mStartName + ": rest", w * 0.68), center);
    }

    // ---- Resting ----

    private function drawResting(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.16, Graphics.FONT_XTINY, "REST", center);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.36, Graphics.FONT_NUMBER_MEDIUM,
            AdagioSwimMath.clock(mSession.restClockMs()), center);

        var done = "LAPS " + mSession.laps.format("%d") + "   "
            + AdagioSwim.distanceLabel(mSession.laps, AdagioSwim.poolId);
        dc.drawText(cx, h * 0.575, fitFont(dc, done, Graphics.FONT_SMALL, w * 0.86), done, center);

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.715, Graphics.FONT_XTINY,
            "TIME " + AdagioSwimMath.clock(mSession.totalMs()), center);
        dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY,
            buttonHint(dc, mStartName + ": swim", "BACK: end", w * 0.68), center);
    }

    // ---- Summary ----

    private function drawSummary(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        // What happened to the recording.
        var title = "DISCARDED";
        var titleColor = Graphics.COLOR_WHITE;
        var footer = "";
        if (mSession.tooShort) {
            title = "NOT SAVED";
            footer = "Under a minute";
        } else if (mSession.saved) {
            if (mSession.recordingFailed) {
                title = "NOT RECORDED";
                titleColor = Graphics.COLOR_YELLOW;
            } else {
                title = "SAVED";
                titleColor = Graphics.COLOR_GREEN;
            }
            footer = AdagioSwim.pendingCount == 0 ? "Sent to phone" : "Phone gets it later";
        }
        dc.setColor(titleColor, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.14, Graphics.FONT_SMALL, title, center);

        var rate = mSession.avgStrokesPerMin();
        var strokesText = "not measured";
        if (rate != null) {
            strokesText = rate.format("%.0f") + (mSession.strokesAreEstimate() ? " est." : "");
        }
        var rows = [
            "LAPS " + mSession.laps.format("%d"),
            "DISTANCE " + AdagioSwim.distanceLabel(mSession.laps, AdagioSwim.poolId),
            "STROKES/MIN " + strokesText,
            "TIME " + AdagioSwimMath.clock(mSession.totalMs()),
        ] as Array<String>;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < rows.size(); i++) {
            dc.drawText(cx, h * (0.30 + 0.13 * i), fitFont(dc, rows[i], Graphics.FONT_TINY, w * 0.84), rows[i], center);
        }

        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.85, Graphics.FONT_XTINY, footer, center);
    }

    // Summary, second page (UP / DOWN or a swipe): what the watch's own
    // activity data reported during the swim. For the pool test only: it
    // shows whether the watch counts lengths or strokes for an app's swim.
    private function drawWatchData(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.14, Graphics.FONT_XTINY, "WATCH DATA", center);
        dc.drawText(cx, h * 0.26, Graphics.FONT_XTINY, "(for the pool test)", center);

        var distance = mSession.watchDistance;
        var cadence = mSession.watchCadence;
        var swolf = mSession.watchSwolf;
        var rows = [
            "DISTANCE " + (distance != null ? distance.format("%.0f") + " m" : "--"),
            "AVG CADENCE " + (cadence != null ? cadence.format("%d") : "--"),
            "LAST SWOLF " + (swolf != null ? swolf.format("%d") : "--"),
        ] as Array<String>;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        for (var i = 0; i < rows.size(); i++) {
            dc.drawText(cx, h * (0.42 + 0.14 * i), fitFont(dc, rows[i], Graphics.FONT_TINY, w * 0.84), rows[i], center);
        }
    }

    // ---- Text fitting ----

    // The font itself if the text fits the width, else the smallest font.
    private function fitFont(dc as Graphics.Dc, text as String, font as Graphics.FontDefinition,
            maxWidth as Float) as Graphics.FontDefinition {
        return dc.getTextWidthInPixels(text, font) > maxWidth ? Graphics.FONT_XTINY : font;
    }

    // What the two buttons do, on the narrow bottom line: both together
    // where they fit, otherwise one at a time, swapping every 3 seconds.
    private function buttonHint(dc as Graphics.Dc, first as String, second as String, maxWidth as Float) as String {
        var both = first + "  " + second;
        if (dc.getTextWidthInPixels(both, Graphics.FONT_XTINY) <= maxWidth) {
            return both;
        }
        return (System.getTimer() / 3000) % 2 == 0 ? first : second;
    }

    // Breaks text into lines no wider than maxWidth, at spaces.
    private function wrap(dc as Graphics.Dc, text as String, font as Graphics.FontDefinition,
            maxWidth as Number) as Array<String> {
        var lines = [] as Array<String>;
        var line = "";
        var rest = text;
        while (rest.length() > 0) {
            var space = rest.find(" ");
            var word = rest;
            if (space != null) {
                word = rest.substring(0, space) as String;
                rest = rest.substring(space + 1, rest.length()) as String;
            } else {
                rest = "";
            }
            var candidate = line.length() == 0 ? word : line + " " + word;
            if (line.length() > 0 && dc.getTextWidthInPixels(candidate, font) > maxWidth) {
                lines.add(line);
                line = word;
            } else {
                line = candidate;
            }
        }
        if (line.length() > 0) {
            lines.add(line);
        }
        return lines;
    }
}
