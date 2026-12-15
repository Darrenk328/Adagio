import {
  ACTIVITIES,
  ACTIVITY_ORDER,
  activityOf,
  clampActivityTarget,
  formatRhythm,
  isActivityId,
  isGentle,
  isTargetAllowed,
  migrateActivityField,
  spokenRhythm,
  type ActivityId,
} from '../activity';
import { SPORT_CONFIG } from '../../sport/sport';

const IDS = Object.keys(ACTIVITIES) as ActivityId[];

describe('the activity table', () => {
  test('has the six activities, Walk first', () => {
    expect([...IDS].sort()).toEqual(['cycle', 'recovery', 'run', 'strength', 'swim', 'walk']);
    expect(ACTIVITY_ORDER[0]).toBe('walk');
    expect([...ACTIVITY_ORDER].sort()).toEqual([...IDS].sort());
  });

  test.each(IDS)('%s: a complete, sensible row', (id) => {
    const a = ACTIVITIES[id];
    expect(a.id).toBe(id);
    expect(a.name.length).toBeGreaterThan(2);
    expect(a.defaultRange[0]).toBeLessThan(a.defaultRange[1]);
    expect(a.rhythmSources.length).toBeGreaterThan(0);
    expect(a.startLabel.startsWith('Start ')).toBe(true);
    expect(a.safety.cueGapMs).toBeGreaterThanOrEqual(20_000);
  });

  test.each(IDS)('%s: plain language, no jargon', (id) => {
    const a = ACTIVITIES[id];
    for (const text of [a.rhythmUnit, a.shortUnit, a.startLabel, a.tagline, a.name]) {
      // "spm" stays on Run only, where runners already know it.
      if (id !== 'run') expect(text).not.toMatch(/\b(SPM|RPM|spm|rpm|cadence)\b/);
    }
  });

  test('running is exactly the old run row', () => {
    const run = ACTIVITIES.run;
    const old = SPORT_CONFIG.run;
    expect(run.words.spokenCues).toBe(old.spokenCues);
    expect(run.words.bannerTitles).toBe(old.bannerTitles);
    expect(run.words.zoneWords).toBe(old.zoneWords);
    expect(run.minActive).toBe(old.minActiveCadence);
    expect(run.defaultRange).toEqual([old.range.min, old.range.max]);
    expect(run.defaultTarget).toBe(old.defaultTarget);
    expect(run.defaultTolerance).toBe(old.defaultTolerance);
    expect(run.coachingStyle).toBe('standard');
    // The live coach's own defaults (25 s apart, quiet first minute, twice).
    expect(run.safety).toMatchObject({ cueGapMs: 25_000, quietStartMs: 60_000, maxRepeats: 2, allowQuickerCue: true });
    expect(run.storedUnit).toBe('spm');
  });

  test('cycling is exactly the old bike row', () => {
    const cycle = ACTIVITIES.cycle;
    const old = SPORT_CONFIG.bike;
    expect(cycle.words.spokenCues).toBe(old.spokenCues);
    expect(cycle.minActive).toBe(old.minActiveCadence);
    expect(cycle.defaultRange).toEqual([old.range.min, old.range.max]);
    expect(cycle.storedUnit).toBe('rpm');
    expect(cycle.engineSport).toBe('bike');
    expect(cycle.beta).toBe(false);
  });

  test('walking, swimming, strength and recovery are gentle; running and cycling are standard', () => {
    expect(IDS.filter(isGentle).sort()).toEqual(['recovery', 'strength', 'swim', 'walk']);
  });

  test('recovery asks for the acknowledgement, shows the unwell button and never asks for quicker', () => {
    const r = ACTIVITIES.recovery.safety;
    expect(r.requiresAcknowledgement).toBe(true);
    expect(r.unwellButton).toBe(true);
    expect(r.allowQuickerCue).toBe(false);
    expect(r.allowNudge).toBe(false);
    for (const id of IDS.filter((i) => i !== 'recovery')) expect(ACTIVITIES[id].safety.requiresAcknowledgement).toBe(false);
  });
});

