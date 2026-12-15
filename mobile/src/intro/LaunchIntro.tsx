import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Pressable, StyleSheet } from 'react-native';
import { colors } from '../theme/colors';
import IntroAnimation, { INTRO_DURATION_MS } from './IntroAnimation';

/** Logo size on the launch screen (must match SplashScreen.storyboard: 120pt, centred). */
export const LOGO_SIZE = 120;
const FADE_OUT_MS = 180;

/**
 * For screenshots only (development builds): EXPO_PUBLIC_INTRO_FREEZE=0.5
 * holds the intro halfway instead of playing it.
 */
const FREEZE = __DEV__ && process.env.EXPO_PUBLIC_INTRO_FREEZE ? Number(process.env.EXPO_PUBLIC_INTRO_FREEZE) : null;

/**
 * The short logo intro shown when the app opens.
 *
 * It starts from exactly what the launch screen shows (the logo, 120pt, in
 * the middle, on the light or dark background), so there is no jump, plays
 * the animation in IntroAnimation.tsx (about a second), then fades away.
 * - Tap anywhere to skip.
 * - With Reduce Motion on, nothing moves: the logo is simply shown until
 *   the app is ready.
 * - It never delays the app: it leaves as soon as the animation is done
 *   AND the app underneath has loaded (`ready`).
 */
export default function LaunchIntro({ ready }: { ready: boolean }) {
  const progress = useRef(new Animated.Value(FREEZE ?? 0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const [animationDone, setAnimationDone] = useState(false);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    if (FREEZE != null) return;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduceMotion) => {
        if (cancelled) return;
        if (reduceMotion) return setAnimationDone(true);
        Animated.timing(progress, {
          toValue: 1,
          duration: INTRO_DURATION_MS,
          easing: Easing.linear, // each animation shapes its own timing from 0..1
          useNativeDriver: true,
        }).start(() => setAnimationDone(true));
      });
    return () => {
      cancelled = true;
    };
  }, [progress]);

  useEffect(() => {
    if (!animationDone || !ready || FREEZE != null) return;
    Animated.timing(opacity, { toValue: 0, duration: FADE_OUT_MS, useNativeDriver: true }).start(() => setGone(true));
  }, [animationDone, ready, opacity]);

  if (gone) return null;

  return (
    <Animated.View style={[styles.overlay, { opacity }]} pointerEvents={animationDone && ready ? 'none' : 'auto'}>
      <Pressable
        style={styles.fill}
        onPress={() => {
          progress.stopAnimation();
          setAnimationDone(true);
        }}
        accessibilityRole="button"
        accessibilityLabel="Adagio"
        accessibilityHint="Skips the intro"
      >
        <IntroAnimation progress={progress} logoSize={LOGO_SIZE} />
        <Image source={require('../../assets/brand/logo-mark.png')} style={styles.logo} accessibilityIgnoresInvertColors />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.background, zIndex: 1000 },
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: LOGO_SIZE, height: LOGO_SIZE },
});
