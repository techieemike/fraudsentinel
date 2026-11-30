import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isEmail } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { OnboardingCrypto } from './onboarding-crypto';
import type { VerificationChannel } from '@prisma/client';

function html(value: unknown): string { return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!); }
function safeDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/(?:postgres(?:ql)?|redis|https?):\/\/[^\s]+/gi, '<redacted-endpoint>').replace(/Bearer\s+\S+/gi, 'Bearer <redacted>').slice(0, 240);
}
const purposes = ['INITIAL_ADMIN_INVITATION','MEMBER_INVITATION','CONTACT_VERIFICATION','ACCOUNT_APPROVED','ACCOUNT_REJECTED','ADMIN_APPLICATION_DECIDED'];
@Injectable()
export class OnboardingEmailWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OnboardingEmailWorker.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopping = false;
  private lastWarningAt = 0;
  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, @Optional() private readonly redis?: RedisService) {}
  onModuleInit() {
    if (!this.config.get('ONBOARDING_KEY')) return;
    if (this.config.get('NODE_ENV') === 'production' && !this.config.get('ONBOARDING_EMAIL_ENDPOINT') && !this.config.get('ONBOARDING_SMS_ENDPOINT')) return;
    this.schedule();
  }
  async onModuleDestroy() { this.stopping = true; clearTimeout(this.timer); await this.running; }
  private schedule() {
    this.timer = setTimeout(() => {
      this.running = Promise.all((['EMAIL','SMS'] as const).map(channel => {
        if (this.config.get('NODE_ENV') === 'production' && !this.config.get('ONBOARDING_' + channel + '_ENDPOINT')) return false;
        return this.deliverNext(channel);
      })).then(() => undefined).catch(error => {
        const now = Date.now();
        if (now - this.lastWarningAt < 30000) return;
        this.lastWarningAt = now;
        this.logger.warn('Onboarding delivery processing unavailable: ' + safeDetail(error));
      }).finally(() => { if (!this.stopping) this.schedule(); });
    }, 1000);
  }
  async deliverNext(channel: VerificationChannel = 'EMAIL'): Promise<boolean> {
    const setting = this.configuration(channel);
    return this.prisma.$transaction(async tx => {
      const candidates = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT id FROM public."OnboardingMessage" WHERE channel=$1::"VerificationChannel" AND "acceptedAt" IS NULL AND "failedAt" IS NULL AND "availableAt"<=clock_timestamp() ORDER BY "availableAt",id LIMIT 1 FOR UPDATE SKIP LOCKED', channel);
      if (!candidates.length) return false;
      const message = await tx.onboardingMessage.findUniqueOrThrow({ where: { id: candidates[0].id }, include: { invitation: { select: { revokedAt: true, org: { select: { isActive: true } } } } } });
      const now = new Date();
      const decision = message.purpose.startsWith('ACCOUNT_') || message.purpose === 'ADMIN_APPLICATION_DECIDED';
      if (!purposes.includes(message.purpose) || message.expiresAt <= now || !message.encryptedPayload ||
        !decision && (message.invitation.revokedAt || message.orgId !== null && !message.invitation.org?.isActive)) {
        await tx.onboardingMessage.update({ where: { id: message.id }, data: { failedAt: now, encryptedPayload: null } });
        await tx.auditLog.create({ data: { orgId: message.orgId, action: 'ONBOARDING_MESSAGE_EXPIRED_OR_CANCELLED', entity: 'OnboardingMessage', entityId: message.id } });
        return true;
      }
      let accepted = false, permanent = false;
      try {
        const payload = JSON.parse(setting.crypto.open(message.invitationId, message.encryptedPayload));
        if (typeof payload.to !== 'string' || !(channel === 'EMAIL' ? isEmail(payload.to) : /^\+[1-9]\d{1,14}$/.test(payload.to))) throw new Error('Invalid recipient');
        let subject = '', text = '', markup = '';
        if (message.purpose === 'CONTACT_VERIFICATION') {
          if (typeof payload.registrationId !== 'string' || !/^\d{6}$/.test(payload.code)) throw new Error('Invalid verification payload');
          const challenge = await tx.onboardingChallenge.findFirst({ where: { registrationId: payload.registrationId, channel, consumedAt: null, expiresAt: { gt: now },
            registration: { invitationId: message.invitationId, orgId: message.orgId, sessionExpiresAt: { gt: now } } } });
          if (!challenge || !setting.crypto.matches(challenge.codeDigest, payload.registrationId + ':' + channel, payload.code)) throw new Error('Replaced verification challenge');
          subject = 'FraudSentinel contact verification';
          text = 'Your FraudSentinel verification code is ' + payload.code + '. It expires in five minutes.';
          markup = '<h1>FraudSentinel</h1><p>' + html(text) + '</p>';
        } else {
          const url = new URL(payload.url);
          if (channel !== 'EMAIL' || url.origin !== setting.origin || url.username || url.password || url.search) throw new Error('Invalid message URL');
          if (decision) {
            if (url.pathname !== '/' || url.hash) throw new Error('Invalid login URL');
            subject = message.purpose === 'ACCOUNT_APPROVED' ? 'Your FraudSentinel Account Has Been Approved' :
              message.purpose === 'ACCOUNT_REJECTED' ? 'Your FraudSentinel Application Update' : 'FraudSentinel Administrator Application Decision';
            text = message.purpose === 'ACCOUNT_APPROVED'
              ? 'Hello ' + payload.name + ',\n\nYour FraudSentinel account has been reviewed and approved.\n\nOrganisation: ' + payload.organizationName +
                '\nRole: ' + payload.role + '\nAccount Status: Active\n\nYou can now sign in: ' + url.href +
                '\n\nEnter your registered email address or verified phone number, password and six-digit authenticator code.\n\nWelcome to FraudSentinel!\n\nFraudSentinel Team'
              : message.purpose === 'ACCOUNT_REJECTED'
                ? 'Hello ' + payload.name + ',\n\nYour FraudSentinel application was not approved. Contact your administrator for assistance.\n\nFraudSentinel Team'
                : 'Hello ' + payload.requesterName + ',\n\nThe ADMIN application for ' + payload.name + ' in ' + payload.organizationName + ' was ' + String(payload.decision).toLowerCase() + '.\nReview its status in FraudSentinel: ' + url.href;
            markup = '<h1>FraudSentinel</h1><div style="white-space:pre-line">' + html(text) + '</div>';
          } else {
            if (url.pathname !== '/onboarding' || !/^#[A-Za-z0-9_-]{43}$/.test(url.hash)) throw new Error('Invalid invitation URL');
            subject = message.purpose === 'INITIAL_ADMIN_INVITATION' ? 'Welcome to FraudSentinel — Activate Your Administrator Account' : 'Your FraudSentinel Invitation';
            text = 'Welcome to FraudSentinel. Complete your secure onboarding: ' + url.href + '\nVerify your email and phone, enroll an authenticator and await the required administrator approval. The invitation expires at ' + message.expiresAt.toISOString() + '.';
            markup = '<h1>Welcome to FraudSentinel</h1><p>Complete identity verification and authenticator setup. Dashboard access requires approval.</p><p><a href="' + html(url.href) + '">Continue onboarding</a></p>';
          }
        }
        if (!setting.endpoint) {
          if (!this.redis || this.config.get('NODE_ENV') === 'production') throw new Error('No delivery adapter');
          const capture = setting.crypto.seal(message.id, JSON.stringify({ channel, purpose: message.purpose, ...payload, subject, text, html: markup }));
          try {
            await this.redis.getClient().set('onboarding:local-inbox:' + message.id, capture, 'EX', Math.max(1, Math.floor((message.expiresAt.getTime() - Date.now()) / 1000)), 'NX');
            accepted = true;
          } catch { accepted = false; }
        } else {
          try {
            const response = await fetch(setting.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': message.id, ...(setting.token ? { Authorization: 'Bearer ' + setting.token } : {}) },
              body: JSON.stringify({ from: setting.sender, to: payload.to, subject: channel === 'EMAIL' ? subject : undefined, text, html: channel === 'EMAIL' ? markup : undefined }) });
            accepted = response.ok; permanent = !accepted && response.status >= 400 && response.status < 500 && ![408,425,429].includes(response.status);
            await response.body?.cancel().catch(() => undefined);
          } catch {}
        }
      } catch { permanent = true; }
      const attempts = message.attempts + 1, failed = !accepted && (permanent || attempts >= 5);
      await tx.onboardingMessage.update({ where: { id: message.id }, data: { attempts,
        ...(accepted ? { acceptedAt: now, encryptedPayload: null } : failed ? { failedAt: now, encryptedPayload: null } : { availableAt: new Date(Date.now() + 1000 * 2 ** attempts) }) } });
      await tx.auditLog.create({ data: { orgId: message.orgId, entity: 'OnboardingMessage', entityId: message.id,
        action: 'ONBOARDING_' + channel + (accepted ? '_ACCEPTED' : failed ? '_FAILED' : '_RETRY_SCHEDULED') } });
      return true;
    }, { timeout: 10000 });
  }
  private configuration(channel: VerificationChannel) {
    const configured = this.config.get<string>('ONBOARDING_' + channel + '_ENDPOINT');
    const crypto = new OnboardingCrypto(this.config.getOrThrow<string>('ONBOARDING_KEY'));
    const publicUrl = this.config.get<string>('APP_PUBLIC_URL') || this.config.get<string>('ONBOARDING_PUBLIC_URL') ||
      (this.config.get('NODE_ENV') !== 'production' ? this.config.get<string>('CORS_ORIGIN') : undefined);
    if (!publicUrl) throw new Error('Official URL missing');
    const app = new URL(publicUrl);
    if (app.username || app.password || app.search || app.hash || !(app.protocol === 'https:' || this.config.get('NODE_ENV') !== 'production' && app.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(app.hostname))) throw new Error('Invalid official URL');
    const endpoint = configured ? new URL(configured) : undefined;
    const token = this.config.get<string>('ONBOARDING_' + channel + '_TOKEN');
    const sender = this.config.get<string>('ONBOARDING_' + channel + '_FROM') || (this.config.get('NODE_ENV') !== 'production' ? channel === 'EMAIL' ? 'no-reply@fraudsentinel.invalid' : 'FraudSentinel' : '');
    if (endpoint) {
      const local = ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname);
      if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !sender ||
        !(channel === 'EMAIL' ? isEmail(sender) : /^[A-Za-z0-9+ ]{1,16}$/.test(sender)) ||
        (local ? this.config.get('NODE_ENV') === 'production' || endpoint.protocol !== 'http:' : endpoint.protocol !== 'https:' || !token || this.config.get('ONBOARDING_DELIVERY_ENABLED') !== 'true')) throw new Error('Delivery adapter is not approved/configured.');
    } else if (this.config.get('NODE_ENV') === 'production') throw new Error('Production delivery is not configured');
    return { endpoint, token, sender, crypto, origin: app.origin };
  }
}
