import {
  describeStep,
  describeStepSpoken,
  estimateStepSeconds,
  estimateTotalSeconds,
  expandSteps,
  formatClock,
  formatDistance,
  formatDistanceSpoken,
  formatDurationShort,
  formatDurationSpoken,
  hasDistanceSteps,
  isRepeatBlock,
  spokenStepCue,
  stepLabel,
  summariseShape,
  toSegments,
  totalDistance,
  validateWorkout,
  type StructuredWorkout,
  type WorkoutItem,
  type WorkoutStep,
} from '../model';

const time = (id: string, kind: WorkoutStep['kind'], seconds: number, cadenceTarget: number | null = null): WorkoutStep => ({
  id,
  kind,
  duration: { type: 'time', seconds },
  cadenceTarget,
});
const dist = (id: string, kind: WorkoutStep['kind'], meters: number, cadenceTarget: number | null = null): WorkoutStep => ({
  id,
  kind,
  duration: { type: 'distance', meters },
  cadenceTarget,
});
const workout = (steps: WorkoutItem[], extra: Partial<StructuredWorkout> = {}): StructuredWorkout => ({
  id: 'w1',
  name: 'Test',
  description: '',
  sport: 'run',
  steps,
  createdAt: 1,
  updatedAt: 1,
  ...extra,
});

const intervals = workout([
  time('warm', 'warmup', 300),
  { type: 'repeat', id: 'rep', times: 3, steps: [time('fast', 'work', 60, 178), time('easy', 'recovery', 120, 170)] },
  time('cool', 'cooldown', 300),
]);

describe('expandSteps', () => {
  it('flattens repeats in order', () => {
    const steps = expandSteps(intervals);
    expect(steps.map((s) => s.kind)).toEqual(['warmup', 'work', 'recovery', 'work', 'recovery', 'work', 'recovery', 'cooldown']);
    expect(steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('gives every copy a unique id and remembers the source and round', () => {
    const steps = expandSteps(intervals);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    expect(steps[3]).toMatchObject({ id: 'fast#2', sourceId: 'fast', repeatGroup: { blockId: 'rep', round: 2, of: 3 } });
    expect(steps[0].repeatGroup).toBeUndefined();
  });

  it('numbers the work steps across the whole workout', () => {
    const steps = expandSteps(intervals);
    expect(steps.filter((s) => s.interval).map((s) => s.interval)).toEqual([
      { number: 1, of: 3 },
      { number: 2, of: 3 },
      { number: 3, of: 3 },
    ]);
    expect(steps[0].interval).toBeUndefined();
  });

  it('does not change the workout it was given', () => {
    const before = JSON.stringify(intervals);
    expandSteps(intervals);
    expect(JSON.stringify(intervals)).toBe(before);
  });

  it('survives odd repeat counts', () => {
    const odd = (times: number) => expandSteps(workout([{ type: 'repeat', id: 'r', times, steps: [time('a', 'work', 10)] }])).length;
    expect(odd(0)).toBe(1);
    expect(odd(-3)).toBe(1);
    expect(odd(NaN)).toBe(1);
    expect(odd(2.9)).toBe(2);
    expect(odd(100000)).toBe(50);
  });

  it('handles an empty workout', () => {
    expect(expandSteps(workout([]))).toEqual([]);
  });

  it('ignores a stray repeatGroup on a plain step', () => {
    const stray = { ...time('a', 'work', 10), repeatGroup: { blockId: 'x', round: 1, of: 2 } };
    expect(expandSteps(workout([stray]))[0].repeatGroup).toBeUndefined();
  });
});

describe('totals', () => {
  it('adds up a time-only workout exactly', () => {
    expect(estimateTotalSeconds(intervals)).toBe(300 + 3 * 180 + 300);
  });

  it('estimates distance steps from the pace', () => {
    expect(estimateStepSeconds(dist('d', 'work', 1000), 300)).toBe(300);
    expect(estimateStepSeconds(dist('d', 'work', 400), 300)).toBe(120);
    expect(estimateTotalSeconds(workout([time('a', 'warmup', 60), dist('d', 'work', 2000)]), 330)).toBe(60 + 660);
  });

  it('falls back to the default pace for a bad pace', () => {
    expect(estimateStepSeconds(dist('d', 'work', 1000), 0)).toBe(360);
    expect(estimateStepSeconds(dist('d', 'work', 1000), NaN)).toBe(360);
  });

  it('counts broken lengths as zero', () => {
    expect(estimateStepSeconds(time('t', 'work', -5))).toBe(0);
    expect(estimateStepSeconds(time('t', 'work', NaN))).toBe(0);
  });

  it('reports total distance only where it is known', () => {
    expect(totalDistance(intervals)).toEqual({ knownMeters: 0, allKnown: false });
    expect(totalDistance(workout([dist('a', 'work', 400), dist('b', 'recovery', 200)]))).toEqual({ knownMeters: 600, allKnown: true });
    expect(totalDistance(workout([time('w', 'warmup', 60), dist('a', 'work', 400)]))).toEqual({ knownMeters: 400, allKnown: false });
    expect(totalDistance(workout([]))).toEqual({ knownMeters: 0, allKnown: false });
  });

  it('knows whether a workout has distance steps, even inside repeats', () => {
    expect(hasDistanceSteps(intervals)).toBe(false);
    expect(hasDistanceSteps(workout([{ type: 'repeat', id: 'r', times: 2, steps: [dist('d', 'work', 400)] }]))).toBe(true);
  });
});

describe('formatting', () => {
  it('formats clocks', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65)).toBe('1:05');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(59.2)).toBe('1:00'); // counts down like a timer: rounds up
    expect(formatClock(-4)).toBe('0:00');
  });

  it('formats short durations', () => {
    expect(formatDurationShort(300)).toBe('5 min');
    expect(formatDurationShort(90)).toBe('1 min 30 s');
    expect(formatDurationShort(45)).toBe('45 s');
    expect(formatDurationShort(3900)).toBe('1 h 5 min');
    expect(formatDurationShort(0)).toBe('0 s');
  });

  it('formats spoken durations with correct plurals', () => {
    expect(formatDurationSpoken(60)).toBe('1 minute');
    expect(formatDurationSpoken(120)).toBe('2 minutes');
    expect(formatDurationSpoken(91)).toBe('1 minute 31 seconds');
    expect(formatDurationSpoken(1)).toBe('1 second');
    expect(formatDurationSpoken(3600)).toBe('1 hour');
  });

  it('formats distances in both units', () => {
    expect(formatDistance(400, 'km')).toBe('400 m');
    expect(formatDistance(1500, 'km')).toBe('1.5 km');
    expect(formatDistance(1000, 'km')).toBe('1 km');
    expect(formatDistance(1609.344, 'mi')).toBe('1 mi');
    expect(formatDistance(402.336, 'mi')).toBe('0.25 mi');
  });

  it('formats spoken distances', () => {
    expect(formatDistanceSpoken(400, 'km')).toBe('400 metres');
    expect(formatDistanceSpoken(1000, 'km')).toBe('1 kilometre');
    expect(formatDistanceSpoken(2500, 'km')).toBe('2.5 kilometres');
    expect(formatDistanceSpoken(1609.344, 'mi')).toBe('1 mile');
    expect(formatDistanceSpoken(804.672, 'mi')).toBe('0.5 miles');
  });
});

