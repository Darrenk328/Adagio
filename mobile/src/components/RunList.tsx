import React, { useRef } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { RectButton, Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed, useThemePalette } from '../theme/colors';
import { card, radius, space, type } from '../theme/design';
import { useTextSize } from '../theme/useTextSize';
import { formatDuration } from '../utils/duration';
import type { WorkoutRecord } from '../workout/WorkoutHistoryContext';
import { MIN_RUNNING_CADENCE } from '../cadence/cadenceCoach';
import { durationWords } from '../analysis/format';
import { sportConfig, sportFromUnit } from '../sport/sport';
import { ACTIVITIES, activityOf } from '../activity/activity';

const SOURCE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  none: 'musical-notes-outline',
  garmin: 'watch-outline',
  healthkit: 'phone-portrait-outline',
  appleWatch: 'watch-outline',
  bleSensor: 'bluetooth-outline',
};

export function formatWhen(endedAt: number): string {
  const d = new Date(endedAt);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `Today, ${time}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + `, ${time}`;
}

/** Average cadence while actually moving (standing and walking readings don't count). */
export function averageCadence(record: WorkoutRecord): number | null {
  const id = activityOf(record);
  // Runs and rides keep the floors they always had; the gentle activities have their own lower ones.
  const floor = id === 'run' ? MIN_RUNNING_CADENCE : id === 'cycle' ? 20 : ACTIVITIES[id].minActive;
  const moving = record.samples.map((s) => s.cadence).filter((c) => c >= floor);
  if (moving.length === 0) return null;
  return Math.round(moving.reduce((sum, c) => sum + c, 0) / moving.length);
}

/**
 * The whole row as VoiceOver should say it: "Cadence Builder, Yesterday,
 * 7:20, 28 minutes, average 169 steps per minute, Pulse Mode".
 */
export function runRowLabel(record: WorkoutRecord): string {
  const avg = averageCadence(record);
  const songCount = record.songs.length;
  const parts = [record.playlistName, formatWhen(record.endedAt), durationWords(record.durationSec)];
  const id = activityOf(record);
  if (avg != null) parts.push(`average ${avg} ${id === 'run' || id === 'cycle' ? sportConfig(sportFromUnit(record.unit)).spokenUnit : ACTIVITIES[id].rhythmUnit}`);
  if (!record.musicFree) parts.push(`${songCount} ${songCount === 1 ? 'song' : 'songs'}`);
  else if (record.pulse) parts.push('Pulse Mode');
  return parts.join(', ');
}

type Props = {
  records: WorkoutRecord[];
  onOpen: (record: WorkoutRecord) => void;
  onDelete: (record: WorkoutRecord) => void;
};

/**
 * A list of saved runs. Tap opens the summary; swipe left (or long-press,
 * or VoiceOver's "Delete" action) deletes after a confirm.
 *
 * Swipe and tap are separate actions: a swipe must never also open the
 * run. The row is a gesture-handler RectButton, which a starting swipe
 * cancels; on top of that, taps right after a swipe are ignored, and a tap
 * on a row that's swiped open just closes it.
 */
export default function RunList({ records, onOpen, onDelete }: Props) {
  const p = useThemePalette(); // RectButton's press highlight needs a plain colour
  const { accessibility: bigText } = useTextSize();
  const openRowRef = useRef<Swipeable | null>(null);
  const lastSwipeAtRef = useRef(0);
  const noteSwipe = () => {
    lastSwipeAtRef.current = Date.now();
  };
  const onRowPress = (record: WorkoutRecord) => {
    if (Date.now() - lastSwipeAtRef.current < 500) return;
    if (openRowRef.current) {
      openRowRef.current.close();
      openRowRef.current = null;
      return;
    }
    onOpen(record);
  };
  const confirmDelete = (record: WorkoutRecord) => {
    Alert.alert('Delete this workout?', `${record.playlistName} · ${formatWhen(record.endedAt)}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(record) },
    ]);
  };

  return (
    <>
      {records.map((record) => {
        const avg = averageCadence(record);
        const songCount = record.songs.length;
        const id = activityOf(record);
        const ride = id === 'cycle';
        const plain = id !== 'run' && id !== 'cycle';
        return (
          <Swipeable
            key={record.id}
            overshootRight={false}
            onSwipeableOpenStartDrag={noteSwipe}
            onSwipeableCloseStartDrag={noteSwipe}
            onSwipeableWillOpen={noteSwipe}
            onSwipeableWillClose={noteSwipe}
            onSwipeableOpen={(_direction, swipeable) => {
              // Only one row open at a time.
              if (openRowRef.current && openRowRef.current !== swipeable) openRowRef.current.close();
              openRowRef.current = swipeable;
            }}
            onSwipeableClose={(_direction, swipeable) => {
              if (openRowRef.current === swipeable) openRowRef.current = null;
            }}
            renderRightActions={() => (
              <Pressable accessibilityRole="button" style={styles.deleteAction} onPress={() => confirmDelete(record)}>
                <Ionicons name="trash-outline" size={20} color={fixed.white} />
                <Text style={styles.deleteActionText}>Delete</Text>
              </Pressable>
            )}
          >
            <RectButton
              style={styles.card}
              underlayColor={p.text}
              activeOpacity={0.06}
              onPress={() => onRowPress(record)}
              onLongPress={() => confirmDelete(record)}
            >
              {/* RectButton takes no accessibility props, so this view is the
                  VoiceOver element: double-tap opens the run, and "Delete"
                  replaces the swipe (swipe up/down to pick the action). */}
              <View
                style={styles.cardInner}
                accessible
                accessibilityRole="button"
                accessibilityLabel={runRowLabel(record)}
                accessibilityHint="Opens the summary. Actions available: Delete."
                accessibilityActions={[{ name: 'activate' }, { name: 'delete', label: 'Delete' }]}
                onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'delete' ? confirmDelete(record) : onRowPress(record))}
              >
                {/* Decorative; hidden at accessibility text sizes to give the words room. */}
                {!bigText && (
                  <View style={styles.cardIcon}>
                    <Ionicons
                      name={plain ? (ACTIVITIES[id].icon as keyof typeof Ionicons.glyphMap) : ride ? 'bicycle' : record.musicFree ? 'pulse' : (SOURCE_ICON[record.cadenceSource] ?? 'walk-outline')}
                      size={20}
                      color={colors.accentText}
                    />
                  </View>
                )}
                <View style={styles.cardBody}>
                  <Text style={type.headline}>{record.playlistName}</Text>
                  <Text style={type.caption}>{formatWhen(record.endedAt)}</Text>
                  <Text style={styles.cardStats}>
                    {formatDuration(record.durationSec)}
                    {avg != null ? `  ·  ${avg} ${plain ? ACTIVITIES[id].shortUnit : record.unit?.toLowerCase()} avg` : ''}
                    {record.musicFree
                      ? record.pulse
                        ? plain
                          ? '  ·  Feel the beat' // the new screens' name for it
                          : '  ·  Pulse Mode'
                        : ''
                      : `  ·  ${songCount} ${songCount === 1 ? 'song' : 'songs'}`}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
              </View>
            </RectButton>
          </Swipeable>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  card: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.sm },
  cardInner: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  cardIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accentSurface, alignItems: 'center', justifyContent: 'center' },
  cardBody: { flex: 1, minWidth: 0, gap: 2 },
  cardStats: { fontSize: 13, color: colors.text, marginTop: 2, fontVariant: ['tabular-nums'] },
  deleteAction: {
    width: 84,
    marginBottom: space.sm,
    marginLeft: space.sm,
    borderRadius: radius.md,
    backgroundColor: fixed.dangerFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  deleteActionText: { color: fixed.white, fontSize: 12, fontWeight: '600' },
});
