/**
 * Create an account with an email and password. The password rules are
 * listed and tick off as you type, so there is no guessing.
 *
 * We ask for the minimum: an email and a password. No name, no birthday.
 *
 * Props:
 *   onOpenPrivacyPolicy  open the privacy policy (the lead passes a function
 *                        that opens the policy URL)
 *   onGoToSignIn         open the sign-in screen ("I already have an account")
 *   onBack               (optional)
 *   onSignedUp           (optional) called after the account is made
 *   initialEmail         (optional)
 */
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type TextInput } from 'react-native';
import { colors } from '../../theme/colors';
import { space, type } from '../../theme/design';
import { useAccount } from '../AccountContext';
import { emailProblem, isSilentError, passwordProblem, passwordRules } from '../validation';
import { AccountButton, AccountField, AccountScreenShell, BodyText, ErrorNotice, Gap, LinkButton, NotConfiguredNotice, ScreenTitle } from './parts';

export type SignUpScreenProps = {
  onOpenPrivacyPolicy: () => void;
  onGoToSignIn: (email: string) => void;
  onBack?: () => void;
  onSignedUp?: () => void;
  initialEmail?: string;
};

export default function SignUpScreen({ onOpenPrivacyPolicy, onGoToSignIn, onBack, onSignedUp, initialEmail = '' }: SignUpScreenProps) {
  const account = useAccount();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    account.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rules = passwordRules(password, email);
  const emailIssue = tried ? emailProblem(email) : null;
  const passwordIssue = tried ? passwordProblem(password, email) : null;
  const busy = account.busy === 'signUp';

  const submit = async () => {
    setTried(true);
    if (emailProblem(email) || passwordProblem(password, email)) return;
    if (await account.signUp(email, password)) onSignedUp?.();
  };

  return (
    <AccountScreenShell testID="account-sign-up">
      <ScreenTitle>Create account</ScreenTitle>
      <BodyText muted>Just an email and a password. We don't ask for your name or birthday.</BodyText>
      {!account.backendConfigured ? <NotConfiguredNotice /> : null}
      <ErrorNotice message={isSilentError(account.lastError) ? null : account.lastError?.message} />
      <AccountField
        label="Email"
        value={email}
        onChangeText={setEmail}
        problem={emailIssue}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="email"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
        editable={!busy}
      />
      <AccountField
        label="Password"
        value={password}
        onChangeText={setPassword}
        problem={passwordIssue}
        secure
        inputRef={passwordRef}
        textContentType="newPassword"
        autoComplete="new-password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        editable={!busy}
      />
      <View style={styles.rules} accessibilityRole="summary" accessibilityLabel="Password rules">
        {rules.map((rule) => (
          // The tick / circle and the spoken "Done" / "Still needed" carry the
          // meaning; colour is only a bonus.
          <View
            key={rule.id}
            style={styles.rule}
            accessible
            accessibilityLabel={`${rule.label}: ${rule.ok ? 'done' : 'still needed'}`}
          >
            <Text style={[styles.ruleMark, rule.ok && styles.ruleOk]}>{rule.ok ? '✓' : '○'}</Text>
            <Text style={[styles.ruleText, rule.ok && styles.ruleOk]}>{rule.label}</Text>
          </View>
        ))}
      </View>
      <Gap size={4} />
      <AccountButton label="Create account" busy={busy} disabled={!account.backendConfigured} onPress={() => void submit()} testID="account-sign-up-submit" />
      <BodyText muted>By creating an account you agree to how we handle your data:</BodyText>
      <LinkButton role="link" label="Privacy policy" onPress={onOpenPrivacyPolicy} />
      <AccountButton kind="secondary" label="I already have an account" disabled={busy} onPress={() => onGoToSignIn(email)} />
      {onBack ? <LinkButton label="Back" onPress={onBack} /> : null}
    </AccountScreenShell>
  );
}

const styles = StyleSheet.create({
  rules: { gap: space.xs },
  rule: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  ruleMark: { ...type.body, fontWeight: '700', color: colors.textMuted },
  ruleText: { ...type.body, flex: 1, color: colors.textMuted },
  ruleOk: { color: colors.success },
});
