# Bluetooth cadence sensors (footpods, bike crank sensors, HR straps)

Branch: `wip/1.3/ble-sensors` (from `release/1.2`). Nothing pushed.

## What's built

### Part 1: packet parsing and cadence maths (adagio-core, COMPILED and TESTED)

`mobile/modules/adagio-core/ios/src/Sensors/`

| File | What it does |
|---|---|
| `SensorBytes.swift` | Safe little-endian byte reader (returns nil instead of crashing on short packets). `SensorUUID`: the Bluetooth numbers, and "run"/"bike"/"heartRate" <-> service mapping. |
| `RSCMeasurement.swift` | Footpod packet parser + `RunningCadenceNormalizer` (works out if a pod counts one foot or both). |
| `CSCMeasurement.swift` | Bike sensor packet parser + `CrankCadenceCalculator` (packets -> RPM). |
| `HeartRateAndBattery.swift` | `HeartRateMeasurement.parseBpm`, `BatteryLevel.parsePercent`. |

Tests: `Tests/AdagioCoreTests/SensorParsingTests.swift`, 39 new tests.
`swift test`: **57 tests, 0 failures** (18 old + 39 new).

### Part 2: native module `mobile/modules/ble-sensors` (see "Uncompiled" below)

- `ios/src/BleSensorCentral.swift`: all the CoreBluetooth code, on a plain NSObject. Imports only CoreBluetooth + AdagioCore (no Expo).
- `ios/src/BleSensorsModule.swift`: the thin Expo bridge (about 70 lines).
- `ios/BleSensors.podspec`, `expo-module.config.json`, `package.json`: copied from pulse-feedback.
- `index.ts`: typed wrapper, listener helpers, and MOCK mode.

No new npm or Swift dependencies. CoreBluetooth is an Apple system framework.

## Byte layouts assumed (all little-endian)

**Running Speed and Cadence measurement, 0x2A53** (service 0x1814)

| Bytes | Field |
|---|---|
| 0 | Flags: bit0 stride length present, bit1 total distance present, bit2 0=walking 1=running |
| 1-2 | Speed, uint16, 1/256 m/s |
| 3 | Cadence, uint8, steps/min |
| +2 (if bit0) | Stride length, uint16, cm |
| +4 (if bit1) | Total distance, uint32, 1/10 m |

**Cycling Speed and Cadence measurement, 0x2A5B** (service 0x1816)

| Bytes | Field |
|---|---|
| 0 | Flags: bit0 wheel data present, bit1 crank data present |
| +4, +2 (if bit0) | Wheel turns uint32, last wheel event time uint16 (1/1024 s) |
| +2, +2 (if bit1) | Crank turns uint16, last crank event time uint16 (1/1024 s) |

**Heart rate, 0x2A37** (service 0x180D): flags byte (bit0: 0 = uint8 bpm, 1 = uint16 bpm), then bpm. Later fields ignored.
**Battery, 0x2A19** (service 0x180F): one byte, 0-100.

Extra bytes on the end of any packet are ignored. Short packets return nil.

## Decisions

