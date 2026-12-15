import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// Buttons for the pool swim screen (what each does is listed at the top of
// AdagioSwimSession).
//
// Once the swim is under way only the physical buttons count. Water on a
// touchscreen makes taps and swipes of its own, so every touch is swallowed
// here; that is why START and BACK are read as keys (onKey) and not as the
// "select" / "back" behaviours, which a tap or a swipe also triggers.
// Known limit: Garmin's docs say some watches turn a right swipe into the
// BACK key before an app sees it. An app can't tell those apart, so on such
// a watch a stray swipe could count a lap. NEEDS A POOL TEST.
class AdagioSwimDelegate extends WatchUi.BehaviorDelegate {

    private var mSession as AdagioSwimSession;
    private var mView as AdagioSwimView;

    function initialize(session as AdagioSwimSession, view as AdagioSwimView) {
        BehaviorDelegate.initialize();
        mSession = session;
        mView = view;
    }

    private function inWater() as Boolean {
        return mSession.state == AdagioSwim.STATE_SWIMMING || mSession.state == AdagioSwim.STATE_RESTING;
    }

    private function pressStart() as Void {
        if (mSession.state == AdagioSwim.STATE_ENDED) {
            System.exit();
        }
        mSession.onStartButton();
        if (mSession.state != AdagioSwim.STATE_READY) {
            mView.startTicking();
        }
    }

    private function pressBack() as Void {
        var state = mSession.state;
        if (state == AdagioSwim.STATE_READY) {
            // Changed their mind: back to the run screen, nothing lost.
            AdagioSwim.session = null;
            WatchUi.popView(WatchUi.SLIDE_DOWN);
        } else if (state == AdagioSwim.STATE_SWIMMING) {
            mSession.onLapButton();
        } else if (state == AdagioSwim.STATE_RESTING) {
            mSession.holdRest();
            var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EndSwimTitle) as String });
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Save) as String, null, :save, null));
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Discard) as String, null, :discard, null));
            menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Resume) as String, null, :resume, null));
            WatchUi.pushView(menu, new AdagioSwimEndMenuDelegate(mSession), WatchUi.SLIDE_UP);
        } else {
            System.exit();
        }
    }

    function onKey(keyEvent as WatchUi.KeyEvent) as Boolean {
        var key = keyEvent.getKey();
        if (key == WatchUi.KEY_ENTER || key == WatchUi.KEY_START) {
            pressStart();
            return true;
        } else if (key == WatchUi.KEY_ESC || key == WatchUi.KEY_LAP) {
            pressBack();
            return true;
        }
        return inWater(); // nothing else does anything mid-swim
    }

    // START or a tap. Before and after the swim both are fine; during it
    // this returns false so that only the key (onKey) acts and a tap is
    // dropped by onTap.
    function onSelect() as Boolean {
        if (inWater()) {
            return false;
        }
        pressStart();
        return true;
    }

    // BACK or a right swipe: the same split as onSelect.
    function onBack() as Boolean {
        if (inWater()) {
            return false;
        }
        pressBack();
        return true;
    }

    // UP / DOWN or a vertical swipe: on the summary, the second page.
    function onNextPage() as Boolean {
        if (mSession.state == AdagioSwim.STATE_ENDED) {
            mView.toggleWatchData();
        }
        return true;
    }

    function onPreviousPage() as Boolean {
        return onNextPage();
    }

    function onMenu() as Boolean {
        return true;
    }

    // Touch does nothing while in the water.
    function onTap(clickEvent as WatchUi.ClickEvent) as Boolean {
        return inWater();
    }

    function onHold(clickEvent as WatchUi.ClickEvent) as Boolean {
        return inWater();
    }

    function onRelease(clickEvent as WatchUi.ClickEvent) as Boolean {
        return inWater();
    }

    function onSwipe(swipeEvent as WatchUi.SwipeEvent) as Boolean {
        return inWater();
    }

    function onFlick(flickEvent as WatchUi.FlickEvent) as Boolean {
        return inWater();
    }

    function onDrag(dragEvent as WatchUi.DragEvent) as Boolean {
        return inWater();
    }
}

// Save / Discard / Resume, reached with BACK while resting.
class AdagioSwimEndMenuDelegate extends WatchUi.Menu2InputDelegate {

    private var mSession as AdagioSwimSession;

