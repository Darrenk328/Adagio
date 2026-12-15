import React from 'react';
import { InputAccessoryView, Keyboard, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';
import { TITLE_MAX_SCALE } from '../theme/useTextSize';

/**
 * A "Done" bar above the iOS keyboard. The number pad has no return key, so
 * without it the keyboard couldn't be closed, and at large text sizes it
 * covered Start run and the tab bar.
 *
 * Render one per screen and point that screen's TextInputs at it with
 * `inputAccessoryViewID={nativeID}`. Use a different nativeID per screen.
 */
export default function KeyboardDoneBar({ nativeID }: { nativeID: string }) {
  if (Platform.OS !== 'ios') return null;
  return (
    <InputAccessoryView nativeID={nativeID}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Done"
          accessibilityHint="Closes the keyboard"
          onPress={Keyboard.dismiss}
          hitSlop={8}
          style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.text} maxFontSizeMultiplier={TITLE_MAX_SCALE}>
            Done
          </Text>
        </Pressable>
      </View>
    </InputAccessoryView>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    backgroundColor: colors.surfaceMuted,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  button: { paddingHorizontal: 12, paddingVertical: 8, minHeight: 44, justifyContent: 'center' },
  text: { fontSize: 17, fontWeight: '700', color: colors.text },
});
