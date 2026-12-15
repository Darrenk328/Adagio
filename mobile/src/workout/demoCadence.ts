import { useEffect, useState } from 'react';

/** Development only (EXPO_PUBLIC_DEMO_RUN=1): pretend a watch is sending a rhythm, for simulator screenshots. Never active in a release build. */
export const DEMO_RHYTHM = __DEV__ && process.env.EXPO_PUBLIC_DEMO_RUN === '1';

/** A made-up rhythm that wanders around the target. Null unless the demo is on. */
export function useDemoRhythm(target: number | undefined, fallback = 100): number | null {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!DEMO_RHYTHM) return;
    const timer = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!DEMO_RHYTHM) return null;
  const offset = process.env.EXPO_PUBLIC_DEMO_OFFSET != null ? Number(process.env.EXPO_PUBLIC_DEMO_OFFSET) : Math.round(5 * Math.sin(tick / 5));
  return (target ?? fallback) + offset;
}
