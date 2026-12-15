import React, { useEffect, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';
import { space, type } from '../theme/design';
import { PRIVACY_URL } from '../config';
import { AccountFlow } from './screens/AccountFlow';
import ProfileScreen from './screens/ProfileScreen';

type Props = { visible: boolean; onClose: () => void };

/**
 * The account page, opened from Settings as a sheet: the profile (sign out,
 * delete account), or the sign-in screens for someone using Adagio without
 * an account.
 */
export default function AccountSheet({ visible, onClose }: Props) {
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => {
    if (!visible) setSigningIn(false);
  }, [visible]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={styles.container} accessibilityViewIsModal onAccessibilityEscape={onClose}>
        <View style={styles.bar}>
          <Pressable accessibilityRole="button" onPress={onClose} hitSlop={12} style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
        {signingIn ? (
          <AccountFlow
            initialStep="signIn"
            onClose={() => setSigningIn(false)}
            onSignedIn={() => setSigningIn(false)}
            onOpenPrivacyPolicy={() => void Linking.openURL(PRIVACY_URL)}
          />
        ) : (
          <ProfileScreen onSignIn={() => setSigningIn(true)} onDeleted={onClose} />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  bar: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: space.lg, paddingTop: space.md },
  done: { minHeight: 44, justifyContent: 'center' },
  doneText: { ...type.headline, color: colors.accentText },
});
