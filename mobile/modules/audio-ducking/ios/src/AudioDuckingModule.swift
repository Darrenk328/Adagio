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
    private let voice = CueVoice()

    public func definition() -> ModuleDefinition {
        Name("AudioDucking")

        // A spoken cue at its own loudness (2.0: "voice loudness" in
        // Settings, separate from the music). expo-speech has no volume on
        // iOS, so cues quieter than full go through here instead. rate is in
        // expo-speech's terms (1 = normal). Resolves when the cue has
        // finished or been stopped.
        AsyncFunction("speak") { (text: String, rate: Double, volume: Double, promise: Promise) in
            DispatchQueue.main.async {
                self.voice.speak(text, rate: rate, volume: volume) { promise.resolve(nil) }
            }
        }

        AsyncFunction("stopSpeaking") { () -> Void in
            DispatchQueue.main.async { self.voice.stop() }
        }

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
        //
        // keepMixing: true while the metronome click is playing through this
        // app's audio engine. Deactivating the session would cut the click
        // (or fail and leave the music quiet), and a non-mixing category on
        // a live session can pause the other app's music. So: stay active,
        // and go back to a mixing playback session, which ends the ducking.
        AsyncFunction("endDuck") { (deactivate: Bool, keepMixing: Bool?) -> Void in
            let session = AVAudioSession.sharedInstance()
            if keepMixing == true {
                try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
                return
            }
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

/// One cue at a time, spoken at a chosen loudness. Main thread only.
final class CueVoice: NSObject, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    private var onEnd: (() -> Void)?

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    func speak(_ text: String, rate: Double, volume: Double, onEnd: @escaping () -> Void) {
        // A new cue replaces one still being spoken; the old one's caller is told it ended.
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        finish()
        let utterance = AVSpeechUtterance(string: text)
        let wanted = Float(rate) * AVSpeechUtteranceDefaultSpeechRate
        utterance.rate = min(max(wanted, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
        utterance.volume = Float(min(max(volume, 0.05), 1))
        self.onEnd = onEnd
        synthesizer.speak(utterance)
    }

    func stop() {
        if synthesizer.isSpeaking { synthesizer.stopSpeaking(at: .immediate) }
        finish()
    }

    private func finish() {
        let done = onEnd
        onEnd = nil
        done?()
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        finish()
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        finish()
    }
}
