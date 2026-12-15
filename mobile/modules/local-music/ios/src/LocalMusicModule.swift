import AdagioCore
import CoreMotion
import ExpoModulesCore
import UIKit
import UniformTypeIdentifiers

/// Your own music files in Adagio.
///
/// - Import: the system file picker (Files, iCloud Drive, other apps'
///   folders). Files are copied into the app; originals are untouched.
/// - Analysis: tempo and beat positions are found on the phone
///   (AdagioCore.BeatDetector) and cached. Audio never leaves the device.
/// - Playback: at an exact speed with no pitch change (LocalPlayer), so a
///   song can be played at precisely the runner's cadence.
/// - Footfall sync (experimental): nudges the speed within ±3% so beats
///   land on the runner's steps, using the phone's accelerometer.
///
/// Only files the runner owns and can open work here. Apple Music
/// subscription songs and streamed music are protected and can't be read.
public class LocalMusicModule: Module {
    private let library = LocalLibrary()
    private lazy var player = LocalPlayer(library: library)
    private var pickerDelegate: PickerDelegate?
    private let motionSampler = MotionSampler()

    public func definition() -> ModuleDefinition {
        Name("LocalMusic")

        Events("onTrackUpdated", "onPlayback", "onQueueFinished", "onFootfall", "onMotionSamples")

        OnCreate {
            self.library.onTrackUpdated = { [weak self] track in
                self?.sendEvent("onTrackUpdated", track.asDictionary().compactMapValues { $0 })
            }
            self.player.onStatus = { [weak self] status in
                self?.sendEvent("onPlayback", Self.describe(status))
            }
            self.player.onQueueFinished = { [weak self] in
                self?.sendEvent("onQueueFinished", [:])
            }
            self.player.onFootfall = { [weak self] info in
                self?.sendEvent("onFootfall", info)
            }
        }

        // MARK: Library

        // Opens the file picker for audio files and imports what was chosen.
        // Resolves with the new tracks ([] if cancelled). Analysis starts by itself.
        AsyncFunction("pickAndImport") { (promise: Promise) in
            self.presentPicker(types: [.audio], multiple: true) { urls in
                DispatchQueue.global(qos: .userInitiated).async {
                    let added = self.library.importFiles(urls)
                    self.library.analyse(ids: added.map(\.id))
                    promise.resolve(added.map { $0.asDictionary().compactMapValues { $0 } })
                }
            }
        }.runOnQueue(.main)

        // Opens the file picker for one text/CSV file and returns its contents
        // (used by playlist import). Null if cancelled or unreadable.
        AsyncFunction("pickTextFile") { (promise: Promise) in
            self.presentPicker(types: [.commaSeparatedText, .plainText, .text], multiple: false) { urls in
                guard let url = urls.first else { return promise.resolve(nil) }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                guard let data = try? Data(contentsOf: url), data.count < 5_000_000,
                      let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else {
                    return promise.resolve(nil)
                }
                promise.resolve(["name": url.lastPathComponent, "text": text])
            }
        }.runOnQueue(.main)

        AsyncFunction("listTracks") { () -> [[String: Any]] in
            self.library.all().map { $0.asDictionary().compactMapValues { $0 } }
        }

        AsyncFunction("removeTrack") { (id: String) in
            self.library.remove(id: id)
        }

        // The runner's own tempo for a song (typed or tapped). Pass null to
        // go back to automatic analysis.
        AsyncFunction("setManualBpm") { (id: String, bpm: Double?) -> [String: Any]? in
            self.library.setManualBpm(id: id, bpm: bpm)?.asDictionary().compactMapValues { $0 }
        }

        AsyncFunction("analysePending") {
            self.library.analysePending()
        }

        AsyncFunction("storageBytes") { () -> Int in
            self.library.storageBytes()
        }

        // MARK: Playback

        // Plays these tracks in order. `baseRate` is the tempo-matching speed
        // (target cadence ÷ the song's tempo), limited to 0.85…1.15.
        AsyncFunction("play") { (ids: [String], baseRate: Double?, effectiveBpms: [Double]?, targetCadence: Double?) in
            self.player.queue.async {
                self.player.play(ids: ids, baseRate: baseRate, effectiveBpms: effectiveBpms, targetCadence: targetCadence)
            }
        }
        AsyncFunction("setTargetCadence") { (cadence: Double?) in
            self.player.queue.async { self.player.setTargetCadence(cadence) }
        }
        AsyncFunction("pause") { self.player.queue.async { self.player.pause() } }
        AsyncFunction("resume") { self.player.queue.async { self.player.resume() } }
        AsyncFunction("skipToNext") { self.player.queue.async { self.player.skipToNext() } }
        AsyncFunction("stop") { self.player.queue.async { self.player.stop() } }
        AsyncFunction("setBaseRate") { (rate: Double) in
            self.player.queue.async { self.player.setBaseRate(rate) }
        }
        // 0…1. Lower the music under a spoken cue, then put it back.
        AsyncFunction("setVolume") { (volume: Double) in
            self.player.queue.async { self.player.setVolume(Float(volume)) }
        }
        AsyncFunction("setFootfallSync") { (enabled: Bool) in
            self.player.queue.async { self.player.setFootfallSync(enabled) }
        }
        AsyncFunction("getPlayback") { () -> [String: Any] in
            self.player.queue.sync { Self.describe(self.player.status()) }
        }

        // Raw accelerometer readings in one-second batches, for the
        // phone-on-leg pedal estimate (2.0 cycling). The estimate itself
        // is worked out in TypeScript (src/activity/pedalEstimate.ts), where
        // it is tested. Nothing is stored and nothing leaves the phone.
        AsyncFunction("startMotionSamples") { () -> Bool in
            self.motionSampler.start { [weak self] batch in
                self?.sendEvent("onMotionSamples", batch)
            }
        }
        AsyncFunction("stopMotionSamples") {
            self.motionSampler.stop()
        }
        OnDestroy {
            self.motionSampler.stop()
        }
    }

