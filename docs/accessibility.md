# Accessibility: VoiceOver, Larger Text and App Store labels (version 1.1)

Checked on 2026-11-13 for the four main tasks: **setup** (Settings, Guide), **starting a run**
(Workout setup), **Pulse Mode** (live run, cues, walkthrough) and **the summary**, on iPhone and
Apple Watch.

**How it was tested:**
- **Larger Text** was tested for real in the iOS Simulator at AX3 (about 235%) and AX5 (the
  largest, about 310%).
- **VoiceOver can't run in the Simulator.** It was audited in the code (every tappable element,
  text field, label, role and announcement), fixed, and listed for a real-device check below.
- **The Apple Watch** was reviewed in code and compiled; it needs the same device check on
  Rayan's Watch.

## iPhone

### Larger Text

| Area | Before 1.1 | Now |
|---|---|---|
| Home | Workout rows cut off to one line | Rows wrap (up to 3 lines) |
| Tab bar | Labels truncated ("Work…") and pushed the icons out of view | Fixed-size labels, like iOS's own tab bars; VoiceOver still reads them |
| Workout setup | Works: segments wrap, fields grow, Start run reachable by scrolling | Same |
| Live run | Stats card overlapped ("158170-12"), status line cut off | Equal columns, numbers shrink to fit, labels and status wrap |
| Pulse colour card | Works: large word and number are capped at 1.3–1.6× on purpose (already huge) | Same |
| End-run dialog | Works (system dialog stacks its buttons) | Same |
| Summary | Works: rows wrap | Same; song titles allow 2 lines |
| Settings | "Connected" broke mid-word; wrapped button labels left-aligned | Labels stack above values at large sizes; button labels centred |

### Full Larger Text pass (1.1, second round)

Every screen was checked in the Simulator at the default size, the largest regular size (XXXL)
and the largest Accessibility size (AX5), in light and dark mode.

- **Rule used everywhere:** at Accessibility sizes, anything side by side stacks: segmented
  controls, label/value rows, live stats, summary tiles, the onboarding pattern rows and device
  picker, interval inputs, and the Now Playing header. Words then wrap whole.
- **Display text:** big live numbers (cadence, pace, elapsed) stay on one line and shrink to fit.
  Screen titles and the big numbers grow up to 2×, so "Run complete" never breaks mid-word.
- **Pinned footers** (elapsed / pause / stop, Done) grow up to 2×, so the run stays visible above them.
- **Tab bar:** labels grow up to the largest regular size, then stay that size.
- **Apple Watch:** stats stack into rows at large sizes; columns are top-aligned at default size.