describe('stepLabel', () => {
  const steps = expandSteps(intervals);

  it('names each kind', () => {
    expect(stepLabel(steps[0])).toBe('Warm-up');
    expect(stepLabel(steps[2])).toBe('Recovery');
    expect(stepLabel(steps[7])).toBe('Cool-down');
  });

  it('numbers intervals', () => {
    expect(stepLabel(steps[1])).toBe('Interval 1 of 3');
    expect(stepLabel(steps[5])).toBe('Interval 3 of 3');
  });

  it('calls a single work step the main set', () => {
    const single = expandSteps(workout([time('w', 'warmup', 60), time('m', 'work', 1200, 170)]));
    expect(stepLabel(single[1])).toBe('Main set');
  });

  it('uses a custom label, with the round inside a repeat', () => {
    const hills = expandSteps(
      workout([{ type: 'repeat', id: 'r', times: 4, steps: [{ ...time('h', 'work', 60, 180), label: 'Hill' }, { ...time('j', 'recovery', 60), label: 'Jog down' }] }]),
    );
    expect(stepLabel(hills[2])).toBe('Hill 2 of 4');
    expect(stepLabel(hills[3])).toBe('Jog down');
  });

  it('gives an un-expanded work step a plain name', () => {
    expect(stepLabel(time('a', 'work', 60))).toBe('Interval');
    expect(stepLabel({ ...time('a', 'work', 60), label: '   ' })).toBe('Interval');
  });
});

