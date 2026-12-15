import { buildSampleWorkouts } from '../builtIn';
import { expandSteps, isRepeatBlock, type StructuredWorkout, type WorkoutStep } from '../model';
import {
  LIBRARY_VERSION,
  MAX_SAVED_WORKOUTS,
  copyName,
  duplicateWorkout,
  parseLibrary,
  removeWorkout,
  serialiseLibrary,
  upsertWorkout,
} from '../serialisation';

const step = (id: string, extra: Partial<WorkoutStep> = {}): WorkoutStep => ({
  id,
  kind: 'work',
  duration: { type: 'time', seconds: 60 },
  cadenceTarget: 175,
  ...extra,
});
const mine: StructuredWorkout = {
  id: 'w-1',
  name: 'Tuesday track',
  description: 'My own',
  sport: 'run',
  steps: [
    step('a', { kind: 'warmup', cadenceTarget: null }),
    { type: 'repeat', id: 'r', times: 4, steps: [step('b', { duration: { type: 'distance', meters: 400 }, toleranceOverride: 4, label: 'Lap' }), step('c', { kind: 'recovery' })] },
  ],
  createdAt: 1000,
  updatedAt: 2000,
};

let counter = 0;
const makeId = (prefix: string) => `${prefix}-${++counter}`;
beforeEach(() => {
  counter = 0;
});

