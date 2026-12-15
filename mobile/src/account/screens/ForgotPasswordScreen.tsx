/**
 * Ask for a password-reset email.
 *
 * Privacy rule: this screen NEVER says whether an email has an account. It
 * always answers "If that email has an account, we've sent a reset link."
 * (Otherwise anyone could type in emails to find out who uses the app.)
 *
 * Props:
 *   onBack         go back to sign-in
 *   initialEmail   (optional) pre-fill the email box
 */
import React, { useEffect, useState } from 'react';
import { useAccount } from '../AccountContext';
import { emailProblem } from '../validation';
import { AccountButton, AccountField, AccountScreenShell, BodyText, ErrorNotice, InfoNotice, LinkButton, NotConfiguredNotice, ScreenTitle } from './parts';

export type ForgotPasswordScreenProps = {
  onBack: () => void;
  initialEmail?: string;
};

export const RESET_SENT_MESSAGE = "If that email has an account, we've sent a reset link.";

export default function ForgotPasswordScreen({ onBack, initialEmail = '' }: ForgotPasswordScreenProps) {
  const account = useAccount();
  const [email, setEmail] = useState(initialEmail);
  const [tried, setTried] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    account.clearError();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = account.busy === 'reset';
  // Only show errors that say nothing about whether the account exists.
  const error = account.lastError;
  const safeError =
    error && (error.code === 'network' || error.code === 'rate_limited' || error.code === 'not_configured' || error.code === 'invalid_email')
      ? error.message
      : null;

  const submit = async () => {
    setTried(true);
    setSent(false);
    if (emailProblem(email)) return;
    await account.sendPasswordReset(email);
    // Success or not, the same neutral sentence (network-style errors show above instead).
    setSent(true);
  };

  return (
    <AccountScreenShell testID="account-forgot">
      <ScreenTitle>Reset password</ScreenTitle>
      <BodyText muted>Enter your email and we'll send a link to choose a new password.</BodyText>
      {!account.backendConfigured ? <NotConfiguredNotice /> : null}
      <ErrorNotice message={safeError} />
      {sent && !safeError ? <InfoNotice message={RESET_SENT_MESSAGE} /> : null}
      <AccountField
        label="Email"
        value={email}
        onChangeText={(text) => {
          setEmail(text);
          setSent(false);
        }}
        problem={tried ? emailProblem(email) : null}
        keyboardType="email-address"
        textContentType="username"
        autoComplete="email"
        returnKeyType="send"
        onSubmitEditing={() => void submit()}
        editable={!busy}
      />
      <AccountButton label="Send reset link" busy={busy} disabled={!account.backendConfigured} onPress={() => void submit()} testID="account-forgot-submit" />
      <LinkButton label="Back to sign in" onPress={onBack} />
    </AccountScreenShell>
  );
}