describe('describeStep and spokenStepCue', () => {
  const steps = expandSteps(intervals);

  it('describes steps for the screen', () => {
    expect(describeStep(steps[1], 'km')).toBe('1 min at 178 spm');
    expect(describeStep(steps[0], 'km')).toBe('5 min, easy');
    expect(describeStep(dist('d', 'work', 400, 180), 'km')).toBe('400 m at 180 spm');
    expect(describeStep(dist('d', 'work', 1609.344, 180), 'mi')).toBe('1 mi at 180 spm');
    expect(describeStep(time('b', 'work', 60, 90), 'km', 'bike')).toBe('1 min at 90 rpm');
  });

  it('describes steps for VoiceOver in full words', () => {
    expect(describeStepSpoken(steps[1], 'km')).toBe('1 minute at 178 steps per minute');
    expect(describeStepSpoken(steps[0], 'km')).toBe('5 minutes, easy');
    expect(describeStepSpoken(time('b', 'work', 60, 90), 'km', 'bike')).toBe('1 minute at 90 revolutions per minute');
  });

  it('speaks an interval with full words', () => {
    const six = expandSteps(workout([{ type: 'repeat', id: 'r', times: 6, steps: [time('f', 'work', 120, 178), time('e', 'recovery', 60)] }]));
    expect(spokenStepCue(six[2])).toBe('Interval 2 of 6. 2 minutes at 178 steps per minute.');
  });

  it('speaks an easy cool-down', () => {
    expect(spokenStepCue(steps[7])).toBe('Cool down. 5 minutes, easy.');
    expect(spokenStepCue(steps[0])).toBe('Warm up. 5 minutes, easy.');
  });

  it('never uses abbreviations in speech', () => {
    const cue = spokenStepCue(steps[1], steps[2]);
    expect(cue).not.toMatch(/spm|min\b|\bs\b/);
  });

  it('adds what comes next when given', () => {
    expect(spokenStepCue(steps[1], steps[2])).toBe('Interval 1 of 3. 1 minute at 178 steps per minute. Next: recovery, 2 minutes.');
    expect(spokenStepCue(steps[7], null)).toBe('Cool down. 5 minutes, easy.');
  });

  it('speaks distance steps and bike cadence', () => {
    expect(spokenStepCue(dist('d', 'recovery', 400), null, { units: 'km' })).toBe('Recovery. 400 metres, easy.');
    expect(spokenStepCue(dist('d', 'recovery', 1609.344, 172), null, { units: 'mi' })).toBe('Recovery. 1 mile at 172 steps per minute.');
    expect(spokenStepCue(time('b', 'recovery', 60, 90), null, { sport: 'bike' })).toBe('Recovery. 1 minute at 90 revolutions per minute.');
  });

  it('summarises the shape of a workout in words', () => {
    expect(summariseShape(intervals, 'km')).toBe('Warm-up 5 min, 3 × (Interval 1 min, Recovery 2 min), Cool-down 5 min');
  });
});

describe('validateWorkout', () => {
  it('accepts a good workout', () => {
    expect(validateWorkout(intervals)).toEqual({ ok: true, issues: [] });
  });

  it('asks for a name', () => {
    const result = validateWorkout({ ...intervals, name: '  ' });
    expect(result.ok).toBe(false);
    expect(result.issues).toEqual([{ field: 'name', message: 'Give the workout a name.' }]);
  });

  it('rejects a very long name', () => {
    expect(validateWorkout({ ...intervals, name: 'x'.repeat(61) }).issues[0].field).toBe('name');
  });

  it('asks for at least one step', () => {
    expect(validateWorkout(workout([])).issues).toEqual([{ field: 'steps', message: 'Add at least one step.' }]);
  });

  it('flags zero, negative, broken and huge lengths against the right step', () => {
    const bad = validateWorkout(workout([time('a', 'work', 0, 170), time('b', 'work', NaN, 170), dist('c', 'work', -1, 170), time('d', 'work', 7 * 3600, 170), dist('e', 'work', 200_000, 170)]));
    expect(bad.issues.map((i) => [i.itemId, i.field])).toEqual([
      ['a', 'duration'],
      ['b', 'duration'],
      ['c', 'duration'],
      ['d', 'duration'],
      ['e', 'duration'],
    ]);
  });

  it('checks cadence against the sport', () => {
    expect(validateWorkout(workout([time('a', 'work', 60, 90)])).issues[0].message).toBe(
      'Enter a cadence between 100 and 240 spm, or turn the target off.',
    );
    expect(validateWorkout(workout([time('a', 'work', 60, 90)], { sport: 'bike' })).ok).toBe(true);
    expect(validateWorkout(workout([time('a', 'work', 60, null)])).ok).toBe(true);
  });

  it('checks the tolerance override', () => {
    expect(validateWorkout(workout([{ ...time('a', 'work', 60, 170), toleranceOverride: 0 }])).issues[0].field).toBe('tolerance');
    expect(validateWorkout(workout([{ ...time('a', 'work', 60, 170), toleranceOverride: 8 }])).ok).toBe(true);
  });

  it('checks repeat blocks and the steps inside them', () => {
    const result = validateWorkout(
      workout([
        { type: 'repeat', id: 'r1', times: 1, steps: [time('a', 'work', 0, 170)] },
        { type: 'repeat', id: 'r2', times: 3, steps: [] },
        { type: 'repeat', id: 'r3', times: 2.5, steps: [time('b', 'work', 60, 170)] },
      ]),
    );
    expect(result.issues.map((i) => [i.itemId, i.field])).toEqual([
      ['r1', 'repeat'],
      ['a', 'duration'],
      ['r2', 'repeat'],
      ['r3', 'repeat'],
    ]);
  });

  it('limits the number of steps once repeats are counted', () => {
    const many = workout([{ type: 'repeat', id: 'r', times: 50, steps: [1, 2, 3, 4, 5].map((n) => time(`s${n}`, 'work', 30, 170)) }]);
    const result = validateWorkout(many);
    expect(result.ok).toBe(false);
    expect(result.issues[0].message).toContain('250 steps');
  });
});