describe('serialise and parse', () => {
  it('round-trips a workout exactly', () => {
    const parsed = parseLibrary(serialiseLibrary([mine]));
    expect(parsed).toEqual({ workouts: [mine], dropped: 0, fromNewerVersion: false });
  });

  it('writes the version number', () => {
    expect(JSON.parse(serialiseLibrary([mine])).version).toBe(LIBRARY_VERSION);
  });

  it('never writes built-in workouts', () => {
    const text = serialiseLibrary([...buildSampleWorkouts(170), mine]);
    expect(JSON.parse(text).workouts.map((w: StructuredWorkout) => w.id)).toEqual(['w-1']);
  });

  it('never writes the expand-only repeatGroup field', () => {
    const withGroup = { ...mine, steps: [{ ...step('a'), repeatGroup: { blockId: 'x', round: 1, of: 2 } }] };
    expect(serialiseLibrary([withGroup])).not.toContain('repeatGroup');
  });

  it('gives an empty library for missing, empty or broken text', () => {
    const empty = { workouts: [], dropped: 0, fromNewerVersion: false };
    expect(parseLibrary(null)).toEqual(empty);
    expect(parseLibrary(undefined)).toEqual(empty);
    expect(parseLibrary('')).toEqual(empty);
    expect(parseLibrary('{not json')).toEqual(empty);
    expect(parseLibrary('42')).toEqual(empty);
    expect(parseLibrary('{"version":1}')).toEqual(empty);
  });

  it('migrates version 0 (a bare array with Segment-style steps)', () => {
    const v0 = JSON.stringify([{ id: 'old', name: 'Old one', steps: [{ id: 's', label: 'Fast', durationSec: 90, target: 180 }] }]);
    const parsed = parseLibrary(v0, 5000);
    expect(parsed.dropped).toBe(0);
    expect(parsed.workouts[0]).toEqual({
      id: 'old',
      name: 'Old one',
      description: '',
      sport: 'run',
      steps: [{ id: 's', kind: 'work', label: 'Fast', duration: { type: 'time', seconds: 90 }, cadenceTarget: 180 }],
      createdAt: 5000,
      updatedAt: 5000,
    });
  });

  it('drops entries it cannot read but keeps the rest', () => {
    const text = JSON.stringify({ version: 1, workouts: [null, 'nope', { id: 'x', name: 'No steps', steps: [] }, { name: 'no steps field' }, mine] });
    const parsed = parseLibrary(text);
    expect(parsed.workouts).toEqual([mine]);
    expect(parsed.dropped).toBe(4);
  });

  it('drops broken steps but keeps the workout', () => {
    const text = JSON.stringify({
      version: 1,
      workouts: [{ ...mine, steps: [step('ok'), { id: 'bad', kind: 'work', duration: { type: 'time', seconds: 0 }, cadenceTarget: 170 }, { id: 'bad2', kind: 'work' }] }],
    });
    expect(parseLibrary(text).workouts[0].steps.map((s) => s.id)).toEqual(['ok']);
  });

  it('drops a repeat with no readable steps', () => {
    const text = JSON.stringify({ version: 1, workouts: [{ ...mine, steps: [step('ok'), { type: 'repeat', id: 'r', times: 3, steps: [{}] }] }] });
    expect(parseLibrary(text).workouts[0].steps.map((s) => s.id)).toEqual(['ok']);
  });

  it('repairs odd field values', () => {
    const text = JSON.stringify({
      version: 1,
      workouts: [
        {
          id: 'w',
          name: '   ',
          sport: 'swim',
          steps: [
            { id: 's', kind: 'sprint', duration: { type: 'time', seconds: 30 }, cadenceTarget: 'fast', toleranceOverride: -1, label: '' },
            { type: 'repeat', id: 'r', times: 'lots', steps: [step('in')] },
          ],
        },
      ],
    });
    const w = parseLibrary(text, 7).workouts[0];
    expect(w.name).toBe('Untitled workout');
    expect(w.sport).toBe('run');
    expect(w.steps[0]).toEqual({ id: 's', kind: 'work', duration: { type: 'time', seconds: 30 }, cadenceTarget: null });
    expect(isRepeatBlock(w.steps[1]) && w.steps[1].times).toBe(2);
    expect(w.createdAt).toBe(7);
  });

  it('makes up ids that are missing', () => {
    const text = JSON.stringify({ version: 1, workouts: [{ name: 'No ids', steps: [{ kind: 'work', duration: { type: 'time', seconds: 30 }, cadenceTarget: 170 }] }] });
    const w = parseLibrary(text).workouts[0];
    expect(w.id).toMatch(/^workout-/);
    expect(w.steps[0].id).toMatch(/^step-/);
  });

  it('keeps only the first of two workouts with the same id', () => {
    const text = JSON.stringify({ version: 1, workouts: [mine, { ...mine, name: 'Twin' }] });
    const parsed = parseLibrary(text);
    expect(parsed.workouts.map((w) => w.name)).toEqual(['Tuesday track']);
    expect(parsed.dropped).toBe(1);
  });

  it('ignores anything marked built-in or carrying repeatGroup in the file', () => {
    const text = JSON.stringify({ version: 1, workouts: [{ ...mine, id: 'b', builtIn: true }, { ...mine, steps: [{ ...step('a'), repeatGroup: { blockId: 'x', round: 1, of: 2 } }] }] });
    const parsed = parseLibrary(text);
    expect(parsed.workouts).toHaveLength(1);
    expect(parsed.workouts[0].builtIn).toBeUndefined();
    expect((parsed.workouts[0].steps[0] as WorkoutStep).repeatGroup).toBeUndefined();
  });

  it('still reads a file from a newer app version, and says so', () => {
    const text = JSON.stringify({ version: 9, workouts: [mine], somethingNew: true });
    const parsed = parseLibrary(text);
    expect(parsed.fromNewerVersion).toBe(true);
    expect(parsed.workouts).toEqual([mine]);
  });

  it('caps the number of saved workouts', () => {
    const many = Array.from({ length: MAX_SAVED_WORKOUTS + 20 }, (_, i) => ({ ...mine, id: `w-${i}` }));
    expect(JSON.parse(serialiseLibrary(many)).workouts).toHaveLength(MAX_SAVED_WORKOUTS);
    expect(parseLibrary(JSON.stringify({ version: 1, workouts: many })).workouts).toHaveLength(MAX_SAVED_WORKOUTS);
  });
});