describe('which activity a saved workout is (migration)', () => {
  test('old workouts have no activity: spm ones are runs, rpm ones are rides', () => {
    expect(activityOf({ unit: 'spm' })).toBe('run');
    expect(activityOf({ unit: 'SPM' })).toBe('run');
    expect(activityOf({ unit: 'RPM' })).toBe('cycle');
    expect(activityOf({ unit: 'rpm' })).toBe('cycle');
    expect(activityOf({})).toBe('run');
    expect(activityOf(null)).toBe('run');
    expect(activityOf(undefined)).toBe('run');
  });

  test('a saved activity wins over the unit', () => {
    expect(activityOf({ activity: 'walk', unit: 'spm' })).toBe('walk');
    expect(activityOf({ activity: 'recovery', unit: 'spm' })).toBe('recovery');
    expect(activityOf({ activity: 'swim', unit: 'spm' })).toBe('swim');
  });

  test('rubbish in the activity field falls back to the unit', () => {
    expect(activityOf({ activity: 'yoga', unit: 'rpm' })).toBe('cycle');
    expect(activityOf({ activity: 7, unit: 'spm' })).toBe('run');
    expect(activityOf({ activity: 'toString', unit: 'spm' })).toBe('run');
  });

  test('migrating a history file stamps every old record and keeps everything else', () => {
    const old = [
      { id: 'a', unit: 'spm', durationSec: 1800, samples: [{ t: 1, cadence: 170 }] },
      { id: 'b', unit: 'RPM', durationSec: 2400, samples: [] },
      { id: 'c', unit: 'spm', activity: 'walk', durationSec: 600, samples: [] },
    ];
    const migrated = migrateActivityField(old);
    expect(migrated.map((r) => r.activity)).toEqual(['run', 'cycle', 'walk']);
    expect(migrated[0]).toEqual({ ...old[0], activity: 'run' });
    expect(migrated[1]).toEqual({ ...old[1], activity: 'cycle' });
    expect(migrated[2]).toBe(old[2]);
    // The originals are not changed.
    expect(old[0]).not.toHaveProperty('activity');
  });

  test('migrating twice changes nothing the second time (same array back)', () => {
    const once = migrateActivityField([{ id: 'a', unit: 'spm' }, { id: 'b', unit: 'rpm' }]);
    expect(migrateActivityField(once)).toBe(once);
    expect(migrateActivityField([])).toEqual([]);
  });
});

describe('targets and words', () => {
  test('targets are kept inside the activity range', () => {
    expect(clampActivityTarget('walk', 500)).toBe(ACTIVITIES.walk.defaultRange[1]);
    expect(clampActivityTarget('walk', 1)).toBe(ACTIVITIES.walk.defaultRange[0]);
    expect(clampActivityTarget('walk', '104')).toBe(104);
    expect(clampActivityTarget('walk', 'abc')).toBe(ACTIVITIES.walk.defaultTarget);
    expect(clampActivityTarget('run', 170.4)).toBe(170);
    expect(isTargetAllowed('recovery', 80)).toBe(true);
    expect(isTargetAllowed('recovery', 170)).toBe(false);
    expect(isTargetAllowed('run', NaN)).toBe(false);
  });

  test('numbers are shown and spoken in plain words', () => {
    expect(formatRhythm('walk', 104.4)).toBe('104 steps/min');
    expect(spokenRhythm('walk', 104)).toBe('104 steps per minute');
    expect(spokenRhythm('cycle', 60)).toBe('60 pedal turns per minute');
    expect(spokenRhythm('swim', 30)).toBe('30 strokes per minute');
  });

  test('isActivityId', () => {
    expect(isActivityId('walk')).toBe(true);
    expect(isActivityId('bike')).toBe(false);
    expect(isActivityId('constructor')).toBe(false);
    expect(isActivityId(undefined)).toBe(false);
  });
});
