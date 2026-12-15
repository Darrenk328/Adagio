/**
 * How the gentle coach talks. Two tones were built so Darren can pick
 * (docs/overnight/2.0-move/ALTERNATIVES.md):
 *
 * - warm: full, kind sentences, and a kind word every few steady minutes.
 * - minimal: a few words only when something needs saying, and otherwise
 *   quiet. No kind words in between.
 *
 * Both follow the same safety rules (safety/gentleDefaults.ts): the same
 * gap between cues, the same ceiling, never "push". Only the words differ.
 *
 * The branches alt/2.0-move/coach/warm and alt/2.0-move/coach/minimal
 * differ only in this line.
 */
export type CoachTone = 'warm' | 'minimal';

export const COACH_TONE: CoachTone = 'minimal';
