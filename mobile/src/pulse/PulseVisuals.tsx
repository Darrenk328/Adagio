import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
  type ColorValue,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed } from '../theme/colors';
import { TITLE_MAX_SCALE } from '../theme/useTextSize';
import * as PulseFeedback from '../../modules/pulse-feedback';
import type { CadenceZone } from '../cadence/cadenceCoach';
import type { CueBanner } from '../workout/useWorkoutEngine';

// Pulse Mode's visual side. Rules (docs/pulse-mode.md, WCAG 2.3.1):
// - The screen changes colour once when the runner's zone changes. It
//   never flashes, and never pulses to the beat; the metronome is a small
//   dot only, and it's hidden with Reduce Motion or Dim Flashing Lights.
// - Colour is never the only signal: every state has an arrow/icon and a word.
// - No saturated red: blue = speed up, orange = slow down, lime = on target.
//   Text contrast on each is ≥ 6:1.

type ZoneStyle = { bg: ColorValue; fg: ColorValue; icon: keyof typeof Ionicons.glyphMap; word: string };

export const ZONE_STYLE: Record<CadenceZone, ZoneStyle> = {
  // Pulse colours are fixed (same in light and dark mode, and on the watches).
  onTarget: { bg: fixed.pulseGreen, fg: fixed.ink, icon: 'checkmark-circle', word: 'On target' },
  tooSlow: { bg: fixed.pulseBlue, fg: fixed.white, icon: 'arrow-up-circle', word: 'Speed up' },
  tooFast: { bg: fixed.pulseOrange, fg: fixed.ink, icon: 'arrow-down-circle', word: 'Slow down' },
  none: { bg: colors.surfaceMuted, fg: colors.textMuted, icon: 'pulse', word: 'Waiting for cadence' },
};

/** Whether moving/blinking decoration should be shown (Reduce Motion, Dim Flashing Lights). */
export function useMotionAllowed(): boolean {
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    let mounted = true;
    const update = (reduceMotion: boolean) => {
      let dim = false;
      try {
        dim = PulseFeedback.isDimFlashingLightsEnabled();
      } catch {
        // Module unavailable (e.g. an older build): assume not dimmed.
      }
      if (mounted) setAllowed(!reduceMotion && !dim);
    };
    AccessibilityInfo.isReduceMotionEnabled().then(update).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', update);
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return allowed;
}

/**
 * The colour state. 'large' fills most of RunScreen; 'compact' is a card
 * at the top of NowPlaying.
 */
export function PulseZonePanel({
  zone,
  value,
  target,
  unit,
  size,
  style,
  beatIntervalMs,
}: {
  zone: CadenceZone;
  /** The live number the colour follows: cadence ("160") or pace ("8:06"). null = no reading yet. */
  value: string | null;
  /** Its target, same format. */
  target: string | null;
  /** "spm", or "/mi" / "/km" for pace. */
  unit: string;
  size: 'large' | 'compact';
  style?: StyleProp<ViewStyle>;
  /** Shows the small beat dot (continuous metronome). */
  beatIntervalMs?: number | null;
}) {
  const z = ZONE_STYLE[zone];
  const large = size === 'large';
  const numbers =
    value != null
      ? `${value}${target != null ? ` / ${target}` : ''} ${unit}`
      : target != null
        ? `Target ${target} ${unit}`
        : '';
  return (
    <View
      style={[styles.panel, large ? styles.panelLarge : styles.panelCompact, { backgroundColor: z.bg }, style]}
      accessible
      accessibilityRole="summary"
      accessibilityLabel={`${z.word}. ${value != null ? `${value} ${unit}` : ''}${target != null ? `, target ${target}` : ''}`}
    >
      {large ? (
        <>
          <Ionicons name={z.icon} size={112} color={z.fg} />
          <Text style={[styles.wordLarge, { color: z.fg }]} maxFontSizeMultiplier={1.6}>
            {z.word.toUpperCase()}
          </Text>
          {value != null && (
            <Text style={[styles.cadenceLarge, { color: z.fg }]} maxFontSizeMultiplier={1.3}>
              {value}
            </Text>
          )}
          <Text style={[styles.numbersLarge, { color: z.fg }]} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
            {value != null ? `${unit}${target != null ? `  ·  target ${target}` : ''}` : numbers}
          </Text>
        </>
      ) : (
        <View style={styles.compactRow}>
          <Ionicons name={z.icon} size={44} color={z.fg} />
          <View style={styles.compactText}>
            <Text style={[styles.wordCompact, { color: z.fg }]} maxFontSizeMultiplier={1.6}>
              {z.word.toUpperCase()}
            </Text>
            {!!numbers && <Text style={[styles.numbersCompact, { color: z.fg }]} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{numbers}</Text>}
          </View>
        </View>
      )}
      {beatIntervalMs ? <BeatDot intervalMs={beatIntervalMs} color={z.fg} /> : null}
    </View>
  );
}

