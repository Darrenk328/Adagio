import { useCallback, useEffect, useRef, useState } from 'react';
import * as LocalMusic from '../../modules/local-music';
import type { FootfallStatus, LocalPlayback } from '../../modules/local-music';
import * as PulseFeedback from '../../modules/pulse-feedback';
import type { LocalMatch } from './matching';
import { usePulseSettings } from '../pulse/PulseSettingsContext';

/** One song in a local-music run: what to play and at what speed. */
export type LocalQueueItem = {
  id: string;
  title: string;
  artist: string;
  /** The song's own tempo (as analysed), in BPM. */
  bpm: number;
  /** Its tempo as matched to cadence: bpm, or half or double it. */
  effectiveBpm: number;
};

export function toQueueItem(match: LocalMatch): LocalQueueItem {
  return {
    id: match.track.id,
    title: match.track.title,
    artist: match.track.artist,
    bpm: match.track.bpm ?? match.effectiveBpm,
    effectiveBpm: match.effectiveBpm,
  };
}

type Params = {
  /** Songs to play, in order. Undefined = this run has no local music. */
  queue: LocalQueueItem[] | undefined;
  /** The cadence the music should hit right now (changes with interval segments). */
  targetCadence: number | undefined;
  /** The run is going (not paused, not ending). */
  running: boolean;
  /** Experimental footfall sync is switched on. */
  footfallSync: boolean;
};

/**
 * Plays a local-music queue for a run and keeps everything in step:
 * - each song plays at exactly `targetCadence` (speed = target ÷ its tempo);
 * - pause / resume follow the run;
 * - the phone's beat clock (haptics, metronome sound) is put on the song's
 *   real beats, and kept there through every speed change;
 * - footfall sync is turned on or off.
 */
export function useLocalPlayback({ queue, targetCadence, running, footfallSync }: Params) {
  const active = !!queue && queue.length > 0;
  const [playback, setPlayback] = useState<LocalPlayback | null>(null);
  const [footfall, setFootfall] = useState<FootfallStatus | null>(null);
  const [finished, setFinished] = useState(false);
  const startedRef = useRef(false);
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const targetRef = useRef(targetCadence);
  targetRef.current = targetCadence;
  const { pulse } = usePulseSettings();
  const everyStepRef = useRef(pulse.metronomeEveryStep);
  everyStepRef.current = pulse.metronomeEveryStep;

  const current = active && playback?.trackId ? (queue!.find((t) => t.id === playback.trackId) ?? null) : null;

  // The speed that puts this song's beat exactly on the target.
  const rateFor = (item: LocalQueueItem | null | undefined, target: number | undefined) =>
    item && target ? target / item.effectiveBpm : 1;

  // Listen to the player.
  useEffect(() => {
    if (!active) return;
    const subs = [
      LocalMusic.addPlaybackListener((p) => {
        setPlayback(p);
        // Haptics and the metronome sound follow the song's real beats.
        // The grid is at the matched tempo (one beat a step); "every other
        // step" in Settings takes every second one.
        if (p.isPlaying && p.beatPeriodMs && p.nextBeatAtHostMs) {
          const everyStep = everyStepRef.current;
          // Always the song's even-numbered beats, so the tap stays on the
          // same foot however often the player reports in.
          const odd = ((p.nextBeatIndex ?? 0) % 2 + 2) % 2 === 1;
          const beatAtMs = !everyStep && odd ? p.nextBeatAtHostMs + p.beatPeriodMs : p.nextBeatAtHostMs;
          PulseFeedback.syncBeatClock(everyStep ? p.beatPeriodMs : p.beatPeriodMs * 2, beatAtMs).catch(() => {});
        }
      }),
      LocalMusic.addFootfallListener(setFootfall),
      LocalMusic.addQueueFinishedListener(() => setFinished(true)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [active]);

  // Start once, then follow pause / resume.
  useEffect(() => {
    if (!active) return;
    if (running && !startedRef.current) {
      startedRef.current = true;
      const first = queueRef.current![0];
      const target = targetRef.current;
      LocalMusic.play(
        queueRef.current!.map((t) => t.id),
        rateFor(first, target),
        target ? { effectiveBpms: queueRef.current!.map((t) => t.effectiveBpm), targetCadence: target } : undefined,
      ).catch(() => {});
    } else if (startedRef.current) {
      (running ? LocalMusic.resume() : LocalMusic.pause()).catch(() => {});
    }
  }, [active, running]);

  // A new song or a new target (interval segment): set that song's exact speed.
  const currentId = current?.id;
  useEffect(() => {
    if (!active || !current || !targetCadence) return;
    LocalMusic.setTargetCadence(targetCadence).catch(() => {});
    LocalMusic.setBaseRate(rateFor(current, targetCadence)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, currentId, targetCadence]);

  useEffect(() => {
    if (!active) return;
    LocalMusic.setFootfallSync(footfallSync).catch(() => {});
    if (!footfallSync) setFootfall(null);
    return () => {
      LocalMusic.setFootfallSync(false).catch(() => {});
    };
  }, [active, footfallSync]);

  // Leaving the run stops the music.
  useEffect(() => {
    if (!active) return;
    return () => {
      LocalMusic.stop().catch(() => {});
    };
  }, [active]);

  const skip = useCallback(() => {
    LocalMusic.skipToNext().catch(() => {});
  }, []);

  return {
    active,
    current,
    /** 1-based position in the queue, for "Song 2 of 9". */
    position: playback ? playback.queueIndex + 1 : 1,
    total: queue?.length ?? 0,
    isPlaying: playback?.isPlaying ?? false,
    /** Current speed, e.g. 1.03 = 3% faster than the original. */
    rate: playback?.rate ?? 1,
    /** The beat tempo being heard right now (the song's tempo × speed), in BPM. */
    heardBpm: playback?.beatPeriodMs ? 60_000 / playback.beatPeriodMs : null,
    footfall,
    /** The last song ended. */
    finished,
    skip,
  };
}
