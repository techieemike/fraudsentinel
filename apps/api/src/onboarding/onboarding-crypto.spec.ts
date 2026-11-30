import { authenticatorKey, newOnboardingToken, OnboardingCrypto, tokenDigest, totpCounter } from './onboarding-crypto';

describe('onboarding secrets', () => {
  const crypto = new OnboardingCrypto('ab'.repeat(32));

  it('creates distinct 256-bit tokens and deterministic digests', () => {
    const token = newOnboardingToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(tokenDigest(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(newOnboardingToken()).not.toBe(token);
  });

  it('binds OTP digests to the registration and channel', () => {
    const code = crypto.newCode();
    expect(code).toMatch(/^\d{6}$/);
    const digest = crypto.digest('registration:EMAIL', code);
    expect(crypto.matches(digest, 'registration:EMAIL', code)).toBe(true);
    expect(crypto.matches(digest, 'registration:SMS', code)).toBe(false);
  });

  it('binds encrypted data to its designated recipient context', () => {
    const sealed = crypto.seal('message:a', 'sensitive');
    expect(crypto.open('message:a', sealed)).toBe('sensitive');
    expect(() => crypto.open('message:b', sealed)).toThrow();
    expect(crypto.seal('message:a', 'sensitive')).not.toBe(sealed);
  });

  it('matches the six-digit suffix of the RFC 6238 SHA-1 vector and rejects replay', () => {
    const secret = Buffer.from('12345678901234567890', 'ascii');
    expect(authenticatorKey(secret)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totpCounter(secret, '287082', 59_000, null)).toBe(1n);
    expect(totpCounter(secret, '287082', 59_000, 1n)).toBeNull();
    expect(totpCounter(secret, '000000', 59_000, null)).toBeNull();
  });
});
