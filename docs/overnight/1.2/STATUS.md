# 1.2 "Tight timing" — status

✅ on release · 🟡 on release, needs device check · 🔴 on wip branch · ⏭ skipped

| Feature | Status | Notes / branch |
|---|---|---|
| 1.2-A iOS 15 minimum | ✅ on release | iPhone + Watch build for the simulator. Drops iOS 13.4–14. |
| 1.2-B Beat clock v1 | 🟡 on release, needs device check | iPhone, Watch and Garmin all compile; 19 timing tests pass; UI checked in the simulator (screens/beat-*.png, run-metronome-indicator.png). Whether it *feels* in time: checks B1–B12 at the end of the device checklist. Alts `alt/1.2/beat-offset/{tap-to-align,auto-onset}` (ALTERNATIVES.md). |
| 1.2-C Launch screen + intro | ✅ on release | Light and dark checked in the simulator. Pulse ring on release; alts `alt/1.2/launch-screen/{pulse-ring,waveform,footsteps}` (see ALTERNATIVES.md). Device check: first launch after install shows the logo, no white flash in dark mode. |
| 1.2-D UI polish part 1 | ✅ on release | Design system file; run screen + Home. Alts `alt/1.2/run-screen/{big-number,gauge}`. Device check: glance-readability on a real run; Larger Text AX5 on the hero. |
| 1.2-E VoiceOver (remaining) | 🟡 on release, needs device check | 8 of 10 items done (table in DECISIONS.md); 2 skipped because they need a device. Checks A1–A6. |
| 1.2-F Open-source readiness | ✅ on release | README rewritten, `.env.example` files (names only), secrets scan: nothing found in 122 commits (SECRETS-SCAN.md). Needs a licence decision. |
