# 2.0 alternatives

Two places in 2.0 were built more than one way. My pick is on `release/2.0`; the others are on their own branches so you can open them side by side.

## 1. The look: calm or energetic

| | **Calm** (picked) | **Energetic** |
|---|---|---|
| Branch | `alt/2.0/ui/calm` | `alt/2.0/ui/energetic` |
| Feel | Minimal: lots of space, hairline borders, medium weights, sentence-case labels, gently rounded buttons | Sporty: filled colour blocks, heavy type, tighter spacing, CAPITAL labels, pill buttons, a full-colour block at the top of Home |
| Screenshots | `screens/calm-*.png` | `screens/energetic-*.png` |

The two branches differ in **one line** (`ACTIVE_DIRECTION` in `mobile/src/theme/direction.ts`). Every screen takes its spacing, corners, weights, cards and buttons from that switch, so trying the other one is a one-word edit.

**Why calm:** the app is called Adagio ("at ease"), the one thing you read mid-run is a number, and calm leaves that number alone. Calm also holds up better at the largest text sizes, because it has more room to grow into. Energetic looks more like other running apps, which is a reason for and against it.

**To compare:** the same five screens are captured for both (intro, home, history, plan, settings).

## 2. Accounts: which service holds them

All three adapters are written against one interface (`AccountBackend`), with tests, so switching is one line in `mobile/src/account/defaultBackend.ts`. **None is switched on**: `release/2.0` ships with no account service, and no account has been created anywhere.

| | **Supabase** (recommended) | **Our own backend** (runner-up) | **Firebase** |
|---|---|---|---|
| Branch | `alt/2.0/auth/supabase` | `alt/2.0/auth/own-backend` (server side is already on `release/2.0`, switched off) | `alt/2.0/auth/firebase` |
| Cost | Free at our size; about $25/month for a project that never pauses | Hosting we have, plus a database and an email sender: a few pounds a month | Free for sign-in; synced data billed by use |
| Privacy | Their cloud, region we choose; they hold email + password hash | Only our host; no extra company | Google's cloud |
| Who owns the account | The account holder must own the account | The account holder owns the hosting, as today | The account holder must own the account |
| What the account holder sets up | Account, project, sign-in methods, an email sender, one small delete function | A database with backups, an email sender, server secrets; and it must be kept patched | The least setup |
| Security work we own | Little (access rules for synced data) | **All of it**: passwords, reset links, tokens, rate limits, breach response | Little |
| Lock-in | Low (ordinary Postgres, open-source auth) | None to a company; we maintain it for ever | Highest |

Prices and age rules are **from memory** and must be checked on each service's own pages before deciding. The full table (cost at 100 and 10,000 users, users under 18, deletion, offline) is in `docs/overnight/notes/accounts.md`, section 3, with a step-by-step account holder checklist in section 5.

**Why Supabase:** the dangerous parts (storing passwords, signing tokens, checking Apple's tokens) are done by people who do it full time, it gives a normal database for sync, and it is the easiest hosted option to leave.

**Worth ten minutes before choosing any of them:** if all an account adds is sync and backup, Apple's iCloud can do both for an iPhone-only app with no account system and no personal data held by us. It would not cover Android or a website.
