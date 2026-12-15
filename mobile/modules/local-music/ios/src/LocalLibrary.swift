import AdagioCore
import AVFoundation
import Foundation

/// One imported song.
struct LocalTrack: Codable {
    var id: String
    var title: String
    var artist: String
    var durationSec: Double
    /// File name inside the library folder.
    var fileName: String
    var addedAt: Double

    // Filled in by analysis (or by hand):
    /// Beats per minute, or nil until analysed.
    var bpm: Double?
    /// Seconds from the start of the file to the first beat.
    var firstBeatSec: Double?
    /// 0–1: how sure the detector is.
    var confidence: Double?
    /// Other tempos it could be (half, double).
    var alternatives: [Double]?
    /// Which version of the detector produced this (re-analyse when it changes).
    var analysisVersion: Int?
    /// The runner typed or tapped the tempo themselves; analysis must not overwrite it.
    var bpmIsManual: Bool?

    func asDictionary() -> [String: Any?] {
        [
            "id": id, "title": title, "artist": artist, "durationSec": durationSec,
            "bpm": bpm, "firstBeatSec": firstBeatSec, "confidence": confidence,
            "alternatives": alternatives ?? [], "bpmIsManual": bpmIsManual ?? false,
            "analysed": analysisVersion == LocalLibrary.analysisVersion || bpmIsManual == true,
        ]
    }
}

/// The songs the runner imported: files copied into the app's own storage,
/// plus one small JSON index. Nothing leaves the phone.
///
/// Files live in Application Support/LocalMusic and are excluded from
/// iCloud backup (they can be large, and the runner still has the originals).
final class LocalLibrary {
    /// Bump when BeatDetector changes in a way that changes results.
    static let analysisVersion = 1

    private let queue = DispatchQueue(label: "adagio.localmusic.library")
    private let analysisQueue = DispatchQueue(label: "adagio.localmusic.analysis", qos: .utility)
    private var tracks: [LocalTrack] = []
    private var loaded = false

    /// Called (on any queue) whenever a track changes, e.g. analysis finished.
    var onTrackUpdated: ((LocalTrack) -> Void)?

