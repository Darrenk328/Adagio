// Cleaning up song titles and artist names so that two spellings of the same
// song compare as equal.
//
// Every name gets two versions:
//   display - nice to show a person ("Beyoncé", "Don't Stop Me Now")
//   key     - for comparing ("beyonce", "dont stop me now")
//
// Why so much stripping? YouTube titles and playlist exports are full of
// extras that are not part of the song's name: "(Official Video)", "[4K]",
// "(feat. Somebody)", "- Remastered 2011". Music catalogues (Deezer, Apple
// Music) don't have those words, so searching with them finds nothing.
//
// Words that mean a DIFFERENT recording ("Live at...", "Remix", "Acoustic")
// are kept on purpose and reported as tags, so the matcher can avoid swapping
// the studio version for a live one.

export type VersionTag = 'live' | 'remix' | 'cover' | 'acoustic' | 'instrumental' | 'altered' | 'demo';

export type TitleInfo = {
  /** Cleaned for showing: noise removed, version words kept. */
  display: string;
  /** `display` with version words ("(Live at Wembley)") removed too. */
  base: string;
  /** Comparison key made from `base`. */
  key: string;
  tags: VersionTag[];
};

// Words that are never part of a song's name. Longer phrases come first so
// "official video" is eaten whole before the lone word "official".
const NOISE =
  String.raw`official\s+(?:music\s+|lyrics?\s+|hd\s+|4k\s+)?(?:video|audio|visuali[sz]er|mv|clip)` +
  String.raw`|(?:music|lyrics?)\s+video|with\s+lyrics|lyrics?|letra|official` +
  String.raw`|audio(?:\s+only)?|video(?:\s*clip)?|visuali[sz]er|m\/?v` +
  String.raw`|hd|hq|4k|8k|uhd|1080p|720p|full\s+(?:song|audio|video)` +
  String.raw`|explicit(?:\s+version)?|clean(?:\s+version)?` +
  String.raw`|(?:\d{4}\s+)?(?:digital(?:ly)?\s+)?remaster(?:ed)?(?:\s+\d{4})?(?:\s+version)?(?:\s+\d{4})?` +
  String.raw`|radio\s+edit|single\s+(?:version|edit)|album\s+version|original\s+(?:mix|version)` +
  String.raw`|mono|stereo|bonus\s+track|topic`;

const NOISE_RE = new RegExp(`\\b(?:${NOISE})\\b`, 'gi');
// The few noise phrases safe to remove even with no brackets around them.
const BARE_TRAILING_NOISE_RE =
  /\s+(?:official\s+(?:music\s+|lyrics?\s+)?(?:video|audio)|(?:music|lyrics?)\s+video|lyrics|hd|hq|4k)$/i;
const FEAT_BRACKET_RE = /\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]/gi;
const FEAT_BARE_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i;
const BRACKET_RE = /\s*[(\[]([^()\[\]]*)[)\]]/g;
const DASH_SUFFIX_RE = /\s+[-–—]\s+([^-–—]+)$/;
// Noise words that are also ordinary song names: "Clean" (Taylor Swift),
// "Video", "Lyrics", "Audio", "Mono", "Stereo"...
const NOISE_WORD_SONG_NAME_RE = /^(?:clean|explicit|video|lyrics?|audio|mono|stereo|official|topic)$/i;
const DASH_INSIDE_RE = /\s[-–—]\s|[–—]/;
const EMOJI_RE = /[\uD83C-\uD83E][\uDC00-\uDFFF]|[☀-➿]|️/g;

const VERSION_PATTERNS: [VersionTag, RegExp][] = [
  ['live', /\blive\b|\bunplugged\b|\bin\s+concert\b/i],
  ['remix', /\bremix(?:ed)?\b|\brmx\b|\bmix\b|\bedit\b|\bbootleg\b|\bmashup\b|\brework\b/i],
  ['cover', /\bcover(?:ed)?\b|\btribute\b|\bkaraoke\b|\bin\s+the\s+style\s+of\b/i],
  ['acoustic', /\bacoustic\b|\bstripped\b|\bpiano\s+version\b/i],
  ['instrumental', /\binstrumental\b/i],
  ['altered', /\bsped\s+up\b|\bslowed\b|\breverb\b|\bnightcore\b|\b8d\b/i],
  ['demo', /\bdemo\b/i],
];

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** True when the text is made only of noise words ("Official Video HD"). */
function isOnlyNoise(text: string): boolean {
  if (!text.trim()) return true;
  return text.replace(NOISE_RE, '').replace(/[\s/|,+&\-–—.!:]+/g, '') === '';
}

function tagsIn(text: string): VersionTag[] {
  return VERSION_PATTERNS.filter(([, re]) => re.test(text)).map(([tag]) => tag);
}