    function initialize(session as AdagioSwimSession) {
        Menu2InputDelegate.initialize();
        mSession = session;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        // Close the menu: the swim screen shows the rest, or the summary.
        WatchUi.popView(WatchUi.SLIDE_DOWN);
        if (id != :resume) {
            mSession.finish(id == :save);
        }
    }

    // Back out of the menu = keep resting.
    function onBack() as Void {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}

// The Pool swim menu, opened from the run screen (AdagioDelegate.offerSwim).
// Each choice is saved as it is made, so it is remembered next time.
// Leaving with BACK returns to the run, which has carried on untouched.
module AdagioSwimMenu {

    function build() as WatchUi.Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.SwimTitle) as String });
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.SwimNext) as String,
            null, :swimNext, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.SwimPoolLength) as String,
            AdagioSwim.poolLabel(AdagioSwim.poolId), :swimPool, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.SwimBeat) as String,
            AdagioSwim.targetLabel(AdagioSwim.targetSpm), :swimBeat, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.SwimRest) as String,
            AdagioSwim.restLabel(AdagioSwim.restSeconds), :swimRest, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.SwimSet) as String,
            AdagioSwim.setLabel(AdagioSwim.setLaps), :swimSet, null));
        return menu;
    }

    // Strokes per minute: Off, then every allowed target.
    function buildBeat() as WatchUi.Menu2 {
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.SwimBeatTitle) as String });
        menu.addItem(new WatchUi.MenuItem(AdagioSwim.targetLabel(0), null, 0, null));
        var focus = 0;
        var index = 1;
        for (var spm = AdagioSwim.TARGET_SPM_MIN; spm <= AdagioSwim.TARGET_SPM_MAX; spm += AdagioSwim.TARGET_SPM_STEP) {
            menu.addItem(new WatchUi.MenuItem(spm.format("%d"), null, spm, null));
            if (spm <= AdagioSwim.targetSpm) {
                focus = index;
            }
            index += 1;
        }
        if (menu has :setFocus) {
            menu.setFocus(focus);
        }
        return menu;
    }

    // The choice after this one, wrapping round to the first.
    function nextChoice(choices as Array<Number>, current as Number) as Number {
        var i = choices.indexOf(current);
        return choices[(i + 1) % choices.size()];
    }
}

class AdagioSwimMenuDelegate extends WatchUi.Menu2InputDelegate {

    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id == :swimNext) {
            // The start screen replaces this menu. The run is still going
            // underneath; it is only closed when the swim really starts.
            var session = new AdagioSwimSession();
            var view = new AdagioSwimView(session);
            AdagioSwim.session = session;
            WatchUi.switchToView(view, new AdagioSwimDelegate(session, view), WatchUi.SLIDE_LEFT);
            return;
        } else if (id == :swimBeat) {
            WatchUi.pushView(AdagioSwimMenu.buildBeat(), new AdagioSwimBeatMenuDelegate(item), WatchUi.SLIDE_LEFT);
            return;
        } else if (id == :swimPool) {
            AdagioSwim.poolId = (AdagioSwim.poolId + 1) % AdagioSwim.POOL_COUNT;
            item.setSubLabel(AdagioSwim.poolLabel(AdagioSwim.poolId));
        } else if (id == :swimRest) {
            AdagioSwim.restSeconds = AdagioSwimMenu.nextChoice(AdagioSwim.restChoices(), AdagioSwim.restSeconds);
            item.setSubLabel(AdagioSwim.restLabel(AdagioSwim.restSeconds));
        } else if (id == :swimSet) {
            AdagioSwim.setLaps = AdagioSwimMenu.nextChoice(AdagioSwim.setChoices(), AdagioSwim.setLaps);
            item.setSubLabel(AdagioSwim.setLabel(AdagioSwim.setLaps));
        }
        AdagioSwim.save();
        WatchUi.requestUpdate();
    }

    function onBack() as Void {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}

class AdagioSwimBeatMenuDelegate extends WatchUi.Menu2InputDelegate {

    // The "Stroke beat" row of the menu underneath, to show the new choice.
    private var mRow as WatchUi.MenuItem;

    function initialize(row as WatchUi.MenuItem) {
        Menu2InputDelegate.initialize();
        mRow = row;
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id instanceof Number) {
            AdagioSwim.targetSpm = AdagioSwimMath.clampTarget(id as Number);
            AdagioSwim.save();
            mRow.setSubLabel(AdagioSwim.targetLabel(AdagioSwim.targetSpm));
        }
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }

    function onBack() as Void {
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }
}