/** Panel numbers for a workout: pace for "By pace" runs, cadence otherwise. */
export function zonePanelNumbers({
  coachMode,
  livePaceSeconds,
  targetPaceSeconds,
  paceUnit,
  currentCadence,
  targetCadence,
  cadenceUnit,
}: {
  coachMode: 'pace' | 'cadence';
  livePaceSeconds: number | null;
  targetPaceSeconds: number | undefined;
  paceUnit: string;
  currentCadence: number | null;
  targetCadence: number | undefined;
  cadenceUnit: string;
}): { value: string | null; target: string | null; unit: string } {
  const pace = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  if (coachMode === 'pace') {
    return {
      value: livePaceSeconds != null ? pace(livePaceSeconds) : null,
      target: targetPaceSeconds != null ? pace(targetPaceSeconds) : null,
      unit: `/${paceUnit}`,
    };
  }
  return {
    value: currentCadence != null ? String(currentCadence) : null,
    target: targetCadence != null ? String(targetCadence) : null,
    unit: cadenceUnit.toLowerCase(),
  };
}

/**
 * A small dot that pulses on each metronome beat — never the whole screen.
 * Hidden entirely with Reduce Motion or Dim Flashing Lights.
 */
export function BeatDot({ intervalMs, color }: { intervalMs: number; color: ColorValue }) {
  const motionAllowed = useMotionAllowed();
  const opacity = useRef(new Animated.Value(0.25)).current;
  useEffect(() => {
    if (!motionAllowed || intervalMs < 200) return;
    const timer = setInterval(() => {
      opacity.setValue(1);
      Animated.timing(opacity, { toValue: 0.25, duration: Math.min(250, intervalMs * 0.6), useNativeDriver: true }).start();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, motionAllowed, opacity]);
  if (!motionAllowed) return null;
  return (
    <Animated.View
      style={[styles.beatDot, { backgroundColor: color, opacity }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}

const BANNER_STYLE: Record<CueBanner['cue'], { bg: ColorValue; fg: ColorValue; icon: keyof typeof Ionicons.glyphMap }> = {
  faster: { bg: ZONE_STYLE.tooSlow.bg, fg: ZONE_STYLE.tooSlow.fg, icon: 'arrow-up' },
  slower: { bg: ZONE_STYLE.tooFast.bg, fg: ZONE_STYLE.tooFast.fg, icon: 'arrow-down' },
  onTarget: { bg: ZONE_STYLE.onTarget.bg, fg: ZONE_STYLE.onTarget.fg, icon: 'checkmark' },
  // Inverted ink banner: dark on light mode, light on dark mode.
  segment: { bg: colors.text, fg: colors.background, icon: 'timer-outline' },
};

/**
 * The latest coaching cue as large text, for a few seconds — the on-screen
 * version of every spoken or vibrated cue. Also read out by VoiceOver.
 */
export function CueBannerView({ banner }: { banner: CueBanner | null }) {
  const lastId = useRef<number | null>(null);
  useEffect(() => {
    if (!banner || banner.id === lastId.current) return;
    lastId.current = banner.id;
    AccessibilityInfo.announceForAccessibility(`${banner.title}. ${banner.body}`);
  }, [banner]);
  if (!banner) return null;
  const b = BANNER_STYLE[banner.cue];
  return (
    <View style={[styles.banner, { backgroundColor: b.bg }]} accessibilityLiveRegion="polite">
      <Ionicons name={b.icon} size={30} color={b.fg} />
      <View style={styles.bannerText}>
        <Text style={[styles.bannerTitle, { color: b.fg }]} maxFontSizeMultiplier={1.6}>
          {banner.title}
        </Text>
        {!!banner.body && <Text style={[styles.bannerBody, { color: b.fg }]} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{banner.body}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  panelLarge: { flex: 1, minHeight: 300, paddingVertical: 24, paddingHorizontal: 16 },
  panelCompact: { paddingVertical: 14, paddingHorizontal: 16 },
  wordLarge: { fontSize: 40, fontWeight: '900', letterSpacing: 1, marginTop: 4, textAlign: 'center' },
  cadenceLarge: { fontSize: 72, fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 8 },
  numbersLarge: { fontSize: 17, fontWeight: '600', marginTop: 2, textAlign: 'center' },
  compactRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 12 },
  compactText: { flex: 1 },
  wordCompact: { fontSize: 24, fontWeight: '900', letterSpacing: 0.5 },
  numbersCompact: { fontSize: 15, fontWeight: '600', marginTop: 2 },
  beatDot: { position: 'absolute', top: 14, right: 14, width: 18, height: 18, borderRadius: 9 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  bannerText: { flex: 1 },
  bannerTitle: { fontSize: 22, fontWeight: '800' },
  bannerBody: { fontSize: 14, fontWeight: '600', marginTop: 1 },
});