/**
 * Fold text for comparing: accents off, curly quotes straightened, fancy
 * dashes to "-", lower-case, single spaces. "Beyoncé" -> "beyonce".
 */
export function foldText(input: string): string {
  return collapse(
    input
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[‘’‚‛′´`]/g, "'")
      .replace(/[“”„‟″«»]/g, '"')
      .replace(/[‐-―−]/g, '-')
      .replace(/[øØ]/g, 'o')
      .replace(/[łŁ]/g, 'l')
      .replace(/[đĐ]/g, 'd')
      .replace(/ß/g, 'ss')
      .replace(/[æÆ]/g, 'ae')
      .replace(/[œŒ]/g, 'oe')
      .replace(/ı/g, 'i')
      .toLowerCase(),
  );
}

/**
 * Comparison key: folded, "&" becomes "and", punctuation removed.
 * Letters from any alphabet are kept (so Japanese or Cyrillic titles work).
 */
export function makeKey(input: string): string {
  return collapse(
    foldText(input)
      .replace(/&/g, ' and ')
      .replace(/'/g, '')
      .replace(/[!-/:-@\[-`{-~¡-¿ -⁯⸀-⹿　-〿＀-／]/g, ' '),
  );
}

/** Artist key: like makeKey, and "The Beatles" equals "Beatles". */
export function makeArtistKey(input: string): string {
  return makeKey(cleanArtist(input)).replace(/^the\s+/, '');
}

/**
 * Remove the noise from a song title but keep words that name a different
 * version (Live, Remix...). Never returns an empty string if the input had
 * any text: if everything looks like noise, the original is returned.
 *
 * `titleOnly: false` is for a whole YouTube video title, which may still be
 * "Artist - Title". Two things are then left alone:
 *  - a bare "ft. X", which can sit in the artist half;
 *  - a one-word ending such as "- Clean" when its dash is the only dash in
 *    the text. That dash is the artist/title separator and the word is the
 *    song's name ("Taylor Swift - Clean"), not noise to throw away.
 */
export function cleanTitle(input: string, titleOnly = true): string {
  const original = collapse(input.replace(EMOJI_RE, ' '));
  let t = original.replace(/\s+#[^\s#]+/g, ''); // hashtags: "#shorts"

  // "Artist - Song | Official Video": keep the part before the bar.
  const pipeParts = t.split(/\s*[|｜]\s*/).filter((p) => p && !isOnlyNoise(p));
  if (pipeParts.length > 0) t = pipeParts[0];

  t = t.replace(FEAT_BRACKET_RE, '');
  // Brackets holding only noise: "(Official Video)", "[4K]", "(Remastered 2011)".
  t = t.replace(BRACKET_RE, (whole, inner: string) => (isOnlyNoise(inner) ? '' : whole));
  t = t.replace(/\s*[(\[]\s*[)\]]/g, ''); // empty brackets left behind

  // Tails with no brackets: "- Remastered 2011", "- Radio Edit", "Official Video".
  for (let i = 0; i < 4; i++) {
    const before = t;
    const suffix = DASH_SUFFIX_RE.exec(t);
    // "Taylor Swift - Clean": the only dash, so "Clean" is the title. Stop here.
    if (!titleOnly && suffix && NOISE_WORD_SONG_NAME_RE.test(suffix[1].trim()) && !DASH_INSIDE_RE.test(t.slice(0, suffix.index))) break;
    if (suffix && isOnlyNoise(suffix[1])) t = t.slice(0, suffix.index);
    t = t.replace(BARE_TRAILING_NOISE_RE, '');
    if (t === before) break;
  }
  // "Titanium ft. Sia". Skipped for whole YouTube titles, where the "ft."
  // can sit in the artist half: "David Guetta ft. Sia - Titanium".
  if (titleOnly) t = t.replace(FEAT_BARE_RE, '');

  t = collapse(t).replace(/^["“”]+(.*?)["“”]+$/, '$1').replace(/[\s\-–—:|]+$/, '');
  t = collapse(t);
  return t || original;
}

/** Version words found in a (cleaned) title's brackets or "- suffix". */
export function versionTags(title: string): VersionTag[] {
  return analyzeTitle(title).tags;
}

/** Full breakdown of a title. See TitleInfo. */
export function analyzeTitle(input: string): TitleInfo {
  const display = cleanTitle(input);
  const tags = new Set<VersionTag>();
  let base = display.replace(BRACKET_RE, (whole, inner: string) => {
    const found = tagsIn(inner);
    found.forEach((tag) => tags.add(tag));
    return found.length > 0 ? '' : whole;
  });
  const suffix = DASH_SUFFIX_RE.exec(base);
  if (suffix) {
    const found = tagsIn(suffix[1]);
    if (found.length > 0) {
      found.forEach((tag) => tags.add(tag));
      base = base.slice(0, suffix.index);
    }
  }
  base = collapse(base) || display;
  return { display, base, key: makeKey(base), tags: Array.from(tags).sort() };
}

/**
 * Tidy an artist name or YouTube channel name: drops " - Topic" (YouTube's
 * auto-made artist channels), a "VEVO" ending, and any "feat. X" part.
 */
export function cleanArtist(input: string): string {
  let a = collapse(input.replace(EMOJI_RE, ' '));
  a = a.replace(/\s+-\s+Topic$/i, '');
  if (/VEVO$/.test(a) || /\svevo$/i.test(a)) {
    // "TaylorSwiftVEVO" -> "Taylor Swift"
    a = a.replace(/\s*VEVO$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  }
  a = a.replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|featuring)\s+[^)\]]*[)\]]/gi, '').replace(FEAT_BARE_RE, '');
  return collapse(a) || collapse(input);
}