describe('copyName', () => {
  it('adds "copy" and then numbers', () => {
    expect(copyName('Pyramid', ['Pyramid'])).toBe('Pyramid copy');
    expect(copyName('Pyramid', ['Pyramid', 'Pyramid copy'])).toBe('Pyramid copy 2');
    expect(copyName('Pyramid copy', ['Pyramid', 'pyramid COPY', 'Pyramid copy 2'])).toBe('Pyramid copy 3');
    expect(copyName('  ', [])).toBe('Workout copy');
  });
});

describe('duplicateWorkout', () => {
  it('makes an editable copy of a built-in with new ids everywhere', () => {
    const original = buildSampleWorkouts(170)[0];
    const copy = duplicateWorkout(original, [original.name], 9000, makeId);
    expect(copy.builtIn).toBeUndefined();
    expect(copy.name).toBe('Cadence Builder copy');
    expect(copy.createdAt).toBe(9000);
    expect(copy.updatedAt).toBe(9000);
    const ids = (w: StructuredWorkout) => [w.id, ...w.steps.flatMap((i) => (isRepeatBlock(i) ? [i.id, ...i.steps.map((s) => s.id)] : [i.id]))];
    expect(ids(copy).filter((id) => ids(original).includes(id))).toEqual([]);
    expect(new Set(ids(copy)).size).toBe(ids(copy).length);
  });

  it('keeps the steps the same and leaves the original alone', () => {
    const before = JSON.stringify(mine);
    const copy = duplicateWorkout(mine, [], 1, makeId);
    const shape = (w: StructuredWorkout) => expandSteps(w).map((s) => [s.kind, s.duration, s.cadenceTarget, s.label, s.toleranceOverride]);
    expect(shape(copy)).toEqual(shape(mine));
    expect(JSON.stringify(mine)).toBe(before);
  });
});

describe('upsertWorkout and removeWorkout', () => {
  it('adds a new workout at the front', () => {
    const next = upsertWorkout([mine], { ...mine, id: 'w-2', name: 'New' }, 3000);
    expect(next.map((w) => w.id)).toEqual(['w-2', 'w-1']);
    expect(next[0].updatedAt).toBe(3000);
  });

  it('replaces in place, keeping createdAt and bumping updatedAt', () => {
    const next = upsertWorkout([{ ...mine, id: 'w-0' }, mine], { ...mine, name: 'Renamed', createdAt: 99999 }, 3000);
    expect(next.map((w) => w.id)).toEqual(['w-0', 'w-1']);
    expect(next[1]).toMatchObject({ name: 'Renamed', createdAt: 1000, updatedAt: 3000 });
  });

  it('refuses a new workout when the library is full, and drops nothing', () => {
    const full = Array.from({ length: MAX_SAVED_WORKOUTS }, (_, i) => ({ ...mine, id: `w-${i}` }));
    expect(() => upsertWorkout(full, { ...mine, id: 'one-more' }, 3000)).toThrow('You have 100 saved workouts. Delete one to save another.');
    expect(full).toHaveLength(MAX_SAVED_WORKOUTS);
    // Changing one that is already saved still works.
    const next = upsertWorkout(full, { ...full[99], name: 'Renamed' }, 3000);
    expect(next).toHaveLength(MAX_SAVED_WORKOUTS);
    expect(next[99].name).toBe('Renamed');
    // One under the limit: the new workout goes in and the oldest stays.
    const roomy = upsertWorkout(full.slice(1), { ...mine, id: 'one-more' }, 3000);
    expect(roomy).toHaveLength(MAX_SAVED_WORKOUTS);
    expect(roomy[roomy.length - 1].id).toBe('w-99');
  });

  it('strips the builtIn flag when saving', () => {
    const next = upsertWorkout([], { ...buildSampleWorkouts(170)[0], id: 'mine-now' }, 3000);
    expect(next[0].builtIn).toBeUndefined();
    expect(next[0].createdAt).toBe(3000);
  });

  it('removes by id and ignores unknown ids', () => {
    expect(removeWorkout([mine], 'w-1')).toEqual([]);
    expect(removeWorkout([mine], 'nope')).toEqual([mine]);
  });
});
