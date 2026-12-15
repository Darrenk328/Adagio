// Strength tempo: a slow, steady count for each repetition.
//
// "3-1-1" means: lower for 3 seconds, pause for 1, lift for 1. Adagio
// keeps the count (a tap and a spoken word at each change), counts the
// repetitions and the sets, and times the rest between sets. It does not
// teach or judge how the movement is done: that is for a professional.
//
// Everything here is worked out from the seconds elapsed, so the screen,
// the voice and the taps can never disagree, and Jest can test it.

import { STRENGTH } from '../safety/gentleDefaults';

export type Tempo = { lowerSec: number; pauseSec: number; liftSec: number };

export type TempoPlan = {
  tempo: Tempo;
  sets: number;
  reps: number;
  restSec: number;
  /** A count-in before the first repetition of each set. */
  readySec: number;
};

export const READY_SEC = 5;

export type TempoPhase = 'ready' | 'lower' | 'pause' | 'lift' | 'rest' | 'done';

export type TempoPosition = {
  phase: TempoPhase;
  /** 1-based. */
  set: number;
  /** 1-based; the repetition in progress (0 while getting ready or resting). */
  rep: number;
  /** Repetitions finished in this set. */
  repsDone: number;
  /** Whole seconds into this phase, starting at 1: what a person would count aloud. */
  count: number;
  /** Seconds this phase lasts. */
  phaseSec: number;
  /** Seconds left in this phase. */
  remainingSec: number;
};

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number.isFinite(v) ? v : min)));

/** A plan inside the safe limits, whatever was typed or saved. */
export function makeTempoPlan(input: { tempo: Tempo; sets: number; reps: number; restSec: number }): TempoPlan {
  const p = STRENGTH.phaseLimitsSec;
  let tempo = {
    lowerSec: clamp(input.tempo.lowerSec, p.min, p.max),
    pauseSec: clamp(input.tempo.pauseSec, p.min, p.max),
    liftSec: clamp(input.tempo.liftSec, p.min, p.max),
  };
  // A repetition has to take some time: lowering and lifting are at least 1 second each.
  tempo = { ...tempo, lowerSec: Math.max(1, tempo.lowerSec), liftSec: Math.max(1, tempo.liftSec) };
  return {
    tempo,
    sets: clamp(input.sets, STRENGTH.sets.min, STRENGTH.sets.max),
    reps: clamp(input.reps, STRENGTH.reps.min, STRENGTH.reps.max),
    restSec: clamp(input.restSec, STRENGTH.restSec.min, STRENGTH.restSec.max),
    readySec: READY_SEC,
  };
}

export function repSeconds(tempo: Tempo): number {
  return tempo.lowerSec + tempo.pauseSec + tempo.liftSec;
}

/** One set: the count-in and its repetitions. */
export function setSeconds(plan: TempoPlan): number {
  return plan.readySec + plan.reps * repSeconds(plan.tempo);
}

/** The whole session, rests included (no rest after the last set). */
export function totalSeconds(plan: TempoPlan): number {
  return plan.sets * setSeconds(plan) + (plan.sets - 1) * plan.restSec;
}

/** "3-1-1" */
export function tempoLabel(tempo: Tempo): string {
  return `${tempo.lowerSec}-${tempo.pauseSec}-${tempo.liftSec}`;
}

/** "Lower for 3 seconds, pause for 1, lift for 1." */
export function tempoWords(tempo: Tempo): string {
  const s = (n: number) => `${n} second${n === 1 ? '' : 's'}`;
  const parts = [`Lower for ${s(tempo.lowerSec)}`];
  if (tempo.pauseSec > 0) parts.push(`pause for ${tempo.pauseSec}`);
  parts.push(`lift for ${tempo.liftSec}`);
  return `${parts.join(', ')}.`;
}

/** Where the session is, `elapsedSec` seconds after it started. */
export function tempoPosition(plan: TempoPlan, elapsedSec: number): TempoPosition {
  const total = totalSeconds(plan);
  let t = Math.max(0, elapsedSec);
  if (t >= total) return { phase: 'done', set: plan.sets, rep: plan.reps, repsDone: plan.reps, count: 0, phaseSec: 0, remainingSec: 0 };

  const block = setSeconds(plan) + plan.restSec;
  const set = Math.min(plan.sets, Math.floor(t / block) + 1);
  t -= (set - 1) * block;

  const within = (phase: TempoPhase, into: number, phaseSec: number, rep: number, repsDone: number): TempoPosition => ({
    phase,
    set,
    rep,
    repsDone,
    count: Math.min(phaseSec, Math.floor(into) + 1),
    phaseSec,
    remainingSec: Math.max(0, phaseSec - into),
  });

  if (t < plan.readySec) return within('ready', t, plan.readySec, 0, 0);
  t -= plan.readySec;

  const rep = repSeconds(plan.tempo);
  const working = plan.reps * rep;
  if (t >= working) return within('rest', t - working, plan.restSec, 0, plan.reps);

  const index = Math.floor(t / rep);
  let into = t - index * rep;
  const { lowerSec, pauseSec, liftSec } = plan.tempo;
  if (into < lowerSec) return within('lower', into, lowerSec, index + 1, index);
  into -= lowerSec;
  if (into < pauseSec) return within('pause', into, pauseSec, index + 1, index);
  into -= pauseSec;
  return within('lift', into, liftSec, index + 1, index);
}

