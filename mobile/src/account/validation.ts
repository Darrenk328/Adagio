/**
 * Pure checks for the account forms: is this an email, is this password good
 * enough, and what should we say when something goes wrong.
 * No React, no network: everything here is unit-tested.
 */
import { accountError, isAccountError, type AccountError, type AccountErrorCode } from './types';

export const PASSWORD_MIN_LENGTH = 8;
/** Long enough for any passphrase; stops someone sending a megabyte. */
export const PASSWORD_MAX_LENGTH = 128;
export const EMAIL_MAX_LENGTH = 254;
export const DISPLAY_NAME_MAX_LENGTH = 40;

/** Emails are compared trimmed and lower-cased, so "Sam@X.com " is "sam@x.com". */
export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * A simple, forgiving email shape check: something@something.something, no
 * spaces. The real proof an email works is the server sending to it; this
 * only catches typos early.
 */
export function isValidEmail(email: string): boolean {
  const e = normaliseEmail(email);
  if (e.length === 0 || e.length > EMAIL_MAX_LENGTH) return false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) return false;
  const [local, domain] = e.split('@');
  if (local.length > 64) return false;
  if (domain.startsWith('.') || domain.startsWith('-') || domain.includes('..')) return false;
  return true;
}

/** Null when fine, otherwise the message to show under the email box. */
export function emailProblem(email: string): string | null {
  if (email.trim().length === 0) return 'Enter your email address.';
  if (!isValidEmail(email)) return "That doesn't look like an email address. Check for typos.";
  return null;
}

export type PasswordRuleId = 'length' | 'notRepeated' | 'notEmail';
export type PasswordRule = { id: PasswordRuleId; label: string; ok: boolean };

/**
 * The password rules, each marked passed or not, for the "rules shown as you
 * type" list on the sign-up screen. Kept short on purpose: length matters
 * most, and fussy symbol rules push people towards worse passwords.
 */
export function passwordRules(password: string, email: string = ''): PasswordRule[] {
  const e = normaliseEmail(email);
  const p = password;
  const allSame = p.length > 0 && p.split('').every((ch) => ch === p[0]);
  const emailLocal = e.includes('@') ? e.split('@')[0] : '';
  const matchesEmail =
    p.length > 0 && e.length > 0 && (p.trim().toLowerCase() === e || (emailLocal.length >= PASSWORD_MIN_LENGTH && p.trim().toLowerCase() === emailLocal));
  return [
    { id: 'length', label: `At least ${PASSWORD_MIN_LENGTH} characters`, ok: p.length >= PASSWORD_MIN_LENGTH },
    { id: 'notRepeated', label: 'Not the same character repeated', ok: p.length > 0 && !allSame },
    { id: 'notEmail', label: 'Not your email address', ok: p.length > 0 && !matchesEmail },
  ];
}

/** Null when the password is acceptable, otherwise one specific message. */
export function passwordProblem(password: string, email: string = ''): string | null {
  if (password.length === 0) return 'Enter a password.';
  if (password.length > PASSWORD_MAX_LENGTH) return `Use a password of ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  const failed = passwordRules(password, email).find((rule) => !rule.ok);
  if (!failed) return null;
  switch (failed.id) {
    case 'length':
      return `Use at least ${PASSWORD_MIN_LENGTH} characters. A few words together works well.`;
    case 'notRepeated':
      return "A password can't be one character repeated. Try a few words together.";
    case 'notEmail':
      return "Your password can't be your email address.";
  }
}

/** Throws the right AccountError if the sign-up details are not acceptable. */
export function assertValidSignUp(email: string, password: string): void {
  const e = emailProblem(email);
  if (e) throw accountError('invalid_email', e);
  const p = passwordProblem(password, email);
  if (p) throw accountError('weak_password', p);
}

/** Tidy a display name: trimmed, single spaces, null when empty. */
export function cleanDisplayName(name: string | null | undefined): string | null {
  if (name == null) return null;
  const tidy = name.replace(/\s+/g, ' ').trim();
  return tidy.length === 0 ? null : tidy;
}

export function displayNameProblem(name: string | null | undefined): string | null {
  const tidy = cleanDisplayName(name);
  if (tidy && tidy.length > DISPLAY_NAME_MAX_LENGTH) return `Keep your display name to ${DISPLAY_NAME_MAX_LENGTH} characters or fewer.`;
  return null;
}

/** The fallback wording for each error code, used when a backend gives none. */
export const DEFAULT_ERROR_MESSAGES: Record<AccountErrorCode, string> = {
  invalid_credentials: "That email and password don't match. Check them and try again.",
  email_in_use: 'That email already has an account. Try signing in instead.',
  weak_password: `Choose a stronger password: at least ${PASSWORD_MIN_LENGTH} characters.`,
  invalid_email: "That doesn't look like an email address. Check for typos.",
  network: "Can't reach the internet right now. Check your connection and try again.",
  not_configured: "Accounts aren't set up yet. You can keep using Adagio without one.",
  cancelled: 'Sign-in was cancelled.',
  rate_limited: 'Too many tries. Wait a minute, then try again.',
  requires_recent_login: 'For your security, sign in again and then retry.',
  unknown: 'Something went wrong. Please try again.',
};

/**
 * Turn anything that was thrown into an AccountError. Backends should already
 * throw AccountErrors; this is the safety net so the UI never shows
 * "[object Object]" or a stack trace.
 */
export function toAccountError(thrown: unknown): AccountError {
  if (isAccountError(thrown)) {
    const message = thrown.message.trim().length > 0 ? thrown.message : DEFAULT_ERROR_MESSAGES[thrown.code];
    return { code: thrown.code, message };
  }
  const text = thrown instanceof Error ? thrown.message : typeof thrown === 'string' ? thrown : '';
  if (/network request failed|failed to fetch|timed? ?out|aborted|ECONNREFUSED|ENOTFOUND/i.test(text)) {
    return accountError('network', DEFAULT_ERROR_MESSAGES.network);
  }
  return accountError('unknown', DEFAULT_ERROR_MESSAGES.unknown);
}

/** The sentence to show (and read out) for anything thrown. */
export function messageForError(thrown: unknown): string {
  return toAccountError(thrown).message;
}

/** True for errors that are not worth showing (the person pressed Cancel). */
export function isSilentError(error: AccountError | null): boolean {
  return error?.code === 'cancelled';
}
