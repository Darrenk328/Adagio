# Adagio — notes for Claude sessions

Cadence-matched running music: Expo/React Native iPhone app (`mobile/`), Node/Express
backend (`backend/`), watchOS companion app (Xcode target inside `mobile/ios/`), and a
Garmin Connect IQ app (`garmin-watch/`). `PROJECT_STATE.md` (if present) has the full
current-state report.

## Never run

### `npx expo prebuild` — with or without `--clean`

`mobile/ios/` is committed and contains a **hand-built Apple Watch target**
("Adagio Watch Connection Watch App": its embed build phase, entitlements and
Info.plist). No Expo config plugin generates it, so prebuild — which regenerates
`ios/` from `app.json` — deletes it. `--clean` is worse: it deletes all of `mobile/ios/`
*before* Expo even loads `app.json`.

This also applies to anything that runs prebuild for you (e.g. `npx expo run:ios` when
`ios/` is missing). Make native changes directly in `mobile/ios/` (Xcode, or careful
edits to `project.pbxproj` / `Info.plist`) instead.

It is blocked three ways — don't work around any of them:

1. `mobile/plugins/withNoPrebuild.js` (first plugin in `app.json`) throws on the
   `prebuild` command. Stops plain `prebuild`, not `--clean`.
2. `mobile/scripts/block-expo-prebuild.js`, run by `postinstall` after every
   `npm install`, patches `@expo/cli` so prebuild exits immediately when
   `mobile/.no-prebuild` exists. This is what stops `--clean`. If an Expo upgrade
   changes `@expo/cli`, the script warns during install — fix the script then.
3. `npm run prebuild` prints an error and exits.

If `ios/` ever does get damaged:

```bash
git checkout -- mobile/ios && git clean -fd mobile/ios
cd mobile/ios && LANG=en_US.UTF-8 pod install
```

The proper long-term fix is a config plugin that generates the Watch target (e.g. the
`@bacons/apple-targets` pattern). Only once that exists should the guards be removed —
deliberately, in one commit.

## Also worth knowing

- **Secrets never go in git.** `backend/.env`, `mobile/.env` and `garmin-watch/keys/`
  (the Garmin signing key — losing it blocks Connect IQ store updates) are gitignored.
  The GitHub repo is public.
- **Watch app source lives in two places**: `mobile/ios/Adagio Watch Connection Watch App/`
  (what Xcode builds) and `mobile/watch-app/` (mirror). Edit one, copy to the other.
- `pod install` needs a UTF-8 locale: `LANG=en_US.UTF-8 pod install`.
- Garmin app build: see `garmin-watch/README.md` (`monkeyc … -d fr55`), sideload the
  `.prg` to `GARMIN/APPS/` over USB.
