import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { newOnboardingToken, OnboardingCrypto, tokenDigest } from '../onboarding/onboarding-crypto';

export const RECOVERY_MESSAGE = 'If an eligible account exists, password recovery instructions will be queued.';

@Injectable()
export class PasswordRecoveryService {
  private readonly logger = new Logger(PasswordRecoveryService.name);
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService,
    private readonly config: ConfigService) {}

  private crypto() {
    return new OnboardingCrypto(createHash('sha256')
      .update('fraudsentinel/recovery/v1\0' + this.config.getOrThrow<string>('JWT_SECRET')).digest('hex'));
  }

  async limit(scope: string, identity: string, maximum: number): Promise<boolean> {
    const count = await this.redis.getClient().eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900); end; return n",
      1, 'recovery:limit:' + scope + ':' + tokenDigest(identity),
    );
    return Number(count) <= maximum;
  }

  async forgot(emailInput: string, ip: string) {
    try { return await this.issue(emailInput, ip); }
    catch {
      this.logger.warn('Password recovery request could not be queued.');
      return { message: RECOVERY_MESSAGE };
    }
  }

  private async issue(emailInput: string, ip: string) {
    const email = emailInput.trim().toLowerCase();
    const allowedIp = await this.limit('ip', ip, 20);
    const allowedEmail = await this.limit('email', email, 3);
    if (!allowedIp || !allowedEmail) return { message: RECOVERY_MESSAGE };
    const users = await this.prisma.user.findMany({
      where: { email: { equals: email, mode: 'insensitive' } }, take: 2,
      select: { id: true, email: true, isActive: true, activationStatus: true, orgId: true,
        org: { select: { isActive: true } } },
    });
    const user = users[0];
    if (users.length !== 1 || !user.isActive || user.activationStatus !== 'ACTIVE' ||
        (user.orgId !== null && !user.org?.isActive)) return { message: RECOVERY_MESSAGE };
    const base = new URL(this.config.get<string>('PASSWORD_RESET_PUBLIC_URL') ||
      this.config.getOrThrow<string>('CORS_ORIGIN'));
    if (base.username || base.password || base.search || base.hash ||
      (base.protocol !== 'https:' && !(this.config.get('NODE_ENV') !== 'production' &&
        base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
      throw new ServiceUnavailableException('Password recovery is unavailable.');
    }
    const token = newOnboardingToken();
    const url = new URL('/reset-password', base);
    url.hash = token;
    const id = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id = $1 FOR UPDATE', user.id);
      const eligible = await tx.user.findFirst({
        where: { id: user.id, isActive: true, activationStatus: 'ACTIVE',
          OR: [{ orgId: null }, { org: { isActive: true } }] }, select: { id: true },
      });
      if (!eligible) return;
      const now = new Date();
      await tx.passwordResetToken.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: now } });
      const record = await tx.passwordResetToken.create({
        data: { userId: user.id, tokenHash: tokenDigest(token), expiresAt: new Date(now.getTime() + 900_000) },
      });
      await tx.auditLog.create({ data: { orgId: user.orgId, userId: user.id, action: 'PASSWORD_RECOVERY_REQUESTED',
        entity: 'User', entityId: user.id } });
      return record.id;
    }, { isolationLevel: 'ReadCommitted' });
    if (id) await this.redis.getClient().set('recovery:mail:' + id, this.crypto().seal(id, JSON.stringify({
      to: user.email, url: url.href,
    })), 'EX', 900);
    return { message: RECOVERY_MESSAGE };
  }

  async reset(token: string, password: string, ip: string) {
    if (!await this.limit('reset', ip, 30)) throw new BadRequestException('Unable to reset password. Try again later.');
    if (!/^[A-Za-z0-9_-]{43}$/.test(token) || password.length < 16 || password.length > 128) {
      throw new BadRequestException('Use a valid recovery link and a password of 16–128 characters.');
    }
    const digest = tokenDigest(token);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: digest }, select: { userId: true } });
    if (!record) throw new BadRequestException('Recovery link is invalid or expired.');
    const hash = await argon2.hash(password);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id = $1 FOR UPDATE', record.userId);
      const user = await tx.user.findFirst({
        where: { id: record.userId, isActive: true, activationStatus: 'ACTIVE',
          OR: [{ orgId: null }, { org: { isActive: true } }] }, select: { id: true, orgId: true },
      });
      const consumed = user && await tx.passwordResetToken.updateMany({
        where: { tokenHash: digest, userId: user.id, consumedAt: null, expiresAt: { gt: new Date() } },
        data: { consumedAt: new Date() },
      });
      if (!user || !consumed || consumed.count !== 1) throw new BadRequestException('Recovery link is invalid or expired.');
      await tx.user.update({ where: { id: user.id }, data: { password: hash, authVersion: { increment: 1 } } });
      await tx.passwordResetToken.updateMany({ where: { userId: user.id, consumedAt: null }, data: { consumedAt: new Date() } });
      await tx.auditLog.create({ data: { orgId: user.orgId, userId: user.id, action: 'PASSWORD_RESET_COMPLETED',
        entity: 'User', entityId: user.id } });
    }, { isolationLevel: 'ReadCommitted' });
    return { message: 'Password updated. Sign in with your new password.' };
  }
}