describe('toSegments', () => {
  it('converts a time-only workout to segments the old engine can run', () => {
    const result = toSegments(intervals, { easyCadence: 168 });
    if (!result.ok) throw new Error('expected ok');
    expect(result.segments).toHaveLength(8);
    expect(result.segments[0]).toEqual({ id: 'warm', label: 'Warm-up', durationSec: 300, target: 168, easy: true });
    expect(result.segments[1]).toEqual({ id: 'fast#1', label: 'Interval 1 of 3', durationSec: 60, target: 178 });
    expect(result.segments.reduce((sum, s) => sum + s.durationSec, 0)).toBe(estimateTotalSeconds(intervals));
  });

  it('marks easy steps (no cues) and has nothing to warn about for a timed workout', () => {
    const result = toSegments(intervals, { easyCadence: 168 });
    if (!result.ok) throw new Error('expected ok');
    expect(result.warnings).toEqual([]);
    expect(result.segments.filter((s) => s.easy).length).toBeGreaterThan(0);
    expect(result.segments[1].easy).toBeUndefined();
  });

  it('carries a step\'s own tolerance through', () => {
    const result = toSegments(workout([{ ...time('a', 'work', 60, 170), toleranceOverride: 8 }]), { easyCadence: 170 });
    expect(result.ok && result.segments[0].tolerance).toBe(8);
    expect(result.ok && result.warnings).toEqual([]);
  });

  it('has no warnings when nothing is lost', () => {
    const result = toSegments(workout([time('a', 'work', 60, 170)]), { easyCadence: 170 });
    expect(result.ok && result.warnings).toEqual([]);
  });

  it('turns distance steps into distance segments with an estimated time', () => {
    const result = toSegments(workout([time('a', 'warmup', 60), dist('b', 'work', 400, 180)], { name: 'Track' }), { easyCadence: 170 });
    if (!result.ok) throw new Error('expected ok');
    // 400 m at the default 6:00/km is 144 s.
    expect(result.segments[1]).toEqual({ id: 'b', label: 'Main set', durationSec: 144, target: 180, distanceMeters: 400 });
    expect(result.warnings).toEqual([
      '1 step is measured by distance, which needs GPS (iPhone location or a watch). Without it, those steps run for an estimated time.',
    ]);
  });

  it('uses the pace it is given for the estimate, and counts distance steps inside repeats', () => {
    const result = toSegments(workout([{ type: 'repeat', id: 'r', times: 4, steps: [dist('b', 'work', 400, 180)] }]), { easyCadence: 170, paceSecPerKm: 300 });
    if (!result.ok) throw new Error('expected ok');
    expect(result.segments).toHaveLength(4);
    expect(result.segments.every((s) => s.distanceMeters === 400 && s.durationSec === 120)).toBe(true);
    expect(result.warnings[0]).toContain('4 steps are');
  });

  it('refuses an empty workout', () => {
    expect(toSegments(workout([]), { easyCadence: 170 })).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('rounds to whole seconds and whole cadence', () => {
    const result = toSegments(workout([time('a', 'work', 0.2, 170.6)]), { easyCadence: 170 });
    expect(result.ok && result.segments[0]).toMatchObject({ durationSec: 1, target: 171 });
  });
});

describe('isRepeatBlock', () => {
  it('tells steps from repeats', () => {
    expect(isRepeatBlock(intervals.steps[0])).toBe(false);
    expect(isRepeatBlock(intervals.steps[1])).toBe(true);
  });
});
