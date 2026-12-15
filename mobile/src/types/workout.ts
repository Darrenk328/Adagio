export type Segment = {
  id: string;
  label: string;
  /** How long the segment lasts. For a distance segment this is an estimate, used when no distance is available. */
  durationSec: number;
  /** Cadence target (spm, or rpm for a ride). For an easy segment it is only what the metronome plays. */
  target: number;
  /** When set, the segment ends after this many metres (needs GPS or a watch that reports distance). */
  distanceMeters?: number;
  /** "Easy, no target": no speed up / slow down cues during this segment. */
  easy?: boolean;
  /** This segment's own tolerance, instead of the workout's. */
  tolerance?: number;
  /** Saved runs only: when this segment really began, in seconds on the workout clock. */
  startedAtSec?: number;
  /** Saved runs only, on the last segment: when the whole set of segments was finished. */
  endedAtSec?: number;
};
