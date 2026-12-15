import Foundation

/// Two parts of the app use the one iOS audio session: the local music
/// player (a normal, non-mixing "Now Playing" session) and the metronome
/// click (a session that mixes over other apps' music). These flags let each
/// see the other, so neither reconfigures or releases the session under it.
public enum AudioSessionSharing {
    private static let lock = NSLock()
    private static var _localMusicActive = false
    private static var _clickActive = false

    /// Adagio is playing the runner's own files.
    public static var localMusicActive: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _localMusicActive }
        set { lock.lock(); _localMusicActive = newValue; lock.unlock() }
    }

    /// The metronome click's audio engine is running.
    public static var clickActive: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _clickActive }
        set { lock.lock(); _clickActive = newValue; lock.unlock() }
    }
}
