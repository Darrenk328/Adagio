// "Is this catalogue song the one the runner meant?"
//
// Scores how alike two (artist, title) pairs are, from 0 to 1, and picks the
// best candidate from a list of search results.
//
// The important rule: a live recording, remix, cover, acoustic or sped-up
// version is NOT the same song for running (different tempo, different
// length). Those are only used when nothing else is found, and the result
// says so in `reason`.
//
// No library: Jaro-Winkler (good with typos and short names) averaged with
// letter-pair overlap (stops "Love" matching "Love Story").

import { analyzeTitle, makeArtistKey, makeKey, splitArtists, VersionTag } from './normalize';

/** Jaro-Winkler similarity of two strings, 0..1. */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aHit = new Array<boolean>(a.length).fill(false);
  const bHit = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(b.length - 1, i + range);
    for (let j = lo; j <= hi; j++) {
      if (!bHit[j] && a[i] === b[j]) {
        aHit[i] = bHit[j] = true;
        matches++;
        break;
      }
    }
  }
  if (matches === 0) return 0;
  let swaps = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aHit[i]) continue;
    while (!bHit[k]) k++;
    if (a[i] !== b[k]) swaps++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - swaps / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Share of letter pairs two strings have in common (Dice), 0..1. */
export function bigramDice(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let shared = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = counts.get(g) ?? 0;
    if (n > 0) {
      counts.set(g, n - 1);
      shared++;
    }
  }
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

function sortTokens(s: string): string {
  return s.split(' ').sort().join(' ');
}

/** Similarity of two comparison keys (see normalize.makeKey), 0..1. */
export function keySimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const direct = (jaroWinkler(a, b) + bigramDice(a, b)) / 2;
  // Word order shouldn't matter much: "Hova Jay-Z" vs "Jay-Z Hova".
  const sa = sortTokens(a);
  const sb = sortTokens(b);
  const sorted = sa === sb ? 0.98 : (jaroWinkler(sa, sb) + bigramDice(sa, sb)) / 2;
  return Math.max(direct, sorted);
}

/** How alike two artist credits are. "Queen" matches "Queen & David Bowie". */
export function artistSimilarity(a: string, b: string): number {
  const ka = makeArtistKey(a);
  const kb = makeArtistKey(b);
  if (!ka || !kb) return 0;
  let best = keySimilarity(ka, kb);
  if (best >= 0.999) return 1;
  // One of the credited artists matches: good, but not quite "identical".
  for (const pa of [a, ...splitArtists(a)]) {
    for (const pb of [b, ...splitArtists(b)]) {
      const s = keySimilarity(makeArtistKey(pa), makeArtistKey(pb));
      best = Math.max(best, Math.min(s, 0.95));
    }
  }
  return best;
}

export type TrackRef = { artist: string; title: string };

export type MatchVerdict = 'exact' | 'fuzzy' | 'none';

export type MatchReason =
  | 'exact' // same song, same version
  | 'closeSpelling' // small spelling differences
  | 'titleOnly' // no artist was given; matched on the title alone
  | 'versionFallback' // only a different version (live/remix...) exists
  | 'tooDifferent' // best candidate isn't close enough
  | 'noCandidates';

export type MatchScore = {
  /** 0..1 overall. */
  score: number;
  titleScore: number;
  artistScore: number;
  /** Version words on one side but not the other ("live", "remix"...). */
  versionDifference: VersionTag[];
  verdict: MatchVerdict;
  reason: MatchReason;
  /** Plain-English explanation for the match report. */
  detail: string;
};

const EXACT_TITLE = 0.97;
const EXACT_ARTIST = 0.9;
const FUZZY_SCORE = 0.82;
const FUZZY_TITLE = 0.78;
const FUZZY_ARTIST = 0.6;
/** A different version's score is multiplied by this, so same-version wins. */
const VERSION_PENALTY = 0.7;

function describeTags(tags: VersionTag[]): string {
  const names: Record<VersionTag, string> = {
    live: 'live',
    remix: 'remix',
    cover: 'cover',
    acoustic: 'acoustic',
    instrumental: 'instrumental',
    altered: 'sped-up/slowed',
    demo: 'demo',
  };
  return tags.map((t) => names[t]).join(', ');
}

/** Score one candidate against what the runner asked for. */
export function scoreMatch(wanted: TrackRef, candidate: TrackRef): MatchScore {
  const w = analyzeTitle(wanted.title);
  const c = analyzeTitle(candidate.title);
  const titleScore = keySimilarity(w.key, c.key);
  const hasArtist = makeKey(wanted.artist) !== '';
  const artistScore = hasArtist ? artistSimilarity(wanted.artist, candidate.artist) : 0;
  const versionDifference = [...w.tags.filter((t) => !c.tags.includes(t)), ...c.tags.filter((t) => !w.tags.includes(t))];

  const raw = hasArtist ? 0.6 * titleScore + 0.4 * artistScore : titleScore * 0.9;
  const closeEnough = hasArtist
    ? raw >= FUZZY_SCORE && titleScore >= FUZZY_TITLE && artistScore >= FUZZY_ARTIST
    : titleScore >= 0.92;

  if (!closeEnough) {
    return { score: raw, titleScore, artistScore, versionDifference, verdict: 'none', reason: 'tooDifferent', detail: 'Not close enough to be the same song.' };
  }
  if (versionDifference.length > 0) {
    return {
      score: raw * VERSION_PENALTY,
      titleScore,
      artistScore,
      versionDifference,
      verdict: 'fuzzy',
      reason: 'versionFallback',
      detail: `Same song but a different version (${describeTags(versionDifference)}).`,
    };
  }
  if (!hasArtist) {
    return { score: raw, titleScore, artistScore, versionDifference, verdict: 'fuzzy', reason: 'titleOnly', detail: 'Matched on the title only (no artist given).' };
  }
  if (titleScore >= EXACT_TITLE && artistScore >= EXACT_ARTIST) {
    return { score: raw, titleScore, artistScore, versionDifference, verdict: 'exact', reason: 'exact', detail: 'Same title and artist.' };
  }
  return { score: raw, titleScore, artistScore, versionDifference, verdict: 'fuzzy', reason: 'closeSpelling', detail: 'Very similar title and artist.' };
}

export type BestMatch<T extends TrackRef> = MatchScore & {
  /** Position in the candidates list, or -1 when nothing matched. */
  index: number;
  candidate: T | null;
};

/**
 * Pick the best candidate. Same-version candidates always beat
 * different-version ones (their score is cut by VERSION_PENALTY), so a
 * "Live at..." result is only returned when no studio version is in the list.
 */
export function pickBestMatch<T extends TrackRef>(wanted: TrackRef, candidates: T[]): BestMatch<T> {
  let best: BestMatch<T> | null = null;
  candidates.forEach((candidate, index) => {
    const s = scoreMatch(wanted, candidate);
    if (s.verdict === 'none') return;
    if (!best || s.score > best.score) best = { ...s, index, candidate };
  });
  if (best) return best;
  return {
    index: -1,
    candidate: null,
    score: 0,
    titleScore: 0,
    artistScore: 0,
    versionDifference: [],
    verdict: 'none',
    reason: candidates.length === 0 ? 'noCandidates' : 'tooDifferent',
    detail: candidates.length === 0 ? 'No results.' : 'None of the results were close enough.',
  };
}
