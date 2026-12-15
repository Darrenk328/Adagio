import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import type { CadenceSource } from '../settings/SettingsContext';
import type { PaceUnit } from '../utils/paceToCadence';

// The live readouts shared by the music workout (NowPlayingScreen) and the
// music-free one (RunScreen): phone GPS distance/pace, and the live cadence
// card for whichever source is selected.

const SOURCE_LABEL: Record<Exclude<CadenceSource, 'none'>, string> = {
  garmin: 'Garmin',
  healthkit: 'iPhone (HealthKit)',
  appleWatch: 'Apple Watch',
  bleSensor: 'Bluetooth sensor',
};

// Only 'ready' means cadence is actually flowing — everything else is
// some flavor of "not yet" (see LiveCadenceContext; HealthKit's 'tracking'
// is normalized to 'ready' there too).
const CADENCE_STATUS_LABEL: Record<string, string> = {
  idle: 'Waiting…',
  ready: 'Live',
  connected: 'Connecting…',
  found: 'Connecting…',
  opening: 'Opening Garmin Connect…',
  needsGCM: 'Garmin Connect not installed',
  notConnected: 'Not connected',
  bluetoothNotReady: 'Bluetooth off',
  notFound: 'Watch not found',
  stopped: 'Not tracking',
  error: 'Error',
  unavailable: 'Needs iOS 26+',
  // Garmin connected over Bluetooth, but Adagio isn't open on the watch.
  appNotOpen: 'Open Adagio on the watch',
};

/**
 * In-workout view of the live cadence feed — the one place you can see,
 * during a run, that data is actually arriving from the selected source
 * and how it compares to the target. Before this, the only readout was on
 * the Settings tab, which isn't visible mid-workout, so there was no way
 * to tell whether nudges were silent because pace was fine or because no
 * data was flowing at all.
 */
const METERS_PER_UNIT: Record<PaceUnit, number> = { mi: 1609.344, km: 1000 };

/** Live phone-GPS distance and pace (non-Garmin workouts). */
export function RunStatsCard({
  active,
  permission,
  distanceMeters,
  speedMps,
  paceUnit,
}: {
  active: boolean;
  permission: string;
  distanceMeters: number;
  speedMps: number | null;
  paceUnit: PaceUnit;
}) {
  const { accessibility: stack } = useTextSize(); // stats stack at Larger Text
  if (!active) {
    return (
      <View style={styles.runCard}>
        <View style={styles.cadenceErrorRow0}>
          <Ionicons name="location-outline" size={16} color={colors.textMuted} />
          <Text style={styles.runNote}>
            {permission === 'denied'
              ? 'Location is off, so distance and route aren’t tracked. Turn it on in Settings → Adagio → Location.'
              : 'Starting GPS…'}
          </Text>
        </View>
      </View>
    );
  }
  const units = distanceMeters / METERS_PER_UNIT[paceUnit];
  const pace = speedMps ? Math.round(METERS_PER_UNIT[paceUnit] / speedMps) : null;
  return (
    <View style={styles.runCard}>
      <View style={styles.cadenceHeader}>
        <Text style={styles.cadenceSource}>iPhone GPS</Text>
        <View style={styles.cadenceStatusRow}>
          <View style={[styles.cadenceDot, styles.cadenceDotLive]} />
          <Text style={styles.cadenceStatus}>Tracking</Text>
        </View>
      </View>
      <View style={[styles.cadenceNumbers, stack && styles.cadenceNumbersStacked]}>
        <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{units.toFixed(2)}</Text>
          <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>{paceUnit}</Text>
        </View>
        <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{pace != null ? formatPace(pace) : '—:—'}</Text>
          <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Pace /{paceUnit}</Text>
        </View>
      </View>
    </View>
  );
}

