/**
 * The edits the workout editor can make, as pure functions: each one takes
 * the list of items and returns a new list (nothing is changed in place).
 * Keeping them here, away from the screen, means Jest can test them.
 *
 * "Items" are the top-level rows: plain steps and repeat blocks. Steps
 * inside a repeat block are found by id too, so the screen never needs to
 * know where a step lives.
 */
import {
  LIMITS,
  METERS_PER_MILE,
  isRepeatBlock,
  newId,
  type DistanceUnits,
  type RepeatBlock,
  type Sport,
  type StepKind,
  type StructuredWorkout,
  type WorkoutItem,
  type WorkoutStep,
} from './model';

type MakeId = (prefix: string) => string;

/** A sensible new step of the given kind. Easy kinds start with no target. */
export function newStep(kind: StepKind, baseCadence: number, makeId: MakeId = newId): WorkoutStep {
  const easy = kind === 'warmup' || kind === 'cooldown';
  return {
    id: makeId('step'),
    kind,
    duration: { type: 'time', seconds: easy ? 300 : kind === 'recovery' ? 120 : 60 },
    cadenceTarget: easy ? null : Math.round(baseCadence),
  };
}

/** A blank workout for "New workout". */
export function newWorkout(sport: Sport, baseCadence: number, now: number = Date.now(), makeId: MakeId = newId): StructuredWorkout {
  return {
    id: makeId('workout'),
    name: '',
    description: '',
    sport,
    steps: [newStep('warmup', baseCadence, makeId), newStep('work', baseCadence, makeId), newStep('cooldown', baseCadence, makeId)],
    createdAt: now,
    updatedAt: now,
  };
}

/** Changes one step, wherever it is (top level or inside a repeat). */
export function updateStep(items: WorkoutItem[], stepId: string, patch: Partial<WorkoutStep>): WorkoutItem[] {
  const apply = (s: WorkoutStep) => (s.id === stepId ? { ...s, ...patch } : s);
  return items.map((item) => (isRepeatBlock(item) ? { ...item, steps: item.steps.map(apply) } : apply(item)));
}

export function addStep(items: WorkoutItem[], step: WorkoutStep, intoRepeatId?: string): WorkoutItem[] {
  if (!intoRepeatId) return [...items, step];
  return items.map((item) => (isRepeatBlock(item) && item.id === intoRepeatId ? { ...item, steps: [...item.steps, step] } : item));
}

