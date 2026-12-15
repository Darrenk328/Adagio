/**
 * Sign in with an email and password.
 *
 * Props:
 *   onForgotPassword   open the "forgot password" screen
 *   onCreateAccount    open the sign-up screen
 *   onBack             (optional) go back to Welcome
 *   onSignedIn         (optional) called after a successful sign-in
 *   initialEmail       (optional) pre-fill the email box
 */
import React, { useEffect, useRef, useState } from 'react';
import type { TextInput } from 'react-native';
import { useAccount } from '../AccountContext';
import { emailProblem, isSilentError } from '../validation';
import { AccountButton, AccountField, AccountScreenShell, BodyText, ErrorNotice, Gap, LinkButton, NotConfiguredNotice, ScreenTitle } from './parts';

export type SignInScreenProps = {
  onForgotPassword: (email: string) => void;
  onCreateAccount: (email: string) => void;
  onBack?: () => void;
  onSignedIn?: () => void;
  initialEmail?: string;
};

export default function SignInScreen({ onForgotPassword, onCreateAccount, onBack, onSignedIn, initialEmail = '' }: SignInScreenProps) {
  const account = useAccount();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const passwordRef = useRef<TextInput>(null);

  // Don't show an error left over from another screen.
  useEffect(() => {
    account.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emailIssue = tried ? emailProblem(email) : null;
  const passwordIssue = tried && password.length === 0 ? 'Enter your password.' : null;
  const busy = account.busy === 'signIn';

  const submit = async () => {
    setTried(true);
    if (emailProblem(email) || password.length === 0) return;
    if (await account.signIn(email, password)) onSignedIn?.();
  };

  return (
    <AccountScreenShell testID="account-sign-in">
      <ScreenTitle>Sign in</ScreenTitle>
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
        textContentType="password"
        autoComplete="current-password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        editable={!busy}
      />
      <Gap size={4} />
      <AccountButton label="Sign in" busy={busy} disabled={!account.backendConfigured} onPress={() => void submit()} testID="account-sign-in-submit" />
      <LinkButton label="Forgot password?" onPress={() => onForgotPassword(email)} />
      <BodyText muted>New to Adagio accounts?</BodyText>
      <AccountButton kind="secondary" label="Create an account" disabled={busy} onPress={() => onCreateAccount(email)} />
      {onBack ? <LinkButton label="Back" onPress={onBack} /> : null}
    </AccountScreenShell>
  );
}