export function formatPace(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function LiveCadenceCard({
  cadenceSource,
  deviceName,
  connectionStatus,
  currentCadence,
  targetCadence,
  tolerance,
  unit,
  steps,
  speedMps,
  paceUnit,
  targetPaceSeconds,
  errorMessage,
  onRetry,
  distanceMeters,
}: {
  cadenceSource: Exclude<CadenceSource, 'none'>;
  deviceName: string | null;
  connectionStatus: string;
  currentCadence: number | null;
  targetCadence: number | undefined;
  tolerance: number;
  unit: string;
  /** Apple Watch only; null for Garmin / iPhone HealthKit. */
  steps: number | null;
  speedMps: number | null;
  /** The unit the runner chose in Workout Setup — pace is always shown in it. */
  paceUnit: PaceUnit;
  /** Only when the workout was set up "By pace". Seconds per paceUnit. */
  targetPaceSeconds: number | undefined;
  /** Shown under the numbers when the source can't be reached (watch auto-start). */
  errorMessage?: string | null;
  /** Offers a "Try again" button next to the error (Garmin, after it stops asking). */
  onRetry?: () => void;
  /** Distance so far from the watch (Garmin, which has no phone-GPS card). */
  distanceMeters?: number | null;
}) {
  const { accessibility: stack } = useTextSize(); // stats stack at Larger Text
  const isLive = connectionStatus === 'ready';
  const diff = currentCadence != null && targetCadence != null ? currentCadence - targetCadence : null;
  const withinTolerance = diff != null && Math.abs(diff) <= tolerance;

  // Pace from the Watch's running speed, in the runner's unit. Below
  // ~0.2 m/s they're standing still — no meaningful pace.
  const paceSeconds =
    speedMps != null && speedMps > 0.2 ? Math.round(METERS_PER_UNIT[paceUnit] / speedMps) : null;
  const paceDelta = paceSeconds != null && targetPaceSeconds != null ? paceSeconds - targetPaceSeconds : null;
  // 15 s per mile/km is the "close enough" band for pace, mirroring the
  // cadence tolerance's role. Positive delta = slower than target.
  const paceOnTarget = paceDelta != null && Math.abs(paceDelta) <= 15;
  const hasWatchExtras = steps != null || speedMps != null || distanceMeters != null;

  return (
    <View style={styles.cadenceCard}>
      <View style={styles.cadenceHeader}>
        <Text style={styles.cadenceSource}>{deviceName ?? SOURCE_LABEL[cadenceSource]}</Text>
        <View style={styles.cadenceStatusRow}>
          <View style={[styles.cadenceDot, isLive ? styles.cadenceDotLive : styles.cadenceDotIdle]} />
          <Text style={styles.cadenceStatus}>{CADENCE_STATUS_LABEL[connectionStatus] ?? connectionStatus}</Text>
        </View>
      </View>

      <View style={[styles.cadenceNumbers, stack && styles.cadenceNumbersStacked]}>
        <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValue}>{currentCadence ?? '—'}</Text>
          <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Live {unit}</Text>
        </View>
        <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValue}>{targetCadence ?? '—'}</Text>
          <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Target</Text>
        </View>
        <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE}
            style={[
              styles.cadenceValue,
              diff != null && (withinTolerance ? styles.cadenceOnPace : styles.cadenceOffPace),
            ]}
          >
            {diff == null ? '—' : `${diff > 0 ? '+' : ''}${diff}`}
          </Text>
          {/* "target", not "pace": this column is cadence; pace has its own row. */}
          <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>{diff == null ? 'Δ' : withinTolerance ? 'On target' : 'Off target'}</Text>
        </View>
      </View>

      {/* Second row: Apple Watch extras. Pace is in the runner's unit; the
          target pace column only exists for "By pace" setups. */}
      {hasWatchExtras && (
        <View style={[styles.cadenceNumbers, styles.cadenceSecondRow, stack && styles.cadenceNumbersStacked]}>
          <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{paceSeconds != null ? formatPace(paceSeconds) : '—:—'}</Text>
            <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Pace /{paceUnit}</Text>
          </View>
          {targetPaceSeconds != null && (
            <>
              <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{formatPace(targetPaceSeconds)}</Text>
                <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Target /{paceUnit}</Text>
              </View>
              <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE}
                  style={[
                    styles.cadenceValueSmall,
                    paceDelta != null && (paceOnTarget ? styles.cadenceOnPace : styles.cadenceOffPace),
                  ]}
                >
                  {paceDelta == null ? '—' : `${paceDelta > 0 ? '+' : paceDelta < 0 ? '−' : ''}${formatPace(Math.abs(paceDelta))}`}
                </Text>
                <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>{paceDelta == null ? 'Δ pace' : paceDelta > 0 ? 'Slow' : paceDelta < 0 ? 'Fast' : 'On'}</Text>
              </View>
            </>
          )}
          {cadenceSource === 'appleWatch' && (
            <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{steps != null ? steps.toLocaleString() : '—'}</Text>
              <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>Steps</Text>
            </View>
          )}
          {distanceMeters != null && (
            <View style={[styles.cadenceStat, stack && styles.cadenceStatStacked]}>
              <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE} style={styles.cadenceValueSmall}>{(distanceMeters / METERS_PER_UNIT[paceUnit]).toFixed(2)}</Text>
              <Text style={[styles.cadenceStatLabel, stack && styles.cadenceStatLabelStacked]}>{paceUnit}</Text>
            </View>
          )}
        </View>
      )}

      {errorMessage && (
        <View style={styles.cadenceErrorRow}>
          <Ionicons name="alert-circle-outline" size={16} color={colors.danger} />
          <Text style={styles.cadenceErrorText}>{errorMessage}</Text>
          {onRetry && (
            <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
              <Text style={styles.cadenceRetry}>Try again</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cadenceCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginTop: 14,
  },
  // Wraps at large text sizes instead of cutting off the status.
  cadenceHeader: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  cadenceSource: { fontSize: 13, fontWeight: '600', color: colors.text },
  cadenceStatusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  cadenceDot: { width: 8, height: 8, borderRadius: 4 },
  cadenceDotLive: { backgroundColor: colors.success },
  cadenceDotIdle: { backgroundColor: colors.textMuted },
  cadenceStatus: { fontSize: 12, color: colors.textMuted, flexShrink: 1 },
  cadenceNumbers: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 12 },
  // Larger Text (accessibility sizes): one stat per line, label on the left
  // and the number on the right, instead of three squeezed columns.
  cadenceNumbersStacked: { flexDirection: 'column', gap: 6 },
  cadenceStatStacked: { flex: 0, flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingHorizontal: 0 },
  cadenceStatLabelStacked: { flex: 1, textAlign: 'left', marginTop: 0 },
  // Equal columns; values shrink to fit and labels wrap (Larger Text).
  cadenceStat: { flex: 1, alignItems: 'center', minWidth: 64, paddingHorizontal: 8 },
  cadenceValue: { fontSize: 26, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  cadenceStatLabel: { fontSize: 11, color: colors.textMuted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.4, textAlign: 'center' },
  runCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginTop: 14,
  },
  cadenceErrorRow0: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  runNote: { flex: 1, fontSize: 12, lineHeight: 16, color: colors.textMuted },
  cadenceSecondRow: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  cadenceValueSmall: { fontSize: 18, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  cadenceOnPace: { color: colors.success },
  cadenceOffPace: { color: colors.danger },
  cadenceErrorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  cadenceErrorText: { flex: 1, fontSize: 12, lineHeight: 16, color: colors.danger },
  cadenceRetry: { fontSize: 12, fontWeight: '700', color: colors.text, textDecorationLine: 'underline' },
});
