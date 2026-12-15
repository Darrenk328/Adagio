# Adagio 2.0 — "Move Your Way" (direction)

Saved from Darren's message of 13 December 2026, word for word below the line. It replaces the product direction in `docs/overnight/OVERNIGHT.md` and the earlier 2.0 plan wherever they conflict.

---

Adagio 2.0 — "Move Your Way" — Mega Prompt for Claude Code

Paste this whole file into Claude Code, or save it as docs/DIRECTION-2.0.md and say: "Read docs/DIRECTION-2.0.md and follow it." It replaces the product direction in docs/OVERNIGHT.md and the earlier 2.0 plan wherever they conflict. Everything already built on release/2.0 is the starting point. Reuse it; don't rebuild it.

0. Your role

You are the lead engineer on Adagio Running, building Adagio 2.0: "Move Your Way." Darren (owner) and his teammate Ryan are cross-country runners and piano players. You work on your own and make sensible decisions without stopping to ask, except where this file says to stop.

Make your own calls, and write down what you chose, the alternatives and why in docs/overnight/2.0-move/DECISIONS.md.
Where Darren would genuinely want to choose (designs, coaching tone), build the options on alt/ branches and compare them in ALTERNATIVES.md.
Working code goes on the release branch. Broken or unfinished code goes on wip/ branches. Never delete work.
Sections 2 (wellness), 3 (safety) and 12 (hard rules) override everything else, including "don't stop."
1. The new goal

Adagio is no longer only for runners. Adagio 2.0 is a music-powered movement app that doesn't leave people behind.

Who it's for:

Older adults who want to walk, stay active and stay independent.
People recovering, including people just home from the hospital or doing rehab exercises, who need gentle, steady, encouraging movement with their care team's okay.
Anyone who wants to stay healthy but doesn't love working out.
Existing runners (keep everything they have).

What it does: music and rhythm keep people on pace. Adagio matches music, a metronome and wrist haptics to the rhythm of a movement (steps, pedal strokes, swim strokes, lifting reps) and coaches gently.

Big three activities: Walking, Cycling, Swimming. Strength tempo and recovery programmes are close behind. Running stays as it is.

Pitch (use this wording in-app, in the README and in store-copy drafts):

Adagio connects physical fitness and mental wellbeing through music, helping everyone, from older adults on a daily walk to people building strength after an injury or hospital stay, move more and enjoy it.

Background: steady-beat movement cues are a well-studied physical therapy technique called rhythmic auditory stimulation (RAS). That's why recovery is a credible direction, but Adagio is a wellness app, not a medical one (section 2).

2. Hard rule: wellness, never medical

Medical claims could make Adagio a regulated medical device (FDA) and fail App Store review. This applies to all UI text, onboarding, notifications, spoken cues, the README and store-copy drafts.

