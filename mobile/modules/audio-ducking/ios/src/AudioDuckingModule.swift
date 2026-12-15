import AVFoundation
import ExpoModulesCore

/// Makes a spoken coaching cue quieten other apps' music for its duration,
/// the way navigation apps do.
///
/// beginDuck() switches the app's audio session to .playback / .voicePrompt
/// with .duckOthers and activates it, so other audio (Spotify playing on this
/// phone) is lowered and the cue plays even with the ring/silent switch on
/// silent. expo-speech's AVSpeechSynthesizer uses the app's audio session, so
/// the cue comes out through this configuration. endDuck() deactivates the
/// session with .notifyOthersOnDeactivation so the other audio returns to
/// full volume.
///
/// beginDuck reports whether other audio was playing BEFORE ducking. If
/// nothing else is playing on the phone while Spotify says it's playing, the
/// music is on another device (speaker, computer) and the caller falls back
/// to Spotify Connect's volume control instead.
public class AudioDuckingModule: Module {
    public func definition() -> ModuleDefinition {
        Name("AudioDucking")

        AsyncFunction("beginDuck") { () -> [String: Any] in
            let session = AVAudioSession.sharedInstance()
            let otherAudioPlaying = session.isOtherAudioPlaying
            try session.setCategory(
                .playback,
                mode: .voicePrompt,
                // interruptSpokenAudio…: podcasts/audiobooks pause for the cue
                // instead of being talked over; music is ducked.
                options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers]
            )
            try session.setActive(true)
            return ["otherAudioPlaying": otherAudioPlaying]
        }

        // deactivate: false when this app's own music (Apple Music via
        // ApplicationMusicPlayer) is still playing; deactivating the session
        // under it would fail or stop it. Either way the category goes back
        // to plain .playback so the app's music isn't left in voice-prompt
        // mode with duckOthers.
        AsyncFunction("endDuck") { (deactivate: Bool) -> Void in
            let session = AVAudioSession.sharedInstance()
            if deactivate {
                do {
                    try session.setActive(false, options: .notifyOthersOnDeactivation)
                } catch {
                    // Deactivation fails while audio I/O is still running (the
                    // synthesizer finishing up). One short retry, then give
                    // up: a failed un-duck leaves music quiet until the next
                    // cue, so it's logged, not thrown.
                    try? await Task.sleep(nanoseconds: 300_000_000)
                    do {
                        try session.setActive(false, options: .notifyOthersOnDeactivation)
                    } catch {
                        NSLog("[AudioDucking] endDuck failed: %@", error.localizedDescription)
                    }
                }
            }
            try? session.setCategory(.playback, mode: .default, options: [])
        }
    }
}
