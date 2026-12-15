import React, { useLayoutEffect, useMemo, useState } from 'react';
import { RunAnalysisSection } from '../analysis/ui';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, Linking } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors, fixed } from '../theme/colors';
import { card, primaryButton, primaryButtonText, space, type } from '../theme/design';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { formatDuration } from '../utils/duration';
import type { WorkoutStackParamList, CadenceSample } from '../navigation/WorkoutStack';
import type { PaceUnit } from '../utils/paceToCadence';
import RouteMap from '../components/RouteMap';
import { useStrava } from '../strava/StravaContext';
import { useWorkoutHistory } from '../workout/WorkoutHistoryContext';
import { stravaActivityUrl } from '../api/strava';
import { MIN_RUNNING_CADENCE } from '../cadence/cadenceCoach';

type Props = NativeStackScreenProps<WorkoutStackParamList, 'WorkoutSummary'>;

const METERS_PER_UNIT: Record<PaceUnit, number> = { mi: 1609.344, km: 1000 };
const SOURCE_LABEL: Record<string, string> = {
  none: 'No cadence source',
  garmin: 'Garmin Watch',
  healthkit: 'iPhone (HealthKit)',
  appleWatch: 'Apple Watch',
  bleSensor: 'Bluetooth sensor',
};

function formatPace(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = Math.round(totalSeconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Everything the run produced, computed from the samples Now Playing
 * recorded (one per live-cadence update) rather than re-queried from
 * HealthKit — so it reflects exactly what the app saw during the workout,
 * source-agnostic. Watch-only figures (pace, steps, distance) simply
 * don't render when the source didn't provide them.
 */
/**
 * Distance and pace for the run, from the best source available:
 *   1. phone GPS (non-Garmin workouts; same source as the route map),
 *   2. the watch's own distance (Garmin, or Apple Watch builds that send it),
 *      last minus first reading so pre-workout distance doesn't count,
 *   3. an estimate from integrated speed samples, labelled "(est.)".
 * Average pace is overall pace (duration / distance) when the distance is
 * real; otherwise the mean of moving speed samples.
 */
function summarizeRun(
  samples: CadenceSample[],
  durationSec: number,
  paceUnit: PaceUnit,
  gpsDistanceMeters: number | undefined,
) {
  const unitMeters = METERS_PER_UNIT[paceUnit];
  const speedSamples = samples.filter((s): s is CadenceSample & { speedMps: number } => s.speedMps != null);
  const watchDistances = samples.map((s) => s.distanceMeters).filter((v): v is number => v != null);

  let distanceMeters: number | null = null;
  let distanceSource: 'gps' | 'watch' | 'estimate' | null = null;
  if (gpsDistanceMeters != null && gpsDistanceMeters > 0) {
    distanceMeters = gpsDistanceMeters;
    distanceSource = 'gps';
  } else if (watchDistances.length >= 2) {
    distanceMeters = Math.max(0, watchDistances[watchDistances.length - 1] - watchDistances[0]);
    distanceSource = 'watch';
  } else if (speedSamples.length >= 2) {
    distanceMeters = 0;
    for (let i = 1; i < speedSamples.length; i++) {
      const dt = Math.min(speedSamples[i].t - speedSamples[i - 1].t, 5); // cap gaps (pauses) at 5 s
      if (dt > 0) distanceMeters += speedSamples[i].speedMps * dt;
    }
    distanceSource = 'estimate';
  }

  let avgPaceSeconds: number | null = null;
  if (distanceSource !== 'estimate' && distanceMeters != null && distanceMeters >= 50 && durationSec > 0) {
    avgPaceSeconds = Math.round(durationSec / (distanceMeters / unitMeters));
  } else {
    const moving = speedSamples.map((s) => s.speedMps).filter((v) => v > 0.2);
    const avgSpeed = moving.length ? moving.reduce((a, b) => a + b, 0) / moving.length : null;
    avgPaceSeconds = avgSpeed ? Math.round(unitMeters / avgSpeed) : null;
  }

  return {
    distanceUnits: distanceMeters != null ? distanceMeters / unitMeters : null,
    distanceSource,
    avgPaceSeconds,
  };
}

function summarize(samples: CadenceSample[], targetCadence: number | undefined, tolerance: number) {
  if (samples.length === 0) return null;

  // Leave out standing / walking readings (Garmin reports 0 at a
  // stoplight), which dragged the average down and showed "0–169" ranges.
  // Fall back to everything if the whole workout was below that.
  const all = samples.map((s) => s.cadence);
  const running = all.filter((c) => c >= MIN_RUNNING_CADENCE);
  const cadences = running.length > 0 ? running : all;
  const avgCadence = Math.round(cadences.reduce((a, b) => a + b, 0) / cadences.length);
  const minCadence = Math.min(...cadences);
  const maxCadence = Math.max(...cadences);

  const onPaceShare =
    targetCadence != null
      ? Math.round((cadences.filter((c) => Math.abs(c - targetCadence) <= tolerance).length / cadences.length) * 100)
      : null;

  const stepSamples = samples.map((s) => s.steps).filter((v): v is number => v != null);
  const totalSteps = stepSamples.length ? Math.max(...stepSamples) : null;

  return { avgCadence, minCadence, maxCadence, onPaceShare, totalSteps };
}

export default function WorkoutSummaryScreen({ route, navigation }: Props) {
  const {
    playlistName,
    durationSec,
    cadenceSource,
    unit,
    tolerance,
    targetCadence,
    segments,
    paceUnit,
    targetPaceSeconds,
    samples,
    songs,
    fromHistory,
    route: gpsRoute,
    gpsDistanceMeters,
    musicFree,
    pulse,
  } = route.params;

  // Re-opened from Home: behave like a normal detail page (back button,
  // swipe back) instead of the locked post-workout screen.
  useLayoutEffect(() => {
    if (!fromHistory) return;
    navigation.setOptions({ title: 'Workout', headerBackVisible: true, gestureEnabled: true });
  }, [fromHistory, navigation]);

  const handleDone = () => {
    navigation.popToTop();
    // Opened from Home → return there rather than to the playlist picker.
    if (fromHistory) navigation.getParent()?.navigate('Home');
  };

  const stats = useMemo(() => summarize(samples, targetCadence, tolerance), [samples, targetCadence, tolerance]);
  const run = useMemo(
    () => summarizeRun(samples, durationSec, paceUnit, gpsDistanceMeters),
    [samples, durationSec, paceUnit, gpsDistanceMeters],
  );

  const isInterval = !!segments && segments.length > 0;
  const { accessibility: stack } = useTextSize();
  const hasRoute = !!gpsRoute && gpsRoute.length >= 2;
  const hasRunData = hasRoute || run.distanceUnits != null || run.avgPaceSeconds != null;
  const hasWatchSteps = stats?.totalSteps != null;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{fromHistory ? 'Workout' : musicFree ? 'Run complete' : 'Workout complete'}</Text>
        <Text style={styles.subtitle}>{playlistName}</Text>

        {/* Headline numbers */}
        <View style={[styles.heroRow, stack && styles.heroRowStacked]}>
          <Hero value={formatDuration(durationSec)} label="Duration" />
          {!musicFree && <Hero value={String(songs.length)} label={songs.length === 1 ? 'Song' : 'Songs'} />}
          {stats?.avgCadence != null && <Hero value={String(stats.avgCadence)} label={`Avg ${unit}`} />}
        </View>

        {/* Target */}
        <Section title="Target">
          {isInterval ? (
            segments!.map((seg, i) => (
              <Row
                key={seg.id}
                label={`${i + 1}. ${seg.label} · ${seg.distanceMeters != null ? `${Math.round(seg.distanceMeters)} m` : formatDuration(seg.durationSec)}`}
                value={seg.easy ? 'Easy' : `${seg.target} ${unit}`}
              />
            ))
          ) : (
            <>
              <Row label={`Cadence (±${tolerance})`} value={targetCadence != null ? `${targetCadence} ${unit}` : '—'} />
              {targetPaceSeconds != null && <Row label={`Pace /${paceUnit}`} value={formatPace(targetPaceSeconds)} />}
            </>
          )}
        </Section>

        {/* Cadence */}
        <Section title={`Cadence · ${SOURCE_LABEL[cadenceSource] ?? cadenceSource}`}>
          {stats ? (
            <>
              <Row label="Average" value={`${stats.avgCadence} ${unit}`} />
              <Row label="Range" value={`${stats.minCadence}–${stats.maxCadence} ${unit}`} />
              {stats.onPaceShare != null && (
                <Row
                  label="Time at target cadence"
                  value={`${stats.onPaceShare}%`}
                  valueStyle={stats.onPaceShare >= 70 ? styles.good : stats.onPaceShare >= 40 ? undefined : styles.bad}
                />
              )}
              <Row label="Readings" value={String(samples.length)} muted />
            </>
          ) : (
            <Text style={styles.empty}>
              {cadenceSource === 'none'
                ? 'No cadence source was selected for this workout.'
                : 'No cadence readings arrived during this workout.'}
            </Text>
          )}
        </Section>

        {/* 2.0: time in range, drift across the run, cadence over time. */}
        <RunAnalysisSection record={route.params} />

        {/* Run: route map, distance, pace */}
        {hasRunData && (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>
              {run.distanceSource === 'gps'
                ? 'Run · iPhone GPS'
                : run.distanceSource === 'watch'
                  ? `Run · ${SOURCE_LABEL[cadenceSource] ?? 'Watch'}`
                  : 'Run'}
            </Text>
            {hasRoute && (
              <View style={styles.mapWrap}>
                <RouteMap route={gpsRoute!} />
              </View>
            )}
            <View style={styles.card}>
              {run.distanceUnits != null && (
                <Row
                  label={run.distanceSource === 'estimate' ? 'Distance (est.)' : 'Distance'}
                  value={`${run.distanceUnits.toFixed(2)} ${paceUnit}`}
                />
              )}
              {run.avgPaceSeconds != null && (
                <Row
                  label={`Avg pace /${paceUnit}`}
                  value={
                    targetPaceSeconds != null
                      ? `${formatPace(run.avgPaceSeconds)}  (target ${formatPace(targetPaceSeconds)})`
                      : formatPace(run.avgPaceSeconds)
                  }
                />
              )}
            </View>
          </View>
        )}

        {/* Strava */}
        <StravaRow workoutId={route.params.id} onOpenSettings={() => navigation.getParent()?.navigate('Settings')} />

        {/* Watch extras */}
        {hasWatchSteps && (
          <Section title={cadenceSource === 'garmin' ? 'From your Garmin' : 'From your Apple Watch'}>
            <Row label="Steps" value={stats!.totalSteps!.toLocaleString()} />
          </Section>
        )}

        {/* Pulse Mode: how many cues the runner got */}
        {pulse && (
          <Section title="Pulse Mode cues">
            <Row label="Speed up" value={String(pulse.faster)} />
            <Row label="Slow down" value={String(pulse.slower)} />
            <Row label="Back on target" value={String(pulse.onTarget)} />
          </Section>
        )}

        {/* Songs */}
        {!musicFree && (
          <Section title="Songs played">
            {songs.length === 0 ? (
              <Text style={styles.empty}>No songs were played.</Text>
            ) : (
              songs.map((song, i) => (
                <View key={`${song.id}-${i}`} style={styles.songRow}>
                  <Text style={styles.songIndex}>{i + 1}</Text>
                  <View style={styles.songText}>
                    <Text style={styles.songTitle} numberOfLines={2}>
                      {song.title}
                    </Text>
                    <Text style={styles.songArtist} numberOfLines={2}>
                      {song.artist}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </Section>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable accessibilityRole="button" style={styles.doneButton} onPress={handleDone}>
          <Text style={styles.doneButtonText} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Done</Text>
        </Pressable>
      </View>
    </View>
  );
}

const STRAVA_ORANGE = '#FC5200';

/** Upload status / button for this workout. Garmin runs go via Garmin Connect's own sync. */
function StravaRow({ workoutId, onOpenSettings }: { workoutId?: string; onOpenSettings: () => void }) {
  const { connected, eligibility, uploadWorkout } = useStrava();
  const { workouts } = useWorkoutHistory();
  const [starting, setStarting] = useState(false);
  const record = workoutId ? workouts.find((w) => w.id === workoutId) : undefined;
  if (!record) return null;

  const allowed = eligibility(record);
  const state = record.strava;
  let body: React.ReactNode;

  if (!allowed.ok) {
    body = <Text style={styles.stravaNote}>{allowed.reason}</Text>;
  } else if (state?.status === 'done' || state?.status === 'duplicate') {
    body = (
      <View style={styles.stravaRowInline}>
        <Text style={styles.stravaDone}>{state.status === 'done' ? 'Uploaded to Strava' : 'Already on Strava'}</Text>
        {state.activityId && (
          <Pressable accessibilityRole="link" onPress={() => Linking.openURL(stravaActivityUrl(state.activityId!))} hitSlop={8}>
            <Text style={styles.viewOnStrava}>View on Strava</Text>
          </Pressable>
        )}
      </View>
    );
  } else if (state?.status === 'uploading' || starting) {
    body = (
      <View style={styles.stravaRowInline}>
        <ActivityIndicator color={STRAVA_ORANGE} />
        <Text style={styles.stravaNote}>Uploading to Strava…</Text>
      </View>
    );
  } else if (!connected) {
    body = (
      <Pressable accessibilityRole="button" onPress={onOpenSettings} hitSlop={8}>
        <Text style={styles.stravaNote}>
          Connect Strava in <Text style={styles.stravaLink}>Settings</Text> to upload this run.
        </Text>
      </Pressable>
    );
  } else {
    const upload = async () => {
      setStarting(true);
      try {
        await uploadWorkout(record.id);
      } finally {
        setStarting(false);
      }
    };
    body = (
      <>
        {state?.status === 'failed' && <Text style={styles.stravaError}>{state.error ?? 'Upload failed.'}</Text>}
        <Pressable accessibilityRole="button" style={({ pressed }) => [styles.stravaButton, pressed && { opacity: 0.8 }]} onPress={upload}>
          <Text style={styles.stravaButtonText}>{state?.status === 'failed' ? 'Retry upload' : 'Upload to Strava'}</Text>
        </Pressable>
      </>
    );
  }

  return (
    <Section title="Strava">
      <View style={styles.stravaBody}>{body}</View>
    </Section>
  );
}

function Hero({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.hero}>
      <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
        {value}
      </Text>
      <Text style={styles.heroLabel}>{label}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function Row({
  label,
  value,
  muted,
  valueStyle,
}: {
  label: string;
  value: string;
  muted?: boolean;
  valueStyle?: object;
}) {
  // Larger Text (accessibility sizes): label above value, so neither is
  // squeezed into a narrow column (values wrapped one letter per line).
  const { accessibility: stack } = useTextSize();
  return (
    <View style={[styles.row, stack && styles.rowStacked]}>
      <Text style={[styles.rowLabel, stack && styles.rowLabelStacked, muted && styles.mutedText]}>{label}</Text>
      <Text style={[styles.rowValue, stack && styles.rowValueStacked, muted && styles.mutedText, valueStyle]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, paddingBottom: 24 },
  title: { ...type.display },
  subtitle: { fontSize: 15, color: colors.textMuted, marginTop: 4, marginBottom: 20 },
  heroRow: { flexDirection: 'row', gap: 12, marginBottom: 8 },
  heroRowStacked: { flexDirection: 'column' },
  hero: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  heroValue: { fontSize: 24, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  heroLabel: { fontSize: 11, color: colors.textMuted, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.4 },
  section: { marginTop: 20 },
  stravaBody: { paddingVertical: 10, gap: 10 },
  stravaRowInline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  stravaNote: { fontSize: 14, color: colors.textMuted, lineHeight: 19 },
  stravaLink: { color: colors.text, fontWeight: '600', textDecorationLine: 'underline' },
  stravaDone: { fontSize: 15, fontWeight: '600', color: colors.text },
  stravaError: { fontSize: 13, color: colors.danger, lineHeight: 18 },
  // Brand guidelines: the "View on Strava" link must be bold, underlined or
  // orange #FC5200. Bold + underlined in the text colour, because orange text
  // on white is only 3.3:1 (WCAG asks 4.5:1).
  viewOnStrava: { fontSize: 15, fontWeight: '700', color: colors.text, textDecorationLine: 'underline' },
  stravaButton: { backgroundColor: STRAVA_ORANGE, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  // Ink on Strava orange (5.3:1); white was 3.3:1.
  stravaButtonText: { color: fixed.ink, fontSize: 15, fontWeight: '700' },
  mapWrap: { marginBottom: 10 },
  sectionTitle: { ...type.overline, marginBottom: space.sm },
  card: { ...card, paddingHorizontal: space.lg, paddingVertical: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', paddingVertical: 10 },
  rowLabel: { fontSize: 15, color: colors.text, flexShrink: 0, marginRight: 12 },
  rowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: 2 },
  rowLabelStacked: { flexShrink: 1, marginRight: 0 },
  rowValueStacked: { flex: 0, textAlign: 'left' },
  rowValue: { fontSize: 15, fontWeight: '600', color: colors.text, flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  mutedText: { color: colors.textMuted, fontWeight: '400' },
  good: { color: colors.success },
  bad: { color: colors.danger },
  empty: { fontSize: 14, color: colors.textMuted, paddingVertical: 12 },
  songRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12 },
  songIndex: { width: 22, fontSize: 13, color: colors.textMuted, fontVariant: ['tabular-nums'] },
  songText: { flex: 1 },
  songTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  songArtist: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  footer: { padding: 16, paddingBottom: 28, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  doneButton: { ...primaryButton },
  doneButtonText: { ...primaryButtonText },
});
