import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, splitYouTubeTitle } from '../src/services/importShared/normalize.js';

// Keep these cases the same as mobile/src/playlistImport/__tests__/normalize.test.ts.
for (const word of ['Clean', 'Video', 'Lyrics', 'Audio', 'Mono', 'Stereo']) {
  test(`a song really called "${word}" keeps its title`, () => {
    assert.equal(cleanTitle(`Taylor Swift - ${word}`, false), `Taylor Swift - ${word}`);
    assert.deepEqual(splitYouTubeTitle(`Taylor Swift - ${word}`, 'TaylorSwiftVEVO'), { artist: 'Taylor Swift', title: word, confident: true });
    assert.deepEqual(splitYouTubeTitle(`Taylor Swift - ${word} (Official Video)`, 'Some Uploader'), { artist: 'Taylor Swift', title: word, confident: true });
  });
}

test('noise after the real separator is still removed', () => {
  assert.deepEqual(splitYouTubeTitle('Taylor Swift - Style - Lyrics', 'Some Uploader'), { artist: 'Taylor Swift', title: 'Style', confident: true });
  assert.deepEqual(splitYouTubeTitle('Taylor Swift - Style - Clean', 'TaylorSwiftVEVO'), { artist: 'Taylor Swift', title: 'Style', confident: true });
  assert.deepEqual(splitYouTubeTitle('Queen - Under Pressure - Remastered 2011', 'Queen Official'), { artist: 'Queen', title: 'Under Pressure', confident: true });
  // On its own (not a whole video title), "- Clean" is still just a label.
  assert.equal(cleanTitle('Bad Blood - Clean'), 'Bad Blood');
  assert.equal(cleanTitle('Under Pressure - Remastered 2011', false), 'Under Pressure');
});
