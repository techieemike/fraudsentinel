import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import * as QRCode from 'qrcode';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { authenticatorKey, newOnboardingToken, OnboardingCrypto, tokenDigest, totpCounter } from '../onboarding/onboarding-crypto';

interface MfaSession { userId: string; version: number; mode: 'ENROLL' | 'LOGIN'; }
@Injectable()
export class MfaService {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService, private readonly config: ConfigService) {}
  crypto() {
    const key = this.config.get<string>('MFA_ENCRYPTION_KEY');
    if (!key || !/^[a-f\d]{64}$/i.test(key)) throw new ServiceUnavailableException('Authenticator enrollment is unavailable.');
    return new OnboardingCrypto(key);
  }
  async limit(action: string, identity: string, maximum = 20) {
    const result = await this.redis.getClient().eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],900) end; return n", 1, 'mfa:limit:' + action + ':' + tokenDigest(identity));
    if (Number(result) > maximum) throw new UnauthorizedException('Too many authenticator attempts. Try again later.');
  }
  async begin(userId: string, version: number) {
    this.crypto();
    const existing = await this.prisma.mfaCredential.findFirst({ where: { userId, revokedAt: null } });
    const mode = existing?.enabledAt ? 'LOGIN' : 'ENROLL';
    const challenge = newOnboardingToken();
    await this.redis.getClient().set('mfa:session:' + tokenDigest(challenge), JSON.stringify({ userId, version, mode }), 'EX', 300);
    return { mfaRequired: true as const, mode, challenge, expiresIn: 300 };
  }
  async session(challenge: string): Promise<MfaSession> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new UnauthorizedException('Authenticator session is invalid or expired.');
    const raw = await this.redis.getClient().get('mfa:session:' + tokenDigest(challenge));
    if (!raw) throw new UnauthorizedException('Authenticator session is invalid or expired.');
    const session = JSON.parse(raw) as MfaSession;
    const user = await this.prisma.user.findUnique({ where: { id: session.userId }, include: { org: { select: { isActive: true } } } });
    if (!user || !user.isActive || user.activationStatus !== 'ACTIVE' || user.authVersion !== session.version || user.orgId && !user.org?.isActive) throw new UnauthorizedException('Authenticator session is invalid or expired.');
    return session;
  }
  async setup(challenge: string) {
    const session = await this.session(challenge);
    await this.limit('setup-user', session.userId, 10);
    if (session.mode !== 'ENROLL') throw new ConflictException('Authenticator is already enrolled.');
    return this.setupUser(session.userId, session.version);
  }
  async setupUser(userId: string, expectedVersion?: number) {
    const crypto = this.crypto();
    const credential = await this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', userId);
      if (expectedVersion !== undefined) {
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (!user.isActive || user.activationStatus !== 'ACTIVE' || user.authVersion !== expectedVersion) throw new UnauthorizedException('Sign in again.');
      }
      let current = await tx.mfaCredential.findFirst({ where: { userId, revokedAt: null } });
      if (current?.enabledAt) throw new ConflictException('Authenticator is already enrolled.');
      if (!current) {
        const id = newOnboardingToken();
        current = await tx.mfaCredential.create({ data: { id, userId, encryptedSecret: crypto.seal(id, randomBytes(20).toString('base64')) } });
      }
      return current;
    });
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    const secret = authenticatorKey(Buffer.from(crypto.open(credential.id, credential.encryptedSecret), 'base64'));
    const uri = 'otpauth://totp/' + encodeURIComponent('FraudSentinel:' + user.email) + '?' + new URLSearchParams({ secret, issuer: 'FraudSentinel', algorithm: 'SHA1', digits: '6', period: '30' });
    return { manualKey: secret, qrCode: await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', width: 240 }), expiresIn: 300 };
  }
  async confirmEnrollment(userId: string, code: string, transaction?: Prisma.TransactionClient, expectedVersion?: number) {
    await this.limit('enroll', userId, 10);
    const crypto = this.crypto();
    const codes = Array.from({ length: 10 }, () => randomBytes(16).toString('hex').match(/.{4}/g)!.join('-'));
    const confirm = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', userId);
      if (expectedVersion !== undefined) {
        const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
        if (!user.isActive || user.activationStatus !== 'ACTIVE' || user.authVersion !== expectedVersion) throw new UnauthorizedException('Sign in again.');
      }
      const credential = await tx.mfaCredential.findFirst({ where: { userId, revokedAt: null } });
      if (!credential || credential.enabledAt) throw new ConflictException('Enrollment is unavailable.');
      const counter = totpCounter(Buffer.from(crypto.open(credential.id, credential.encryptedSecret), 'base64'), code, Date.now(), credential.lastCounter);
      if (counter === null) throw new UnauthorizedException('Authenticator code is invalid, expired or already used.');
      await tx.mfaCredential.update({ where: { id: credential.id }, data: { enabledAt: new Date(), lastCounter: counter, recoveryHashes: codes.map(value => crypto.digest(userId + ':recovery', value.replaceAll('-', ''))) } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { orgId: true } });
      await tx.user.update({ where: { id: userId }, data: { authVersion: { increment: 1 } } });
      await tx.auditLog.create({ data: { orgId: user.orgId, userId, entity: 'User', entityId: userId, action: 'MFA_ENROLLED' } });
    };
    if (transaction) await confirm(transaction); else await this.prisma.$transaction(confirm);
    return { recoveryCodes: codes };
  }
  async enroll(challenge: string, code: string) {
    const session = await this.session(challenge);
    if (session.mode !== 'ENROLL') throw new ConflictException('Enrollment is unavailable.');
    const result = await this.confirmEnrollment(session.userId, code, undefined, session.version);
    // Enrollment invalidates all older sessions; require a fresh password/TOTP login.
    // authVersion already invalidates this enrollment challenge even if Redis cleanup fails.
    await this.redis.getClient().del('mfa:session:' + tokenDigest(challenge)).catch(() => undefined);
    return { ...result, message: 'Save your recovery codes privately. Sign in again with your password and a fresh authenticator code.' };
  }
  async verifyUser(tx: Prisma.TransactionClient, userId: string, code: string, recovery = false) {
    const credential = await tx.mfaCredential.findFirst({ where: { userId, revokedAt: null, enabledAt: { not: null } } });
    if (!credential) throw new UnauthorizedException('Authenticator verification is required.');
    const crypto = this.crypto();
    if (recovery) {
      const normalized = code.trim().toLowerCase().replaceAll('-', '');
      const hashes = Array.isArray(credential.recoveryHashes) ? credential.recoveryHashes.filter((value): value is string => typeof value === 'string') : [];
      const index = hashes.findIndex(hash => crypto.matches(hash, userId + ':recovery', normalized));
      if (index < 0) throw new UnauthorizedException('Recovery code is invalid or already used.');
      hashes.splice(index, 1);
      await tx.mfaCredential.update({ where: { id: credential.id }, data: { recoveryHashes: hashes } });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { orgId: true } });
      await tx.auditLog.create({ data: { orgId: user.orgId, userId, action: 'MFA_RECOVERY_CODE_USED', entity: 'User', entityId: userId } });
      await tx.user.update({ where: { id: userId }, data: { authVersion: { increment: 1 } } });
    } else {
      const counter = totpCounter(Buffer.from(crypto.open(credential.id, credential.encryptedSecret), 'base64'), code, Date.now(), credential.lastCounter);
      if (counter === null) throw new UnauthorizedException('Authenticator code is invalid, expired or already used.');
      await tx.mfaCredential.update({ where: { id: credential.id }, data: { lastCounter: counter } });
    }
    return credential.id;
  }
  async complete(challenge: string, code: string, recovery = false) {
    const session = await this.session(challenge);
    if (session.mode !== 'LOGIN') throw new UnauthorizedException('Complete authenticator enrollment first.');
    await this.limit('verify', session.userId, 20);
    const result = await this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', session.userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: session.userId } });
      if (!user.isActive || user.activationStatus !== 'ACTIVE' || user.authVersion !== session.version) throw new UnauthorizedException('Sign in again.');
      const credentialId = await this.verifyUser(tx, user.id, code, recovery);
      const consumed = await this.redis.getClient().eval("if redis.call('GET',KEYS[1]) then redis.call('DEL',KEYS[1]); return 1 end; return 0", 1, 'mfa:session:' + tokenDigest(challenge));
      if (Number(consumed) !== 1) throw new UnauthorizedException('Authenticator session has already been consumed.');
      await tx.auditLog.create({ data: { orgId: user.orgId, userId: user.id, action: 'LOGIN_MFA_COMPLETED', entity: 'User', entityId: user.id } });
      const current = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { authVersion: true } });
      return { userId: user.id, credentialId, version: current.authVersion };
    });
    return result;
  }
}