export const PHASE_WORD: Record<TempoPhase, string> = {
  ready: 'Get ready',
  lower: 'Lower',
  pause: 'Pause',
  lift: 'Lift',
  rest: 'Rest',
  done: 'Done',
};

export type TempoCue = {
  /** Said aloud, slowly. null = a tap only. */
  say: string | null;
  /** A tap: 'strong' at the start of a phase, 'light' on the seconds in between. */
  tap: 'strong' | 'light' | null;
};

/**
 * What to say and tap when the clock moves from `previous` to `current`
 * (one call per second). Phase changes are spoken as one word; the seconds
 * in between are light taps, so the person can keep the count by feel.
 */
export function tempoCue(plan: TempoPlan, previous: TempoPosition | null, current: TempoPosition): TempoCue {
  if (current.phase === 'done') return previous?.phase === 'done' ? { say: null, tap: null } : { say: 'All done. Well done.', tap: 'strong' };
  const changed = !previous || previous.phase !== current.phase || previous.rep !== current.rep || previous.set !== current.set;
  if (!changed) {
    // The last three seconds of a rest are counted in, so the next set does not come as a surprise.
    if (current.phase === 'rest' && current.remainingSec <= 3 && current.remainingSec > 0) return { say: String(Math.ceil(current.remainingSec)), tap: 'light' };
    return { say: null, tap: current.phase === 'rest' || current.phase === 'ready' ? null : 'light' };
  }
  switch (current.phase) {
    case 'ready':
      return { say: current.set === 1 ? 'Get ready.' : `Set ${current.set}. Get ready.`, tap: 'strong' };
    case 'lower':
      // Say which repetition it is, so nobody has to count.
      return { say: `${current.rep}. Lower.`, tap: 'strong' };
    case 'pause':
      return { say: 'Pause.', tap: 'strong' };
    case 'lift':
      return { say: 'Lift.', tap: 'strong' };
    case 'rest':
      return { say: `Rest. ${plan.restSec} seconds.`, tap: 'strong' };
    default:
      return { say: null, tap: null };
  }
}

/** "Set 1 of 2 · rep 3 of 8" in words VoiceOver can read. */
export function positionWords(plan: TempoPlan, p: TempoPosition): string {
  if (p.phase === 'done') return 'All sets done';
  if (p.phase === 'rest') return `Rest before set ${Math.min(plan.sets, p.set + 1)} of ${plan.sets}`;
  if (p.phase === 'ready') return `Set ${p.set} of ${plan.sets}, get ready`;
  return `Set ${p.set} of ${plan.sets}, repetition ${p.rep} of ${plan.reps}`;
}

// ---- Exercises ----

export type Exercise = {
  id: string;
  name: string;
  /** Done sitting down, or standing with a chair to hold. */
  position: 'seated' | 'standing with support' | 'standing';
};

/**
 * Names only. Adagio keeps the count; it gives no instructions on how to
 * do a movement and no advice on form (direction 6.4).
 */
export const EXERCISES: readonly Exercise[] = [
  { id: 'sit-to-stand', name: 'Sit to stand', position: 'seated' },
  { id: 'seated-leg-lift', name: 'Seated leg lift', position: 'seated' },
  { id: 'seated-march', name: 'Seated march', position: 'seated' },
  { id: 'seated-arm-raise', name: 'Seated arm raise', position: 'seated' },
  { id: 'heel-raise', name: 'Heel raise', position: 'standing with support' },
  { id: 'wall-push', name: 'Wall push', position: 'standing with support' },
  { id: 'squat', name: 'Squat', position: 'standing' },
  { id: 'my-own', name: 'My own exercise', position: 'standing' },
];

export function exercise(id: string | null | undefined): Exercise {
  return EXERCISES.find((e) => e.id === id) ?? EXERCISES[0];
}

export const STRENGTH_NOTE =
  'Adagio keeps a steady count. It does not teach the movement or check how you do it. If you are unsure how to do an exercise, ask a qualified professional to show you.';
