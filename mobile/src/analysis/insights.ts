// Short, friendly sentences about a run, chosen by simple rules.
//
// Rules for the wording (please keep to them when adding more):
//   - Say what happened in plain numbers, then at most one gentle idea.
//   - Never judge ("bad", "poor", "failed", "should have").
//   - Never sound medical. No injury or health claims.
//   - The screen that shows these also shows BODY_NOTE.

import type { Sport } from '../sport/sport';
import { sportConfig } from '../sport/sport';
import { durationWords } from './format';
import type { RunAnalysis } from './runAnalysis';

export type Insight = {
  /** Stable name for the rule that produced it (also used to drop duplicates). */
  id: string;
  text: string;
  /** Higher = shown first. */
  priority: number;
  /** 'good' = something that went well, 'tip' = an idea to try, 'info' = just a fact. */
  kind: 'good' | 'tip' | 'info';
};

export const MAX_INSIGHTS = 3;

// Thresholds. All of these are first guesses that need real runs to tune.
export const INSIGHT = {
  /** Last third at least this much lower than the first third (spm or rpm). */
  driftDrop: 4,
  /** Share of zone time under / over the zone that is worth mentioning. */
  mostlyOffPct: 40,
  /** Share of zone time in the zone that is worth praising. */
  heldPct: 80,
  /** ...as long as there was at least this much zone time. */
  heldMinSec: 300,
  /** This many dips below the zone is worth mentioning. */
  manyDrops: 4,
  /** Spread (middle half of the run) this narrow counts as very even. */
  evenIqr: 4,
  /** A streak in the zone this long is worth mentioning. */
  longStreakSec: 600,
  /** Runs shorter than this get the "too short to say much" line. */
  shortRunSec: 600,
  /** An interval this far under the best interval gets pointed out. */
  weakSegmentPct: 50,
} as const;

/** Highest priority first, no rule twice, at most `max`. Same input always gives the same output. */
export function pickInsights(candidates: readonly Insight[], max = MAX_INSIGHTS): Insight[] {
  const seen = new Set<string>();
  return [...candidates]
    .sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)))
    .slice(0, Math.max(0, max));
}

