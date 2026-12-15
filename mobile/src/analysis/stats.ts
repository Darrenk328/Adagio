// Small number helpers shared by the run analysis and the trends code.
// Pure maths, no app types, so each one is easy to test on its own.

/** Plain average. Empty list gives null (never NaN). */
export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** The middle value. Empty list gives null. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Average where each value counts in proportion to its weight (here: seconds). */
export function weightedMean(values: readonly number[], weights: readonly number[]): number | null {
  let sum = 0;
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const w = weights[i] ?? 0;
    if (w <= 0) continue;
    sum += values[i] * w;
    total += w;
  }
  return total > 0 ? sum / total : null;
}

/**
 * The value below which the fraction `q` (0..1) of the total weight lies.
 * q = 0.5 is the weighted median. We weight by seconds so a reading that
 * stood for 5 seconds counts five times as much as one that stood for 1.
 */
export function weightedQuantile(values: readonly number[], weights: readonly number[], q: number): number | null {
  const pairs: { v: number; w: number }[] = [];
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    const w = weights[i] ?? 0;
    if (w <= 0) continue;
    pairs.push({ v: values[i], w });
    total += w;
  }
  if (pairs.length === 0) return null;
  pairs.sort((a, b) => a.v - b.v);
  const goal = Math.max(0, Math.min(1, q)) * total;
  let running = 0;
  for (const p of pairs) {
    running += p.w;
    // Tiny epsilon so 0.1 + 0.2 style rounding doesn't push us one value on.
    if (running >= goal - 1e-9) return p.v;
  }
  return pairs[pairs.length - 1].v;
}

export type TheilSen = {
  /** Change in y per 1 unit of x. */
  slope: number;
  /** A 95% range for the slope (Sen's method). */
  slopeLow: number;
  slopeHigh: number;
  /** How many points went in. */
  n: number;
};

/**
 * Theil–Sen line fit: the slope is the MEDIAN of the slopes between every
 * pair of points.
 *
 * Why not an ordinary least-squares line: one stoplight or one sprint would
 * drag a least-squares line a long way. The median of pair slopes ignores up
 * to about 29% wild points, which is what we want for cadence.
 *
 * The 95% range comes from Sen (1968): sort the pair slopes and step out
 * from the middle by an amount based on how many points there are. A narrow
 * range means the data agrees with itself about the slope.
 *
 * Needs at least 3 points with different x; otherwise returns null.
 */
export function theilSen(xs: readonly number[], ys: readonly number[]): TheilSen | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xs[i];
      if (dx === 0) continue;
      slopes.push((ys[j] - ys[i]) / dx);
    }
  }
  if (slopes.length < 3) return null;
  slopes.sort((a, b) => a - b);
  const N = slopes.length;
  const mid = Math.floor(N / 2);
  const slope = N % 2 === 1 ? slopes[mid] : (slopes[mid - 1] + slopes[mid]) / 2;
  const c = 1.96 * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18);
  const lowIdx = Math.max(0, Math.min(N - 1, Math.floor((N - c) / 2) - 1));
  const highIdx = Math.max(0, Math.min(N - 1, Math.ceil((N + c) / 2)));
  return { slope, slopeLow: slopes[lowIdx], slopeHigh: slopes[highIdx], n };
}

/** Rounds to a number of decimal places (default 1) without "-0". */
export function round(value: number, places = 1): number {
  const f = Math.pow(10, places);
  const r = Math.round(value * f) / f;
  return r === 0 ? 0 : r;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
