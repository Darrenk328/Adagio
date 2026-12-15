#!/usr/bin/env node
// The backend needs the same title-cleaning, fuzzy-matching and YouTube-link
// rules as the phone. Rather than writing them twice (and having the two
// copies slowly disagree), the TypeScript in mobile/src/playlistImport/ is
// the one true version, and this script turns it into plain JavaScript files
// in backend/src/services/importShared/.
//
//   node scripts/sync-import-shared.js           write the backend copies
//   node scripts/sync-import-shared.js --check   exit 1 if they are out of date
//
// `npm test` in mobile/ also checks they are up to date
// (src/playlistImport/__tests__/sharedSync.test.ts).

const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const FILES = ['normalize', 'fuzzy', 'youtubeLink'];
const SRC_DIR = path.join(__dirname, '..', 'src', 'playlistImport');
const OUT_DIR = path.join(__dirname, '..', '..', 'backend', 'src', 'services', 'importShared');

function build(name) {
  const source = fs.readFileSync(path.join(SRC_DIR, `${name}.ts`), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, newLine: ts.NewLineKind.LineFeed },
  });
  const header =
    `// GENERATED FILE - do not edit by hand.\n` +
    `// Made from mobile/src/playlistImport/${name}.ts by mobile/scripts/sync-import-shared.js.\n` +
    `// Change the .ts file, then run: cd mobile && node scripts/sync-import-shared.js\n\n`;
  // Node needs the ".js" on relative imports.
  return header + outputText.replace(/from '(\.\/[^']+)'/g, "from '$1.js'");
}

function expectedFiles() {
  return FILES.map((name) => ({ file: path.join(OUT_DIR, `${name}.js`), content: build(name) }));
}

module.exports = { expectedFiles };

if (require.main === module) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const { file, content } of expectedFiles()) {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (current === content) continue;
    stale++;
    if (check) console.error(`Out of date: ${path.relative(process.cwd(), file)}`);
    else {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(file, content);
      console.log(`Wrote ${path.relative(process.cwd(), file)}`);
    }
  }
  if (check && stale > 0) process.exit(1);
  if (!check && stale === 0) console.log('Backend copies already up to date.');
}
