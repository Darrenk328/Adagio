// The wording rule (docs/DIRECTION-2.0.md, section 2): Adagio is a wellness
// app and must never read like a medical one. This test reads every
// user-facing string in the copy file and the activity table. Screens and
// plans add their own strings to the check through collectStrings().

import { ACTIVITIES } from '../../activity/activity';
import * as copy from '../copy';
import { wordingProblems } from '../copy';
import { sessionCoaching } from '../safety';

/** Every string anywhere inside a value. */
export function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === 'object' && !(value instanceof RegExp)) Object.values(value).forEach((v) => collectStrings(v, out));
  return out;
}

describe('wellness wording only', () => {
  test('the checker catches medical wording', () => {
    for (const bad of [
      'A rehab app for your knee',
      'Physical therapy at home',
      'Treats Parkinson’s',
      'Clinically proven to help',
      'Doctor recommended',
      'Your gait suggests a diagnosis',
      'Reduces symptoms of anxiety',
      'Helps after a stroke',
      'Push harder!',
      'Keep your streak alive',
    ]) {
      expect(wordingProblems(bad).length).toBeGreaterThan(0);
    }
  });

  test('the checker allows the approved wording', () => {
    for (const fine of [
      'Helps you walk more steadily',
      'Gentle movement for your recovery, with your care team’s okay',
      'Supports your mood and wellbeing',
      'Music makes movement more enjoyable',
      'Check with your doctor or physical therapist before starting.',
      '30 strokes per minute',
      'One beat per pedal stroke',
      'Stroke rate',
    ]) {
      expect(wordingProblems(fine)).toEqual([]);
    }
  });

  test('every sentence in the copy file is wellness wording', () => {
    const { BANNED_WORDING: _banned, wordingProblems: _fn, ...sentences } = copy;
    for (const text of collectStrings(sentences)) {
      expect({ text, problems: wordingProblems(text) }).toEqual({ text, problems: [] });
    }
  });

  test('every word in the activity table is wellness wording', () => {
    const strings = collectStrings(ACTIVITIES).concat(collectStrings(sessionCoaching('cycle', { gentle: true })));
    for (const text of strings) {
      expect({ text, problems: wordingProblems(text) }).toEqual({ text, problems: [] });
    }
  });

  test('the summary after "Feeling unwell? Stop now" does not praise or invite the person back', () => {
    for (const text of [copy.UNWELL_SUMMARY_TITLE, copy.UNWELL_SUMMARY]) {
      expect(wordingProblems(text)).toEqual([]);
      expect(text).not.toMatch(/well done|lovely|nice|great|next time/i);
    }
  });

  test('the required sentences are word for word', () => {
    expect(copy.WELLNESS_DISCLAIMER).toBe(
      'Adagio is for general wellness, not medical advice. If you have a health condition, have recently been in the hospital, or are recovering from an injury, check with your doctor or physical therapist before starting.',
    );
    expect(copy.RECOVERY_ACKNOWLEDGEMENT).toBe('I’ve checked with my doctor or physical therapist that walking or light exercise is okay for me.');
    expect(copy.UNWELL_MESSAGE).toBe(
      'If you feel chest pain, dizziness or shortness of breath, stop and get medical help. In an emergency call 911 (or your local emergency number).',
    );
    expect(copy.SUPPORT_LINE).toBe('If you’re struggling, talk to someone you trust or a professional.');
    expect(copy.SUPPORT_RESOURCE.url).toBe('https://988lifeline.org');
    expect(copy.SWIM_SAFETY).toBe('Swim where there’s a lifeguard, and never swim alone.');
    expect(copy.PITCH).toBe(
      'Adagio connects physical fitness and mental wellbeing through music, helping everyone, from older adults on a daily walk to people building strength after an injury or hospital stay, move more and enjoy it.',
    );
  });

  test('"doctor" and "physical therapist" only appear in "check with…" sentences or the sample-content note', () => {
    const { BANNED_WORDING: _banned, wordingProblems: _fn, ...sentences } = copy;
    const strings = collectStrings(sentences).concat(collectStrings(ACTIVITIES));
    for (const text of strings) {
      if (/doctor|physical therapist/i.test(text)) {
        expect(text).toMatch(/check(ed)? with (your|my) doctor|reviewed by a physical therapist/i);
      }
    }
  });
});
