import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import Slider from '@react-native-community/slider';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, fixed, useThemePalette } from '../theme/colors';
import { useTextSize } from '../theme/useTextSize';
import { NUDGE_LIMIT_MS, usePulseSettings } from './PulseSettingsContext';
import type { MetronomeStatus } from './usePulseFeedback';
import * as PulseFeedback from '../../modules/pulse-feedback';

/** Taps used for one alignment (the most recent ones). */
const TAP_WINDOW = 8;
/** A pause this long starts a fresh run of taps. */
const TAP_RESET_MS = 2500;
/** Taps scattered more than this aren't trusted. */
const TAP_SPREAD_LIMIT_MS = 60;

function describe(status: NonNullable<MetronomeStatus>) {
  const bpm = Math.round(status.bpm);
  const title = status.mode === 'guide' ? 'Guide beats' : 'Metronome on';
  const detail = status.source === 'music' ? `${bpm} · with the music` : `${bpm}`;
  const spoken =
    `${title}, ${bpm} beats per minute` +
    (status.source === 'music' ? ', following the music' : '') +
    (status.device === 'watch' ? ', on your watch' : '');
  return { title, detail, spoken };
}

/**
 * The small "Metronome on · 170" pill on the run screens. It shows that a
 * beat is playing (and which one); tapping it opens the timing sheet with
 * "Tap to the beat" and the Timing nudge.
 */
export default function MetronomeIndicator({ status }: { status: MetronomeStatus }) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const reduceMotion = useReduceMotion();
  const pulse = useRef(new Animated.Value(1)).current;
  const periodMs = status ? 60_000 / status.bpm : null;

  // A dot that blinks at the beat's tempo. It shows the tempo, not the exact
  // moment of each beat, and stands still with Reduce Motion on.
  useEffect(() => {
    if (!periodMs || reduceMotion) {
      pulse.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.25, duration: periodMs * 0.6, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: periodMs * 0.4, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [periodMs, reduceMotion, pulse]);

  if (!status) return null;
  const { title, detail, spoken } = describe(status);

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityHint="Opens beat timing"
        onPress={() => setSheetOpen(true)}
        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.7 }]}
      >
        <Animated.View style={[styles.dot, { opacity: pulse }]} />
        <Text style={styles.pillTitle}>{title}</Text>
        <Text style={styles.pillDetail}>{detail}</Text>
      </Pressable>
      <BeatTimingSheet visible={sheetOpen} status={status} onClose={() => setSheetOpen(false)} />
    </>
  );
}

function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduce).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => sub.remove();
  }, []);
  return reduce;
}

/** "+20 ms (later)" / "−15 ms (earlier)" / "0 ms". */
export function nudgeLabel(ms: number) {
  if (ms === 0) return '0 ms';
  return ms > 0 ? `+${ms} ms (later)` : `−${Math.abs(ms)} ms (earlier)`;
}

/**
 * The Timing nudge slider: moves every beat a little earlier or later,
 * −150 to +150 ms. Used in Settings and in the timing sheet.
 */
export function TimingNudgeControl() {
  const { pulse, updatePulse } = usePulseSettings();
  // The slider follows the finger; the setting is saved when it lets go.
  const [dragging, setDragging] = useState<number | null>(null);
  // The native slider needs plain colour strings, not dynamic colours.
  const theme = useThemePalette();
  const value = dragging ?? pulse.timingNudgeMs;

  return (
    <View>
      <View style={styles.nudgeHeader}>
        <Text style={styles.label}>Timing nudge</Text>
        <Text style={styles.nudgeValue}>{nudgeLabel(value)}</Text>
      </View>
      <Slider
        minimumValue={-NUDGE_LIMIT_MS}
        maximumValue={NUDGE_LIMIT_MS}
        step={5}
        value={pulse.timingNudgeMs}
        onValueChange={(v) => setDragging(Math.round(v))}
        onSlidingComplete={(v) => {
          setDragging(null);
          void updatePulse({ timingNudgeMs: Math.round(v) });
        }}
        minimumTrackTintColor={fixed.pulseGreen}
        maximumTrackTintColor={theme.border}
        accessibilityLabel="Timing nudge"
        accessibilityValue={{ text: nudgeLabel(value) }}
        accessibilityHint="Moves every beat earlier or later"
        style={styles.slider}
      />
      <View style={styles.nudgeEnds}>
        <Text style={styles.hint}>Earlier</Text>
        {pulse.timingNudgeMs !== 0 && (
          <Pressable accessibilityRole="button" onPress={() => void updatePulse({ timingNudgeMs: 0 })} hitSlop={10}>
            <Text style={styles.reset}>Reset</Text>
          </Pressable>
        )}
        <Text style={styles.hint}>Later</Text>
      </View>
      <Text style={styles.hint}>
        If the beat feels a little ahead of or behind the music or your steps, slide this until it feels right.
      </Text>
    </View>
  );
}

type TapResult = { kind: 'idle' } | { kind: 'more'; taps: number } | { kind: 'synced'; spreadMs: number } | { kind: 'messy' } | { kind: 'noBeat' };

