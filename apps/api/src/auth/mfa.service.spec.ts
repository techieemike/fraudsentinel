import { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { MfaService } from './mfa.service';
import { OnboardingCrypto } from '../onboarding/onboarding-crypto';
function otp(secret: Buffer, counter = BigInt(Math.floor(Date.now() / 30000))) {
  const bytes = Buffer.alloc(8); bytes.writeBigUInt64BE(counter); const digest = createHmac('sha1', secret).update(bytes).digest();
  return String((digest.readUInt32BE(digest[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}
describe('Mandatory authenticator security', () => {
  const crypto = new OnboardingCrypto('ab'.repeat(32)); const secret = Buffer.from('12345678901234567890');
  const user = { id: 'u', orgId: 'a', org: { isActive: true }, isActive: true, activationStatus: 'ACTIVE', authVersion: 2, email: 'user@example.com' };
  const tx = { $queryRawUnsafe: jest.fn(), user: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() }, mfaCredential: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() }, auditLog: { create: jest.fn() } };
  const db = { ...tx, $transaction: jest.fn() }; const redis = { get: jest.fn(), set: jest.fn(), del: jest.fn(), eval: jest.fn() };
  const service = new MfaService(db as unknown as PrismaService, { getClient: () => redis } as unknown as RedisService, new ConfigService({ MFA_ENCRYPTION_KEY: 'ab'.repeat(32) }));
  beforeEach(() => {
    jest.resetAllMocks(); db.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx)); redis.eval.mockResolvedValue(1); redis.del.mockResolvedValue(1); redis.set.mockResolvedValue('OK');
    tx.user.findUnique.mockResolvedValue(user); tx.user.findUniqueOrThrow.mockResolvedValue(user);
    tx.mfaCredential.findFirst.mockResolvedValue({ id: 'c', encryptedSecret: crypto.seal('c', secret.toString('base64')), enabledAt: new Date(), revokedAt: null, lastCounter: null, recoveryHashes: [] });
    redis.get.mockResolvedValue(JSON.stringify({ userId: 'u', version: 2, mode: 'LOGIN' }));
  });
  it('issues only a restricted challenge after password authentication', async () => {
    const result = await service.begin('u', 2); expect(result).toMatchObject({ mode: 'LOGIN', mfaRequired: true, expiresIn: 300 }); expect(result).not.toHaveProperty('accessToken');
    expect(redis.set).toHaveBeenCalledWith(expect.stringMatching(/^mfa:session:[a-f0-9]{64}$/), expect.any(String), 'EX', 300);
  });
  it('requires enrollment when no active authenticator exists', async () => { tx.mfaCredential.findFirst.mockResolvedValue(null); await expect(service.begin('u', 2)).resolves.toMatchObject({ mode: 'ENROLL' }); });
  it.each([{ isActive: false }, { activationStatus: 'PENDING_ACTIVATION' }, { authVersion: 3 }, { org: { isActive: false } }])('rejects stale or unauthorized restricted sessions: %j', async fields => {
    tx.user.findUnique.mockResolvedValue({ ...user, ...fields }); await expect(service.complete('a'.repeat(43), otp(secret))).rejects.toMatchObject({ status: 401 }); expect(tx.mfaCredential.update).not.toHaveBeenCalled();
  });
  it('does not accept enrollment challenges as operational login proof', async () => { redis.get.mockResolvedValue(JSON.stringify({ userId: 'u', version: 2, mode: 'ENROLL' })); await expect(service.complete('a'.repeat(43), otp(secret))).rejects.toMatchObject({ status: 401 }); });
  it('validates a real RFC-compatible TOTP and atomically consumes its challenge', async () => { await expect(service.complete('a'.repeat(43), otp(secret))).resolves.toEqual({ userId: 'u', credentialId: 'c', version: 2 }); expect(tx.mfaCredential.update).toHaveBeenCalledWith(expect.objectContaining({ data: { lastCounter: expect.any(BigInt) } })); });
  it('rejects reused TOTP counters', async () => { const credential = await tx.mfaCredential.findFirst(); tx.mfaCredential.findFirst.mockResolvedValue({ ...credential, lastCounter: BigInt(Math.floor(Date.now() / 30000)) + 1n }); await expect(service.complete('a'.repeat(43), otp(secret))).rejects.toMatchObject({ status: 401 }); });
  it('rejects expired challenges and excessive attempts', async () => { redis.get.mockResolvedValue(null); await expect(service.complete('a'.repeat(43), otp(secret))).rejects.toMatchObject({ status: 401 }); redis.eval.mockResolvedValue(21); await expect(service.limit('verify', 'u')).rejects.toMatchObject({ status: 401 }); });
  it('consumes recovery hashes without exposing codes to audit logs', async () => {
    const code = '0123456789abcdef0123456789abcdef'; const credential = await tx.mfaCredential.findFirst();
    tx.mfaCredential.findFirst.mockResolvedValue({ ...credential, recoveryHashes: [crypto.digest('u:recovery', code)] });
    await expect(service.complete('a'.repeat(43), code, true)).resolves.toMatchObject({ credentialId: 'c' });
    expect(tx.mfaCredential.update).toHaveBeenCalledWith({ where: { id: 'c' }, data: { recoveryHashes: [] } }); expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(code);
  });
  it('returns recovery codes once at confirmed enrollment and stores only hashes', async () => {
    const credential = await tx.mfaCredential.findFirst(); tx.mfaCredential.findFirst.mockResolvedValue({ ...credential, enabledAt: null });
    const result = await service.confirmEnrollment('u', otp(secret)); expect(result.recoveryCodes).toHaveLength(10);
    const stored = tx.mfaCredential.update.mock.calls[0][0].data.recoveryHashes; expect(stored).toHaveLength(10); expect(stored.join()).not.toContain(result.recoveryCodes[0]); expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u' }, data: { authVersion: { increment: 1 } } });
  });
});
