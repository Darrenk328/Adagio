import React from 'react';
import { Platform, Switch, View, type SwitchProps } from 'react-native';

/**
 * iOS 26 draws a UISwitch 63pt wide, but React Native still lays it out at
 * the old 51pt, so the switch spilled 12pt past its row (over the card's
 * padding and, at large text sizes, into its label). Reserve the real width.
 */
const WIDE_SWITCH = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

export default function AppSwitch(props: SwitchProps) {
  if (!WIDE_SWITCH) return <Switch {...props} />;
  return (
    <View style={{ width: 63 }}>
      <Switch {...props} />
    </View>
  );
}
