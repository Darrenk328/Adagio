import ExpoModulesCore
import SpotifyiOS

/// Wakes the Spotify app when it isn't running, so a workout can start
/// without the runner opening Spotify first.
///
/// Spotify's Web API (what the backend drives playback with) can only
/// target a device that Spotify Connect can see — a Spotify app that isn't
/// running isn't one. The only supported way to launch it is App Remote's
/// authorizeAndPlayURI: iOS switches to Spotify, Spotify starts the given
/// track, then bounces straight back to Adagio via the redirect URL. Once
/// it has, the phone is an active Connect device and the backend's normal
/// /me/player/play (with the full matched queue) works.
///
/// Nothing else from App Remote is used — no persistent connection; the
/// Web API remains the single playback-control path.
public class SpotifyRemoteModule: Module {
    static weak var shared: SpotifyRemoteModule?

    // Kept alive across the app switch so the returning redirect can be
    // handed back to the same instance.
    private var appRemote: SPTAppRemote?
    private var redirectURL: URL?

    public func definition() -> ModuleDefinition {
        Name("SpotifyRemote")

        // Fired when Spotify bounces back to Adagio after waking.
        Events("onReturnedFromSpotify")

        OnCreate {
            SpotifyRemoteModule.shared = self
        }

        // Resolves true once iOS has been asked to open Spotify (it's
        // installed); false if Spotify isn't installed on this phone.
        AsyncFunction("wakeAndPlay") { (uri: String, clientId: String, redirect: String) -> Bool in
            guard let redirectURL = URL(string: redirect) else { return false }
            return await withCheckedContinuation { continuation in
                DispatchQueue.main.async {
                    let configuration = SPTConfiguration(clientID: clientId, redirectURL: redirectURL)
                    let remote = SPTAppRemote(configuration: configuration, logLevel: .none)
                    self.appRemote = remote
                    self.redirectURL = redirectURL
                    remote.authorizeAndPlayURI(uri) { success in
                        continuation.resume(returning: success)
                    }
                }
            }
        }
    }

    /// Called by SpotifyRemoteAppDelegateSubscriber for every opened URL.
    /// Only claims Spotify's return trip — the same scheme also carries
    /// other callbacks.
    func handleOpenURL(_ url: URL) -> Bool {
        guard let appRemote, let redirectURL,
              url.scheme == redirectURL.scheme, url.host == redirectURL.host
        else { return false }
        // Consumes the token Spotify sent back; Adagio doesn't need it
        // (playback goes through the Web API with its own OAuth token).
        let params = appRemote.authorizationParameters(from: url)
        let error = params?[SPTAppRemoteErrorDescriptionKey]
        sendEvent("onReturnedFromSpotify", ["error": error ?? NSNull()])
        self.appRemote = nil
        return true
    }
}