/**
 * Split a credit like "A, B & C feat. D" into single artists. Used only for
 * comparing: full names are compared first, so "Simon & Garfunkel" still
 * matches itself as a whole.
 */
export function splitArtists(input: string): string[] {
  return collapse(input)
    .split(/\s*(?:,|;|&|\/|\bfeat\.?|\bft\.?|\bfeaturing\b|\bvs\.?|\bx\b|\band\b|\bwith\b)\s*/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
}

export type NormalizedTrack = {
  display: { artist: string; title: string };
  key: { artist: string; title: string; combined: string };
  /** Title without version words, for showing "base song" matches. */
  baseTitle: string;
  tags: VersionTag[];
};

/** Clean an (artist, title) pair in one go. */
export function normalizeTrack(artist: string, title: string): NormalizedTrack {
  const info = analyzeTitle(title);
  const displayArtist = cleanArtist(artist);
  const artistKey = makeArtistKey(artist);
  return {
    display: { artist: displayArtist, title: info.display },
    key: { artist: artistKey, title: info.key, combined: `${artistKey}|${info.key}` },
    baseTitle: info.base,
    tags: info.tags,
  };
}

export type YouTubeSplit = {
  artist: string;
  title: string;
  /** false when we had to guess (no "Artist - Title" shape, not a Topic channel). */
  confident: boolean;
};

function squash(s: string): string {
  return makeKey(s).replace(/\s+/g, '');
}

/**
 * Work out artist and title from a YouTube video title plus the name of the
 * channel that uploaded it.
 *
 *   "Queen – Bohemian Rhapsody (Official Video Remastered)" + "Queen Official"
 *   "Bohemian Rhapsody" + "Queen - Topic"   (auto-made "Topic" channel)
 *   "Yellow - Coldplay (Lyrics)" + "Coldplay"   (title first: channel tells us)
 */
export function splitYouTubeTitle(videoTitle: string, channel = ''): YouTubeSplit {
  const isTopic = /\s-\sTopic$/i.test(channel.trim());
  const isVevo = /VEVO$/i.test(channel.trim());
  const channelArtist = cleanArtist(channel).replace(/\s+(?:official|music|band|tv)$/i, '');
  const cleaned = cleanTitle(videoTitle, false);

  // Topic channels: the video title is exactly the song title.
  if (isTopic) return { artist: channelArtist, title: cleanTitle(cleaned), confident: true };

  const sep = /\s+[-–—]\s+|\s*[–—]\s*/.exec(cleaned);
  if (sep && sep.index > 0 && sep.index + sep[0].length < cleaned.length) {
    const left = cleaned.slice(0, sep.index).trim();
    const right = cleaned.slice(sep.index + sep[0].length).trim();
    const ch = squash(channelArtist);
    const leftIsChannel = ch.length > 1 && squash(left).includes(ch);
    // "Title - Artist": the right side starts with the channel's name.
    const rightIsChannel = ch.length > 1 && squash(right.split(/\s+[-–—]\s+/)[0]) === ch;
    if (rightIsChannel && !leftIsChannel) {
      return { artist: cleanArtist(right), title: cleanTitle(left), confident: true };
    }
    return { artist: cleanArtist(left), title: cleanTitle(right), confident: true };
  }

  // Artist "Title"
  const quoted = /^(.+?)\s+["“]([^"“”]+)["”]$/.exec(collapse(videoTitle.replace(BRACKET_RE, '')));
  if (quoted) return { artist: cleanArtist(quoted[1]), title: cleanTitle(quoted[2]), confident: true };

  // No separator: best guess is "the channel is the artist".
  return { artist: channelArtist, title: cleanTitle(cleaned), confident: isVevo && channelArtist.length > 0 };
}
