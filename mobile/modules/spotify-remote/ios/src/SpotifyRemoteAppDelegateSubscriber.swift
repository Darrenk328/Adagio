import ExpoModulesCore

// Forwards Spotify's redirect back into SpotifyRemoteModule — same pattern
// as GarminCadenceAppDelegateSubscriber.
public class SpotifyRemoteAppDelegateSubscriber: ExpoAppDelegateSubscriber {
    public func application(
        _ app: UIApplication,
        open url: URL,
        options: [UIApplication.OpenURLOptionsKey: Any] = [:]
    ) -> Bool {
        return SpotifyRemoteModule.shared?.handleOpenURL(url) ?? false
    }
}
