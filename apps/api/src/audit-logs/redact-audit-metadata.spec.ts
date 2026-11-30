import { redactAuditMetadata } from './redact-audit-metadata';
describe('Audit display sanitization', () => {
  it('redacts nested credentials while preserving non-secret event details and source metadata', () => {
    const source = { role: 'ANALYST', previous: { password: 'private-hash', otp: '654321', resetToken: 'private-token' }, reason: 'Bearer eyJprivate', decision: 'ALLOW' };
    expect(redactAuditMetadata(source)).toEqual({ role: 'ANALYST', previous: { password: '[REDACTED]', otp: '[REDACTED]', resetToken: '[REDACTED]' }, reason: '[REDACTED]', decision: 'ALLOW' });
    expect(source.previous.password).toBe('private-hash');
  });
});
