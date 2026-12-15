# Adagio Garmin Watch App

Connect IQ watch app (Monkey C) that reads live running cadence and
transmits it to the Adagio iOS app over Bluetooth, for the optional
"Garmin Watch" cadence source (see Settings in the main app).

Deliberately a separate top-level folder from `mobile/` and `backend/` —
different language and toolchain (Monkey C, Connect IQ SDK), not part of
either the React Native or Node build.

Ported from (and supersedes, for Adagio's purposes) the standalone
[garmin-cadence-prototype](https://github.com/Darrenk328/garmin-cadence-prototype)
repo, which remains as the original proof-of-concept and reference for
how each real-hardware bug was diagnosed. This folder has its own
identity: a fresh app id and a fresh signing key, distinct from the
prototype's — not an "update" of it.

## Installing (users)

**Connect IQ Store:** [Adagio Running](https://apps.garmin.com/apps/6215c95e-e5a2-4298-81f5-ff0b1000b1ab) (live since 1.0; the iPhone app is on the
[App Store](https://apps.apple.com/us/app/adagio-running/id6833734454)). Users install it from the
Connect IQ Store app on their phone. Supported watches are listed in `manifest.xml`.
Submission steps and listing text: [`docs/connect-iq-store-listing.md`](../docs/connect-iq-store-listing.md).

## Building (development)

```bash
export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"
SDK="$HOME/Library/Application Support/Garmin/ConnectIQ/Sdks/<installed-version>"
monkeyc -f monkey.jungle -d fr55 -o bin/Adagio.prg -y keys/developer_key.der -w
```

Sideload onto a real Forerunner 55 (development builds): connect via USB clip cable, copy
`bin/Adagio.prg` into `GARMIN/APPS/` on the mounted drive, eject. Use `-d <device id>` from
`manifest.xml` for other watches.

## Store release

```bash
# 1. Graphics: needs store-assets/adagio-icon-1024.png
store-assets/make_store_assets.sh        # launcher icons for every device size, store icon,
                                         # hero image, 500x500 screenshots
# 2. One package with binaries for every device in manifest.xml
monkeyc -e -r -f monkey.jungle -o bin/Adagio.iq -y keys/developer_key.der -w
```

Upload `bin/Adagio.iq` at apps-developer.garmin.com (see the store listing doc). Store
screenshots come from Connect IQ simulator captures in `store-assets/screenshots-raw/`.

## Signing key: don't lose it

`keys/developer_key.der` (RSA 4096, gitignored, `chmod 600`) signs every build. **Store updates
must be signed with this same key and keep the same app id**, or Garmin rejects them. If the key
is lost, the app can only be republished as a new listing. A backup with a README and a SHA-256
fingerprint is in `~/Documents/Adagio-Garmin-Signing-Key-BACKUP`; keep copies in a password
manager and on an encrypted drive.

## Coordinating with the iOS side

The app id in `manifest.xml` must match the `IQApp` UUID the iOS native
module (`mobile/modules/garmin-cadence/`) constructs — same 128 bits,
just reformatted as a dashed `NSUUID` string. If this app is ever
re-signed with a new id, update both sides together.

## Differences from the original prototype

- Fresh app id + fresh developer signing key (not reused from the
  prototype, deliberately — see project memory for why)
- Entry point/class names renamed to `AdagioApp`/`AdagioCadenceView`/
  `AdagioTransmitListener`, app display name "Adagio"
- `Communications.transmit()` sends a `{cadence, speedMps, distance, hasTarget}` dictionary at
  most every 3 seconds (the prototype sent a bare number every second). The screen still refreshes
  every second.
- Records with explicit GPS (Positioning permission), shows "Waiting for GPS" until there's a fix,
  and ends through a Save / Discard / Resume menu (runs under a minute are discarded).
- Receives the workout target, pace unit and target pace from the phone, and a stop command.
