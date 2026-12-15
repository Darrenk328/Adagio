// The words the sync status row shows. Pure, so the wording is tested.

import type { SyncState } from './syncEngine';

export type SyncStatusText = {
  title: string;
  /** A second, quieter line. '' when there is nothing more to say. */
  detail: string;
  /** For the icon / wording only; never the only signal (the text always says it too). */
  tone: 'off' | 'ok' | 'busy' | 'problem';
  showRetry: boolean;
  /** One sentence for VoiceOver. */
  accessibilityLabel: string;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "just now", "2 minutes ago", "3 hours ago", "yesterday", "5 days ago". */
export function timeAgo(then: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${plural(minutes, 'minute', 'minutes')} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour', 'hours')} ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** "in a few seconds", "in about 2 minutes". */
function retryIn(at: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((at - now) / 1000));
  if (seconds < 45) return 'in a few seconds';
  return `in about ${plural(Math.max(1, Math.round(seconds / 60)), 'minute', 'minutes')}`;
}

export function syncStatusText(state: SyncState, now: number): SyncStatusText {
  const done = (title: string, detail: string, tone: SyncStatusText['tone'], showRetry = false): SyncStatusText => ({
    title,
    detail,
    tone,
    showRetry,
    accessibilityLabel: detail ? `${title}. ${detail}` : title,
  });

  if (state.status === 'off') {
    if (state.offReason === 'not_configured') return done("Sync isn't available yet: your data stays on this iPhone", '', 'off');
    if (state.offReason === 'signed_out') {
      return done('Sync is off: your data stays on this iPhone', 'Sign in to keep a copy in your Adagio account. You never have to.', 'off');
    }
    return done('Sync is off: your data stays on this iPhone', '', 'off');
  }

  if (state.status === 'syncing') return done('Syncing…', '', 'busy');

  if (state.status === 'error') {
    const parts = [state.error?.message ?? 'Something went wrong.'];
    if (state.nextRetryAt !== null) parts.push(`Trying again ${retryIn(state.nextRetryAt, now)}.`);
    return done("Sync didn't finish", parts.join(' '), 'problem', true);
  }

  // idle
  const title = state.lastSyncedAt === null ? 'Not synced yet' : `Synced ${timeAgo(state.lastSyncedAt, now)}`;
  const notes: string[] = [];
  if (state.pending > 0) notes.push(`${plural(state.pending, 'change', 'changes')} waiting to sync.`);
  if (state.blocked > 0) notes.push(`${plural(state.blocked, 'item', 'items')} could not be synced and ${state.blocked === 1 ? 'stays' : 'stay'} on this iPhone only.`);
  if (state.conflicts > 0) notes.push(`${plural(state.conflicts, 'item was', 'items were')} changed on two devices; the newest version was kept.`);
  return done(title, notes.join(' '), 'ok');
}
