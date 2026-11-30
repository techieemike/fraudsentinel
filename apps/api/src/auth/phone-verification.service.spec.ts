import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as argon2 from 'argon2';
import { PhoneVerificationService } from './phone-verification.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { PasswordRecoveryService } from './password-recovery.service';
import { OnboardingCrypto } from '../onboarding/onboarding-crypto';
jest.mock('argon2', () => ({ verify: jest.fn() }));

describe('Phone ownership verification', () => {
  const user = { id: 'actor', orgId: 'tenant', isActive: true, activationStatus: 'ACTIVE', org: { isActive: true }, authVersion: 0, password: 'hashed' };
  const tx = { $queryRawUnsafe: jest.fn(), user: { findUnique: jest.fn(), update: jest.fn() }, auditLog: { create: jest.fn() } };
  const prisma = { user: { findUnique: jest.fn(), findFirst: jest.fn() }, $transaction: jest.fn() };
  const redis = { set: jest.fn(), get: jest.fn(), eval: jest.fn(), del: jest.fn() };
  const limits = { limit: jest.fn() };
  const crypto = new OnboardingCrypto(createHash('sha256').update('fraudsentinel/phone-login/v1\0test-key').digest('hex'));
  function service(config = {}) { return new PhoneVerificationService(prisma as unknown as PrismaService,
    { getClient: () => redis } as unknown as RedisService, new ConfigService({ JWT_SECRET: 'test-key', NODE_ENV: 'test', ...config }), limits as unknown as PasswordRecoveryService); }
  beforeEach(() => {
    jest.resetAllMocks(); limits.limit.mockResolvedValue(true); prisma.user.findUnique.mockResolvedValue(user);
    tx.user.findUnique.mockResolvedValue(user); (argon2.verify as jest.Mock).mockResolvedValue(true);
    prisma.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx));
  });
  it('stores a hashed challenge and encrypted five-minute local SMS without enabling login', async () => {
    await expect(service().request('actor', '+2348012345678', 'password', 'ip')).resolves.toEqual({ status: 'QUEUED', expiresIn: 300 });
    const [, sealed] = redis.set.mock.calls[1]; const sms = JSON.parse(crypto.open('actor', sealed));
    expect(sms.code).toMatch(/^\d{6}$/);
    const challenge = JSON.parse(redis.set.mock.calls[0][1]);
    expect(challenge.digest).toBe(crypto.digest('actor:+2348012345678:0', sms.code));
    expect(redis.set.mock.calls[0].slice(2)).toEqual(['EX', 300]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('does not bypass missing production SMS configuration', async () => {
    await expect(service({ NODE_ENV: 'production' }).request('actor', '+2348012345678', 'password', 'ip')).rejects.toMatchObject({ status: 503 });
    expect(redis.eval).toHaveBeenCalled();
  });
  it('requires the current password', async () => {
    (argon2.verify as jest.Mock).mockResolvedValue(false);
    await expect(service().request('actor', '+2348012345678', 'wrong', 'ip')).rejects.toMatchObject({ status: 401 });
    expect(redis.set).not.toHaveBeenCalled();
  });
  it('rejects numbers already reserved by any other tenant', async () => {
    prisma.user.findFirst.mockResolvedValue({ id: 'other-tenant-user' });
    await expect(service().request('actor', '+2348012345678', 'password', 'ip')).rejects.toMatchObject({ status: 409 });
    expect(redis.set).not.toHaveBeenCalled();
  });
  it('refuses expired or exhausted challenges', async () => {
    redis.get.mockResolvedValue(null);
    await expect(service().confirm('actor', '123456', 'ip')).rejects.toMatchObject({ status: 400 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('binds the verified number, revokes older sessions and audits atomically', async () => {
    redis.get.mockResolvedValue(JSON.stringify({ phone: '+2348012345678', version: 0, digest: crypto.digest('actor:+2348012345678:0', '123456'), attempts: 0 }));
    redis.eval.mockResolvedValue(1);
    await service().confirm('actor', '123456', 'ip');
    expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'actor' }, data: { phone: '+2348012345678', phoneVerifiedNumber: '+2348012345678', phoneVerifiedAt: expect.any(Date), authVersion: { increment: 1 } } });
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: { orgId: 'tenant', userId: 'actor', action: 'LOGIN_PHONE_VERIFIED', entity: 'User', entityId: 'actor' } });
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain('123456');
  });
  it('rejects a challenge made before a password reset or other session revocation', async () => {
    redis.get.mockResolvedValue(JSON.stringify({ phone: '+2348012345678', version: 0, digest: crypto.digest('actor:+2348012345678:0', '123456'), attempts: 0 }));
    redis.eval.mockResolvedValue(1); tx.user.findUnique.mockResolvedValue({ ...user, authVersion: 1 });
    await expect(service().confirm('actor', '123456', 'ip')).rejects.toMatchObject({ status: 400 });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('does not report a committed verification as failed if local inbox cleanup fails', async () => {
    redis.get.mockResolvedValue(JSON.stringify({ phone: '+2348012345678', version: 0, digest: crypto.digest('actor:+2348012345678:0', '123456'), attempts: 0 }));
    redis.eval.mockResolvedValue(1); redis.del.mockRejectedValue(new Error('Redis unavailable after commit'));
    await expect(service().confirm('actor', '123456', 'ip')).resolves.toMatchObject({ message: expect.stringContaining('Phone verified') });
    expect(tx.user.update).toHaveBeenCalled(); expect(tx.auditLog.create).toHaveBeenCalled();
  });
});
