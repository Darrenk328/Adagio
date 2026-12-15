#!/usr/bin/env node
// Runs on every `npm install` (the "postinstall" script in package.json).
//
// Makes `npx expo prebuild` refuse to run in this repo — including
// `--clean`, which deletes mobile/ios/ (and with it the hand-built Apple
// Watch target) BEFORE Expo loads app.json. That ordering is why the
// withNoPrebuild config plugin alone can't stop --clean: by the time any
// plugin runs, ios/ is already gone. (Expo's own safety net, a git-status
// prompt, is skipped in non-interactive terminals.)
//
// It inserts a check at the top of @expo/cli's prebuildAsync(): if the
// project contains a `.no-prebuild` marker file, print it and exit 1.
// Idempotent; re-applied after every install. If an Expo upgrade changes
// the code this hooks into, it warns loudly instead of failing the install
// — the config plugin still blocks plain `prebuild` in that case.

const fs = require('fs');
const path = require('path');

const MARKER = '/* ADAGIO_PREBUILD_GUARD */';
const ANCHOR = 'async function prebuildAsync(projectRoot, options) {';
const GUARD = `${ANCHOR}
    ${MARKER}
    {
        const guardFile = require("path").join(projectRoot, ".no-prebuild");
        if (require("fs").existsSync(guardFile)) {
            process.stderr.write(require("fs").readFileSync(guardFile, "utf8"));
            process.exit(1);
        }
    }`;

function warn(message) {
  console.warn(`\n⚠️  block-expo-prebuild: ${message}\n   \`npx expo prebuild --clean\` is NOT blocked. See CLAUDE.md -> "Never run".\n`);
}

let target;
try {
  target = require.resolve('@expo/cli/build/src/prebuild/prebuildAsync.js', { paths: [path.join(__dirname, '..')] });
} catch {
  warn('could not find @expo/cli in node_modules.');
  process.exit(0);
}

const source = fs.readFileSync(target, 'utf8');
if (source.includes(MARKER)) {
  process.exit(0); // already applied
}
if (!source.includes(ANCHOR)) {
  warn(`@expo/cli changed shape (no "${ANCHOR}" in ${target}).`);
  process.exit(0);
}
fs.writeFileSync(target, source.replace(ANCHOR, GUARD));
console.log('block-expo-prebuild: `expo prebuild` is now disabled for this repo.');
