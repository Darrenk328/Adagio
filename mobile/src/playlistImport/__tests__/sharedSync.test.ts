// The backend uses generated JavaScript copies of normalize / fuzzy /
// youtubeLink. This test fails if someone changes the TypeScript and forgets
// to regenerate them (cd mobile && node scripts/sync-import-shared.js).
import * as fs from 'fs';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { expectedFiles } = require('../../../scripts/sync-import-shared.js') as {
  expectedFiles: () => { file: string; content: string }[];
};

test('backend/src/services/importShared is up to date with the TypeScript', () => {
  const files = expectedFiles();
  expect(files).toHaveLength(3);
  for (const { file, content } of files) {
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8') === content).toBe(true);
  }
});