function swap<T>(list: T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * Moves a step or a whole repeat block up or down one place. A step inside
 * a repeat moves within that repeat only. Moving past either end does nothing.
 */
export function moveItem(items: WorkoutItem[], id: string, direction: -1 | 1): WorkoutItem[] {
  const top = items.findIndex((item) => item.id === id);
  if (top >= 0) return swap(items, top, direction);
  return items.map((item) => {
    if (!isRepeatBlock(item)) return item;
    const inner = item.steps.findIndex((s) => s.id === id);
    return inner >= 0 ? { ...item, steps: swap(item.steps, inner, direction) } : item;
  });
}

/** Whether the up / down buttons should be enabled for this id. */
export function canMove(items: WorkoutItem[], id: string): { up: boolean; down: boolean } {
  const top = items.findIndex((item) => item.id === id);
  if (top >= 0) return { up: top > 0, down: top < items.length - 1 };
  for (const item of items) {
    if (!isRepeatBlock(item)) continue;
    const inner = item.steps.findIndex((s) => s.id === id);
    if (inner >= 0) return { up: inner > 0, down: inner < item.steps.length - 1 };
  }
  return { up: false, down: false };
}

function cloneStep(step: WorkoutStep, makeId: MakeId): WorkoutStep {
  return { ...step, id: makeId('step'), duration: { ...step.duration } };
}

/** Puts a copy of the step or repeat block right after the original. */
export function duplicateItem(items: WorkoutItem[], id: string, makeId: MakeId = newId): WorkoutItem[] {
  const out: WorkoutItem[] = [];
  for (const item of items) {
    if (isRepeatBlock(item)) {
      const steps: WorkoutStep[] = [];
      for (const s of item.steps) {
        steps.push(s);
        if (s.id === id) steps.push(cloneStep(s, makeId));
      }
      const block: RepeatBlock = { ...item, steps };
      out.push(block);
      if (item.id === id) out.push({ ...item, id: makeId('rep'), steps: item.steps.map((s) => cloneStep(s, makeId)) });
    } else {
      out.push(item);
      if (item.id === id) out.push(cloneStep(item, makeId));
    }
  }
  return out;
}

/**
 * Deletes a step or a whole repeat block. If deleting a step leaves a
 * repeat empty, the repeat goes too (an empty repeat means nothing).
 */
export function deleteItem(items: WorkoutItem[], id: string): WorkoutItem[] {
  const out: WorkoutItem[] = [];
  for (const item of items) {
    if (item.id === id) continue;
    if (isRepeatBlock(item)) {
      const steps = item.steps.filter((s) => s.id !== id);
      if (steps.length > 0) out.push(steps.length === item.steps.length ? item : { ...item, steps });
    } else {
      out.push(item);
    }
  }
  return out;
}

/** Can this top-level step be wrapped in a repeat? (Steps already in a repeat can't.) */
export function canWrapInRepeat(items: WorkoutItem[], stepId: string): boolean {
  const item = items.find((i) => i.id === stepId);
  return !!item && !isRepeatBlock(item);
}

/**
 * Wraps a top-level step, plus the step right after it if that is also a
 * plain step, in a "Repeat ×N" block. That covers the usual fast/easy pair.
 */
export function wrapInRepeat(items: WorkoutItem[], stepId: string, times = 4, makeId: MakeId = newId): WorkoutItem[] {
  const index = items.findIndex((i) => i.id === stepId);
  if (index < 0 || isRepeatBlock(items[index])) return items;
  const first = items[index] as WorkoutStep;
  const after = items[index + 1];
  const pair = after && !isRepeatBlock(after) ? [first, after] : [first];
  const block: RepeatBlock = { type: 'repeat', id: makeId('rep'), times: clampRepeat(times), steps: pair };
  return [...items.slice(0, index), block, ...items.slice(index + pair.length)];
}

/** Removes the repeat wrapper and puts its steps back in the list, once. */
export function unwrapRepeat(items: WorkoutItem[], repeatId: string): WorkoutItem[] {
  return items.flatMap((item) => (isRepeatBlock(item) && item.id === repeatId ? item.steps : [item]));
}

export function clampRepeat(times: number): number {
  if (!Number.isFinite(times)) return LIMITS.minRepeat;
  return Math.min(LIMITS.maxRepeat, Math.max(LIMITS.minRepeat, Math.round(times)));
}

export function setRepeatTimes(items: WorkoutItem[], repeatId: string, times: number): WorkoutItem[] {
  return items.map((item) => (isRepeatBlock(item) && item.id === repeatId ? { ...item, times: clampRepeat(times) } : item));
}

// ---- Text fields ----

/**
 * Reads a distance typed in the runner's units ("0.5", "1,5", "400") and
 * returns metres, or null if it isn't a positive number. Kilometre users
 * type kilometres; mile users type miles.
 */
export function parseDistanceInput(text: string, units: DistanceUnits): number | null {
  const cleaned = text.trim().replace(',', '.');
  if (!/^\d*\.?\d+$/.test(cleaned) && !/^\d+\.$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * (units === 'mi' ? METERS_PER_MILE : 1000));
}

/** Metres back to what goes in the distance field: "0.4", "1.5", "0.25". */
export function distanceInputText(meters: number, units: DistanceUnits): string {
  const value = meters / (units === 'mi' ? METERS_PER_MILE : 1000);
  return String(Number(value.toFixed(2)));
}

/** Reads a cadence field. Whole numbers only; null when it isn't one. */
export function parseCadenceInput(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value > 0 ? value : null;
}

/** True when two drafts differ in anything the runner can edit (ignores timestamps). */
export function isDirty(a: StructuredWorkout, b: StructuredWorkout): boolean {
  const strip = (w: StructuredWorkout) => JSON.stringify({ name: w.name, description: w.description, sport: w.sport, steps: w.steps });
  return strip(a) !== strip(b);
}
