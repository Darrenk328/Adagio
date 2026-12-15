// Pulls the playlist id out of a pasted YouTube / YouTube Music link.
//
// Only public or unlisted playlists can be read (with an API key and no
// sign-in), so personal lists that need a login are refused here with a
// clear reason instead of failing later:
//   LM  = "Liked Music" (YouTube Music)      LL = "Liked videos"
//   WL  = "Watch later"                      RD... = auto-made mixes/radio

export type YouTubeLinkError =
  | 'empty'
  | 'notAUrl'
  | 'notYouTube'
  | 'noPlaylist' // a link to one video, with no playlist in it
  | 'likedMusic'
  | 'privateList' // Liked videos / Watch later
  | 'mix'
  | 'badId';

export type YouTubeLinkResult =
  | { ok: true; playlistId: string; canonicalUrl: string }
  | { ok: false; reason: YouTubeLinkError; message: string };

const MESSAGES: Record<YouTubeLinkError, string> = {
  empty: 'Paste a YouTube playlist link.',
  notAUrl: "That doesn't look like a link. Paste the playlist's Share link.",
  notYouTube: 'That link is not from YouTube or YouTube Music.',
  noPlaylist: 'That link is for a single video, not a playlist. Open the playlist and use Share > Copy link.',
  likedMusic: '"Liked Music" is private to your account and can\'t be read. Add the songs to a playlist, set it to Public or Unlisted, and paste that link.',
  privateList: "That list is private to your account and can't be read. Use a playlist set to Public or Unlisted.",
  mix: "That's an automatic YouTube mix, which changes each time and can't be imported. Save it as a playlist first.",
  badId: "The playlist id in that link doesn't look right. Copy the link again.",
};

const YOUTUBE_HOSTS = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];

function fail(reason: YouTubeLinkError): YouTubeLinkResult {
  return { ok: false, reason, message: MESSAGES[reason] };
}

function isYouTubeHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return YOUTUBE_HOSTS.some((base) => h === base || h.endsWith(`.${base}`));
}

function checkId(id: string): YouTubeLinkResult {
  if (id === 'LM') return fail('likedMusic');
  if (id === 'LL' || id === 'WL') return fail('privateList');
  if (/^RD/.test(id)) return fail('mix');
  if (!/^[A-Za-z0-9_-]{12,64}$/.test(id)) return fail('badId');
  return { ok: true, playlistId: id, canonicalUrl: `https://www.youtube.com/playlist?list=${id}` };
}

/** Read one query parameter without relying on URLSearchParams (patchy in React Native). */
function queryParam(query: string, name: string): string | null {
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    const key = eq < 0 ? part : part.slice(0, eq);
    if (key === name) {
      const value = eq < 0 ? '' : part.slice(eq + 1);
      try {
        return decodeURIComponent(value.replace(/\+/g, ' ')).trim();
      } catch {
        return value.trim();
      }
    }
  }
  return null;
}

/** Parse pasted text into a playlist id, or a reason it can't be used. */
export function parseYouTubePlaylistLink(input: string): YouTubeLinkResult {
  // People paste "Check this out: https://..." so take the first link-like word.
  const text = (input ?? '').trim();
  if (!text) return fail('empty');
  const word = text.split(/\s+/).find((w) => /^https?:\/\//i.test(w) || /^[\w-]+(\.[\w-]+)+\//.test(w)) ?? text;

  // A bare playlist id ("PLxxxxxxxx") is fine too.
  if (/^(PL|UU|FL|OLAK5uy_|LM$|LL$|WL$|RD)[A-Za-z0-9_-]*$/.test(word)) return checkId(word);

  const m = /^(?:(https?):\/\/)?([^/?#\s]+)([^?#\s]*)(?:\?([^#\s]*))?(?:#(\S*))?$/i.exec(word);
  if (!m || !m[2].includes('.') || m[2].includes('@')) return fail('notAUrl');
  const host = m[2].replace(/:\d+$/, '');
  if (!isYouTubeHost(host)) return fail('notYouTube');

  const path = m[3] ?? '';
  const list = queryParam(m[4] ?? '', 'list');
  if (list) return checkId(list);

  // YouTube Music "browse" links: /browse/VLPLxxxx
  const browse = /^\/browse\/VL([A-Za-z0-9_-]+)/.exec(path);
  if (browse) return checkId(browse[1]);
  if (/^\/playlist\/?$/.test(path)) return fail('badId');
  return fail('noPlaylist');
}
