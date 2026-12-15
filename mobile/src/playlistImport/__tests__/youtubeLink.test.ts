import { YOUTUBE_TERMS_URL, YOUTUBE_BRAND_NAME } from '../constants';
import { parseYouTubePlaylistLink } from '../youtubeLink';

const ID = 'PLMOCKmockMOCKmockMOCKmockMOCKmock'; // made-up playlist id

function idOf(input: string) {
  const r = parseYouTubePlaylistLink(input);
  return r.ok ? r.playlistId : `ERR:${r.reason}`;
}

describe('parseYouTubePlaylistLink', () => {
  const good: string[] = [
    `https://www.youtube.com/playlist?list=${ID}`,
    `https://youtube.com/playlist?list=${ID}&si=MOCKsi123`,
    `https://music.youtube.com/playlist?list=${ID}&feature=shared`,
    `https://www.youtube.com/watch?v=MOCKvideo01&list=${ID}&index=3`,
    `https://youtu.be/MOCKvideo01?list=${ID}&si=abc`,
    `https://m.youtube.com/playlist?si=abc&list=${ID}`,
    `http://www.youtube.com/playlist?list=${ID}#top`,
    `youtube.com/playlist?list=${ID}`,
    `  https://www.youtube.com/playlist?list=${ID}  `,
    `Check out my running mix: https://music.youtube.com/playlist?list=${ID}`,
    `https://music.youtube.com/browse/VL${ID}`,
    `HTTPS://WWW.YOUTUBE.COM/playlist?list=${ID}`,
    ID,
  ];
  test.each(good)('accepts %s', (link) => {
    expect(idOf(link)).toBe(ID);
  });

  test('album playlists (OLAK5uy_) work', () => {
    const album = 'OLAK5uy_mockMOCKmockMOCKmockMOCKmockMOCKm';
    expect(idOf(`https://music.youtube.com/playlist?list=${album}`)).toBe(album);
  });
  test('gives a canonical link back', () => {
    const r = parseYouTubePlaylistLink(`https://youtu.be/MOCKvideo01?list=${ID}`);
    expect(r).toEqual({ ok: true, playlistId: ID, canonicalUrl: `https://www.youtube.com/playlist?list=${ID}` });
  });

  const bad: [string, string][] = [
    ['', 'empty'],
    ['   ', 'empty'],
    ['my playlist', 'notAUrl'],
    ['Queen - Bohemian Rhapsody', 'notAUrl'],
    [`https://open.spotify.com/playlist/${ID}`, 'notYouTube'],
    [`https://music.amazon.com/playlists/${ID}`, 'notYouTube'],
    [`https://notyoutube.com/playlist?list=${ID}`, 'notYouTube'],
    [`https://youtube.com.evil.example/playlist?list=${ID}`, 'notYouTube'],
    [`https://evil.example/?u=youtube.com/playlist?list=${ID}`, 'notYouTube'],
    ['https://www.youtube.com/watch?v=MOCKvideo01', 'noPlaylist'],
    ['https://youtu.be/MOCKvideo01?si=abc', 'noPlaylist'],
    ['https://www.youtube.com/@somechannel', 'noPlaylist'],
    ['https://music.youtube.com/playlist?list=LM', 'likedMusic'],
    ['https://www.youtube.com/playlist?list=LL', 'privateList'],
    ['https://www.youtube.com/playlist?list=WL', 'privateList'],
    ['https://www.youtube.com/watch?v=MOCKvideo01&list=RDMOCKvideo01', 'mix'],
    ['https://music.youtube.com/watch?v=MOCKvideo01&list=RDAMVMMOCKvideo01', 'mix'],
    ['https://www.youtube.com/playlist?list=RDCLAK5uy_mockmockmockmock', 'mix'],
    ['https://www.youtube.com/playlist?list=abc', 'badId'],
    ['https://www.youtube.com/playlist?list=', 'badId'],
    ['https://www.youtube.com/playlist?list=PL<script>alert(1)</script>', 'badId'],
    ['LM', 'likedMusic'],
  ];
  test.each(bad)('rejects %s as %s', (link, reason) => {
    expect(idOf(link)).toBe(`ERR:${reason}`);
  });

  test('every rejection has a message a person can read', () => {
    for (const [link] of bad) {
      const r = parseYouTubePlaylistLink(link);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(15);
    }
  });
  test('branding constants for the UI', () => {
    expect(YOUTUBE_TERMS_URL).toBe('https://www.youtube.com/t/terms');
    expect(YOUTUBE_BRAND_NAME).toBe('YouTube');
  });
});