function BeatTimingSheet({
  visible,
  status,
  onClose,
}: {
  visible: boolean;
  status: NonNullable<MetronomeStatus>;
  onClose: () => void;
}) {
  const taps = useRef<number[]>([]);
  const [result, setResult] = useState<TapResult>({ kind: 'idle' });
  const { accessibility } = useTextSize();

  useEffect(() => {
    if (!visible) {
      taps.current = [];
      setResult({ kind: 'idle' });
    }
  }, [visible]);

  const onTap = (event: GestureResponderEvent) => {
    // Touch timestamps are on the same clock as the beat clock. If that ever
    // isn't true (a different React Native), fall back to "now".
    const now = PulseFeedback.hostTimeMs();
    const stamp = event.nativeEvent.timestamp;
    const t = Math.abs(stamp - now) < 2000 ? stamp : now;
    const last = taps.current[taps.current.length - 1];
    if (last != null && t - last > TAP_RESET_MS) taps.current = [];
    taps.current = [...taps.current, t].slice(-TAP_WINDOW);

    if (taps.current.length < 4) {
      setResult({ kind: 'more', taps: taps.current.length });
      return;
    }
    PulseFeedback.alignBeatClock(taps.current, TAP_SPREAD_LIMIT_MS)
      .then((fit) => {
        // null with enough taps = no beat is running right now (guide beats between bursts).
        if (!fit) return setResult({ kind: 'noBeat' });
        if (fit.spreadMs > TAP_SPREAD_LIMIT_MS) return setResult({ kind: 'messy' });
        setResult({ kind: 'synced', spreadMs: fit.spreadMs });
        AccessibilityInfo.announceForAccessibility('Beat synced to your taps');
      })
      .catch(() => {});
  };

  const message =
    result.kind === 'idle'
      ? 'Tap in time with the music or your steps.'
      : result.kind === 'more'
        ? `Keep going: ${Math.max(1, 4 - result.taps)} more…`
        : result.kind === 'noBeat'
          ? 'No beat is playing right now. Try again while the metronome is going.'
        : result.kind === 'messy'
          ? 'Those taps were uneven. Keep tapping steadily.'
          : `Synced to your taps (within ${Math.max(1, Math.round(result.spreadMs))} ms). Keep tapping to fine-tune.`;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.sheet} edges={['top', 'bottom']} onAccessibilityEscape={onClose}>
        <ScrollView contentContainerStyle={styles.sheetContent}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              Beat timing
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} hitSlop={12}>
              <Text style={styles.done}>Done</Text>
            </Pressable>
          </View>
          <Text style={styles.body}>
            {describe(status).title}: {Math.round(status.bpm)} beats per minute
            {status.source === 'music' ? ', following the song’s tempo.' : ', at your target cadence.'}
          </Text>

          {status.adjustable ? (
            <>
              <Text style={[styles.label, styles.section]}>Tap to the beat</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tap to the beat"
                accessibilityHint="Tap at least four times in time with the music or your steps. The vibration moves to match."
                onPressIn={onTap}
                style={({ pressed }) => [styles.tapPad, accessibility && styles.tapPadTall, pressed && styles.tapPadPressed]}
              >
                <Text style={styles.tapPadText}>Tap</Text>
              </Pressable>
              <Text style={styles.status} accessibilityLiveRegion="polite">
                {message}
              </Text>
              <Text style={styles.hint}>
                The beat keeps its tempo and shifts so it lands on your taps
                {status.device === 'watch' ? ' (your Apple Watch follows within a few seconds)' : ''}. Adagio can’t hear where a song’s
                beats are, so do this again after a new song starts if it feels off.
              </Text>
            </>
          ) : (
            <Text style={[styles.hint, styles.section]}>
              The beat is playing on your Garmin, which keeps its own time at your target cadence. Tap to the beat and
              the Timing nudge work when the beat plays on this iPhone or an Apple Watch.
            </Text>
          )}

          <View style={styles.section}>
            <TimingNudgeControl />
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 22,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: 12,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accentText },
  pillTitle: { fontSize: 14, fontWeight: '700', color: colors.text },
  pillDetail: { fontSize: 14, color: colors.textMuted, fontVariant: ['tabular-nums'] },

  sheet: { flex: 1, backgroundColor: colors.background },
  sheetContent: { padding: 20, paddingBottom: 40 },
  sheetHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  sheetTitle: { fontSize: 24, fontWeight: '800', color: colors.text },
  done: { fontSize: 17, fontWeight: '700', color: colors.accentText },
  body: { fontSize: 15, lineHeight: 21, color: colors.text, marginTop: 8 },
  section: { marginTop: 24 },
  label: { fontSize: 15, fontWeight: '600', color: colors.text },
  hint: { fontSize: 12, lineHeight: 17, color: colors.textMuted, marginTop: 4 },
  status: { fontSize: 15, fontWeight: '600', color: colors.text, marginTop: 10 },
  tapPad: {
    marginTop: 10,
    minHeight: 140,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: fixed.pulseGreen,
  },
  tapPadTall: { minHeight: 200 },
  tapPadPressed: { backgroundColor: colors.primary },
  tapPadText: { fontSize: 28, fontWeight: '800', color: fixed.ink },

  nudgeHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  nudgeValue: { fontSize: 15, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  slider: { height: 44, marginTop: 4 },
  nudgeEnds: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  reset: { fontSize: 13, fontWeight: '700', color: colors.accentText },
});
