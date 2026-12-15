// Hand-built sample sets for the analysis tests. Each helper makes readings
// where the right answer can be worked out on paper.

import type { AnalysisSample, RunAnalysisInput } from '../runAnalysis';

/** One reading every `step` seconds from `from` up to (not including) `to`. */
export function steady(from: number, to: number, cadence: number | ((t: number) => number), step = 1): AnalysisSample[] {
  const out: AnalysisSample[] = [];
  for (let t = from; t < to; t += step) out.push({ t, cadence: typeof cadence === 'function' ? cadence(t) : cadence });
  return out;
}

/** A small repeatable random-number maker (same seed, same numbers, on every machine). */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function runInput(samples: AnalysisSample[], durationSec: number, extra: Partial<RunAnalysisInput> = {}): RunAnalysisInput {
  return { samples, durationSec, tolerance: 5, targetCadence: 170, minActiveCadence: 60, ...extra };
}
