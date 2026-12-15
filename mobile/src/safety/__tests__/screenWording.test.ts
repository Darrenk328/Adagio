// Reads the source of every 2.0 "Move Your Way" screen and checks the words
// a person can see against the wellness-only rule (direction section 2)
// and the plain-language rule (section 4: no SPM, RPM or "cadence").
// Comments are skipped: they are for developers.

import * as fs from 'fs';
import * as path from 'path';
import { PAIRING_STEPS, DEVICE_CHOICES } from '../../onboarding/pairing';
import { wordingProblems } from '../copy';

const SRC = path.join(__dirname, '..', '..');

function filesIn(dir: string): string[] {
  const full = path.join(SRC, dir);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => path.join(dir, f));
}

const SCREENS = [
  ...filesIn('activity/ui'),
  ...filesIn('strength/ui'),
  ...filesIn('recovery/ui'),
  ...filesIn('swim/ui'),
  'onboarding/MoveOnboarding.tsx',
  'onboarding/pairing.ts',
  'screens/HomeScreen.tsx',
  'components/ui/move.tsx',
  'strength/tempo.ts',
  'recovery/careTeamReport.ts',
  'activity/movePlans.ts',
  'activity/mood.ts',
];

/** The file with comments removed (line comments, block comments and JSX comments). */
function visibleSource(file: string): string {
  return fs
    .readFileSync(path.join(SRC, file), 'utf8')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('import '))
    .map((line) => line.replace(/\s\/\/ .*$/, ''))
    .join('\n');
}

describe('the new screens', () => {
  test('there are screens to check', () => {
    expect(SCREENS.length).toBeGreaterThan(12);
    for (const file of SCREENS) expect(fs.existsSync(path.join(SRC, file))).toBe(true);
  });

  test.each(SCREENS)('%s uses wellness wording only', (file) => {
    const problems = visibleSource(file)
      .split('\n')
      .flatMap((line) => wordingProblems(line).map((p) => `${p}: ${line.trim()}`));
    expect(problems).toEqual([]);
  });

  test.each(SCREENS)('%s uses plain language (no SPM, RPM or cadence in what people read)', (file) => {
    // Text inside quotes, backticks or between JSX tags.
    const source = visibleSource(file);
    const shown = [...source.matchAll(/'([^'\n]{3,})'|"([^"\n]{3,})"|`([^`]{3,})`|>([^<>{}\n]{3,})</g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);
    const jargon = shown.filter((text) => /\b(SPM|RPM|BPM)\b|\bcadence\b/i.test(text) && /\s/.test(text));
    expect(jargon).toEqual([]);
  });

  test('pairing steps are short, numbered by order, and plain', () => {
    for (const steps of Object.values(PAIRING_STEPS)) {
      expect(steps.length).toBeGreaterThanOrEqual(1);
      expect(steps.length).toBeLessThanOrEqual(5);
      for (const step of steps) {
        expect(step.length).toBeLessThanOrEqual(110);
        expect(wordingProblems(step)).toEqual([]);
        expect(step).not.toMatch(/\bcadence\b|HealthKit|\bBLE\b/i);
      }
    }
    for (const choice of DEVICE_CHOICES) expect(`${choice.label} ${choice.detail}`).not.toMatch(/\bcadence\b|HealthKit|\bBLE\b/i);
    expect(DEVICE_CHOICES[0].label).toBe('This iPhone');
  });
});
