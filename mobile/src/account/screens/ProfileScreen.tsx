/**
 * The account page (for Settings): who is signed in, change the display
 * name, sign out, and delete the account.
 *
 * Deleting is two steps on purpose. Step 1 lists exactly what is deleted and
 * what stays. Step 2 is a second, clearly named button. Data on this iPhone
 * stays unless the person also switches on "Erase from this iPhone".
 *
 * Props:
 *   onEraseLocalData   (optional) async function that wipes the run history
 *                      and settings stored on this phone. Called only when
 *                      the person switched "Erase from this iPhone" on, and
 *                      only after the account was deleted. When not given,
 *                      the switch is hidden and local data always stays.
 *   onSignIn           (optional) open the Welcome / sign-in flow; shown as a
 *                      button when nobody is signed in (guest mode)
 *   onSignedOut        (optional) called after signing out
 *   onDeleted          (optional) called after the account is deleted
 */
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import AppSwitch from '../../components/AppSwitch';
import { colors } from '../../theme/colors';
import { space, type } from '../../theme/design';
import { useTextSize } from '../../theme/useTextSize';
import { useAccount } from '../AccountContext';
import type { AccountProviderId } from '../types';
import { DISPLAY_NAME_MAX_LENGTH, cleanDisplayName, displayNameProblem, isSilentError } from '../validation';
import {
  AccountButton,
  AccountField,
  AccountScreenShell,
  BodyText,
  Card,
  ErrorNotice,
  InfoNotice,
  LoadingView,
  MockBackendNotice,
  NotConfiguredNotice,
  ScreenTitle,
  SectionLabel,
} from './parts';
import { GUEST_TRADE_OFF } from './WelcomeScreen';

export type ProfileScreenProps = {
  onEraseLocalData?: () => Promise<void> | void;
  onSignIn?: () => void;
  onSignedOut?: () => void;
  onDeleted?: () => void;
};

const PROVIDER_NAMES: Record<AccountProviderId, string> = { email: 'Email and password', apple: 'Apple', google: 'Google' };

/** What deleting removes. Exported so the privacy policy / notes can quote it. */
export const DELETED_ITEMS = [
  'Your Adagio account and sign-in (email, password, Apple or Google link)',
  'Your display name',
  'Everything backed up or synced to your account',
];

