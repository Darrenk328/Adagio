import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';
import { card, radius, space, TOUCH_TARGET, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { syncStatusText } from './statusText';
import { useSync } from './SyncContext';

// One row for the profile / settings screen that says where your data is:
//
//   "Sync is off: your data stays on this iPhone"
//   "Syncing…"
//   "Synced 2 minutes ago"
//   "Sync didn't finish" + why + a Retry button
//
// No props needed. It reads useSync(), which reports "off" when sync is
// switched off or when no SyncProvider is mounted, so it is safe to show
// anywhere, today.

export type SyncStatusRowProps = {
  /** Optional heading above the row (default "Sync"). Pass '' to hide it. */
  heading?: string;
};

export function SyncStatusRow({ heading = 'Sync' }: SyncStatusRowProps) {
  const { state, syncNow } = useSync();
  const { accessibility } = useTextSize();

  // "Synced 2 minutes ago" has to keep counting: re-render every 30 s
  // while there is a time on screen.
  const [now, setNow] = useState(() => Date.now());
  const showsTime = state.lastSyncedAt !== null || state.nextRetryAt !== null;
  useEffect(() => {
    setNow(Date.now());
    if (!showsTime) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [showsTime, state.status, state.lastSyncedAt, state.nextRetryAt]);

  const text = syncStatusText(state, now);
  // The state is always said in words; the mark in front only repeats it.
  const mark = text.tone === 'ok' ? '✓' : text.tone === 'problem' ? '!' : text.tone === 'off' ? '–' : '';

  return (
    <View style={styles.wrap}>
      {heading ? (
        <Text style={styles.heading} accessibilityRole="header">
          {heading}
        </Text>
      ) : null}
      {/* Side by side normally; stacked at the Accessibility text sizes. */}
      <View style={[styles.card, accessibility && styles.cardStacked]}>
        <View style={styles.textBlock} accessible accessibilityRole="text" accessibilityLabel={text.accessibilityLabel} accessibilityLiveRegion="polite">
          <View style={styles.titleRow}>
            {text.tone === 'busy' ? (
              <ActivityIndicator color={colors.accentText} style={styles.mark} />
            ) : (
              <Text style={[styles.markText, text.tone === 'problem' && styles.markProblem]} accessibilityElementsHidden importantForAccessibility="no">
                {mark}
              </Text>
            )}
            <Text style={styles.title}>{text.title}</Text>
          </View>
          {text.detail ? <Text style={styles.detail}>{text.detail}</Text> : null}
        </View>
        {text.showRetry ? (
          <Pressable
            onPress={() => void syncNow()}
            accessibilityRole="button"
            accessibilityLabel="Retry sync"
            accessibilityHint="Tries to sync your data again now"
            hitSlop={8}
            style={({ pressed }) => [styles.retry, accessibility && styles.retryStacked, pressed && styles.retryPressed]}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  heading: { ...type.overline },
  card: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md },
  cardStacked: { flexDirection: 'column', alignItems: 'stretch' },
  textBlock: { flex: 1, gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  mark: { marginTop: 1 },
  markText: { ...type.headline, color: colors.textMuted, minWidth: 14, textAlign: 'center' },
  markProblem: { color: colors.danger },
  title: { ...type.headline, flex: 1 },
  detail: { ...type.caption },
  retry: {
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryStacked: { alignSelf: 'stretch' },
  retryPressed: { opacity: 0.7 },
  retryText: { ...type.headline },
});

export default SyncStatusRow;
