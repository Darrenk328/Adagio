// The match report: what the import screen shows after matching
// ("38/45 found"), plus helpers for fitting a song's BPM to a cadence.

export type MatchStatus = 'matched' | 'fuzzy' | 'notFound';

/** Where a BPM number came from. 'file' = a Tempo column in the imported CSV. */
export type BpmSource = 'getsongbpm' | 'theaudiodb' | 'reccobeats' | 'deezer' | 'file';

/** One row of the report. The backend sends this shape (see api.ts). */
export type ImportedTrackResult = {
  /** Position in the list that was sent (0-based). */
  index: number;
  /** What the runner gave us (cleaned). */
  artist: string;
  title: string;
  status: MatchStatus;
  /** Use this for the Apple Music lookup (filter[isrc]). Null if unknown. */
  isrc: string | null;
  bpm: number | null;
  bpmSource: BpmSource | null;
  /** 0..1: how sure we are the catalogue song is the right one. */
  confidence: number;
  /** Short plain-English note, e.g. "Only a live version was found." */
  reason: string | null;
  /** The catalogue's own spelling, when a match was found. */
  matchedArtist: string | null;
  matchedTitle: string | null;
  durationSec: number | null;
};

export type MatchSummary = {
  total: number;
  matched: number;
  fuzzy: number;
  notFound: number;
  /** matched + fuzzy */
  found: number;
  withBpm: number;
  withIsrc: number;
  /** "38/45 found" */
  label: string;
  /** 0..100, whole number */
  percentFound: number;
};

export const MATCHED_CONFIDENCE = 0.9;
export const FUZZY_CONFIDENCE = 0.55;

/**
 * Turn a confidence number into a status. The backend already sends a
 * `status` for every row (use that); this is for scores worked out on the
 * phone, e.g. after an Apple Music title/artist search.
 */
export function statusFromConfidence(confidence: number): MatchStatus {
  if (confidence >= MATCHED_CONFIDENCE) return 'matched';
  if (confidence >= FUZZY_CONFIDENCE) return 'fuzzy';
  return 'notFound';
}

/** Count up a report for the headline ("38/45 found"). */
export function summarizeMatches(results: Pick<ImportedTrackResult, 'status' | 'bpm' | 'isrc'>[]): MatchSummary {
  const total = results.length;
  const matched = results.filter((r) => r.status === 'matched').length;
  const fuzzy = results.filter((r) => r.status === 'fuzzy').length;
  const found = matched + fuzzy;
  return {
    total,
    matched,
    fuzzy,
    notFound: total - found,
    found,
    withBpm: results.filter((r) => typeof r.bpm === 'number' && r.bpm > 0).length,
    withIsrc: results.filter((r) => !!r.isrc).length,
    label: `${found}/${total} found`,
    percentFound: total === 0 ? 0 : Math.round((found / total) * 100),
  };
}

/**
 * Change one row after the phone has looked the song up in Apple Music.
 * Found by ISRC = certain. Found by name search = fuzzy. Not in Apple
 * Music = notFound, whatever the backend thought.
 */
export function applyCatalogLookup<T extends ImportedTrackResult>(
  result: T,
  lookup: { found: boolean; via: 'isrc' | 'search' | null },
): T {
  if (!lookup.found) return { ...result, status: 'notFound', reason: 'Not in the Apple Music catalogue.' };
  if (lookup.via === 'isrc') return { ...result, status: result.status === 'notFound' ? 'matched' : result.status };
  return { ...result, status: 'fuzzy', reason: result.reason ?? 'Found by searching the title and artist.' };
}

export type CadenceMultiplier = 1 | 0.5 | 2;

export type CadenceFit = {
  /** The tempo a runner would feel: bpm, bpm/2 or bpm*2. */
  effectiveBpm: number;
  multiplier: CadenceMultiplier;
  /** How far effectiveBpm is from the cadence, in steps per minute. */
  distance: number;
};

/**
 * The three tempos a song can be run to: every beat, every other beat
 * (bpm/2) or two steps a beat (bpm*2). A 90 BPM song suits 180 steps/min.
 */
export function cadenceCandidates(bpm: number): { bpm: number; multiplier: CadenceMultiplier }[] {
  if (!(bpm > 0)) return [];
  return [
    { bpm, multiplier: 1 },
    { bpm: bpm / 2, multiplier: 0.5 },
    { bpm: bpm * 2, multiplier: 2 },
  ];
}

/**
 * Best of bpm, bpm/2, bpm*2 for a cadence, or null when none is within
 * `tolerance`. Same rule as the backend's matchTracksToCadence.
 */
export function bestCadenceFit(bpm: number | null | undefined, cadence: number, tolerance: number): CadenceFit | null {
  if (typeof bpm !== 'number') return null;
  let best: CadenceFit | null = null;
  for (const c of cadenceCandidates(bpm)) {
    const distance = Math.abs(c.bpm - cadence);
    if (distance <= tolerance && (!best || distance < best.distance)) {
      best = { effectiveBpm: c.bpm, multiplier: c.multiplier, distance };
    }
  }
  return best;
}