**Device fixes (1.1, found on Darren's iPhone 17, 402 pt wide):**
- **One-word titles** ("Adagio" on Home and the welcome screen, "Settings") broke mid-word at
  AX5 ("Adagi / o"). They now stay on one line: they grow up to 2× and shrink to fit if needed.
- **Settings › Metronome:** "Continuous" broke mid-word at the largest regular size (XXXL). The
  three options now stack from XXXL up, not only at Accessibility sizes.
- **Switches:** iOS 26 draws switches 63 pt wide, but React Native lays them out at 51 pt, so
  every switch spilled past its card's padding. They now reserve the real width. At
  Accessibility sizes the switch sits under its label, as in iOS Settings.
- **"Tempo data provided by GetSongBPM.com"** broke mid-word at AX5; it now grows up to 2×.
- Checked on an iPhone 17 simulator, the same width as the device: every Settings section at
  default, XXXL and AX5, in light and dark; titles on Home, Settings, Guide and the Pulse Mode
  walkthrough at AX5. The earlier passes used a wider (440 pt) simulator, which hid these.

**Not fixed, and why:**
- The Pulse colour card's word and number are capped (1.3–1.6×, unchanged), because they're
  already the largest text on screen.
- System alerts ("End run?") are drawn by iOS.
- The interval builder, Now Playing (music runs) and the playlist list couldn't be reached in the
  Simulator with "Run without music". They got the same stacking fixes in code, but need checking
  on a device (V9).
- Larger Text can't be set on the Watch simulator, so the Watch screenshots force the text size
  in a debug build.

### VoiceOver

| Issue | Fix |
|---|---|
| 68 of 72 tappable elements didn't say "button" | All have a role (button, or link for web links) |
| Segmented controls (Single/Intervals, By cadence/By pace, mi/km, cadence source, metronome, device picker) didn't say which option is selected | All report "selected" |
| 8 icon-only buttons had no label: Now Playing skip / pause / stop, interval move up / down / duplicate / delete, playlist "view songs" | Labelled ("Skip song", "Pause workout", "End workout", "Move segment up", …) |
| 8 text fields read only their value ("170, text field") | Labelled ("Target cadence, SPM", "Tolerance, plus or minus SPM", …) |
| Home: deleting a run needed a swipe | Rows offer a "Delete" action (swipe up or down with VoiceOver), plus double-tap to open |
| Playlists: the "view songs" button sat inside the row and VoiceOver couldn't reach it | Rows offer a "View songs" action |

**Already good:**
- Pulse cue banners are spoken aloud ("Speed up. 158 → target 170 spm").
- The Pulse colour card reads as one item ("Speed up. 157 spm, target 170").
- Run-screen Pause and Stop were labelled.
- Switches and system dialogs are native.
- Reduce Motion and Dim Flashing Lights hide the beat dot, and colours never flash.

### Contrast and dark mode

- **Dark mode:** added in 1.1, following the system setting.
- **Contrast:** every text/background pair passes WCAG 4.5:1 in both modes (details in the 1.1
  dark-mode commit). Several light-mode failures were fixed along the way.
- **Strava's "View on Strava" link:** now bold and underlined in the text colour instead of orange
  text (3.3:1). Strava's brand rules accept bold, underline or orange.

## Apple Watch

**Already good:**
- Every font uses Dynamic Type styles, so the Watch's text size setting applies.
- The "Try cues" list is made of native buttons.
- The Pulse colour card is one VoiceOver item.
- watchOS is always dark.

**Fixed in 1.1:**
- Each stat is one VoiceOver item ("171 spm", not "171" then "spm").
- Cues are announced to VoiceOver ("Speed up").
- The on-screen cue text is read without its arrow symbols.
- The "speed up" number is a lighter, readable blue on the blue-tinted screen.

## Still to check on real devices (checklist V5–V8)

- **iPhone with VoiceOver on:** set up, start a run, hear cues, end the run, read the summary,
  delete a run (Home › swipe up/down › Delete). Also the music path: Now Playing skip, pause, end.
- **Apple Watch with VoiceOver on:** start from the phone, hear "Speed up", read the stats, Try cues.
- **Apple Watch at its largest text size:** stats and buttons still fit; the screen scrolls.
- **Voice Control on iPhone:** "Tap Start run", "Tap End run", "Tap Selected" work, which needs
  the labels above.

## App Store accessibility labels (App Store Connect › your app › Accessibility)

Apple asks, per device, whether people can do the app's **common tasks** with each feature.
Only claim what's true.

| Feature | iPhone | Apple Watch | Notes |
|---|---|---|---|
| **Dark Interface** | ✅ Yes (from 1.1) | ✅ Yes | watchOS is always dark |
| **Sufficient Contrast** | ✅ Yes (from 1.1) | ✅ Yes | Every text pair checked at 4.5:1 or better |
| **Differentiate Without Color Alone** | ✅ Yes | ✅ Yes | Pulse states always pair colour with an arrow and a word; on/off target shows a sign and words |
| **Reduced Motion** | ✅ Yes | ✅ Yes | No flashing; the beat dot respects Reduce Motion |
| **Larger Text** | ✅ Yes (from 1.1) | ⏳ After the Watch large-text check | iPhone tested to about 235% (and to 310%) |
| **VoiceOver** | ✅ Yes (V5 passed) | ✅ Yes (V6 passed) | Checked on a real run with VoiceOver on |
| **Voice Control** | ✅ Yes (V8 passed) | n/a | Depends on the same labels |
| **Captions / Audio Descriptions** | Not applicable | Not applicable | Adagio has no video |

**Safe to claim for 1.1 now** (device checks V5, V6 and V8 passed on 2026-11-13):
- **iPhone:** Dark Interface, Sufficient Contrast, Differentiate Without Color Alone, Reduced
  Motion, Larger Text, VoiceOver, Voice Control.
- **Apple Watch:** Dark Interface, Sufficient Contrast, Differentiate Without Color Alone,
  Reduced Motion, VoiceOver.

Add Watch Larger Text once V7 passes (Rayan, through TestFlight).
