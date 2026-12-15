import React, { useState } from 'react';
import { AccessibilityInfo, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, fixed } from '../theme/colors';
import { radius, space, type } from '../theme/design';
import { direction } from '../theme/direction';
import { PrimaryButton } from '../components/ui';

type Page = { icon: keyof typeof Ionicons.glyphMap; title: string; text: string };

const PAGES: Page[] = [
  {
    icon: 'footsteps-outline',
    title: 'Run to your rhythm',
    text: 'Adagio coaches your cadence, the number of steps you take each minute. A steadier, slightly quicker cadence is one of the simplest things to practise.',
  },
  {
    icon: 'musical-notes-outline',
    title: 'Your music, on the beat',
    text: 'Match songs from Apple Music to your cadence, play your own files at exactly your step rate, or keep using any music app and let Adagio coach alongside it.',
  },
  {
    icon: 'pulse-outline',
    title: 'Feel it, don’t watch it',
    text: 'Pulse Mode taps your wrist to say speed up or ease off, so you can keep your eyes on the road. Works with Apple Watch, Garmin and Bluetooth footpods.',
  },
];

/**
 * The first-run intro (2.0): three pages, shown once. Every page has Skip;
 * nothing is asked for here (permissions are requested later, at the
 * moment each is needed).
 */
export default function IntroScreen({ onDone }: { onDone: () => void }) {
  const [index, setIndex] = useState(0);
  const page = PAGES[index];
  const last = index === PAGES.length - 1;
  const colour = direction.hero === 'colour';

  const next = () => {
    if (last) return onDone();
    setIndex(index + 1);
    AccessibilityInfo.announceForAccessibility(`${PAGES[index + 1].title}. Page ${index + 2} of ${PAGES.length}`);
  };

  return (
    <SafeAreaView style={styles.container} onAccessibilityEscape={onDone}>
      <View style={styles.top}>
        <Image source={require('../../assets/brand/logo-mark.png')} style={styles.logo} accessibilityIgnoresInvertColors accessible={false} />
        <Pressable accessibilityRole="button" accessibilityLabel="Skip the introduction" onPress={onDone} hitSlop={12} style={styles.skip}>
          <Text style={styles.skipText}>Skip</Text>
        </Pressable>
      </View>

      {/* Scrolls when Larger Text makes the page taller than the screen; Skip and Next stay put. */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
        <View style={[styles.iconWrap, colour && styles.iconWrapColour]}>
          <Ionicons name={page.icon} size={44} color={colour ? fixed.ink : colors.accentText} />
        </View>
        <Text accessibilityRole="header" style={[type.display, styles.title]} maxFontSizeMultiplier={2}>
          {page.title}
        </Text>
        <Text style={[type.body, styles.text]}>{page.text}</Text>
      </ScrollView>

      <View style={styles.footer}>
        {/* Page dots are decoration: VoiceOver hears "Page 2 of 3" from the button. */}
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {PAGES.map((_, i) => (
            <View key={i} style={[styles.dot, i === index && styles.dotActive]} />
          ))}
        </View>
        <PrimaryButton
          label={last ? 'Get started' : 'Next'}
          hint={`Page ${index + 1} of ${PAGES.length}`}
          onPress={next}
          style={styles.button}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, padding: space.xl },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  logo: { width: 44, height: 44, borderRadius: 10 },
  skip: { minHeight: 44, justifyContent: 'center' },
  skipText: { fontSize: 16, fontWeight: '600', color: colors.textMuted },
  scroll: { flex: 1 },
  body: { flexGrow: 1, justifyContent: 'center', gap: space.md, paddingVertical: space.md },
  iconWrap: {
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accentSurface,
    marginBottom: space.md,
  },
  iconWrapColour: { backgroundColor: fixed.pulseGreen, borderRadius: radius.lg },
  title: {},
  text: { color: colors.textMuted, fontSize: 17, lineHeight: 25 },
  footer: { gap: space.lg },
  dots: { flexDirection: 'row', gap: 8, alignSelf: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.border },
  dotActive: { width: 22, backgroundColor: colors.accentText },
  button: { alignSelf: 'stretch' },
});