export default function ProfileScreen({ onEraseLocalData, onSignIn, onSignedOut, onDeleted }: ProfileScreenProps) {
  const account = useAccount();
  const { accessibility } = useTextSize();
  const user = account.user;
  const [name, setName] = useState(user?.displayName ?? '');
  const [saved, setSaved] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [alsoErase, setAlsoErase] = useState(false);
  const [eraseFailed, setEraseFailed] = useState(false);

  useEffect(() => {
    account.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    setName(user?.displayName ?? '');
  }, [user?.displayName]);

  if (account.status === 'loading') return <LoadingView label="Loading your account" />;

  if (!user) {
    return (
      <AccountScreenShell testID="account-profile">
        <ScreenTitle>Account</ScreenTitle>
        {!account.backendConfigured ? <NotConfiguredNotice /> : null}
        <ErrorNotice message={isSilentError(account.lastError) ? null : account.lastError?.message} />
        {eraseFailed ? (
          <ErrorNotice message="Your account was deleted, but the data on this iPhone could not be erased. You can erase it in Settings." />
        ) : null}
        <BodyText>You're using Adagio without an account. Everything is saved on this iPhone.</BodyText>
        <BodyText muted>{GUEST_TRADE_OFF}</BodyText>
        {onSignIn && account.backendConfigured ? <AccountButton label="Sign in or create an account" onPress={onSignIn} /> : null}
      </AccountScreenShell>
    );
  }

  const nameIssue = displayNameProblem(name);
  const nameChanged = cleanDisplayName(name) !== (user.displayName ?? null);
  const busy = account.busy;

  const saveName = async () => {
    setSaved(false);
    if (nameIssue) return;
    if (await account.updateProfile({ displayName: cleanDisplayName(name) })) setSaved(true);
  };

  const signOut = async () => {
    await account.signOut();
    onSignedOut?.();
  };

  const deleteForGood = async () => {
    const ok = await account.deleteAccount();
    if (!ok) return;
    if (alsoErase && onEraseLocalData) {
      try {
        await onEraseLocalData();
      } catch {
        setEraseFailed(true);
      }
    }
    AccessibilityInfo.announceForAccessibility('Your account has been deleted.');
    onDeleted?.();
  };

  return (
    <AccountScreenShell testID="account-profile">
      <ScreenTitle>Account</ScreenTitle>
      {account.backendId === 'mock' ? <MockBackendNotice /> : null}
      <ErrorNotice message={isSilentError(account.lastError) ? null : account.lastError?.message} />

      <Card>
        <View>
          <Text style={styles.label}>Email</Text>
          <Text style={styles.value} selectable>
            {user.email ?? 'Hidden (signed in with Apple)'}
          </Text>
        </View>
        <View>
          <Text style={styles.label}>Signs in with</Text>
          <Text style={styles.value}>{user.providers.map((p) => PROVIDER_NAMES[p]).join(', ') || 'Unknown'}</Text>
        </View>
      </Card>

      <SectionLabel>Display name (optional)</SectionLabel>
      <AccountField
        label="Display name"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setSaved(false);
        }}
        problem={nameIssue}
        placeholder="Leave empty if you like"
        autoCapitalize="words"
        textContentType="nickname"
        returnKeyType="done"
        maxLength={DISPLAY_NAME_MAX_LENGTH + 10}
        onSubmitEditing={() => void saveName()}
        editable={busy !== 'profile'}
      />
      <AccountButton
        kind="secondary"
        label="Save display name"
        busy={busy === 'profile'}
        disabled={!nameChanged || !!nameIssue || (busy !== null && busy !== 'profile')}
        onPress={() => void saveName()}
      />
      {saved ? <InfoNotice message="Display name saved." /> : null}

      <SectionLabel>Sign out</SectionLabel>
      <BodyText muted>Signing out keeps everything that is saved on this iPhone.</BodyText>
      <AccountButton kind="secondary" label="Sign out" busy={busy === 'signOut'} disabled={busy !== null} onPress={() => void signOut()} testID="account-sign-out" />

      <SectionLabel>Delete account</SectionLabel>
      {!confirming ? (
        <>
          <BodyText muted>Permanently delete your Adagio account. You'll be asked to confirm.</BodyText>
          <AccountButton
            kind="dangerOutline"
            label="Delete account…"
            accessibilityHint="Shows what will be deleted and asks you to confirm"
            disabled={busy !== null}
            onPress={() => {
              account.clearError();
              setConfirming(true);
              AccessibilityInfo.announceForAccessibility('Delete account. Review what will be deleted, then confirm.');
            }}
            testID="account-delete-start"
          />
        </>
      ) : (
        <Card>
          <Text accessibilityRole="header" style={styles.confirmTitle}>
            Delete your account?
          </Text>
          <BodyText>This can't be undone. This will be deleted from our servers:</BodyText>
          <View style={styles.list}>
            {DELETED_ITEMS.map((item) => (
              <Text key={item} style={styles.listItem}>
                {'•  '}
                {item}
              </Text>
            ))}
          </View>
          <BodyText>
            What stays: the runs and settings saved on this iPhone
            {onEraseLocalData ? ', unless you switch on "Erase from this iPhone" below.' : '. You can keep using Adagio without an account.'}
          </BodyText>
          {onEraseLocalData ? (
            <View style={[styles.switchRow, accessibility && styles.switchRowStacked]}>
              <Text style={styles.switchLabel} accessibilityElementsHidden importantForAccessibility="no">
                Erase from this iPhone too
              </Text>
              <AppSwitch
                accessibilityLabel="Erase from this iPhone too"
                accessibilityHint="Also deletes the runs and settings saved on this iPhone"
                value={alsoErase}
                onValueChange={setAlsoErase}
                disabled={busy !== null}
              />
            </View>
          ) : null}
          <AccountButton
            kind="danger"
            label={alsoErase ? 'Delete account and erase this iPhone' : 'Delete my account'}
            busy={busy === 'delete'}
            disabled={busy !== null && busy !== 'delete'}
            onPress={() => void deleteForGood()}
            testID="account-delete-confirm"
          />
          <AccountButton
            kind="secondary"
            label="Keep my account"
            disabled={busy !== null}
            onPress={() => {
              setConfirming(false);
              setAlsoErase(false);
            }}
          />
        </Card>
      )}
    </AccountScreenShell>
  );
}

const styles = StyleSheet.create({
  label: { ...type.overline },
  value: { ...type.body, marginTop: space.xs },
  confirmTitle: { ...type.title, color: colors.danger },
  list: { gap: space.xs },
  listItem: { ...type.body },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, minHeight: 44 },
  switchRowStacked: { flexDirection: 'column', alignItems: 'flex-start' },
  switchLabel: { ...type.headline, flex: 1 },
});