1. **Per-foot detection needs 3 in a row.** "Looks per-foot" = running flag set, speed > 2.0 m/s, raw cadence 60-110. "Clearly both feet" = raw cadence >= 130. Three matching readings in a row decide (or change) the mode. Before the first decision, per-foot-looking readings are **held back** (no event) rather than shown as 88. So a per-foot pod shows nothing for about 2 seconds after connecting, then the right number. Other option: pass them through and correct later (a wrong number flashes up). Easy to change: `samplesToDecide` and the three constants in `RunningCadenceNormalizer`.
2. **Once per-foot, always doubled** (including walking breaks) until the sensor disconnects.
3. **Bike coasting = 3 s with no new crank turn** -> rpm 0, `coasting: true`. Side effect: below 20 RPM it flickers to 0. A 1-second timer in the module covers a sensor that goes silent.
4. **Impossible RPM (> 250) is dropped**, and the bad packet becomes the new starting point, so a sensor restart or a late packet can't jam the maths. The last good value stays on screen.
5. **Silence over 30 s resets the crank maths** (the sensor's clock wraps every 64 s, so the numbers can't be trusted). First packet after shows 0/coasting, the next shows real RPM.
6. **RPM is rounded to 0.1** in the event; spm is a whole number.
7. **Bluetooth permission prompt timing.** Creating a `CBCentralManager` is what triggers iOS's prompt. The module only creates it (a) at launch if a sensor is already remembered, or (b) on the first `startScan`/`connect`. `getState()` never prompts.
8. **connect(id) = connect AND remember.** Remembered sensors (id + name) are kept in UserDefaults under `adagio.bleSensors.remembered`. More than one can be remembered (e.g. a footpod and an HR strap).
9. **disconnect(id) keeps it remembered** but stops reconnecting until `connect(id)` or the next app launch. **forget(id)** removes it for good.
10. **Reconnect** = call `connect` again right after an unexpected disconnect, with no timeout. iOS keeps that request open in the background (the app already has the `bluetooth-central` background mode).
11. **State restoration** uses restore id `adagio.ble-sensors.central`. Restored peripherals that are still connected get their services re-discovered so notifications resume.
12. **Scan also lists sensors already connected to this phone** (`retrieveConnectedPeripherals`), because a connected pod stops advertising. Those results have no `rssi` and may have empty `kinds`.
13. **index.ts uses `requireOptionalNativeModule`**, so importing it in a build made before `pod install` doesn't crash. `isAvailable()` tells you. (Other modules use `requireNativeModule`; this is deliberately softer.)
14. **Mock and real never mix:** while mock mode is on, real native events are dropped.
15. Wheel speed from bike sensors is parsed but not sent to JS (would need the wheel size).

## UNCOMPILED: Part 2 has never been built

I was not allowed to run `pod install` or xcodebuild. What WAS checked:

- `BleSensorCentral.swift` (all the CoreBluetooth code): **type-checked** with `swiftc -typecheck` against the iPhone simulator SDK (iOS 15 target) together with the real AdagioCore sources. No errors. It has never *run*.
- `index.ts`: `npx tsc --noEmit -p .` passes (exit 0) with Adagio-1.2's node_modules.
- `BleSensorsModule.swift`: **not compiled at all** (needs ExpoModulesCore).

Most likely places to need a fix, most likely first:

1. **`s.dependency 'AdagioCore'` in `BleSensors.podspec`.** This is the first module to depend on AdagioCore. It only resolves if Expo autolinking already puts the AdagioCore pod in the Podfile (its `expo-module.config.json` has an empty `modules` list). If `pod install` says "Unable to find a specification for AdagioCore", add `pod 'AdagioCore', :path => '../modules/adagio-core/ios'` to the Podfile.
2. **`AsyncFunction("getState") { () -> [String: Any] in ... }`** in `BleSensorsModule.swift`. Returning `[String: Any]` is normal in Expo modules, but pulse-feedback only returns `[String: String]`. If the compiler complains, the body is plain strings/bools/arrays, so nothing else needs to change.
3. **`self?.sendEvent(name, body)`** where `body` is `[String: Any]`. Same call as location-tracking, just through a closure.
4. **`OnCreate` + `DispatchQueue.main.async`**: the manager must be created early at launch for state restoration to work. If restoration doesn't fire on a device, this is the place to look (iOS logs "API MISUSE ... restore identifier" when the manager is created too late).
5. **JS module name** is `BleSensors` (`Name("BleSensors")` <-> `requireOptionalNativeModule('BleSensors')`).
6. Mock ids look like `MOCK0000-...`. They are not real UUIDs on purpose; never pass them to the native side (mock mode never does).

After the lead runs `pod install` + a build, nothing else should need wiring on the native side: Info.plist already has `NSBluetoothAlwaysUsageDescription` and `bluetooth-central`.

## JS API (for the Settings "Sensors" screen and the cadence source list)

