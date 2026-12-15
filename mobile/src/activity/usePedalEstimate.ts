import { useEffect, useRef, useState } from 'react';
import * as LocalMusic from '../../modules/local-music';
import { appendSamples, estimateRpm, type MotionSample } from './pedalEstimate';

export type PedalEstimate = {
  /** Turns a minute, or null while the leg is still or the pattern is unclear. */
  value: number | null;
  /** Goes up by one with every new estimate (even an unchanged one). */
  readings: number;
  /** The phone's motion sensor is running. */
  live: boolean;
  /** False when this phone or build can't do it (the simulator). */
  available: boolean;
};

/**
 * Pedal speed estimated from the phone's own motion sensor, for a rider
 * with the phone on their leg and no pedal sensor. One estimate a second
 * while `enabled`. Always labelled "estimate" where it is shown.
 */
export function usePedalEstimate(enabled: boolean): PedalEstimate {
  const [state, setState] = useState<PedalEstimate>({ value: null, readings: 0, live: false, available: true });
  const buffer = useRef<MotionSample[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    buffer.current = [];
    const sub = LocalMusic.addMotionSamplesListener((batch) => {
      if (stopped) return;
      buffer.current = appendSamples(buffer.current, batch);
      const value = estimateRpm(buffer.current);
      setState((s) => ({ value, readings: s.readings + 1, live: true, available: true }));
    });
    LocalMusic.startMotionSamples()
      .then((ok) => !stopped && setState((s) => ({ ...s, live: ok, available: ok })))
      .catch(() => !stopped && setState((s) => ({ ...s, live: false, available: false })));
    return () => {
      stopped = true;
      sub.remove();
      void LocalMusic.stopMotionSamples().catch(() => {});
      setState((s) => ({ ...s, value: null, live: false }));
    };
  }, [enabled]);

  return state;
}
