// Holds "which import screen is showing" and the songs being imported.
// The real logic is the pure reducer in flowReducer.ts; this just wraps it
// in React state so screens stay thin.

import { useCallback, useReducer } from 'react';
import { flowReducer, INITIAL_FLOW, isAtStart, type FlowState, type ReportSource } from './flowReducer';

export type ImportFlow = {
  state: FlowState;
  atStart: boolean;
  open: (step: 'paste' | 'csv' | 'youtube' | 'amazon') => void;
  toReport: (source: ReportSource) => void;
  /** Go back to the list of choices. Drops any songs being imported. */
  back: () => void;
  reset: () => void;
};

export function useImportFlow(): ImportFlow {
  const [state, dispatch] = useReducer(flowReducer, INITIAL_FLOW);
  const open = useCallback((step: 'paste' | 'csv' | 'youtube' | 'amazon') => dispatch({ type: 'open', step }), []);
  const toReport = useCallback((source: ReportSource) => dispatch({ type: 'toReport', source }), []);
  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);
  return { state, atStart: isAtStart(state), open, toReport, back, reset };
}
