# Secrets scan of the git history (1.2-F)

Run on 2026-11-16 from the `wip/1.2/hack-club-readiness` worktree.

## Result

**No secrets found.** Nothing to rotate. No API key, client secret, token, password or
private key appears in any commit on any branch, and no real `.env` file or key file was
ever committed.

This report never includes secret text. The scan commands printed only the commit, file,
kind of key and the *shape* of a value (for example "hex, 32 characters"), never the value.

## What was scanned

- **122 commits**, reachable from every ref (`--all`): 10 local branches (`main`,
  `release/1.2`, `release-1.1`, `release-1.0`, `apple-music-integration`, `pulse-mode`,
  `plan-2.0`, `fix-watch-bundle-id`, `backup/fixes-2026-10-18`, this branch), the 4
  `origin/*` remote branches, and the 1 tag (`overnight-start`). There are no stashes.
- Not covered: commits that are no longer reachable from any ref (for example, branches
  deleted in the past), and anything outside git such as local `.env` files, which were
  deliberately not opened.

## Findings

| File | Commit | Kind | Action |
|---|---|---|---|
| (none) | - | API keys, client secrets, tokens, passwords, private keys | Nothing to do |
| `backend/.env.example` | `a5cba71` | Example env file. Secret-named variables have always been empty. The only values ever present were a port number and the app's redirect URI. | Fine |
| `mobile/.env.example` | `a5cba71` | Example env file. The only value ever present was a localhost-style backend URL. | Fine |
| `mobile/ios/.xcode.env` | (current tree) | Standard React Native file that sets the Node binary path. Not a secret. | Fine |
| `mobile/package-lock.json` | `5a167b8` | The word "tokens" in the package name `js-tokens`. False positive. | Fine |

### Public identifiers (not secrets)

| File | Commit | Kind | Action |
|---|---|---|---|
| `garmin-watch/manifest.xml` | `c3e016d` | Garmin Connect IQ app id (a UUID, also visible in the store URL) | Public identifier, fine |
| `mobile/ios/Adagio.xcodeproj/project.pbxproj`, `mobile/app.json`, docs | several | Apple bundle IDs and the Apple Developer team ID | Public identifier, fine |
| `mobile/src/config.ts`, READMEs | several | App Store app id, Connect IQ store URL, hosted backend URL, `adagio://` redirect URIs | Public identifier, fine |
| (none) | - | Spotify client ID. It is read from the environment and was never hard-coded. It would be a public identifier anyway. | Fine |

### Personal information (not secrets, but worth a look)

| File | Commit | Kind | Action |
|---|---|---|---|
| `docs/connect-iq-store-listing.md` | `26143a7` | A personal Gmail address, used as the support email (4 mentions) | Check: it is already the public support contact in the stores, so probably fine. Swap for a dedicated support address if you would rather not have it in a showcase repo. |
| every commit | all 122 | Commit author email (a Gmail address) | Check: normal for git, visible on GitHub. GitHub's "keep my email private" setting only affects future commits. |
| `mobile/.env.example` (older versions), `docs/app-store-listing.md` | `a5cba71` and later | The Mac's hostname in an example URL, and notes about who holds the developer account | Check: harmless, but personal. The hostname is removed from `.env.example` in this branch. |

## How the scan was done

`gitleaks` is not installed, and nothing was installed, so this was a manual scan.

1. **Sensitive file names ever added:** `git log --all --diff-filter=A --name-only`,
   filtered for `.env` files, `.pem`, `.der`, `.p8`, `.p12`, `.pfx`, `.cer`, `.key`, `.jks`,
   `.keystore`, `.mobileprovision`, `keys/` folders, `id_rsa`, and names containing
   "credentials", "secret" or "GoogleService". Only the two `.env.example` files matched.
   The list of every file extension ever committed was also read: no key or certificate
   types.
2. **Key shapes in every added line** of `git log -p --all`, using a small script that
   prints commit, file and kind only:
   - PEM private key blocks (`BEGIN … PRIVATE KEY`)
   - `sk_live_…` keys, AWS access key ids, GitHub tokens, Google API keys, Slack tokens, JWTs
   - literal `Bearer …` tokens, `api_key=` / `token=` / `client_secret=` values in URLs,
     and `user:password@` in URLs
   - assignments to any name containing `secret`, `token`, `api_key`, `password`,
     `private_key`, `client_id`, `authorization` or `bearer` where the value is a literal
     that looks like a key (long hex, UUID, long mixed letters and digits, long digits)

   Lock files were skipped for this step. The script was first checked against made-up
   test lines to prove it does catch these shapes. Result on the real history: 0 findings.
3. **Any long hex string** (32 or more characters) on any added line, counted per file,
   skipping lock files, the Xcode project file, plists and images: 1 hit, the Garmin app id.
4. **Plists, entitlements, schemes and JSON** for the words secret / token / api key /
   password, key names only: 1 hit, the `js-tokens` package name.
5. **Every `.env*` file in history**, listing only the variable names that ever had a
   non-empty value: `PORT`, `SPOTIFY_REDIRECT_URI`, `EXPO_PUBLIC_BACKEND_URL`. None is secret.
6. **Email addresses** in added lines, domains only.
7. **`.gitignore`** was checked: `.env`, `.env.local`, `*.p8`, `*.p12`, `*.key`, `*.jks`,
   `*.mobileprovision` and `garmin-watch/keys/` are all ignored.

## Suggestions for the owner

- Nothing needs rotating.
- For extra confidence, run `gitleaks detect --redact` yourself one day (it needs
  installing), and turn on GitHub's free secret scanning and push protection for the
  public repo (Settings › Code security). Both are owner decisions; neither was done here.
- `.gitignore` does not list `*.pem` or `*.der` on their own. The Garmin key is safe
  because `garmin-watch/keys/` is ignored, but adding those two patterns would be a cheap
  extra guard. Not changed in this branch.
