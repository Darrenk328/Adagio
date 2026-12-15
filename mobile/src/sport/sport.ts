// Everything that is different between a run and a bike ride, in one place:
// units, default targets, the words the coach says, icons, and which
// cadence sources can be used. Pure data (no React), so it can be tested
// and used anywhere.
//
// Why a table instead of `if (sport === 'bike')` all over the app: the old
// dormant cycling code did it the second way, and the unit label, default
// target and cue words ended up spread over five screens.

export type Sport = 'run' | 'bike';

export const SPORTS: readonly Sport[] = ['run', 'bike'];

/**
 * Cadence sources as the sport table sees them. Same names as
 * `CadenceSource` in SettingsContext, plus 'bleSensor' (the Bluetooth
 * sensor source the lead is adding). Kept as its own type so this file
 * doesn't pull React in.
 */
export type SportCadenceSource = 'none' | 'garmin' | 'healthkit' | 'appleWatch' | 'bleSensor';

/** The three coaching cues (same names as CoachCue in cadenceCoach.ts). */
export type SportCue = 'faster' | 'slower' | 'onTarget';

/** The screen-colour zones (same names as CadenceZone, minus 'none'). */
export type SportZone = 'onTarget' | 'tooSlow' | 'tooFast';

export type SportConfig = {
  sport: Sport;
  /** Button label: "Run" / "Bike". */
  label: string;
  /** "run" / "ride", for sentences like "End ride?". */
  workoutNoun: string;
  /** True while the sport is still being tested: shows a "beta" tag. */
  beta: boolean;
  /** Short unit after a number: "spm" / "rpm". */
  unitLabel: string;
  /** What VoiceOver and spoken text say instead of the short unit. */
  spokenUnit: string;
  /** Label above the target box. */
  targetLabel: string;
  defaultTarget: number;
  /** Targets outside this are almost certainly a typo. */
  range: { min: number; max: number };
  /** How far off target (in the sport's own unit) still counts as on target. */
  defaultTolerance: number;
  /** Quick-pick targets. */
  presets: readonly number[];
  /**
   * Below this the person isn't really running / pedalling, so no cues.
   * (Running uses 60 today: MIN_RUNNING_CADENCE in cadenceCoach.ts.)
   */
  minActiveCadence: number;
  /** What the voice says. */
  spokenCues: Record<SportCue, string>;
  /** Big words on the cue banner. */
  bannerTitles: Record<SportCue, string>;
  /** Words on Pulse Mode's full-screen colours. */
  zoneWords: Record<SportZone, string>;
  /** Ionicons names. */
  icon: string;
  iconOutline: string;
  /** Cadence sources that report this sport's cadence. */
  cadenceSources: readonly SportCadenceSource[];
  /** One line about what you need, shown when no usable source is set up. */
  sensorNeededCopy: string;
  /** Strava's `sport_type` for uploads. */
  stravaSportType: 'Run' | 'Ride';
  /** The `Sport="…"` value in a TCX file. */
  tcxSport: 'Running' | 'Biking';
  /** Default Strava activity name. */
  stravaName: string;
  /** The name the older code uses for this sport ('running' | 'cycling'). */
  legacyActivity: 'running' | 'cycling';
};

export const BIKE_SENSOR_NEEDED = 'Bike mode needs a Bluetooth cadence sensor on your crank.';

