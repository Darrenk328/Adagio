# 1.3 "Your music, your sensors" — status

✅ on release · 🟡 on release, needs device check · 🔴 on wip branch · ⏭ skipped

Everything here is on `release/1.3`. It builds (iPhone + Watch), and the tests pass: 110 Swift, 550 app (Jest), 48 backend. **Almost all of it needs a real device**, because the simulator has no Bluetooth, no motion sensor, no Apple Music and no real run.

| Feature | Status | Notes |
|---|---|---|
| 1.3-A Local music library | 🟡 | Import from Files, on-device tempo + beat analysis, exact-speed playback with no pitch change. **Verified in the simulator with real audio files**: two generated test tracks were analysed as 164.0 and 86.0 BPM (exactly right, first beat within 1 ms) and played at exactly 170 (screens/local-*.png). Never run on real songs or a real phone. Intervals aren't offered for local music yet. |
| 1.3-B Footfall sync v1 | 🟡 experimental, off by default | Local music: nudges the song's speed ±3%. Apple Music / companion: nudges the beat grid (metronome + haptics). Simulation: locks to 11–16 ms in about 5 s. Uses the **iPhone's** motion sensor only; the Apple Watch as the sensor is not built (see DECISIONS). Never tried on a moving person. |
| 1.3-C Companion mode | 🟡 | The old "Run without music" path, renamed and explained honestly; cues, metronome sound and haptics mix over any other app. |
| 1.3-D Playlist import | 🟡 | Paste, CSV (native file picker), YouTube link, Amazon handoff, match report, saved imported playlists, start a workout from one. Logic is heavily tested (330+ tests). **Not usable end to end yet:** the backend routes aren't deployed, there is no `YOUTUBE_API_KEY`, and the Apple Music lookups have never run (no Apple Music in the simulator). |
| 1.3-E Bluetooth footpods | 🟡 | New cadence source "Bluetooth sensor (beta)" with a pairing panel in Settings. Byte parsing is fully tested (39 tests). The CoreBluetooth code compiles but has never touched a real sensor. |
| 1.3-F Bike mode (beta) | 🟡 | Switched on: Running / Cycling on the setup screen, RPM targets, crank-sensor cadence, cycling cue words, bike settings. Not done: Strava for rides (blocked with a message), summary wording, coasting filter not wired in. Alts `alt/1.3/bike/rpm-1x`, `rpm-2x`. |
| 1.3-G Structured workouts | 🟡 | Five built-in workouts, an editor, a step progress bar and spoken step cues on the run screen (checked in the simulator). Distance-based steps can be built but not run yet. |
