import { HEADING_MAX_POINTS, HEADING_MAX_POINTS_SIMPLE, headingSize } from '../headingSize';

/** What the phone draws: the font size multiplied by the text-size setting. */
const shown = (base: number, scale: number, max?: number) => headingSize(base, scale, max) * scale;

describe('headingSize', () => {
  it('leaves a heading alone at the normal text size and at small sizes', () => {
    expect(headingSize(28, 1)).toBe(28);
    expect(shown(28, 0.82)).toBeCloseTo(28 * 0.82);
  });

  it('grows with Larger Text until the limit', () => {
    expect(shown(28, 1.35)).toBeCloseTo(37.8);
    expect(shown(28, 2)).toBeCloseTo(56);
  });

  it('stops at the limit at the largest setting', () => {
    expect(shown(28, 3.118)).toBeCloseTo(HEADING_MAX_POINTS);
    expect(shown(21, 3.118)).toBeCloseTo(HEADING_MAX_POINTS);
    expect(shown(34, 3.118, HEADING_MAX_POINTS_SIMPLE)).toBeCloseTo(HEADING_MAX_POINTS_SIMPLE);
  });

  it('never makes a heading smaller than it would be at the normal size', () => {
    for (const scale of [1, 1.5, 2, 3.118]) expect(shown(28, scale)).toBeGreaterThanOrEqual(28);
    expect(shown(80, 2, 58)).toBe(80);
  });

  it('copes with a missing or odd scale', () => {
    expect(headingSize(28, 0)).toBe(28);
    expect(headingSize(28, NaN)).toBe(28);
  });
});
