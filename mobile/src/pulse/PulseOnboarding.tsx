import React, { useEffect, useMemo, useState } from 'react';
import { Modal, View, Text, Pressable, StyleSheet, ScrollView, type ColorValue } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed } from '../theme/colors';
import { TITLE_MAX_SCALE, useTextSize } from '../theme/useTextSize';
import { useSettings } from '../settings/SettingsContext';
import { useLiveCadence } from '../cadence/LiveCadenceContext';
import * as PulseFeedback from '../../modules/pulse-feedback';
import { ZONE_STYLE } from './PulseVisuals';
import {
  DEVICE_LABEL,
  PATTERN_ORDER,
  deviceForSource,
  patternFor,
  type PatternKey,
  type PatternMark,
  type PulseDevice,
} from './patterns';

/**
 * Plays a pattern so the runner can feel it: on the watch when that watch
 * is connected with Adagio running, otherwise on this iPhone. Returns
 * where it played.
 */
export function usePulseTester() {
  const { cadenceSource } = useSettings();
  const { watchAppRunning, sendPulseCue } = useLiveCadence();
  return (key: PatternKey, device: PulseDevice): 'watch' | 'phone' => {
    const watchReachable = device !== 'iphone' && cadenceSource === device && watchAppRunning;
    if (watchReachable) {
      sendPulseCue(`test:${key}`).catch(() => {});
      return 'watch';
    }
    PulseFeedback.play(key).catch(() => {});
    return 'phone';
  };
}

/** A pattern drawn as a timeline: dots are taps, bars are buzzes, ramps rise or fall. */
export function PatternGlyph({ marks, color = colors.text }: { marks: PatternMark[]; color?: ColorValue }) {
  return (
    <View style={styles.glyph} accessibilityElementsHidden importantForAccessibility="no">
      {marks.map((m, i) => {
        switch (m) {
          case 'tap':
            return <View key={i} style={[styles.dot, { backgroundColor: color }]} />;
          case 'softTap':
            return <View key={i} style={[styles.dot, styles.softDot, { borderColor: color }]} />;
          case 'tick':
            return <View key={i} style={[styles.tick, { backgroundColor: color }]} />;
          case 'long':
            return <View key={i} style={[styles.bar, { backgroundColor: color }]} />;
          case 'chime':
            return (
              <View key={i} style={styles.ramp}>
                <View style={[styles.rampBar, { height: 10, backgroundColor: color }]} />
                <View style={[styles.rampBar, { height: 18, backgroundColor: color }]} />
              </View>
            );
          case 'rise':
          case 'fall': {
            const heights = m === 'rise' ? [6, 12, 18, 24] : [24, 18, 12, 6];
            return (
              <View key={i} style={styles.ramp}>
                {heights.map((h, j) => (
                  <View key={j} style={[styles.rampBar, { height: h, backgroundColor: color }]} />
                ))}
              </View>
            );
          }
        }
      })}
    </View>
  );
}

type Step = 'intro' | 'cues' | 'colours' | 'metronome' | 'practice';
const STEPS: Step[] = ['intro', 'cues', 'colours', 'metronome', 'practice'];

/**
 * The visual walkthrough that teaches Pulse Mode — shown the first time it's
 * turned on, and from Settings any time. No sound and no video: every
 * pattern is drawn, described in words, and can be felt with "Feel it".
 */
