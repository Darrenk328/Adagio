import type { BikeMatchMode } from './bikeMatching';

/**
 * What "Music follows" is set to before the rider changes it.
 *
 * '2x' = one beat per pedal stroke (each foot), '1x' = one beat per full
 * turn of the crank. This is the ONE line that differs between the
 * branches alt/1.3/bike/rpm-1x and alt/1.3/bike/rpm-2x; see
 * docs/overnight/notes/bike-mode.md for the comparison.
 */
export const DEFAULT_BIKE_MATCH_MODE: BikeMatchMode = '2x';
