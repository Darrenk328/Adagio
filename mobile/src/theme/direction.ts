/**
 * The app's visual direction. Everything that makes Adagio look "calm" or
 * "energetic" is decided here; screens only use the names in design.ts and
 * the components in components/ui, so switching direction is one line.
 *
 * - calm: minimal, lots of space, light borders, medium weights. The
 *   "adagio" feel: unhurried, quiet, the number is the hero.
 * - energetic: bold colour blocks, big heavy type, tight spacing, pill
 *   buttons. Sporty.
 *
 * Both are on branches (alt/2.0/ui/calm, alt/2.0/ui/energetic) that differ
 * only in ACTIVE_DIRECTION below.
 */
export type DirectionName = 'calm' | 'energetic';

export const ACTIVE_DIRECTION: DirectionName = 'calm';

export type Direction = {
  name: DirectionName;
  /** Multiplies the spacing scale: calm is roomier. */
  spaceScale: number;
  radius: { sm: number; md: number; lg: number };
  /** Font weights for the type scale. */
  weight: { display: '700' | '800' | '900'; title: '600' | '700' | '800'; headline: '600' | '700'; overline: '600' | '800' };
  displaySize: number;
  /** Letter case of small labels: calm uses sentence case, energetic uses capitals. */
  overlineUppercase: boolean;
  /** Cards: a hairline border (calm) or a filled block with no border (energetic). */
  cardStyle: 'outlined' | 'filled';
  /** The hero block at the top of Home: quiet surface or a full colour block. */
  hero: 'quiet' | 'colour';
  /** Main buttons: gently rounded, or full pills. */
  buttonShape: 'rounded' | 'pill';
  buttonTextUppercase: boolean;
};

const DIRECTIONS: Record<DirectionName, Direction> = {
  calm: {
    name: 'calm',
    spaceScale: 1.15,
    radius: { sm: 12, md: 18, lg: 26 },
    weight: { display: '700', title: '600', headline: '600', overline: '600' },
    displaySize: 32,
    overlineUppercase: false,
    cardStyle: 'outlined',
    hero: 'quiet',
    buttonShape: 'rounded',
    buttonTextUppercase: false,
  },
  energetic: {
    name: 'energetic',
    spaceScale: 0.95,
    radius: { sm: 8, md: 12, lg: 16 },
    weight: { display: '900', title: '800', headline: '700', overline: '800' },
    displaySize: 40,
    overlineUppercase: true,
    cardStyle: 'filled',
    hero: 'colour',
    buttonShape: 'pill',
    buttonTextUppercase: true,
  },
};

export const direction: Direction = DIRECTIONS[ACTIVE_DIRECTION];
