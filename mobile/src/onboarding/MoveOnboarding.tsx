import React, { useState } from 'react';
import { AccessibilityInfo, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { card, radius, space, type } from '../theme/design';
import { ACTIVITIES, ACTIVITY_ORDER, type ActivityId } from '../activity/activity';
import { useActivityProfile } from '../activity/ActivityProfileContext';
import { useSettings, type CadenceSource } from '../settings/SettingsContext';
import { PITCH, RECOVERY_ACKNOWLEDGEMENT, WELLNESS_DISCLAIMER } from '../safety/copy';
import { BigButton, Checkbox, ChoiceList, NoteCard } from '../components/ui/move';
import { DEVICE_CHOICES, PAIRING_STEPS } from './pairing';

type IconName = keyof typeof Ionicons.glyphMap;
type Step = 'welcome' | 'activities' | 'view' | 'device' | 'wellness' | 'rhythm';
const STEPS: Step[] = ['welcome', 'activities', 'view', 'device', 'wellness', 'rhythm'];

// Development only (EXPO_PUBLIC_DEMO_ONBOARDING_STEP=activities): open on a given step, for screenshots.
const DEMO_STEP = __DEV__ ? (process.env.EXPO_PUBLIC_DEMO_ONBOARDING_STEP as Step | undefined) : undefined;

/**
 * The first-run introduction (2.0 Move Your Way), shown once:
 * what Adagio is, what you would like to do, how you would like it to
 * look, what counts your steps, the wellness note, and how your
 * comfortable rhythm is found. Every step can be skipped, and every choice
 * can be changed later in Settings. No permission is asked for here: each
 * is asked for at the moment it is needed.
 */
export default function MoveOnboarding({ onDone }: { onDone: () => void }) {
  const { profile, updateProfile } = useActivityProfile();
  const { cadenceSource, setCadenceSource } = useSettings();
  const [step, setStep] = useState<Step>(DEMO_STEP && STEPS.includes(DEMO_STEP) ? DEMO_STEP : 'welcome');
  const [interests, setInterests] = useState<ActivityId[]>(profile.interests.length ? profile.interests : ['walk']);
  const [simple, setSimple] = useState(profile.simpleView);
  const [source, setSource] = useState<CadenceSource>(cadenceSource);
  const [acknowledged, setAcknowledged] = useState(profile.recoveryAcknowledged);
  const index = STEPS.indexOf(step);
  // This screen is read before Simple view exists as a setting, so it uses the larger sizes as soon as Simple is picked.
  const big = simple;
  const title = { ...type.display, fontSize: big ? 34 : 28 };
  const body = { ...type.body, fontSize: big ? 21 : 18, lineHeight: big ? 30 : 26 };

  const finish = async () => {
    await updateProfile({
      onboardingDone: true,
      interests,
      simpleView: simple,
      disclaimerSeen: true,
      recoveryAcknowledged: acknowledged,
      lastActivity: interests.includes('walk') || interests.length === 0 ? 'walk' : interests[0],
    });
    if (source !== cadenceSource) await setCadenceSource(source);
    onDone();
  };
  // Skip: nothing chosen here is forced on the person. Everything stays at its default.
  const skip = async () => {
    await updateProfile({ onboardingDone: true });
    onDone();
  };
  const go = (to: Step) => {
    setStep(to);
    AccessibilityInfo.announceForAccessibility(`Step ${STEPS.indexOf(to) + 1} of ${STEPS.length}`);
  };
  const next = () => (index === STEPS.length - 1 ? void finish() : go(STEPS[index + 1]));
  const toggle = (id: ActivityId) => setInterests((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  return (
    <SafeAreaView style={styles.container} onAccessibilityEscape={() => void skip()}>
      <View style={styles.top}>
        {index > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => go(STEPS[index - 1])} hitSlop={12} style={styles.topButton}>
            <Ionicons name="chevron-back" size={26} color={colors.text} />
          </Pressable>
        ) : (
          <Image source={require('../../assets/brand/logo-mark.png')} style={styles.logo} accessibilityIgnoresInvertColors accessible={false} />
        )}
        <Text style={styles.progress} accessibilityLabel={`Step ${index + 1} of ${STEPS.length}`}>
          {index + 1} of {STEPS.length}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Skip the introduction" onPress={() => void skip()} hitSlop={12} style={styles.topButton}>
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        {step === 'welcome' && (
          <>
            <Text accessibilityRole="header" style={title}>
              Move your way
            </Text>
            <Text style={body}>{PITCH}</Text>
          </>
        )}

        {step === 'activities' && (
          <>
            <Text accessibilityRole="header" style={title}>
              What would you like to do?
            </Text>
            <Text style={body}>Pick as many as you like. You can change this at any time.</Text>
            {ACTIVITY_ORDER.map((id) => {
              const a = ACTIVITIES[id];
              const on = interests.includes(id);
              return (
                <Pressable
                  key={id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${a.name}. ${a.tagline}`}
                  onPress={() => toggle(id)}
                  style={({ pressed }) => [styles.pick, on && styles.pickOn, pressed && styles.pressed]}
                >
                  <View style={[styles.tick, on && styles.tickOn]}>{on && <Ionicons name="checkmark" size={22} color={colors.primaryText} />}</View>
                  <Ionicons name={a.iconOutline as IconName} size={28} color={colors.text} />
                  <View style={styles.flex}>
                    <Text style={[body, styles.bold]}>{a.name}</Text>
                    <Text style={type.caption}>{a.tagline}</Text>
                  </View>
                </Pressable>
              );
            })}
          </>
        )}

        {step === 'view' && (
          <>
            <Text accessibilityRole="header" style={title}>
              How should Adagio look?
            </Text>
            <ChoiceList
              label="Choose one"
              value={simple}
              onChange={setSimple}
              options={[
                { value: true, label: 'Simple', detail: 'Very large text and buttons. One main thing on each screen.', icon: 'sunny-outline' },
                { value: false, label: 'Standard', detail: 'More on each screen, and every setting.', icon: 'grid-outline' },
              ]}
            />
            <Text style={body}>You can switch at any time in Settings.</Text>
          </>
        )}

        {step === 'device' && (
          <>
            <Text accessibilityRole="header" style={title}>
              What will count your steps?
            </Text>
            <ChoiceList
              label="Choose one"
              value={source}
              onChange={setSource}
              options={DEVICE_CHOICES.map((d) => ({ value: d.source, label: d.label, detail: d.detail, icon: d.icon as IconName }))}
            />
            <View style={styles.steps} accessibilityRole="list">
              <Text accessibilityRole="header" style={[body, styles.bold]}>
                How to set it up
              </Text>
              {PAIRING_STEPS[source].map((line, i) => (
                <View key={line} style={styles.stepRow} accessible accessibilityLabel={`Step ${i + 1}. ${line}`}>
                  <View style={styles.stepNumber}>
                    <Text style={styles.stepNumberText} maxFontSizeMultiplier={1.4}>{i + 1}</Text>
                  </View>
                  <Text style={[body, styles.flex]}>{line}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {step === 'wellness' && (
          <>
            <Text accessibilityRole="header" style={title}>
              Before you start
            </Text>
            <NoteCard icon="heart-outline" text={WELLNESS_DISCLAIMER} />
            <Text style={body}>Go at your own pace. Stop and rest whenever you like: Adagio always keeps what you have done.</Text>
            {interests.includes('recovery') && (
              <>
                <Text accessibilityRole="header" style={[body, styles.bold]}>
                  For Recovery
                </Text>
                <Checkbox checked={acknowledged} onChange={setAcknowledged} label={RECOVERY_ACKNOWLEDGEMENT} />
                <Text style={type.caption}>You can tick this later, when you first open Recovery. Adagio does not ask about or store your health details.</Text>
              </>
            )}
          </>
        )}

        {step === 'rhythm' && (
          <>
            <Text accessibilityRole="header" style={title}>
              Your comfortable rhythm
            </Text>
            <Text style={body}>
              On your first walk or ride, tap “Measure my rhythm”. Move normally for 2 minutes and Adagio learns your own comfortable rhythm.
            </Text>
            <Text style={body}>That becomes your target. Adagio never pushes you above the limit you set.</Text>
            <NoteCard icon="musical-notes-outline" text="Next, choose your music: Apple Music, or any music app you already use." />
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <BigButton label={index === STEPS.length - 1 ? 'Finish' : index === 0 ? 'Get started' : 'Next'} icon={index === STEPS.length - 1 ? 'checkmark' : 'arrow-forward'} onPress={next} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1, minWidth: 0 },
  bold: { fontWeight: '700' },
  pressed: { opacity: 0.7 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingTop: space.sm },
  topButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  logo: { width: 40, height: 40, borderRadius: 10 },
  progress: { ...type.caption },
  skipText: { fontSize: 17, fontWeight: '600', color: colors.accentText },
  scroll: { flex: 1 },
  body: { padding: space.lg, gap: space.md, paddingBottom: space.xxl },
  pick: { ...card, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 72 },
  pickOn: { borderColor: colors.text, borderWidth: 2 },
  tick: { width: 34, height: 34, borderRadius: 8, borderWidth: 2, borderColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.primary },
  steps: { ...card, borderRadius: radius.lg, gap: space.md },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  stepNumber: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.accentSurface, borderWidth: 1, borderColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 17, fontWeight: '700', color: colors.text },
  footer: { padding: space.lg, paddingBottom: space.md },
});