    private lazy var folder: URL = {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        var url = base.appendingPathComponent("LocalMusic", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? url.setResourceValues(values)
        return url
    }()

    private var indexURL: URL { folder.appendingPathComponent("library.json") }

    func fileURL(for track: LocalTrack) -> URL { folder.appendingPathComponent(track.fileName) }

    // MARK: Reading

    func all() -> [LocalTrack] {
        queue.sync {
            loadIfNeeded()
            return tracks
        }
    }

    func track(id: String) -> LocalTrack? { all().first { $0.id == id } }

    /// Bytes used by the imported files.
    func storageBytes() -> Int {
        all().reduce(0) { total, track in
            let size = (try? fileURL(for: track).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return total + size
        }
    }

    // MARK: Changing

    /// Copies picked files into the library. Returns the new tracks (files
    /// that can't be read as audio are skipped).
    func importFiles(_ urls: [URL]) -> [LocalTrack] {
        var added: [LocalTrack] = []
        for source in urls {
            let scoped = source.startAccessingSecurityScopedResource()
            defer { if scoped { source.stopAccessingSecurityScopedResource() } }
            let id = UUID().uuidString
            let ext = source.pathExtension.isEmpty ? "m4a" : source.pathExtension
            let fileName = "\(id).\(ext)"
            let destination = folder.appendingPathComponent(fileName)
            do {
                try FileManager.default.copyItem(at: source, to: destination)
                // Must open as audio, or it isn't a song we can play.
                let file = try AVAudioFile(forReading: destination)
                let duration = Double(file.length) / file.processingFormat.sampleRate
                let (title, artist) = Self.readTags(destination, fallback: source.deletingPathExtension().lastPathComponent)
                added.append(LocalTrack(
                    id: id, title: title, artist: artist, durationSec: duration,
                    fileName: fileName, addedAt: Date().timeIntervalSince1970
                ))
            } catch {
                try? FileManager.default.removeItem(at: destination)
                NSLog("[LocalMusic] skipped a file that isn't readable audio: %@", error.localizedDescription)
            }
        }
        if !added.isEmpty {
            queue.sync {
                loadIfNeeded()
                tracks.append(contentsOf: added)
                save()
            }
        }
        return added
    }

    func remove(id: String) {
        queue.sync {
            loadIfNeeded()
            guard let index = tracks.firstIndex(where: { $0.id == id }) else { return }
            try? FileManager.default.removeItem(at: fileURL(for: tracks[index]))
            tracks.remove(at: index)
            save()
        }
    }

    /// The runner set the tempo themselves (typed it, or tap tempo).
    func setManualBpm(id: String, bpm: Double?) -> LocalTrack? {
        let updated: LocalTrack? = queue.sync {
            loadIfNeeded()
            guard let index = tracks.firstIndex(where: { $0.id == id }) else { return nil }
            if let bpm, bpm > 0 {
                tracks[index].bpm = bpm
                tracks[index].bpmIsManual = true
                tracks[index].alternatives = [bpm / 2, bpm * 2]
            } else {
                // Cleared: go back to automatic analysis.
                tracks[index].bpmIsManual = false
                tracks[index].analysisVersion = nil
            }
            save()
            return tracks[index]
        }
        if let updated, updated.bpmIsManual != true { analyse(ids: [updated.id]) }
        return updated
    }

    // MARK: Analysis

    /// Finds tempo and beats for tracks that don't have them yet, one at a
    /// time on a background queue. Results are cached in the index.
    func analysePending() {
        let pending = all().filter { $0.analysisVersion != Self.analysisVersion && $0.bpmIsManual != true }
        analyse(ids: pending.map(\.id))
    }

    func analyse(ids: [String]) {
        for id in ids {
            analysisQueue.async { [weak self] in
                guard let self, let track = self.track(id: id) else { return }
                // The whole song, shrunk to 11 kHz mono: a few MB of memory
                // and tens of milliseconds of work.
                guard let decoded = try? AudioDecoding.monoSamples(url: self.fileURL(for: track)) else { return }
                let analysis = BeatDetector.analyse(samples: decoded.samples, sampleRate: decoded.sampleRate)
                let updated: LocalTrack? = self.queue.sync {
                    guard let index = self.tracks.firstIndex(where: { $0.id == id }) else { return nil }
                    if self.tracks[index].bpmIsManual != true, analysis.bpm > 0 {
                        self.tracks[index].bpm = analysis.bpm
                        self.tracks[index].alternatives = analysis.alternatives
                    }
                    self.tracks[index].firstBeatSec = decoded.startTime + analysis.firstBeat
                    self.tracks[index].confidence = analysis.confidence
                    self.tracks[index].analysisVersion = Self.analysisVersion
                    self.save()
                    return self.tracks[index]
                }
                if let updated { self.onTrackUpdated?(updated) }
            }
        }
    }

    // MARK: Private (on `queue`)

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        guard let data = try? Data(contentsOf: indexURL),
              let saved = try? JSONDecoder().decode([LocalTrack].self, from: data) else { return }
        // Drop entries whose file has gone missing.
        tracks = saved.filter { FileManager.default.fileExists(atPath: fileURL(for: $0).path) }
    }

    private func save() {
        guard let data = try? JSONEncoder().encode(tracks) else { return }
        try? data.write(to: indexURL, options: .atomic)
    }

    /// Title and artist from the file's tags; the file name when there are none.
    private static func readTags(_ url: URL, fallback: String) -> (String, String) {
        let asset = AVURLAsset(url: url)
        var title: String?
        var artist: String?
        for item in asset.commonMetadata {
            guard let key = item.commonKey, let value = item.stringValue, !value.isEmpty else { continue }
            if key == .commonKeyTitle { title = value }
            if key == .commonKeyArtist { artist = value }
        }
        if title == nil, artist == nil, let dash = fallback.range(of: " - ") {
            // "Artist - Title.mp3"
            return (String(fallback[dash.upperBound...]), String(fallback[..<dash.lowerBound]))
        }
        return (title ?? fallback, artist ?? "")
    }
}