export default function PulseOnboarding({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { cadenceSource } = useSettings();
  const [device, setDevice] = useState<PulseDevice>(deviceForSource(cadenceSource));
  const [stepIndex, setStepIndex] = useState(0);
  const [lastPlayed, setLastPlayed] = useState<{ key: PatternKey; where: 'watch' | 'phone' } | null>(null);
  const test = usePulseTester();
  const step = STEPS[stepIndex];

  // Each time it opens, start on the runner's current watch.
  useEffect(() => {
    if (visible) setDevice(deviceForSource(cadenceSource));
  }, [visible, cadenceSource]);

  const feel = (key: PatternKey) => setLastPlayed({ key, where: test(key, device) });

  const close = () => {
    setStepIndex(0);
    setLastPlayed(null);
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      {/* Two-finger Z (VoiceOver's "escape") closes the walkthrough. */}
      <SafeAreaView style={styles.container} edges={['top', 'bottom']} onAccessibilityEscape={close}>
        <View style={styles.header}>
          <Text style={styles.progress} accessibilityLabel={`Step ${stepIndex + 1} of ${STEPS.length}`}>
            {stepIndex + 1} / {STEPS.length}
          </Text>
          <Pressable accessibilityRole="button" onPress={close} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={26} color={colors.text} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          {step === 'intro' && (
            <>
              <Ionicons name="pulse" size={64} color={colors.text} style={styles.heroIcon} />
              <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Pulse Mode</Text>
              <Text style={styles.body}>
                Feel your cadence instead of hearing it. Your watch vibrates when you should speed up or slow down,
                and the screen changes colour. No sound needed, with or without music.
              </Text>
              <Text style={styles.label}>Show the patterns for</Text>
              <DevicePicker device={device} onChange={setDevice} />
              <Text style={styles.hint}>
                {device === 'iphone'
                  ? 'Without a watch, your iPhone vibrates while its screen is on. When it’s locked, cues arrive as notifications instead.'
                  : `Cues vibrate on your ${DEVICE_LABEL[device]} during a workout. Your iPhone stays quiet.`}
              </Text>
            </>
          )}

          {step === 'cues' && (
            <>
              <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>The cues</Text>
              <Text style={styles.body}>Tap “Feel it” to try each one.</Text>
              {(['faster', 'slower', 'onTarget', 'segment'] as PatternKey[]).map((key) => (
                <PatternRow key={key} device={device} patternKey={key} onFeel={() => feel(key)} />
              ))}
              <WhereItPlayed lastPlayed={lastPlayed} device={device} />
              <Text style={styles.hint}>
                Cues come at most every 25 seconds, after a few readings in a row off target, so a single uneven
                step won’t set one off.
              </Text>
            </>
          )}

          {step === 'colours' && (
            <>
              <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>The screen</Text>
              <Text style={styles.body}>
                The phone and watch screens change colour when your cadence moves out of range, and each colour
                always comes with an arrow and a word.
              </Text>
              {(['tooSlow', 'tooFast', 'onTarget'] as const).map((zone) => {
                const z = ZONE_STYLE[zone];
                return (
                  <View key={zone} style={[styles.swatch, { backgroundColor: z.bg }]}>
                    <Ionicons name={z.icon} size={40} color={z.fg} />
                    <Text style={[styles.swatchWord, { color: z.fg }]} maxFontSizeMultiplier={TITLE_MAX_SCALE}>{z.word.toUpperCase()}</Text>
                  </View>
                );
              })}
              <Text style={styles.hint}>
                The screen never flashes. Every cue also appears as large text at the top of the workout screen.
              </Text>
            </>
          )}

          {step === 'metronome' && (
            <>
              <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Metronome (optional)</Text>
              <Text style={styles.body}>
                A steady beat at your target cadence, on every other step (one foot) unless you choose every step.
              </Text>
              <PatternRow device={device} patternKey="beat" onFeel={() => feel('beat')} />
              <View style={styles.optionCard}>
                {/* "Recommended" is in the body: as part of the title, "(recommended)"
                    was one word too wide for the screen at the largest text sizes. */}
                <Text style={styles.optionTitle}>Guide beats</Text>
                <Text style={styles.optionBody}>Recommended. 8 beats right after each speed up or slow down cue, to lock back in.</Text>
              </View>
              <View style={styles.optionCard}>
                <Text style={styles.optionTitle}>Continuous</Text>
                <Text style={styles.optionBody}>
                  A beat the whole run. Uses more battery
                  {device === 'appleWatch' ? ', and Apple Watch pauses heart-rate readings while it vibrates' : ''}.
                </Text>
              </View>
              <Text style={styles.hint}>The metronome is off unless you turn it on in Settings.</Text>
            </>
          )}

          {step === 'practice' && <Practice device={device} onFeel={feel} />}
        </ScrollView>

        <View style={styles.footer}>
          {stepIndex > 0 ? (
            <Pressable accessibilityRole="button" style={[styles.navButton, styles.navSecondary]} onPress={() => setStepIndex((i) => i - 1)}>
              <Text style={[styles.navText, styles.navTextSecondary]}>Back</Text>
            </Pressable>
          ) : (
            <View style={styles.navSpacer} />
          )}
          <Pressable accessibilityRole="button"
            style={[styles.navButton, styles.navPrimary]}
            onPress={() => (stepIndex < STEPS.length - 1 ? setStepIndex((i) => i + 1) : close())}
          >
            <Text style={styles.navText}>{stepIndex < STEPS.length - 1 ? 'Next' : 'Done'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export function DevicePicker({ device, onChange }: { device: PulseDevice; onChange: (d: PulseDevice) => void }) {
  const { accessibility } = useTextSize();
  return (
    <View style={[styles.picker, accessibility && styles.stacked]} accessibilityRole="radiogroup">
      {(['appleWatch', 'garmin', 'iphone'] as PulseDevice[]).map((d) => (
        <Pressable
          key={d}
          style={[styles.pickerOption, accessibility && styles.pickerOptionStacked, device === d && styles.pickerOptionActive]}
          onPress={() => onChange(d)}
          accessibilityRole="radio"
          accessibilityState={{ checked: device === d }}
        >
          <Text style={[styles.pickerText, device === d && styles.pickerTextActive]}>{DEVICE_LABEL[d]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function PatternRow({
  device,
  patternKey,
  onFeel,
}: {
  device: PulseDevice;
  patternKey: PatternKey;
  onFeel: () => void;
}) {
  const p = patternFor(device, patternKey);
  // Large text: the pattern drawing, the words and the button each get the
  // full width (side by side they left a few letters per line).
  const { accessibility } = useTextSize();
  return (
    <View style={[styles.patternRow, accessibility && styles.patternRowStacked]} accessible={false}>
      <View style={[styles.patternGlyphBox, accessibility && styles.patternGlyphBoxStacked]}>
        <PatternGlyph marks={p.marks} />
      </View>
      <View style={[styles.patternText, accessibility && styles.patternTextStacked]}>
        <Text style={styles.patternMeaning}>{p.meaning}</Text>
        <Text style={styles.patternFeel}>{p.feel}</Text>
      </View>
      <Pressable accessibilityRole="button"
        style={[styles.feelButton, accessibility && styles.feelButtonStacked]}
        onPress={onFeel}
        accessibilityLabel={`Feel it: ${p.meaning}, ${p.feel}`}
      >
        <Text style={styles.feelText}>Feel it</Text>
      </Pressable>
    </View>
  );
}

function WhereItPlayed({
  lastPlayed,
  device,
}: {
  lastPlayed: { key: PatternKey; where: 'watch' | 'phone' } | null;
  device: PulseDevice;
}) {
  if (!lastPlayed) return null;
  if (lastPlayed.where === 'watch') {
    return <Text style={styles.played}>Played on your {DEVICE_LABEL[device]}.</Text>;
  }
  return (
    <Text style={styles.played}>
      Played on this iPhone.
      {device === 'appleWatch'
        ? ' To feel the Apple Watch version, open Adagio on the Watch and tap “Try cues”, or tap Feel it during a workout.'
        : device === 'garmin'
          ? ' To feel the Garmin version, open Adagio on the watch and pick Garmin as your cadence source, then tap Feel it again.'
          : ''}
    </Text>
  );
}

const QUIZ: PatternKey[] = ['faster', 'slower', 'onTarget', 'segment'];

/** "Which one was that?": feel a random cue, pick its meaning. Optional. */
function Practice({ device, onFeel }: { device: PulseDevice; onFeel: (key: PatternKey) => void }) {
  const [answer, setAnswer] = useState<PatternKey | null>(null);
  const [picked, setPicked] = useState<PatternKey | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0 });
  const options = useMemo(() => QUIZ.map((k) => ({ key: k, meaning: patternFor(device, k).meaning })), [device]);

  const next = () => {
    const key = QUIZ[Math.floor(Math.random() * QUIZ.length)];
    setAnswer(key);
    setPicked(null);
    onFeel(key);
  };

  const pick = (key: PatternKey) => {
    if (!answer || picked) return;
    setPicked(key);
    setScore((s) => ({ right: s.right + (key === answer ? 1 : 0), total: s.total + 1 }));
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.title} maxFontSizeMultiplier={TITLE_MAX_SCALE}>Practice</Text>
      <Text style={styles.body}>Feel a random cue, then pick what it meant. You can skip this.</Text>
      <Pressable accessibilityRole="button" style={[styles.navButton, styles.navPrimary, styles.practiceButton]} onPress={next}>
        <Text style={styles.navText}>{answer ? 'Feel another' : 'Feel a cue'}</Text>
      </Pressable>
      {answer && (
        <View style={styles.quizOptions}>
          {options.map((o) => {
            const isAnswer = picked && o.key === answer;
            const isWrongPick = picked === o.key && o.key !== answer;
            return (
              <Pressable accessibilityRole="button"
                key={o.key}
                style={[styles.quizOption, isAnswer && styles.quizRight, isWrongPick && styles.quizWrong]}
                onPress={() => pick(o.key)}
                accessibilityState={{ selected: picked === o.key }}
              >
                <Text style={[styles.quizText, (isAnswer || isWrongPick) && styles.quizTextOnFill]}>{o.meaning}</Text>
                {isAnswer && <Ionicons name="checkmark-circle" size={22} color="#1A1A1A" />}
                {isWrongPick && <Ionicons name="close-circle" size={22} color="#1A1A1A" />}
              </Pressable>
            );
          })}
        </View>
      )}
      {picked && (
        <Text style={styles.quizResult} accessibilityLiveRegion="polite">
          {picked === answer ? 'Right!' : `That was “${patternFor(device, answer!).meaning}”.`}  {score.right} of{' '}
          {score.total} so far.
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  progress: { fontSize: 14, fontWeight: '700', color: colors.textMuted },
  content: { paddingHorizontal: 20, paddingBottom: 24 },
  heroIcon: { alignSelf: 'center', marginTop: 8 },
  title: { fontSize: 30, fontWeight: '800', color: colors.text, marginTop: 8 },
  body: { fontSize: 17, lineHeight: 25, color: colors.text, marginTop: 8 },
  label: { fontSize: 14, fontWeight: '700', color: colors.textMuted, marginTop: 24, marginBottom: 8 },
  hint: { fontSize: 14, lineHeight: 20, color: colors.textMuted, marginTop: 16 },
  picker: { flexDirection: 'row', backgroundColor: colors.border, borderRadius: 10, padding: 4 },
  pickerOption: { flex: 1, paddingVertical: 10, paddingHorizontal: 6, borderRadius: 8, alignItems: 'center' },
  // Stacked (Larger Text): size to the text; flex: 1 in a column collapsed to 0 height.
  pickerOptionStacked: { flex: 0 },
  stacked: { flexDirection: 'column' },
  pickerOptionActive: { backgroundColor: colors.selectedFill },
  pickerText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
  pickerTextActive: { color: colors.text },
  patternRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
  },
  patternRowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  patternGlyphBox: { width: 76, alignItems: 'center' },
  patternGlyphBoxStacked: { width: undefined, alignItems: 'flex-start', paddingVertical: 4 },
  patternText: { flex: 1 },
  patternTextStacked: { flex: 0 },
  patternMeaning: { fontSize: 18, fontWeight: '800', color: colors.text },
  patternFeel: { fontSize: 14, color: colors.textMuted, marginTop: 2 },
  feelButton: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, alignItems: 'center' },
  feelButtonStacked: { alignSelf: 'stretch' },
  feelText: { fontSize: 15, fontWeight: '700', color: colors.primaryText },
  played: { fontSize: 14, lineHeight: 20, color: colors.text, marginTop: 12, fontWeight: '600' },
  glyph: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, minHeight: 26 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  softDot: { borderWidth: 3, backgroundColor: 'transparent' },
  tick: { width: 4, height: 14, borderRadius: 2 },
  bar: { width: 54, height: 14, borderRadius: 7 },
  ramp: { flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  rampBar: { width: 7, borderRadius: 2 },
  swatch: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 14, padding: 16, marginTop: 12 },
  // flexShrink: wraps between words inside the swatch instead of running past it.
  swatchWord: { fontSize: 24, fontWeight: '900', letterSpacing: 0.5, flexShrink: 1 },
  optionCard: { backgroundColor: colors.surfaceMuted, borderRadius: 12, padding: 14, marginTop: 12 },
  optionTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  optionBody: { fontSize: 14, lineHeight: 20, color: colors.text, marginTop: 4 },
  practiceButton: { marginTop: 20, flex: 0 },
  quizOptions: { marginTop: 16, gap: 10 },
  quizOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 14,
  },
  quizRight: { backgroundColor: colors.secondary, borderColor: colors.secondary },
  quizWrong: { backgroundColor: ZONE_STYLE.tooFast.bg, borderColor: ZONE_STYLE.tooFast.bg },
  quizText: { fontSize: 17, fontWeight: '700', color: colors.text },
  // On the lime/orange answer fills the text stays ink in both modes.
  quizTextOnFill: { color: fixed.ink },
  quizResult: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 14 },
  footer: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  navButton: { flex: 1, borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  navPrimary: { backgroundColor: colors.secondary },
  navSecondary: { backgroundColor: colors.border },
  navSpacer: { flex: 1 },
  navText: { fontSize: 16, fontWeight: '700', color: colors.primaryText },
  navTextSecondary: { color: colors.text },
});
