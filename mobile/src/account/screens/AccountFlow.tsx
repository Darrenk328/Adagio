/**
 * Two ready-made wrappers so the lead can wire accounts in with a few lines
 * and without touching the navigators:
 *
 *  <AccountFlow>  the Welcome → Sign in / Create account / Forgot password
 *                 screens, switching between themselves with plain state
 *                 (no React Navigation needed).
 *
 *  <AccountGate>  shows <AccountFlow> until the person has signed in OR
 *                 chosen "Continue without an account", then shows the app.
 *
 * Safety detail: once the gate has let someone into the app, it never pulls
 * them back out on its own. If the server ends a session in the middle of a
 * run, the run carries on; the "you've been signed out" message waits on the
 * Profile screen. Only a sign-out the person chose brings Welcome back.
 */
import React, { useRef, useState } from 'react';
import { useAccount } from '../AccountContext';
import ForgotPasswordScreen from './ForgotPasswordScreen';
import SignInScreen from './SignInScreen';
import SignUpScreen from './SignUpScreen';
import WelcomeScreen from './WelcomeScreen';
import { LoadingView } from './parts';

export type AccountFlowProps = {
  /** Opens the privacy policy. Needed by the sign-up screen. */
  onOpenPrivacyPolicy: () => void;
  logo?: React.ReactNode;
  /** Called once the person is signed in (not called for guest). */
  onSignedIn?: () => void;
  /** Start on a screen other than Welcome (e.g. 'signIn' when opened from Settings). */
  initialStep?: AccountFlowStep;
  /** When given, Welcome is skipped as the back target and this is called instead. */
  onClose?: () => void;
};

export type AccountFlowStep = 'welcome' | 'signIn' | 'signUp' | 'forgot';

export function AccountFlow({ onOpenPrivacyPolicy, logo, onSignedIn, initialStep = 'welcome', onClose }: AccountFlowProps) {
  const [step, setStep] = useState<AccountFlowStep>(initialStep);
  const [email, setEmail] = useState('');
  const go = (next: AccountFlowStep) => (typedEmail?: string) => {
    if (typeof typedEmail === 'string') setEmail(typedEmail);
    setStep(next);
  };

  switch (step) {
    case 'welcome':
      return <WelcomeScreen logo={logo} onUseEmail={go('signIn')} onOpenPrivacyPolicy={onOpenPrivacyPolicy} />;
    case 'signIn':
      return (
        <SignInScreen
          initialEmail={email}
          onForgotPassword={go('forgot')}
          onCreateAccount={go('signUp')}
          onBack={onClose ?? go('welcome')}
          onSignedIn={onSignedIn}
        />
      );
    case 'signUp':
      return (
        <SignUpScreen
          initialEmail={email}
          onOpenPrivacyPolicy={onOpenPrivacyPolicy}
          onGoToSignIn={go('signIn')}
          onBack={onClose ?? go('welcome')}
          onSignedUp={onSignedIn}
        />
      );
    case 'forgot':
      return <ForgotPasswordScreen initialEmail={email} onBack={() => setStep('signIn')} />;
  }
}

export type AccountGateProps = Omit<AccountFlowProps, 'initialStep' | 'onClose'> & { children: React.ReactNode };

export function AccountGate({ children, ...flow }: AccountGateProps) {
  const { status, signedOutBy } = useAccount();
  const entered = useRef(false);

  if (status === 'loading') return <LoadingView />;
  if (status === 'signedIn' || status === 'guest') {
    entered.current = true;
    return <>{children}</>;
  }
  // signedOut. Stay in the app if the session merely expired under us.
  if (entered.current && signedOutBy === 'expired') return <>{children}</>;
  entered.current = false;
  return <AccountFlow {...flow} />;
}
