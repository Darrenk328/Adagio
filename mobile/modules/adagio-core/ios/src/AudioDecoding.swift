#if canImport(AVFoundation)
import AVFoundation
import Foundation

/// Reads an audio file from disk into plain mono samples for `BeatDetector`.
///
/// Only for files the app is allowed to read (the runner's own files, or
/// DRM-free library tracks that have an asset URL). It cannot and must not be
/// used on streamed music.
public enum AudioDecoding {
    public struct Decoded {
        public var samples: [Float]
        /// The real rate of `samples`. Normally the rate you asked for.
        public var sampleRate: Double
        /// Where in the file `samples` starts, in seconds. Add this to
        /// `BeatAnalysis` times to get times in the whole song.
        public var startTime: Double
    }

    public enum DecodeError: Error {
        case cannotAllocateBuffer
    }

    /// - Parameters:
    ///   - url: a local audio file (mp3, m4a, wav, ...).
    ///   - targetRate: the rate to shrink to. 11025 Hz is plenty for beats.
    ///   - start: seconds into the file to begin at.
    ///   - duration: seconds to read, or nil for "to the end".
    ///
    /// Shrinking is done by averaging neighbouring samples. That is crude
    /// (an audio engineer would wince) but beat detection only cares about
    /// when sounds start, and it keeps this file tiny.
    public static func monoSamples(url: URL, targetRate: Double = 11025,
                                   start: Double = 0, duration: Double? = nil) throws -> Decoded {
        let file = try AVAudioFile(forReading: url) // processingFormat is Float32, not interleaved
        let format = file.processingFormat
        let fileRate = format.sampleRate
        let channels = Int(format.channelCount)
        let startFrame = min(file.length, max(0, AVAudioFramePosition(start * fileRate)))
        var remaining = file.length - startFrame
        if let duration = duration { remaining = min(remaining, AVAudioFramePosition(duration * fileRate)) }
        file.framePosition = startFrame

        // Never "shrink" to a higher rate than the file has.
        let outRate = min(targetRate, fileRate)
        let ratio = fileRate / outRate // input samples per output sample; need not be whole
        var out: [Float] = []
        out.reserveCapacity(Int(Double(remaining) / ratio) + 1)

        let chunk: AVAudioFrameCount = 32768
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: chunk) else {
            throw DecodeError.cannotAllocateBuffer
        }
        var sum: Float = 0      // running total for the output sample being built
        var count = 0           // how many input samples are in `sum`
        var inputIndex = 0.0    // input samples consumed so far
        var nextEdge = ratio    // input position where the current output sample ends
        while remaining > 0 {
            try file.read(into: buffer, frameCount: AVAudioFrameCount(min(AVAudioFramePosition(chunk), remaining)))
            let got = Int(buffer.frameLength)
            guard got > 0, let data = buffer.floatChannelData else { break }
            remaining -= AVAudioFramePosition(got)
            for i in 0..<got {
                var mono: Float = 0
                for c in 0..<channels { mono += data[c][i] }
                sum += mono / Float(channels)
                count += 1
                inputIndex += 1
                if inputIndex >= nextEdge {
                    out.append(sum / Float(count))
                    sum = 0
                    count = 0
                    nextEdge += ratio
                }
            }
        }
        return Decoded(samples: out, sampleRate: outRate, startTime: Double(startFrame) / fileRate)
    }
}
#endif
