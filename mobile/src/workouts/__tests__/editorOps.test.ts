import {
  addStep,
  canMove,
  canWrapInRepeat,
  clampRepeat,
  deleteItem,
  distanceInputText,
  duplicateItem,
  isDirty,
  moveItem,
  newStep,
  newWorkout,
  parseCadenceInput,
  parseDistanceInput,
  setRepeatTimes,
  unwrapRepeat,
  updateStep,
  wrapInRepeat,
} from '../editorOps';
import { isRepeatBlock, validateWorkout, type WorkoutItem, type WorkoutStep } from '../model';

let counter = 0;
const makeId = (prefix: string) => `${prefix}-${++counter}`;
beforeEach(() => {
  counter = 0;
});

const step = (id: string, kind: WorkoutStep['kind'] = 'work'): WorkoutStep => ({ id, kind, duration: { type: 'time', seconds: 60 }, cadenceTarget: 170 });
const items: WorkoutItem[] = [step('a', 'warmup'), { type: 'repeat', id: 'r', times: 3, steps: [step('b'), step('c', 'recovery')] }, step('d', 'cooldown')];
const ids = (list: WorkoutItem[]) => list.map((i) => (isRepeatBlock(i) ? `${i.id}[${i.steps.map((s) => s.id).join(',')}]x${i.times}` : i.id));

describe('new things', () => {
  it('makes easy steps with no target and work steps at the base cadence', () => {
    expect(newStep('warmup', 172, makeId)).toEqual({ id: 'step-1', kind: 'warmup', duration: { type: 'time', seconds: 300 }, cadenceTarget: null });
    expect(newStep('work', 172.4, makeId).cadenceTarget).toBe(172);
    expect(newStep('recovery', 172, makeId).duration).toEqual({ type: 'time', seconds: 120 });
  });

  it('makes a blank workout that only needs a name', () => {
    const w = newWorkout('run', 170, 5, makeId);
    expect(w.steps.map((s) => (s as WorkoutStep).kind)).toEqual(['warmup', 'work', 'cooldown']);
    expect(validateWorkout(w).issues.map((i) => i.field)).toEqual(['name']);
    expect(validateWorkout({ ...w, name: 'Mine' }).ok).toBe(true);
  });
});

describe('updateStep and addStep', () => {
  it('updates a top-level step and one inside a repeat', () => {
    expect((updateStep(items, 'a', { cadenceTarget: null })[0] as WorkoutStep).cadenceTarget).toBeNull();
    const inner = updateStep(items, 'c', { label: 'Jog' })[1];
    expect(isRepeatBlock(inner) && inner.steps[1].label).toBe('Jog');
  });

  it('does not change the original list', () => {
    const before = JSON.stringify(items);
    updateStep(items, 'b', { cadenceTarget: 190 });
    moveItem(items, 'b', 1);
    deleteItem(items, 'b');
    expect(JSON.stringify(items)).toBe(before);
  });

  it('adds to the end, or into a repeat', () => {
    expect(ids(addStep(items, step('e')))).toEqual(['a', 'r[b,c]x3', 'd', 'e']);
    expect(ids(addStep(items, step('e'), 'r'))).toEqual(['a', 'r[b,c,e]x3', 'd']);
  });
});

describe('moveItem', () => {
  it('moves top-level steps and whole repeat blocks', () => {
    expect(ids(moveItem(items, 'a', 1))).toEqual(['r[b,c]x3', 'a', 'd']);
    expect(ids(moveItem(items, 'r', 1))).toEqual(['a', 'd', 'r[b,c]x3']);
  });

  it('moves a step within its repeat only', () => {
    expect(ids(moveItem(items, 'b', 1))).toEqual(['a', 'r[c,b]x3', 'd']);
    expect(ids(moveItem(items, 'b', -1))).toEqual(ids(items));
  });

  it('does nothing at either end or for an unknown id', () => {
    expect(moveItem(items, 'a', -1)).toBe(items);
    expect(moveItem(items, 'd', 1)).toBe(items);
    expect(ids(moveItem(items, 'zzz', 1))).toEqual(ids(items));
  });

  it('reports which directions are possible', () => {
    expect(canMove(items, 'a')).toEqual({ up: false, down: true });
    expect(canMove(items, 'r')).toEqual({ up: true, down: true });
    expect(canMove(items, 'c')).toEqual({ up: true, down: false });
    expect(canMove(items, 'zzz')).toEqual({ up: false, down: false });
  });
});

