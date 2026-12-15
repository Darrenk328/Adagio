# Adagio mobile app

Expo SDK 51 / React Native 0.74 iPhone app, plus the watchOS companion app as an Xcode
target in `ios/`. It uses local native modules (`modules/`), so it runs as a **development
build**, not in Expo Go.

## ⚠️ Never run `npx expo prebuild`

Not even with `--clean` — that one deletes all of `ios/` first. `ios/` is committed and
contains a hand-built **Apple Watch target** that no config plugin can regenerate, so
prebuild would delete it. The command is blocked in this repo (config plugin
`plugins/withNoPrebuild.js` + a `postinstall` patch, `scripts/block-expo-prebuild.js`,
keyed on the `.no-prebuild` marker file). Make native changes in Xcode instead.

Details and recovery steps: [`../CLAUDE.md`](../CLAUDE.md) → "Never run".

## Run it

```bash
cp .env.example .env          # EXPO_PUBLIC_BACKEND_URL, EXPO_PUBLIC_SPOTIFY_CLIENT_ID
npm install                   # also applies the prebuild guard
cd ios && LANG=en_US.UTF-8 pod install && cd ..
npx expo start --dev-client   # Metro
```

Build and install from Xcode (`ios/Adagio.xcworkspace`, scheme **Adagio**, your device),
which also embeds and installs the Watch app. On a physical phone, point the dev client at
your Mac: shake → Configure Bundler → your Mac's hostname, port 8081.

## Layout

- `src/` — screens, navigation, contexts (auth, settings, live cadence, workout session/history)
- `modules/` — native modules: `apple-music`, `garmin-cadence`, `healthkit-cadence`, `spotify-remote`
- `plugins/` — config plugins (Info.plist entries, prebuild guard)
- `watch-app/` — mirror of the watchOS target's Swift sources (see its README)
- `ios/` — the Xcode project (committed; `Pods/` and `build/` are not)
