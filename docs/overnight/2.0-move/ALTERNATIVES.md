# 2.0 "Move Your Way": the options built for Darren to choose

Two things were built two ways. Each pair of branches differs from `release/2.0-move` by one line of code, so switching is safe at any time. The release branch currently uses the recommended option of each.

To try a branch: `git -C ~/Developer/Adagio-2.0 switch <branch>`, then build and run as usual. Switch back with `git switch release/2.0-move`.

## 1. Home: how the activities are offered

The line: `mobile/src/activity/homeLayout.ts` → `HOME_LAYOUT`.

| | `alt/2.0-move/home/tiles` | `alt/2.0-move/home/today` |
|---|---|---|
| What you see first | Every activity you chose as a large tile, Walking first. | One suggestion ("Walking today?") with one big start button. |
| The other activities | All on screen as tiles. | A smaller row under the suggestion. |
| Taps to start a walk | 2 (tile, Start) | 2 (the start button, then Start on the setup screen) |
| Good for | People who do more than one activity, and runners coming from 1.x who want to see Running straight away. | People who want to be told what to do next and nothing else. |
| Weak spot | More on screen; at the largest text sizes Home is a long scroll. | The suggestion is a guess from recent sessions. A wrong guess is one more thing to read past. |
| Screenshots | `screens/home-tiles-*.png` | `screens/home-today-*.png` |

**Recommendation: tiles.** Simple view already gives the "one big button" Home ("Start a walk", "Choose activity", "My progress") to anyone who wants less, and it is offered in the introduction. That leaves the standard Home free to show everything, which suits people doing two or three activities and keeps Running one tap away for existing users. "Today" overlaps with Simple view without being as simple.

What would change my mind: testers who are not using Simple view saying Home is too busy.

## 2. Coaching tone: how the gentle coach talks

The line: `mobile/src/safety/coachTone.ts` → `COACH_TONE`. The words for both are in `mobile/src/safety/copy.ts` (`COACH_TONES`).

| Moment | `alt/2.0-move/coach/warm` | `alt/2.0-move/coach/minimal` |
|---|---|---|
| Going faster than your range | "Nice and easy. Slow down a little." | "Slow down a little." |
| Slower than your range (walking, cycling) | "A little quicker, if that feels good." | "A little quicker." |
| Slower than your range (Recovery) | "Nice and steady." (never asks for more) | "Steady." (never asks for more) |
| Back in your range | "Great rhythm." | "Good." |
| Cycling, too fast | "Nice and easy. Pedal a little slower." | "Pedal a little slower." |
| Above your heart-rate limit | "Let's ease off and slow down." | "Let's ease off and slow down." (same: this is the direction's wording) |
| Every few steady minutes | A kind word: "Nice and steady.", "Great rhythm.", "Take a break whenever you like.", "You're doing well." | Nothing. Quiet while all is well. |
| End of session | "Well done. Every bit of movement counts." and three others | "Well done." or "Nice walk." |

The same in both: at most one cue every 45 to 60 seconds, nothing in the first minute and a half, never coached above your ceiling, a slower speaking voice, and the "Feeling unwell? Stop now" button in Recovery. Tone changes the words only.

**Recommendation: warm.** The people this version is for (older adults, people getting moving again, people who do not see themselves as exercisers) are more likely to stop using an app that feels like it is correcting them than one that talks a little too much. "If that feels good" turns an instruction into an invitation, which is the whole safety idea in one phrase. The kind word every few minutes also tells someone walking alone that the app is still working.

Minimal is the better choice for people who walk with music and find any talking an interruption, so the best end state is probably **warm by default with a "Fewer words" switch in Settings**. That is a small change (both sets of words already exist) and I have not made it, because which tone is the default is Darren's call.

What would change my mind: testers switching spoken cues off because of the kind words.

## Not built as options

- **Session screen layout**: one design (large rhythm number, "Comfortable / A little quicker / Ease off" in words, Pause and Stop).
- **Plan style**: one design (no calendar, "about 3 walks this week"). See DECISIONS.md 22 and 23.
