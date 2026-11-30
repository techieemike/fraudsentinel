import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { OnboardingCrypto } from '../onboarding/onboarding-crypto';
import { PasswordRecoveryService } from './password-recovery.service';
import { normalizePhone } from './login-identifier';

@Injectable()
export class PhoneVerificationService {
  private readonly logger = new Logger(PhoneVerificationService.name);
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService,
    private readonly config: ConfigService, private readonly limits: PasswordRecoveryService) {}

  private crypto() { return new OnboardingCrypto(createHash('sha256').update('fraudsentinel/phone-login/v1\0' +
    this.config.getOrThrow<string>('JWT_SECRET')).digest('hex')); }

  private eligible(user: { isActive: boolean; activationStatus: string; orgId: string | null; org: { isActive: boolean } | null } | null) {
    return user && user.isActive && user.activationStatus === 'ACTIVE' && (user.orgId === null || user.org?.isActive);
  }

  async request(userId: string, phoneInput: string, password: string, ip: string) {
    const phone = normalizePhone(phoneInput);
    if (!phone) throw new BadRequestException('Use international E.164 format, including + and country code.');
    const allowed = await Promise.all([this.limits.limit('phone-user', userId, 3),
      this.limits.limit('phone-number', phone, 3), this.limits.limit('phone-ip', ip, 20)]);
    if (allowed.includes(false)) throw new BadRequestException('Too many verification requests. Try again later.');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { org: { select: { isActive: true } } } });
    if (!this.eligible(user) || !user || !await argon2.verify(user.password, password)) throw new UnauthorizedException('Unable to verify this request.');
    const collision = await this.prisma.user.findFirst({ where: { phone, id: { not: userId } }, select: { id: true } });
    if (collision) throw new ConflictException('Phone verification is unavailable for these details.');
    const crypto = this.crypto();
    const code = crypto.newCode();
    const context = `${userId}:${phone}:${user.authVersion}`;
    const data = JSON.stringify({ phone, version: user.authVersion, digest: crypto.digest(context, code), attempts: 0 });
    const redis = this.redis.getClient();
    await redis.set('phone-login:challenge:' + userId, data, 'EX', 300);
    const endpoint = this.config.get<string>('PHONE_LOGIN_SMS_ENDPOINT');
    try {
      if (endpoint && this.config.get('PHONE_LOGIN_SMS_ENABLED') === 'true') {
        const url = new URL(endpoint);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        const token = this.config.get<string>('PHONE_LOGIN_SMS_TOKEN');
        if (url.username || url.password || url.search || url.hash || (!local && !token) ||
          !(url.protocol === 'https:' || local && url.protocol === 'http:' && this.config.get('NODE_ENV') !== 'production')) throw new Error('Invalid SMS gateway');
        const response = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
          body: JSON.stringify({ to: phone, text: `Your FraudSentinel phone verification code is ${code}. It expires in 5 minutes.` }) });
        await response.body?.cancel().catch(() => undefined);
        if (!response.ok) throw new Error('SMS delivery failed');
      } else {
        if (this.config.get('NODE_ENV') === 'production') throw new Error('SMS gateway unavailable');
        await redis.set('phone-login:local-inbox:' + userId, crypto.seal(userId, JSON.stringify({ phone, code })), 'EX', 300);
      }
    } catch {
      // Do not remove a newer request's challenge if delivery for this one fails.
      await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0", 1, 'phone-login:challenge:' + userId, data);
      throw new ServiceUnavailableException('Phone verification delivery is unavailable.');
    }
    return { status: 'QUEUED', expiresIn: 300 };
  }

  async confirm(userId: string, code: string, ip: string) {
    if (!await this.limits.limit('phone-confirm', userId + ':' + ip, 30)) throw new BadRequestException('Too many verification attempts.');
    const redis = this.redis.getClient();
    const key = 'phone-login:challenge:' + userId;
    const raw = await redis.get(key);
    const invalid = () => new BadRequestException('Verification code is invalid or expired.');
    if (!raw || !/^\d{6}$/.test(code)) throw invalid();
    const challenge = JSON.parse(raw);
    const valid = this.crypto().matches(challenge.digest, `${userId}:${challenge.phone}:${challenge.version}`, code);
    const consumed = await redis.eval(`local raw=redis.call('GET',KEYS[1]); if raw~=ARGV[1] then return 0 end;
      local c=cjson.decode(raw); if c.attempts>=5 then return 0 end;
      if ARGV[2]=='1' then redis.call('DEL',KEYS[1]); return 1 end;
      c.attempts=c.attempts+1; redis.call('SET',KEYS[1],cjson.encode(c),'KEEPTTL'); return 0`, 1, key, raw, valid ? '1' : '0');
    if (Number(consumed) !== 1) throw invalid();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', userId);
        const user = await tx.user.findUnique({ where: { id: userId }, include: { org: { select: { isActive: true } } } });
        if (!user || !this.eligible(user) || user.authVersion !== challenge.version) throw invalid();
        await tx.user.update({ where: { id: userId }, data: { phone: challenge.phone,
          phoneVerifiedNumber: challenge.phone, phoneVerifiedAt: new Date(), authVersion: { increment: 1 } } });
        await tx.auditLog.create({ data: { orgId: user.orgId, userId, action: 'LOGIN_PHONE_VERIFIED', entity: 'User', entityId: userId } });
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('Phone verification is unavailable for these details.');
      throw error;
    }
    // The verification and session revocation have already committed. Optional delivery
    // cleanup must not turn that success into an error; the encrypted inbox expires anyway.
    try { await redis.del('phone-login:local-inbox:' + userId); }
    catch { this.logger.warn('Verified phone inbox cleanup unavailable; automatic expiry remains in effect.'); }
    return { message: 'Phone verified. Sign in again using your email or phone number.' };
  }
}