/** Every sentence the rules can make about one run (not yet cut down to three). */
export function runInsightCandidates(a: RunAnalysis, sport: Sport = 'run'): Insight[] {
  const cfg = sportConfig(sport);
  const unit = cfg.unitLabel;
  const noun = cfg.workoutNoun;
  const out: Insight[] = [];
  if (!a.hasData) {
    return [{ id: 'run.noData', kind: 'info', priority: 1, text: `No cadence readings were saved for this ${noun}, so there is nothing to look at yet.` }];
  }

  const d = a.drift;
  const vsTarget = d.relativeToTarget ? ' compared with your targets' : '';
  if (d.confident && d.direction === 'falling' && d.firstToLastChange != null && d.firstToLastChange <= -INSIGHT.driftDrop) {
    const tip = sport === 'bike' ? 'An easier gear when you tire can help hold it.' : 'Shorter, quicker steps when you tire can help hold it.';
    out.push({
      id: 'run.driftDown',
      kind: 'tip',
      priority: 90,
      text: `Your cadence dropped about ${Math.round(-d.firstToLastChange)} ${unit} in the last third${vsTarget}. ${tip}`,
    });
  } else if (d.confident && d.direction === 'rising' && d.firstToLastChange != null && d.firstToLastChange >= INSIGHT.driftDrop) {
    out.push({
      id: 'run.driftUp',
      kind: 'info',
      priority: 55,
      text: `Your cadence rose about ${Math.round(d.firstToLastChange)} ${unit} from the first third to the last${vsTarget}. You finished quicker than you started.`,
    });
  } else if (d.confident && d.direction === 'steady') {
    out.push({ id: 'run.driftSteady', kind: 'good', priority: 60, text: `Your cadence stayed level from start to finish.` });
  }

  const z = a.zone;
  if (z && z.totalSec > 0) {
    if (z.belowPct >= INSIGHT.mostlyOffPct) {
      const tip = sport === 'bike' ? 'Try an easier gear, or pick a slightly lower target that feels natural.' : 'Try shorter, quicker steps, or pick a slightly lower target that feels natural.';
      out.push({ id: 'run.mostlyBelow', kind: 'tip', priority: 80, text: `You were under your target zone for about ${z.belowPct}% of the ${noun}. ${tip}` });
    }
    if (z.abovePct >= INSIGHT.mostlyOffPct) {
      out.push({
        id: 'run.mostlyAbove',
        kind: 'tip',
        priority: 75,
        text: `You were above your target zone for about ${z.abovePct}% of the ${noun}. If that felt comfortable, a slightly higher target may suit you.`,
      });
    }
    if (z.inPct >= INSIGHT.heldPct && z.totalSec >= INSIGHT.heldMinSec) {
      out.push({ id: 'run.held', kind: 'good', priority: 70, text: `You held your target zone for ${z.inPct}% of the ${noun}. That is steady work.` });
    }
    if (a.dropsBelow >= INSIGHT.manyDrops && z.belowPct < INSIGHT.mostlyOffPct) {
      out.push({
        id: 'run.drops',
        kind: 'tip',
        priority: 50,
        text: `Your cadence dipped below the zone ${a.dropsBelow} times. A quick check of your rhythm every few minutes can help.`,
      });
    }
    if (a.longestInZoneSec >= INSIGHT.longStreakSec) {
      out.push({ id: 'run.streak', kind: 'good', priority: 45, text: `Your longest unbroken stretch in the zone was ${durationWords(a.longestInZoneSec)}.` });
    }
  }

  // The interval that was hardest to hold, when it stands out from the rest.
  const withTime = a.segments.filter((s) => s.zone.totalSec >= 30);
  if (withTime.length >= 2) {
    const weakest = withTime.reduce((m, s) => (s.zone.inPct < m.zone.inPct ? s : m));
    const best = withTime.reduce((m, s) => (s.zone.inPct > m.zone.inPct ? s : m));
    if (weakest.zone.inPct < INSIGHT.weakSegmentPct && best.zone.inPct - weakest.zone.inPct >= 20) {
      const name = weakest.segment.label ? ` (${weakest.segment.label})` : '';
      out.push({
        id: 'run.weakSegment',
        kind: 'info',
        priority: 65,
        text: `Interval ${weakest.index + 1}${name} was the hardest to hold: ${weakest.zone.inPct}% in the zone.`,
      });
    }
  }

  if (a.spreadIqr != null && a.spreadIqr <= INSIGHT.evenIqr && a.movingSec >= INSIGHT.shortRunSec && a.segments.length === 0) {
    out.push({ id: 'run.even', kind: 'good', priority: 40, text: `Your rhythm was very even: half of the ${noun} sat within ${Math.max(1, Math.round(a.spreadIqr))} ${unit}.` });
  }
  if (a.durationSec > 0 && a.stoppedSec / a.durationSec >= 0.25) {
    out.push({
      id: 'run.stopped',
      kind: 'info',
      priority: 20,
      text: `About ${durationWords(a.stoppedSec)} of this ${noun} was ${sport === 'bike' ? 'coasting or stopped' : 'standing or walking'}. That time is left out of the averages.`,
    });
  }
  if (a.movingSec < INSIGHT.shortRunSec) {
    out.push({ id: 'run.short', kind: 'info', priority: 10, text: `This was a short ${noun}, so there is not enough here to say how your cadence changes over time.` });
  }
  return out;
}

/** The (at most three) sentences to show under one run. */
export function runInsights(analysis: RunAnalysis, sport: Sport = 'run'): Insight[] {
  return pickInsights(runInsightCandidates(analysis, sport));
}
