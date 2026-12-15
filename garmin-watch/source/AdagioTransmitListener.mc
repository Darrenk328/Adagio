import Toybox.Communications;

// Minimal ConnectionListener for Communications.transmit() — both methods
// are required overrides per the API docs. No retry/queue: a dropped
// cadence reading isn't worth retrying, the next one is 3 seconds away.
class AdagioTransmitListener extends Communications.ConnectionListener {

    function initialize() {
        Communications.ConnectionListener.initialize();
    }

    function onComplete() as Void {
    }

    function onError() as Void {
    }
}

