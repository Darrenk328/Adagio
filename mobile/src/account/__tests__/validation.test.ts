import {
  DEFAULT_ERROR_MESSAGES,
  assertValidSignUp,
  cleanDisplayName,
  displayNameProblem,
  emailProblem,
  isSilentError,
  isValidEmail,
  messageForError,
  normaliseEmail,
  passwordProblem,
  passwordRules,
  toAccountError,
} from '../validation';
import { accountError, isAccountError } from '../types';
import { sha256Hex } from '../sha256';

describe('sha256Hex', () => {
  it('matches the published test vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
  it('handles text longer than one block and non-English characters', () => {
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
    expect(sha256Hex('héllo 🏃')).toBe(require('crypto').createHash('sha256').update('héllo 🏃', 'utf8').digest('hex'));
  });
});

describe('email checks', () => {
  it('normalises by trimming and lower-casing', () => {
    expect(normaliseEmail('  Sam@Example.COM ')).toBe('sam@example.com');
  });
  it.each(['sam@example.com', 'a.b+tag@sub.example.co.uk', '  Sam@Example.com  ', 'x@y.io'])('accepts %s', (email) => {
    expect(isValidEmail(email)).toBe(true);
    expect(emailProblem(email)).toBeNull();
  });
  it.each(['', 'sam', 'sam@', '@example.com', 'sam@example', 'sam @example.com', 'sam@exa mple.com', 'sam@@example.com', 'sam@.example.com', 'sam@example..com', 'sam@example.c'])(
    'rejects %p',
    (email) => {
      expect(isValidEmail(email)).toBe(false);
    },
  );
  it('rejects an email that is far too long', () => {
    expect(isValidEmail(`${'a'.repeat(65)}@example.com`)).toBe(false);
    expect(isValidEmail(`a@${'b'.repeat(260)}.com`)).toBe(false);
  });
  it('gives a different message for empty and for malformed', () => {
    expect(emailProblem('   ')).toBe('Enter your email address.');
    expect(emailProblem('nope')).toMatch(/doesn't look like an email/);
  });
});

describe('password rules', () => {
  it('lists three rules and marks each one', () => {
    const rules = passwordRules('short', 'sam@example.com');
    expect(rules.map((r) => r.id)).toEqual(['length', 'notRepeated', 'notEmail']);
    expect(rules.map((r) => r.ok)).toEqual([false, true, true]);
  });
  it('marks nothing as passed for an empty password', () => {
    expect(passwordRules('', 'sam@example.com').every((r) => !r.ok)).toBe(true);
  });
  it('needs at least 8 characters, with a specific message', () => {
    expect(passwordProblem('1234567')).toMatch(/at least 8 characters/);
    expect(passwordProblem('correct horse')).toBeNull();
  });
  it('rejects one character repeated', () => {
    expect(passwordProblem('aaaaaaaaaa')).toMatch(/one character repeated/);
    expect(passwordProblem('aaaaaaaab')).toBeNull();
  });
  it('rejects the email address as the password, in any letter case', () => {
    expect(passwordProblem('sam@example.com', 'sam@example.com')).toMatch(/can't be your email/);
    expect(passwordProblem('SAM@Example.com', ' sam@example.com ')).toMatch(/can't be your email/);
    expect(passwordProblem('samantha.runner', 'samantha.runner@example.com')).toMatch(/can't be your email/);
    expect(passwordProblem('sam@example.com', 'other@example.com')).toBeNull();
  });
  it('asks for a password when empty and caps the length', () => {
    expect(passwordProblem('')).toBe('Enter a password.');
    expect(passwordProblem('ab'.repeat(65))).toMatch(/128 characters or fewer/);
  });
  it('assertValidSignUp throws the matching AccountError', () => {
    expect(() => assertValidSignUp('nope', 'correct horse')).toThrow(expect.objectContaining({ code: 'invalid_email' }));
    expect(() => assertValidSignUp('sam@example.com', 'short')).toThrow(expect.objectContaining({ code: 'weak_password' }));
    expect(() => assertValidSignUp('sam@example.com', 'correct horse')).not.toThrow();
  });
});

describe('display name', () => {
  it('tidies spaces and turns empty into null', () => {
    expect(cleanDisplayName('  Sam   the  Runner ')).toBe('Sam the Runner');
    expect(cleanDisplayName('   ')).toBeNull();
    expect(cleanDisplayName(null)).toBeNull();
  });
  it('limits the length', () => {
    expect(displayNameProblem('x'.repeat(40))).toBeNull();
    expect(displayNameProblem('x'.repeat(41))).toMatch(/40 characters/);
    expect(displayNameProblem(null)).toBeNull();
  });
});

describe('error mapping', () => {
  it('has a plain-English message for every code', () => {
    for (const message of Object.values(DEFAULT_ERROR_MESSAGES)) {
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toMatch(/undefined|null|\[object/);
    }
  });
  it('passes AccountErrors through', () => {
    expect(toAccountError(accountError('email_in_use', 'Taken.'))).toEqual({ code: 'email_in_use', message: 'Taken.' });
  });
  it('fills in a message when a backend gives an empty one', () => {
    expect(toAccountError({ code: 'rate_limited', message: ' ' }).message).toBe(DEFAULT_ERROR_MESSAGES.rate_limited);
  });
  it('recognises network failures thrown by fetch', () => {
    expect(toAccountError(new TypeError('Network request failed')).code).toBe('network');
    expect(toAccountError(new Error('Failed to fetch')).code).toBe('network');
  });
  it('turns anything else into a friendly unknown error', () => {
    for (const thrown of [new Error('boom at line 3'), 42, null, undefined, { code: 'made_up', message: 'x' }]) {
      const error = toAccountError(thrown);
      expect(error.code).toBe('unknown');
      expect(error.message).toBe(DEFAULT_ERROR_MESSAGES.unknown);
    }
    expect(messageForError('weird')).toBe(DEFAULT_ERROR_MESSAGES.unknown);
  });
  it('knows which values are AccountErrors', () => {
    expect(isAccountError({ code: 'network', message: 'x' })).toBe(true);
    expect(isAccountError({ code: 'nope', message: 'x' })).toBe(false);
    expect(isAccountError({ code: 'network' })).toBe(false);
    expect(isAccountError(null)).toBe(false);
  });
  it('treats only "cancelled" as silent', () => {
    expect(isSilentError(accountError('cancelled', 'x'))).toBe(true);
    expect(isSilentError(accountError('network', 'x'))).toBe(false);
    expect(isSilentError(null)).toBe(false);
  });
});