```ts
import * as BleSensors from '../modules/ble-sensors';   // adjust the relative path

type SensorKind = 'run' | 'bike' | 'heartRate';
type BluetoothState = 'unknown' | 'resetting' | 'unsupported' | 'unauthorized' | 'poweredOff' | 'poweredOn';
type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'failed';

BleSensors.isAvailable(): boolean                 // false = native module not in this build
BleSensors.startScan(kinds?: SensorKind[]): Promise<void>   // default all three; first call shows the iOS prompt
BleSensors.stopScan(): Promise<void>
BleSensors.connect(id): Promise<void>             // connects AND remembers; no timeout
BleSensors.disconnect(id): Promise<void>          // stays remembered
BleSensors.forget(id): Promise<void>
BleSensors.getState(): Promise<{
  bluetooth: BluetoothState; scanning: boolean;
  sensors: { id; name; state: ConnectionState; kinds: SensorKind[]; remembered: boolean }[];
}>

// Each returns { remove() }.
BleSensors.addScanResultListener(({ id, name, rssi?, kinds }) => …)
BleSensors.addConnectionStateListener(({ id, state, reason? }) => …)
BleSensors.addRunningCadenceListener(({ id, spm, speedMps?, strideM?, walking }) => …)   // about 1 per second
BleSensors.addCyclingCadenceListener(({ id, rpm, coasting }) => …)
BleSensors.addHeartRateListener(({ id, bpm }) => …)
BleSensors.addBatteryListener(({ id, percent }) => …)
BleSensors.addBluetoothStateListener(({ state }) => …)

// Simulator / screenshots only. OFF by default.
BleSensors.setMockMode(true);  BleSensors.isMockMode();
```

Wiring tips:

- **Sensors screen:** on open, `getState()` for the remembered list, then `startScan()`; `stopScan()` on close. The same sensor can appear in several scan results: key the list by `id`. Show "Turn on Bluetooth" for `poweredOff` and "Allow Bluetooth in Settings" for `unauthorized` (link with `Linking.openSettings()`).
- **Cadence source list:** add "Footpod" as a source that is live when any `run` sensor is `connected`. Treat the source as stale if no `onRunningCadence` arrives for about 5 s. On `disconnected`, fall back to the next source; the module reconnects by itself and sends `connected` again.
- **A per-foot pod is silent for the first 2-3 seconds** after connecting (decision 1). Don't show an error in that gap.
- **Mock mode:** `setMockMode(true)` before the screen mounts. Sensors: "MOCK Stryd", "MOCK Polar Stride" (run), "MOCK Crank Sensor" (bike, coasts 5 s in every 40), "MOCK HR Strap". Scan results arrive 0.4-1.9 s after `startScan`; connect takes 0.8 s; then one reading per second. Suggest `setMockMode(__DEV__ && !BleSensors.isAvailable())` or a hidden dev toggle; never on in a release build.
- Copy to tell users: most pods accept only ONE Bluetooth connection. If the pod is connected to a watch or Zwift, Adagio can't see it.

## Needs a real device (nothing here has touched real Bluetooth)

1. **Build**: `pod install`, build, fix anything from the uncompiled list.
2. **Pairing a real pod** (Stryd / Polar Stride / Zwift RunPod): permission prompt appears on first scan; pod shows in the list with a name; connect; cadence matches the watch within 2-3 spm; battery shows.
3. **Per-foot check**: note whether the pod's raw number is about 90 or about 180 (log `onRunningCadence`). A per-foot pod should read about 170-180 after the 2-3 s pause.
4. **1-hour locked-phone run**: events keep arriving the whole time with the screen locked; no gaps over a few seconds; battery use is sane.
5. **Out-of-range reconnect**: walk away from the pod (or take its battery out) for 1 minute, come back: `disconnected` then `connecting` then `connected` with no taps, including with the phone locked.
6. **Single-connection conflict**: connect the pod to a Garmin/Apple Watch first. Expect: it does not appear in the scan (or connect stays at `connecting`). Disconnect it from the watch: Adagio should then connect by itself.
7. **Bluetooth off / on** in Control Centre mid-run: `onBluetoothState poweredOff` + `disconnected`, then automatic reconnect when switched back on.
8. **Permission denied**: answer "Don't Allow": `getState().bluetooth` is `unauthorized`, no crash, scan does nothing.
9. **State restoration**: start a run, force memory pressure (or wait for iOS to kill the app in the background), check it reconnects when relaunched. Hard to trigger on purpose; low priority.
10. **Bike crank sensor**: RPM matches a bike computer; stop pedalling: 0 + coasting within about 3 s; start again: back within 2 packets.
11. **Force-quit note**: if the runner swipes the app away, iOS stops all Bluetooth reconnects until the app is opened again. That is an iOS rule, not a bug.