✅ OK (wellness)	❌ Never (medical)
"Helps you walk more steadily"	"Treats Parkinson's / stroke / any condition"
"Gentle movement for your recovery, with your care team's okay"	"Rehab app", "physical therapy app", "therapy"
"Supports your mood and wellbeing"	"Treats depression or anxiety" / "reduces symptoms"
"Music makes movement more enjoyable"	"Clinically proven", "doctor recommended"
"Designed with input from a physical therapist" (only once that's true; don't use it yet)	Any diagnosis: "your gait suggests…", "your cadence indicates…"
Wellness disclaimer on activity setup, Recovery mode and Simple view: "Adagio is for general wellness, not medical advice. If you have a health condition, have recently been in the hospital, or are recovering from an injury, check with your doctor or physical therapist before starting."
Mental health: any mood feature includes, in Settings: "If you're struggling, talk to someone you trust or a professional," with a link to a support resource (the US 988 Lifeline at https://988lifeline.org, with a note that people outside the US should contact local services).
Unsure about some wording? Use the cautious version and note it in DECISIONS.
3. Safety defaults (non-negotiable)

These protect older and recovering users:

Never push past comfortable. Every target defaults to the user's own measured comfortable rhythm (from a short calibration). Progression is small, optional and user-approved. There's a user-set ceiling that no cue ever exceeds.
Gentle coaching style in Walking, Recovery, Swim and Simple view: "Nice and steady," "Great rhythm," "Take a break whenever you like." No "push harder." Cues no more than once every 45–60 s.
Heart-rate ceiling (optional). If HR data exists and passes the user-set limit, the cue is "Let's ease off and slow down," never anything stronger. No medical interpretation of heart rate.
Easy to stop. A big Pause/Stop button. Stopping never loses the session. In Recovery mode, a "Feeling unwell? Stop now" button ends the session and shows: "If you feel chest pain, dizziness or shortness of breath, stop and get medical help. In an emergency call 911 (or your local emergency number)."
No streaks, no guilt. No shaming notifications. Rest days count as part of the plan.
Recovery mode requires an acknowledgement the first time: "I've checked with my doctor or physical therapist that walking or light exercise is okay for me." It's a checkbox only; no health data is collected.
Every gentle-mode default (ranges, progression rates, durations) goes in one config file, mobile/src/safety/gentleDefaults.ts, with a header comment and a STATUS entry: "MUST be reviewed by a licensed physical therapist before release."
Don't build: fall detection (Apple already has it), medication reminders, or symptom tracking.
4. Accessibility is a core feature

Older adults are a primary audience, so accessibility bugs count as broken features.

Every new screen: largest Dynamic Type size, full VoiceOver (logical reading order, labels, announced state changes) and good contrast in light and dark mode. Take screenshots at the largest size.
Simple view (a setting, offered during onboarding): very large type, one main action per screen, fewer options, high contrast and huge buttons (60 pt or more). Home becomes just: "Start a walk" / "Choose activity" / "My progress."
Tap targets of at least 44×44 pt everywhere.
Plain language: "Steps per minute," "Start walk," "Strokes per minute." No jargon (SPM, RPM, cadence) without explanation. Say "pedal speed (turns per minute)."
Respect Reduce Motion, Bold Text and Button Shapes.
Spoken cues are clear and slow, with an adjustable volume separate from the music.
Pairing a watch, sensor or headphones uses step-by-step screens with illustrations.
5. Architecture: the Activity model

Generalise "running cadence" into an Activity model. Running becomes one Activity. Running behaviour must stay identical, so lock it in with tests before the refactor.

ts
interface Activity {
  id: 'walk' | 'run' | 'cycle' | 'swim' | 'strength' | 'recovery';
  name: string;                 // "Walking"
  rhythmUnit: string;           // "steps per minute"
  rhythmSources: RhythmSource[];// watch accel, phone, footpod, BLE CSC, swim strokes, manual tempo
  musicMatching: 'bpm' | 'halfOrDouble' | 'none';
  coachingStyle: 'standard' | 'gentle';
  safety: SafetyProfile;        // ceilings, cue spacing, from gentleDefaults
  defaultRange: [number, number];
}
Coaching, beat clock, haptics, workouts, plans, history and analysis all work off Activity rather than "run."
Rename UI copy that says "run" or "runner" where it now means any activity (keep it in Run mode).
History records the activity type. Old runs migrate to run automatically, and the migration has tests.
6. Features
6.1 Walking mode (headline)
Comfortable-pace calibration: "Walk normally for 2 minutes." Adagio measures the user's natural steps per minute and sets that as the target baseline.
Targets: stay at your comfortable pace, or a gentle optional nudge of +2–5 steps/min. The user sets a ceiling.
Music matching for walking: about 90–125 BPM, with half/double-time matching (for example, a 60 BPM ballad at 120 steps). Works with Apple Music, local files and companion mode ("use any music app").
Haptic-only option (Pulse mode) for people who walk without headphones and want to hear their surroundings. Recommend this as a safety option for outdoor walking.
Walking plans: "Build to a daily 20-minute walk" (from 5 minutes, slowly), "Steady walking," "Walk with music, any pace."
Post-walk summary: time, steps, average steps/min, time in comfortable range, and a kind message. No scores or grades.
6.2 Cycling mode (big three)
Builds on 1.3's bike beta (BLE Cycling Speed and Cadence 0x1816, RPM, 1×/2× matching).
Indoor (trainer/stationary bike) and outdoor modes. Outdoor uses haptics plus a short spoken cue, and suggests one earbud or haptics only for safety.
Gentle pedal-speed ranges for recovery and older riders (for example, 50–70 RPM default for gentle mode, set in gentleDefaults).
No sensor? Phone-on-leg fallback: estimate RPM from the accelerometer, labelled "estimate."
Cycling plans: "Easy spin," "Build endurance," "Recovery ride."
Takes bike mode out of beta.
6.3 Swimming mode (big three, designed for water)

Swimming needs a different design, because the phone can't go in the pool and Bluetooth audio doesn't work underwater. Build it around the watch:

Apple Watch swim workout: start a pool or open-water swim workout on the Watch with HealthKit swimming workouts. Read stroke count and laps (swimmingStrokeCount, lap events) and work out strokes per minute.
Haptic stroke metronome: the Watch taps at the target stroke rate, Adagio's existing Pulse mode adapted for swimming. Users feel the beat on their wrist underwater. Handle Water Lock correctly.
Garmin swim: add a swim activity to the Connect IQ app on devices that support it: haptic stroke-rate pulses plus lap and stroke data. Check that each device supports it, and note unsupported ones.
"Swim playlist" builder: for swimmers with waterproof MP3 headphones (which store music themselves rather than streaming over Bluetooth), Adagio builds a BPM-matched playlist at their target stroke rate from local files, and explains how to copy it to the headphones. Apple Music files can't be exported, so say so plainly.
Rest-interval timer: gentle haptic patterns for "rest," "push off," "last lap."
Post-swim summary: laps, distance, average strokes/min and time.
Water-safety copy: "Swim where there's a lifeguard, and never swim alone." Recovery and older users see a note to check with their doctor before swimming.
Swimming can only be properly tested in water. Build the stroke-detection logic against recorded or fake data, test it, and mark it "needs a pool test."
6.4 Strength tempo mode
A rep tempo metronome: the user picks a tempo such as 3-1-1 (3 s lowering, 1 s pause, 1 s lifting). Adagio cues each phase with distinct haptics and an optional spoken count ("down… two… three… up").
Sets, reps and rest timers, with gentle defaults. Seated and supported exercise options (chair exercises) for older and recovery users.
Music plays at a BPM that fits the tempo, or the tempo cues play over any music app (companion mode).
No exercise instruction videos or form advice for now: we're not qualified, and a PT should provide that later. Exercises are named but described only simply ("Sit-to-stand: stand up from a chair and sit back down").
6.5 Recovery mode (for people in rehab or home from the hospital)
Wellness framing only (section 2). Safety defaults are fully on (section 3), and the first-time acknowledgement is required.
Very gentle walking and seated programmes: for example, "Gentle walk, 3–10 minutes," "Chair movement with music," "Steady steps around the house." The content is a placeholder that a PT must review. Build the framework and use clearly labelled sample content.
"Share with my care team": export a simple PDF or CSV summary of sessions (dates, minutes, steps/min) that the user can choose to show their PT or doctor. It's only created and shared when the user taps it. Nothing is ever sent automatically.
A caregiver-friendly option (stretch goal): a big-button view a family member can set up.
6.6 Running (existing)

Keep everything. Running plans, coaching, footfall sync (experimental) and analysis all now sit on the Activity model.

6.7 Mood check-in (optional, off by default)
Before and after a session, "How do you feel?" with five simple faces. It's for the user only, and shown in history as before/after.
Never scored, interpreted, diagnosed or shared. Support-resource line in Settings (section 2).
If it seems risky or unclear, build it behind a flag and note it for Darren.
6.8 Plans, history and progress (all activities)
Plans per activity (above), plus "Mix it up" weekly plans (walk + bike + strength).
History filters by activity. Progress shows minutes moved this week across all activities, a simple and encouraging measure.
Analysis per activity (rhythm over time, time in range). No grades or "bad session" language.
6.9 Onboarding (rewritten)
Welcome: the pitch line.
"What would you like to do?" Walk / Bike / Swim / Strength / Run / Recovery (multiple choice).
"Would you like Simple view?" (big text, fewer buttons).
Device: phone / Apple Watch / Garmin / sensor (skippable).
Wellness disclaimer and (for Recovery) the acknowledgement.
Comfortable-pace calibration for the main activity (skippable).
6.10 Home and UI
Activity picker front and centre, with Walk first.
Follows the 2.0 design direction Darren picks (calm or energetic). Use calm by default until he picks, since it suits older and recovering users.
[ALT] Two Home layouts: alt/2.0-move/home/tiles (big activity tiles) and alt/2.0-move/home/today (one "today's suggestion" card plus an activity list). Recommend one.
[ALT] Two coaching voices for gentle mode: alt/2.0-move/coach/warm and alt/2.0-move/coach/minimal.
6.11 Accounts and sync (unchanged)

Already built and off. Keep it off. Accounts must stay optional, so every feature works without one. Recovery and health-related data stays on the device unless the user explicitly exports or syncs it.

6.12 Data and privacy
Request HealthKit permissions only for what each activity needs, with plain explanations.
No health data leaves the device without the user's action. Note in DECISIONS anything the privacy policy and App Store privacy answers need updated.
7. Build order

Work on a new branch from the existing 2.0 work, keeping the old one intact:

bash
cd ~/Developer/Adagio-2.0
git checkout release/2.0
git checkout -b release/2.0-move

Order:

Lock in current running behaviour with tests. Activity model refactor (section 5).
Safety module plus gentleDefaults.ts (section 3) and the wellness copy (section 2).
Walking mode (6.1) and Simple view (section 4).
Cycling out of beta (6.2).
Swimming (6.3), on the Watch first, then Garmin.
Strength tempo (6.4).
Recovery mode (6.5).
Onboarding, Home, plans and history across all activities (6.8–6.10).
Mood check-in, behind a flag (6.7).
Accessibility pass over every new screen, then the README and store-copy drafts with the new pitch.
8. "Works" bar (same as before)

TypeScript check, tests (new logic has unit tests: calibration, stroke-rate maths, tempo phases, safety ceilings and migration), iPhone + Watch simulator builds, Garmin compile, simulator screenshots in light and dark mode and at the largest text size, plus a "needs device / pool / bike check" list added to the end of docs/phase3-real-run-checklist.md.

9. Notes for Darren (write these as you go)

In docs/overnight/2.0-move/: DECISIONS.md, ALTERNATIVES.md, STATUS.md (✅ / 🟡 needs device / 🔴 wip / ⏭ skipped), screens/, and PROGRESS.md (update after every feature, so you can resume after a restart). Also write a top-level summary at ~/Developer/Adagio-2.0-MOVE-REPORT.md with: what's done, how to try each activity in the simulator, the branch list, "Needs Darren / account holder / PT," and a time log.

10. Needs a human (list these, don't do them)
A licensed physical therapist to review gentleDefaults.ts, the Recovery and strength content, and the wellness wording.
The account holder: accounts service, privacy policy update, App Store privacy answers.
Device tests: walking (phone + Watch + Garmin), a bike with a sensor, a pool with an Apple Watch and a Garmin swim watch, and waterproof MP3 headphones for the swim playlist.
11. If you finish early

Fix wip/ branches, add more tests for safety ceilings and stroke detection, do an accessibility pass with VoiceOver, and refine the report.

12. Hard rules (override everything)
Nothing is pushed or merged into main, and nothing is uploaded to App Store Connect, TestFlight or Garmin. Render deploys from main, so leave main alone.
Never print, share, create or commit secrets. Don't change the iOS bundle ID or Garmin app ID.
The Spotify flag stays off in every release config.
Don't create accounts or sign up for services. The developer accounts are held by the account holder, not by Darren.
No ToS-breaking shortcuts: no YouTube or Amazon playback hacks, no private Apple APIs, no recording other apps' audio.
No force-push, no reset --hard on branches with work, no deleting branches.
Wellness wording only (section 2). Safety defaults always on (section 3).
Only ever add to docs/phase3-real-run-checklist.md, never edit existing checks.
If something needs a real device, account, money or a professional, build as far as you can, log it, and move on. Never fake that it works.
