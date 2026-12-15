// Pedal speed from a phone on the rider's leg (2.0 cycling, for people
// with no pedal sensor).
//
// With the phone in a snug thigh pocket or a leg strap, the thigh swings
// once per pedal turn, so the accelerometer sees a pattern that repeats
// once per turn. This finds how often the pattern repeats.
//
// It is an ESTIMATE and is labelled that way wherever it is shown: a loose
// pocket, a bumpy road or a phone on the handlebars will throw it off. It
// has been tested with made-up signals only (see the tests) and needs a
// real bike check before release.
//
// Pure: readings in, a number out.

export type MotionSample = { t: number; x: number; y: number; z: number };

export const PEDAL_ESTIMATE = {
  /** The slowest and fastest pedalling it will report, turns a minute. */
  minRpm: 30,
  maxRpm: 130,
  /** How much history it looks at, seconds. */
  windowSec: 8,
  /** It needs at least this much before it says anything. */
  minWindowSec: 5,
  /** Below this much movement (in g) the leg is still: no estimate. */
  minMovementG: 0.03,
  /** How clearly the pattern must repeat (0 to 1). */
  minRepeat: 0.45,
} as const;

/**
 * The pedal speed in turns a minute, or null when the leg is still, the
 * pattern is not clear enough to trust, or there is not enough data yet.
 */
export function estimateRpm(samples: MotionSample[]): number | null {
  if (samples.length < 20) return null;
  const last = samples[samples.length - 1].t;
  const window = samples.filter((s) => s.t > last - PEDAL_ESTIMATE.windowSec);
  const n = window.length;
  const span = window[n - 1].t - window[0].t;
  if (n < 20 || span < PEDAL_ESTIMATE.minWindowSec) return null;
  const rate = (n - 1) / span; // readings a second

  // Take gravity (the average) out of each axis, so only the movement is left.
  const axes = (['x', 'y', 'z'] as const).map((k) => {
    const mean = window.reduce((sum, s) => sum + s[k], 0) / n;
    return window.map((s) => s[k] - mean);
  });
  const energy = axes.reduce((sum, a) => sum + a.reduce((e, v) => e + v * v, 0), 0);
  if (!Number.isFinite(energy) || Math.sqrt(energy / n) < PEDAL_ESTIMATE.minMovementG) return null;

  // How well the movement matches itself one "lag" later, for every lag a pedal turn could take.
  const minLag = Math.max(2, Math.floor((rate * 60) / PEDAL_ESTIMATE.maxRpm));
  const maxLag = Math.min(n - 2, Math.ceil((rate * 60) / PEDAL_ESTIMATE.minRpm));
  if (maxLag <= minLag) return null;
  const match = (lag: number): number => {
    let sum = 0;
    for (const a of axes) for (let i = 0; i + lag < n; i += 1) sum += a[i] * a[i + lag];
    // Scaled so a perfect repeat is 1 whatever the lag.
    return (sum / energy) * (n / (n - lag));
  };
  const scores: number[] = [];
  for (let lag = minLag - 1; lag <= maxLag + 1; lag += 1) scores.push(match(lag));
  const at = (lag: number) => scores[lag - (minLag - 1)];

  let best = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) best = Math.max(best, at(lag));
  if (best < PEDAL_ESTIMATE.minRepeat) return null;

  // A repeating pattern also matches itself two and three turns later. Take
  // the shortest lag that is a real peak and nearly as good as the best one.
  let chosen = -1;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    if (at(lag) >= 0.9 * best && at(lag) >= at(lag - 1) && at(lag) >= at(lag + 1)) {
      chosen = lag;
      break;
    }
  }
  if (chosen < 0) return null;

  // The true peak is usually between two readings: fit a curve through the three points around it.
  const a = at(chosen - 1);
  const b = at(chosen);
  const c = at(chosen + 1);
  const bend = a - 2 * b + c;
  const shift = bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / bend)) : 0;
  const rpm = (60 * rate) / (chosen + shift);
  if (rpm < PEDAL_ESTIMATE.minRpm || rpm > PEDAL_ESTIMATE.maxRpm) return null;
  return Math.round(rpm);
}

/** Keeps the last few seconds of readings. Returns a new, trimmed list. */
export function appendSamples(buffer: MotionSample[], batch: { t: number[]; x: number[]; y: number[]; z: number[] }): MotionSample[] {
  const next = buffer.slice();
  const count = Math.min(batch.t.length, batch.x.length, batch.y.length, batch.z.length);
  for (let i = 0; i < count; i += 1) {
    const s = { t: batch.t[i], x: batch.x[i], y: batch.y[i], z: batch.z[i] };
    if (Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z)) next.push(s);
  }
  if (next.length === 0) return next;
  const from = next[next.length - 1].t - (PEDAL_ESTIMATE.windowSec + 1);
  const start = next.findIndex((s) => s.t >= from);
  return start > 0 ? next.slice(start) : next;
}