describe('duplicateItem', () => {
  it('copies a step right after the original with a new id', () => {
    expect(ids(duplicateItem(items, 'a', makeId))).toEqual(['a', 'step-1', 'r[b,c]x3', 'd']);
  });

  it('copies a step inside a repeat', () => {
    expect(ids(duplicateItem(items, 'b', makeId))).toEqual(['a', 'r[b,step-1,c]x3', 'd']);
  });

  it('copies a whole repeat block with new ids inside', () => {
    expect(ids(duplicateItem(items, 'r', makeId))).toEqual(['a', 'r[b,c]x3', 'rep-1[step-2,step-3]x3', 'd']);
  });

  it('makes a real copy, not a shared one', () => {
    const next = duplicateItem(items, 'a', makeId);
    expect((next[1] as WorkoutStep).duration).not.toBe((next[0] as WorkoutStep).duration);
    expect((next[1] as WorkoutStep).duration).toEqual((next[0] as WorkoutStep).duration);
  });
});

describe('deleteItem', () => {
  it('deletes a step or a whole repeat', () => {
    expect(ids(deleteItem(items, 'a'))).toEqual(['r[b,c]x3', 'd']);
    expect(ids(deleteItem(items, 'r'))).toEqual(['a', 'd']);
    expect(ids(deleteItem(items, 'b'))).toEqual(['a', 'r[c]x3', 'd']);
  });

  it('removes a repeat when its last step is deleted', () => {
    expect(ids(deleteItem(deleteItem(items, 'b'), 'c'))).toEqual(['a', 'd']);
  });
});

describe('repeats', () => {
  const flat: WorkoutItem[] = [step('a', 'warmup'), step('b'), step('c', 'recovery'), step('d', 'cooldown')];

  it('wraps a step and the one after it', () => {
    expect(ids(wrapInRepeat(flat, 'b', 6, makeId))).toEqual(['a', 'rep-1[b,c]x6', 'd']);
  });

  it('wraps just one step when it is last or followed by a repeat', () => {
    expect(ids(wrapInRepeat(flat, 'd', 4, makeId))).toEqual(['a', 'b', 'c', 'rep-1[d]x4']);
    expect(ids(wrapInRepeat(items, 'a', 4, makeId))).toEqual(['rep-2[a]x4', 'r[b,c]x3', 'd']);
  });

  it('will not nest repeats', () => {
    expect(wrapInRepeat(items, 'r', 4, makeId)).toBe(items);
    expect(wrapInRepeat(items, 'b', 4, makeId)).toBe(items);
    expect(canWrapInRepeat(items, 'b')).toBe(false);
    expect(canWrapInRepeat(items, 'r')).toBe(false);
    expect(canWrapInRepeat(items, 'a')).toBe(true);
  });

  it('unwraps back to plain steps', () => {
    expect(ids(unwrapRepeat(items, 'r'))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(unwrapRepeat(wrapInRepeat(flat, 'b', 6, makeId), 'rep-1'))).toEqual(ids(flat));
  });

  it('keeps the repeat count within limits', () => {
    expect(clampRepeat(1)).toBe(2);
    expect(clampRepeat(51)).toBe(50);
    expect(clampRepeat(3.6)).toBe(4);
    expect(clampRepeat(NaN)).toBe(2);
    expect(ids(setRepeatTimes(items, 'r', 99))).toEqual(['a', 'r[b,c]x50', 'd']);
  });
});

describe('text fields', () => {
  it('reads distances in the runner units', () => {
    expect(parseDistanceInput('0.4', 'km')).toBe(400);
    expect(parseDistanceInput('1,5', 'km')).toBe(1500);
    expect(parseDistanceInput('.5', 'mi')).toBe(805);
    expect(parseDistanceInput('1', 'mi')).toBe(1609);
    expect(parseDistanceInput('2.', 'km')).toBe(2000);
  });

  it('rejects things that are not a positive distance', () => {
    for (const bad of ['', '0', 'abc', '-1', '1.2.3', '.']) expect(parseDistanceInput(bad, 'km')).toBeNull();
  });

  it('shows metres back as field text', () => {
    expect(distanceInputText(400, 'km')).toBe('0.4');
    expect(distanceInputText(1609.344, 'mi')).toBe('1');
    expect(distanceInputText(parseDistanceInput('0.25', 'mi')!, 'mi')).toBe('0.25');
  });

  it('reads whole-number cadences only', () => {
    expect(parseCadenceInput('178')).toBe(178);
    expect(parseCadenceInput(' 90 ')).toBe(90);
    for (const bad of ['', '0', '17.5', 'abc', '1780']) expect(parseCadenceInput(bad)).toBeNull();
  });
});

describe('isDirty', () => {
  it('notices edits but ignores timestamps', () => {
    const a = { ...newWorkout('run', 170, 5, makeId), name: 'A' };
    expect(isDirty(a, { ...a, updatedAt: 999 })).toBe(false);
    expect(isDirty(a, { ...a, name: 'B' })).toBe(true);
    expect(isDirty(a, { ...a, steps: moveItem(a.steps, a.steps[0].id, 1) })).toBe(true);
  });
});
