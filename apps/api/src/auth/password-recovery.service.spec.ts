import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { PasswordRecoveryService, RECOVERY_MESSAGE } from './password-recovery.service';

describe('PasswordRecoveryService', () => {
  const user = { id: 'user', orgId: 'tenant', email: 'test@example.com', isActive: true,
    activationStatus: 'ACTIVE', org: { isActive: true } };
  const tx = {
    $queryRawUnsafe: jest.fn(), user: { findFirst: jest.fn(), update: jest.fn() },
    passwordResetToken: { updateMany: jest.fn(), create: jest.fn() }, auditLog: { create: jest.fn() },
  };
  const prisma = {
    user: { findMany: jest.fn() }, passwordResetToken: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  const redis = { eval: jest.fn(), set: jest.fn() };
  const service = new PasswordRecoveryService(prisma as unknown as PrismaService,
    { getClient: () => redis } as unknown as RedisService,
    new ConfigService({ JWT_SECRET: 'a'.repeat(64), CORS_ORIGIN: 'http://localhost:3001', NODE_ENV: 'test' }));
  beforeEach(() => {
    jest.resetAllMocks();
    redis.eval.mockResolvedValue(1);
    prisma.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx));
    tx.user.findFirst.mockResolvedValue(user);
    tx.passwordResetToken.create.mockResolvedValue({ id: 'reset' });
  });
  it('returns the same generic response for nonexistent and pending accounts', async () => {
    prisma.user.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...user, activationStatus: 'PENDING_ACTIVATION' }]);
    for (let n = 0; n < 2; n++) await expect(service.forgot(user.email, 'test')).resolves.toEqual({ message: RECOVERY_MESSAGE });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('stores a digest, queues an encrypted envelope and sets a 15-minute expiration', async () => {
    prisma.user.findMany.mockResolvedValue([user]);
    const start = Date.now();
    await expect(service.forgot(' TEST@EXAMPLE.COM ', 'test')).resolves.toEqual({ message: RECOVERY_MESSAGE });
    const data = tx.passwordResetToken.create.mock.calls[0][0].data;
    expect(data.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(start + 900000);
    expect(redis.set).toHaveBeenCalledWith('recovery:mail:reset', expect.any(String), 'EX', 900);
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(data.tokenHash);
  });
  it('does not create more tokens after the request limit', async () => {
    redis.eval.mockResolvedValue(100);
    await expect(service.forgot(user.email, 'test')).resolves.toEqual({ message: RECOVERY_MESSAGE });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
  it('keeps the generic response when delivery infrastructure is unavailable', async () => {
    prisma.user.findMany.mockResolvedValue([user]);
    redis.set.mockRejectedValue(new Error('Delivery unavailable'));
    await expect(service.forgot(user.email, 'test')).resolves.toEqual({ message: RECOVERY_MESSAGE });
  });
  it('rejects an expired or consumed token without updating a password', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({ userId: user.id });
    tx.passwordResetToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.reset('a'.repeat(43), 'long-test-password-value', 'test')).rejects.toMatchObject({ status: 400 });
    expect(tx.user.update).not.toHaveBeenCalled();
  });
  it('updates the hash, increments authVersion and consumes outstanding tokens in one transaction', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({ userId: user.id });
    tx.passwordResetToken.updateMany.mockResolvedValue({ count: 1 });
    await service.reset('a'.repeat(43), 'long-test-password-value', 'test');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: user.id }, data: { password: expect.stringMatching(/^\$argon2/), authVersion: { increment: 1 } },
    });
    expect(tx.passwordResetToken.updateMany).toHaveBeenCalledTimes(2);
  });
});
