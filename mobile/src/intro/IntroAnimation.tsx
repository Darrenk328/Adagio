import React from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { fixed } from '../theme/colors';

/**
 * Intro variant: PULSE RING.
 *
 * A ring the shape of the logo pulses out from behind it three times at
 * about 170 beats per minute (one pulse every 353 ms), like the cadence
 * beat the app is about. Drawn behind the logo by LaunchIntro, driven by
 * one `progress` value that runs from 0 to 1.
 *
 * (The other variants, "footsteps" and "waveform", live on the branches
 * alt/1.2/launch-screen/*. Each replaces only this file.)
 */
const BEAT_MS = 60_000 / 170;
const PULSES = 3;
export const INTRO_DURATION_MS = Math.round(BEAT_MS * PULSES); // 1,059 ms

export default function IntroAnimation({ progress, logoSize }: { progress: Animated.Value; logoSize: number }) {
  const radius = logoSize * 0.225; // the logo's corner radius
  return (
    <View style={styles.center} pointerEvents="none">
      {Array.from({ length: PULSES }, (_, i) => {
        const start = i / PULSES;
        const end = (i + 1) / PULSES;
        // Each ring grows and fades during its own third of the timeline.
        const scale = progress.interpolate({
          inputRange: [0, start, end, 1],
          outputRange: [1, 1, 1.9, 1.9],
        });
        const opacity = progress.interpolate({
          inputRange: [0, start, start + 0.001, end, 1],
          outputRange: [0, 0, 0.55, 0, 0],
        });
        return (
          <Animated.View
            key={i}
            style={[
              styles.ring,
              { width: logoSize, height: logoSize, borderRadius: radius, opacity, transform: [{ scale }] },
            ]}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', borderWidth: 6, borderColor: fixed.pulseGreen },
});