    private static func describe(_ status: LocalPlayer.Status) -> [String: Any] {
        var body: [String: Any] = [
            "isPlaying": status.isPlaying,
            "queueIndex": status.queueIndex,
            "queueLength": status.queueLength,
            "rate": status.rate,
            "baseRate": status.baseRate,
            "positionSec": status.positionSec,
        ]
        if let id = status.trackId { body["trackId"] = id }
        if let period = status.beatPeriodMs { body["beatPeriodMs"] = period }
        if let next = status.nextBeatAtHostMs { body["nextBeatAtHostMs"] = next }
        if let index = status.nextBeatIndex { body["nextBeatIndex"] = index }
        return body
    }

    private func presentPicker(types: [UTType], multiple: Bool, completion: @escaping ([URL]) -> Void) {
        guard let presenter = appContext?.utilities?.currentViewController() else { return completion([]) }
        // asCopy: the system hands us our own temporary copy, so the original
        // (in iCloud, another app, a USB stick) is never touched.
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.allowsMultipleSelection = multiple
        let delegate = PickerDelegate { [weak self] urls in
            self?.pickerDelegate = nil
            completion(urls)
        }
        pickerDelegate = delegate // the picker doesn't keep its delegate alive
        picker.delegate = delegate
        presenter.present(picker, animated: true)
    }
}

/// UIDocumentPickerDelegate on a plain NSObject (Expo's Module base class
/// can't adopt Obj-C protocols — same pattern as the other modules).
private final class PickerDelegate: NSObject, UIDocumentPickerDelegate {
    private let done: ([URL]) -> Void
    init(done: @escaping ([URL]) -> Void) { self.done = done }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        done(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        done([])
    }
}

/// Streams the phone's accelerometer at 25 Hz in one-second batches.
/// Used only while a ride with "estimate with this iPhone" is running.
final class MotionSampler {
    private let motion = CMMotionManager()
    private let queue: OperationQueue = {
        let q = OperationQueue()
        q.maxConcurrentOperationCount = 1
        return q
    }()
    private var t: [Double] = []
    private var x: [Double] = []
    private var y: [Double] = []
    private var z: [Double] = []
    private var running = false

    /// False when this device has no accelerometer (the simulator).
    func start(_ send: @escaping ([String: Any]) -> Void) -> Bool {
        guard motion.isAccelerometerAvailable else { return false }
        guard !running else { return true }
        running = true
        motion.accelerometerUpdateInterval = 1.0 / 25.0
        motion.startAccelerometerUpdates(to: queue) { [weak self] data, _ in
            guard let self, let data else { return }
            self.t.append(data.timestamp)
            self.x.append(data.acceleration.x)
            self.y.append(data.acceleration.y)
            self.z.append(data.acceleration.z)
            if self.t.count >= 25 {
                send(["t": self.t, "x": self.x, "y": self.y, "z": self.z])
                self.t.removeAll(keepingCapacity: true)
                self.x.removeAll(keepingCapacity: true)
                self.y.removeAll(keepingCapacity: true)
                self.z.removeAll(keepingCapacity: true)
            }
        }
        return true
    }

    func stop() {
        guard running else { return }
        running = false
        motion.stopAccelerometerUpdates()
        queue.addOperation { [weak self] in
            self?.t.removeAll()
            self?.x.removeAll()
            self?.y.removeAll()
            self?.z.removeAll()
        }
    }
}
