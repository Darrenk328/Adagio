// Voice loudness for spoken cues, separate from the music (direction
// section 4). Pure: the choices and the rule for which voice speaks.

export const CUE_VOLUME_CHOICES = [
  { value: 0.4, label: 'Quiet' },
  { value: 0.7, label: 'Medium' },
  { value: 1, label: 'Full' },
] as const;

/** The nearest choice to a saved value (older or hand-edited values land on one). */
export function cueVolumeChoice(volume: number): (typeof CUE_VOLUME_CHOICES)[number] {
  let best: (typeof CUE_VOLUME_CHOICES)[number] = CUE_VOLUME_CHOICES[CUE_VOLUME_CHOICES.length - 1];
  for (const c of CUE_VOLUME_CHOICES) if (Math.abs(c.value - volume) < Math.abs(best.value - volume)) best = c;
  return best;
}

/**
 * True when a cue has to go through Adagio's own voice (which has a
 * loudness) instead of the standard one (which is always full). At "Full",
 * and in a build without the own voice, nothing changes from 1.x.
 */
export function usesOwnVoice(volume: number | undefined, available: boolean): boolean {
  return available && volume != null && Number.isFinite(volume) && volume < 0.99;
}
