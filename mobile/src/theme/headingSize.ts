/**
 * Headings stop growing at a set size.
 *
 * Body text follows the phone's Larger Text setting all the way up. Headings
 * start out large, so at the biggest settings an unlimited heading filled the
 * whole screen (seen in the simulator: "How would you like to move?" pushed
 * every button off Home). iOS's own largest heading is about 58 points at the
 * largest setting, so ours stop there too.
 */
export const HEADING_MAX_POINTS = 58;
/** Simple view starts larger, so it is allowed a little more. */
export const HEADING_MAX_POINTS_SIMPLE = 68;

/**
 * The font size to give a heading so that, after the phone multiplies it by
 * `fontScale`, it is drawn at `base × fontScale` points but never more than
 * `maxPoints`. A heading whose base size is already above the limit keeps its base size.
 */
export function headingSize(base: number, fontScale: number, maxPoints: number = HEADING_MAX_POINTS): number {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const shown = Math.min(base * scale, Math.max(maxPoints, base));
  return shown / scale;
}