export const SPORT_CONFIG: Record<Sport, SportConfig> = {
  run: {
    sport: 'run',
    label: 'Run',
    workoutNoun: 'run',
    beta: false,
    unitLabel: 'spm',
    spokenUnit: 'steps per minute',
    targetLabel: 'Target cadence',
    defaultTarget: 170,
    range: { min: 120, max: 220 },
    defaultTolerance: 5,
    presets: [150, 160, 170, 180],
    minActiveCadence: 60,
    spokenCues: {
      faster: 'Pick up the pace a bit.',
      slower: 'Ease off the pace a bit.',
      onTarget: 'Back on target',
    },
    bannerTitles: { faster: 'Speed up', slower: 'Slow down', onTarget: 'Back on target' },
    zoneWords: { onTarget: 'On target', tooSlow: 'Speed up', tooFast: 'Slow down' },
    icon: 'walk',
    iconOutline: 'walk-outline',
    cadenceSources: ['garmin', 'appleWatch', 'healthkit', 'bleSensor'],
    sensorNeededCopy: 'Pick a cadence source in Settings to get live coaching.',
    stravaSportType: 'Run',
    tcxSport: 'Running',
    stravaName: 'Run with Adagio',
    legacyActivity: 'running',
  },
  bike: {
    sport: 'bike',
    label: 'Bike',
    workoutNoun: 'ride',
    beta: false,
    unitLabel: 'rpm',
    spokenUnit: 'revolutions per minute',
    targetLabel: 'Target RPM',
    defaultTarget: 85,
    range: { min: 50, max: 130 },
    defaultTolerance: 5,
    presets: [70, 80, 85, 90, 100],
    // The crank sensor reports 0 below about 20 rpm (see ble-sensors notes),
    // and nobody holds a target that slow.
    minActiveCadence: 20,
    spokenCues: { faster: 'Spin faster.', slower: 'Ease off.', onTarget: 'Back on target' },
    bannerTitles: { faster: 'Spin faster', slower: 'Ease off', onTarget: 'Back on target' },
    zoneWords: { onTarget: 'On target', tooSlow: 'Spin faster', tooFast: 'Ease off' },
    icon: 'bicycle',
    iconOutline: 'bicycle-outline',
    // Watches and the phone count steps, not crank turns. Only a sensor on
    // the crank knows RPM.
    cadenceSources: ['bleSensor'],
    sensorNeededCopy: BIKE_SENSOR_NEEDED,
    stravaSportType: 'Ride',
    tcxSport: 'Biking',
    stravaName: 'Ride with Adagio',
    legacyActivity: 'cycling',
  },
};

export function sportConfig(sport: Sport): SportConfig {
  return SPORT_CONFIG[sport];
}

export function isSport(value: unknown): value is Sport {
  return value === 'run' || value === 'bike';
}

/** Can this cadence source coach this sport? ('none' never can.) */
export function sourceWorksForSport(sport: Sport, source: SportCadenceSource): boolean {
  return SPORT_CONFIG[sport].cadenceSources.includes(source);
}

/** True when the number is a believable target for the sport. */
export function isTargetInRange(sport: Sport, target: number): boolean {
  const { min, max } = SPORT_CONFIG[sport].range;
  return Number.isFinite(target) && target >= min && target <= max;
}

/** Rounds and squeezes a target into the sport's range. Rubbish in gives the default. */
export function clampTarget(sport: Sport, target: unknown): number {
  const { range, defaultTarget } = SPORT_CONFIG[sport];
  const n = typeof target === 'string' && target.trim() !== '' ? Number(target) : target;
  if (typeof n !== 'number' || !Number.isFinite(n)) return defaultTarget;
  return Math.max(range.min, Math.min(range.max, Math.round(n)));
}

/** "85 rpm" */
export function formatCadence(sport: Sport, value: number): string {
  return `${Math.round(value)} ${SPORT_CONFIG[sport].unitLabel}`;
}

/** "85 revolutions per minute", for VoiceOver. */
export function spokenCadence(sport: Sport, value: number): string {
  return `${Math.round(value)} ${SPORT_CONFIG[sport].spokenUnit}`;
}

/** Old records and route params only carry a unit string ("spm" / "RPM"). */
export function sportFromUnit(unit: string | undefined | null): Sport {
  return (unit ?? '').toLowerCase() === 'rpm' ? 'bike' : 'run';
}

/** The older code's 'running' | 'cycling' to a Sport, and back via config.legacyActivity. */
export function sportFromLegacyActivity(activity: 'running' | 'cycling'): Sport {
  return activity === 'cycling' ? 'bike' : 'run';
}
