import Toybox.Application;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// Back button (or swipe right on touch watches) on the workout screen.
// Under a minute: discard quietly and exit — it was an accidental open or a
// quick look. Either way the phone is told, so its workout ends too. Otherwise: the standard Save / Discard / Resume menu, so a
// run is never saved or thrown away without the runner choosing.
//
// Menu (hold UP, or hold BACK on Venu 3 / vivoactive 5) in the first minute
// offers Pool swim. Watches with no menu button use touch-and-hold. Neither
// did anything before, and START, Back and taps are untouched, so a runner
// who does what they did before sees no change.
class AdagioDelegate extends WatchUi.BehaviorDelegate {

    function initialize() {
        BehaviorDelegate.initialize();
    }

    function onBack() as Boolean {
        var app = Application.getApp() as AdagioApp;
        if (app.isShortRun()) {
            app.endFromWatch(false, "short"); // closes the app once the phone is told
            return true;
        }
        var menu = new WatchUi.Menu2({ :title => WatchUi.loadResource(Rez.Strings.EndRunTitle) as String });
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Save) as String, null, :save, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Discard) as String, null, :discard, null));
        menu.addItem(new WatchUi.MenuItem(WatchUi.loadResource(Rez.Strings.Resume) as String, null, :resume, null));
        WatchUi.pushView(menu, new AdagioEndMenuDelegate(), WatchUi.SLIDE_UP);
        return true;
    }

    function onMenu() as Boolean {
        return offerSwim();
    }

    function onHold(clickEvent as WatchUi.ClickEvent) as Boolean {
        return !AdagioSwim.hasMenuButton() && offerSwim();
    }

    // Opens the Pool swim menu when a swim can be chosen (see
    // AdagioApp.swimOfferable); otherwise does nothing, as before.
    private function offerSwim() as Boolean {
        var app = Application.getApp() as AdagioApp;
        if (!app.swimOfferable()) {
            return false;
        }
        AdagioSwim.load();
        WatchUi.pushView(AdagioSwimMenu.build(), new AdagioSwimMenuDelegate(), WatchUi.SLIDE_UP);
        return true;
    }
}

class AdagioEndMenuDelegate extends WatchUi.Menu2InputDelegate {

    function initialize() {
        Menu2InputDelegate.initialize();
    }

    function onSelect(item as WatchUi.MenuItem) as Void {
        var id = item.getId();
        if (id == :resume) {
            WatchUi.popView(WatchUi.SLIDE_DOWN);
            return;
        }
        // Close the menu so SAVED / DISCARDED shows on the workout screen.
        WatchUi.popView(WatchUi.SLIDE_DOWN);
        var app = Application.getApp() as AdagioApp;
        app.endFromWatch(id == :save, id == :save ? "save" : "discard"); // tells the phone, then closes
    }

    // Back out of the menu = keep running.
    function onBack() as Void {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}
