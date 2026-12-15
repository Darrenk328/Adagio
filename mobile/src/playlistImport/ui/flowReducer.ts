// Which import screen is showing, as a tiny pure state machine.
//
//   hub -> paste | csv | youtube | amazon -> report -> (done)
//
// The songs being imported ride along in this state (in memory only). Going
// back from the report, or cancelling, drops them: `back` from the report
// returns to the hub with nothing kept, so YouTube titles can't linger.

import type { ImportedTrackResult } from '../matchReport';
import type { SongInput } from './reportReducer';
import type { ImportOrigin } from './types';

export type ReportSource =
  | { kind: 'songs'; origin: 'paste' | 'csv'; songs: SongInput[]; suggestedName?: string }
  | { kind: 'matched'; origin: 'youtube'; results: ImportedTrackResult[]; truncated?: boolean; skipped?: number };

export type FlowStep = 'hub' | 'paste' | 'csv' | 'youtube' | 'amazon' | 'report';

export type FlowState = {
  step: FlowStep;
  /** Only set while step is 'report'. */
  source: ReportSource | null;
};

export type FlowAction =
  | { type: 'open'; step: 'paste' | 'csv' | 'youtube' | 'amazon' }
  | { type: 'toReport'; source: ReportSource }
  | { type: 'back' }
  | { type: 'reset' };

export const INITIAL_FLOW: FlowState = { step: 'hub', source: null };

export function flowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'open':
      // Choices are offered on the hub, and as shortcuts on the entry screens
      // ("Paste a list instead"). Never from the report: leave it with Back.
      return state.step === 'report' ? state : { step: action.step, source: null };
    case 'toReport': {
      const count = action.source.kind === 'songs' ? action.source.songs.length : action.source.results.length;
      if (count === 0) return state;
      if (state.step !== 'paste' && state.step !== 'csv' && state.step !== 'youtube') return state;
      return { step: 'report', source: action.source };
    }
    case 'back':
      // Every screen goes back to the hub, and the songs are dropped.
      return state.step === 'hub' ? state : INITIAL_FLOW;
    case 'reset':
      return INITIAL_FLOW;
    default:
      return state;
  }
}

/** True when "back" should leave the import altogether (we're on the first screen). */
export function isAtStart(state: FlowState): boolean {
  return state.step === 'hub';
}

export function originOf(source: ReportSource): ImportOrigin {
  return source.origin;
}

export const STEP_TITLES: Record<FlowStep, string> = {
  hub: 'Import a playlist',
  paste: 'Paste a list',
  csv: 'CSV file',
  youtube: 'YouTube Music link',
  amazon: 'Amazon Music',
  report: 'Match report',
};
