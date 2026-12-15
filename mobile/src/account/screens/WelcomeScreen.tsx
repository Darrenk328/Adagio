/**
 * The first screen: choose how to sign in, or carry on without an account.
 *
 * "Continue without an account" is a full-size button, the same size as the
 * others, on purpose: an account is optional in Adagio and always will be.
 *
 * Props (all optional except onUseEmail):
 *   onUseEmail            open the email sign-in screen
 *   onOpenPrivacyPolicy   open the privacy policy (hidden when not given)
 *   logo                  something to show above the title (the app mark)
 *   appleAvailable / googleAvailable   override what nativeSignIn reports
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { space, type } from '../../theme/design';
import { SINGLE_LINE_TITLE } from '../../theme/useTextSize';
import { useAccount } from '../AccountContext';
import { isAppleSignInAvailable, isGoogleConfigured } from '../nativeSignIn';
import { isSilentError } from '../validation';
import { AccountButton, AccountScreenShell, ErrorNotice, LinkButton, MockBackendNotice, NotConfiguredNotice } from './parts';

export type WelcomeScreenProps = {
  onUseEmail: () => void;
  onOpenPrivacyPolicy?: () => void;
  logo?: React.ReactNode;
  appleAvailable?: boolean;
  googleAvailable?: boolean;
};

/** One line, exactly what a guest misses. Exported so Settings can reuse the wording. */
export const GUEST_TRADE_OFF = 'Without an account you miss two things: sync across your devices, and backup. Everything else works the same.';

export default function WelcomeScreen({ onUseEmail, onOpenPrivacyPolicy, logo, appleAvailable, googleAvailable }: WelcomeScreenProps) {
  const account = useAccount();
  const configured = account.backendConfigured;
  const showApple = configured && (appleAvailable ?? isAppleSignInAvailable());
  // App Store rule: Google may only be offered when Apple is offered too.
  const showGoogle = showApple && (googleAvailable ?? isGoogleConfigured());
  const anyBusy = account.busy !== null;
  const error = isSilentError(account.lastError) ? null : account.lastError;

  return (
    <AccountScreenShell testID="account-welcome">
      <View style={styles.top}>
        {logo ? <View style={styles.logo}>{logo}</View> : null}
        <Text accessibilityRole="header" style={styles.title} {...SINGLE_LINE_TITLE}>
          Adagio
        </Text>
        <Text style={styles.subtitle}>
          {configured
            ? 'Make an account to back up your runs and keep them in sync across your devices. Or just start running.'
            : 'Your runs and settings are saved on this iPhone.'}
        </Text>
      </View>

      {!configured ? <NotConfiguredNotice /> : null}
      {configured && account.backendId === 'mock' ? <MockBackendNotice /> : null}
      <ErrorNotice message={error?.message} />

      <View style={styles.buttons}>
        {showApple ? (
          <AccountButton
            kind="apple"
            label="Sign in with Apple"
            busy={account.busy === 'apple'}
            disabled={anyBusy}
            onPress={() => void account.signInWithApple()}
            testID="account-apple"
          />
        ) : null}
        {showGoogle ? (
          <AccountButton
            kind="secondary"
            label="Continue with Google"
            busy={account.busy === 'google'}
            disabled={anyBusy}
            onPress={() => void account.signInWithGoogle()}
            testID="account-google"
          />
        ) : null}
        {configured ? (
          <AccountButton
            kind="secondary"
            label="Use email"
            accessibilityHint="Sign in or create an account with an email address and password"
            disabled={anyBusy}
            onPress={() => {
              account.clearError();
              onUseEmail();
            }}
            testID="account-email"
          />
        ) : null}
        <AccountButton
          kind={configured ? 'secondary' : 'primary'}
          label="Continue without an account"
          accessibilityHint="Everything works. Only sync and backup need an account."
          disabled={anyBusy}
          onPress={() => void account.continueAsGuest()}
          testID="account-guest"
        />
        <Text style={styles.tradeOff}>{GUEST_TRADE_OFF}</Text>
      </View>

      {configured ? (
        <Text style={styles.small}>
          We only ask for an email and a password, or your Apple or Google sign-in. No name, no birthday, no marketing.
        </Text>
      ) : null}
      {onOpenPrivacyPolicy ? <LinkButton role="link" label="Privacy policy" onPress={onOpenPrivacyPolicy} /> : null}
    </AccountScreenShell>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: 'center', gap: space.sm, marginTop: space.xl, marginBottom: space.lg },
  logo: { marginBottom: space.sm },
  title: { ...type.display, fontSize: 40 },
  subtitle: { ...type.body, textAlign: 'center' },
  buttons: { gap: space.md },
  tradeOff: { ...type.caption, textAlign: 'center' },
  small: { ...type.caption, textAlign: 'center', marginTop: space.md },
});
