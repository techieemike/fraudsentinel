import { ConflictException, GoneException, HttpException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, VerificationChannel } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OnboardingCrypto, tokenDigest } from './onboarding-crypto';

@Injectable()
export class ContactVerificationService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async request(session: string, channel: VerificationChannel) {
    const crypto = this.crypto();
    const endpoint = channel === 'EMAIL' ? 'ONBOARDING_EMAIL_ENDPOINT' : 'ONBOARDING_SMS_ENDPOINT';
    if (!this.config.get(endpoint) && this.config.get('NODE_ENV') === 'production') throw new ServiceUnavailableException('Verification delivery is unavailable.');
    return this.prisma.$transaction(async (tx) => {
      const registration = await this.lockSession(tx, session, channel);
      const now = new Date();
      const key = { registrationId: registration.id, channel };
      const previous = await tx.onboardingChallenge.findUnique({ where: { registrationId_channel: key } });
      if (previous && previous.resendAfter > now) {
        throw new HttpException('Wait 60 seconds between verification requests.', 429);
      }
      const code = crypto.newCode();
      const codeDigest = crypto.digest(`${registration.id}:${channel}`, code);
      const expiresAt = new Date(Math.min(now.getTime() + 300_000, registration.sessionExpiresAt!.getTime()));
      const fields = { codeDigest, expiresAt, resendAfter: new Date(now.getTime() + 60_000), attempts: 0, consumedAt: null };
      await tx.onboardingChallenge.upsert({
        where: { registrationId_channel: key }, create: { ...key, ...fields }, update: fields,
      });
      const to = channel === 'EMAIL' ? registration.user.email : registration.user.phone;
      if (!to) throw new ConflictException('Contact details are unavailable.');
      await tx.onboardingMessage.create({
        data: {
          orgId: registration.orgId, invitationId: registration.invitationId, channel,
          purpose: 'CONTACT_VERIFICATION', expiresAt,
          encryptedPayload: crypto.seal(registration.invitationId, JSON.stringify({
            to, code, registrationId: registration.id,
          })),
        },
      });
      await this.audit(tx, registration, 'ONBOARDING_CODE_QUEUED', channel);
      return { status: 'QUEUED', expiresAt, resendAfter: fields.resendAfter };
    }, { isolationLevel: 'ReadCommitted' });
  }

  async verify(session: string, channel: VerificationChannel, code: string) {
    const crypto = this.crypto();
    const result = await this.prisma.$transaction(async (tx) => {
      const registration = await this.lockSession(tx, session, channel);
      const now = new Date();
      const where = { registrationId_channel: { registrationId: registration.id, channel } };
      const challenge = await tx.onboardingChallenge.findUnique({ where });
      if (!challenge || challenge.consumedAt || challenge.expiresAt <= now || challenge.attempts >= 5) {
        return null;
      }
      if (!crypto.matches(challenge.codeDigest, `${registration.id}:${channel}`, code)) {
        await tx.onboardingChallenge.update({ where, data: { attempts: { increment: 1 } } });
        await this.audit(tx, registration, 'ONBOARDING_CODE_REJECTED', channel);
        return null;
      }
      const stage = channel === 'EMAIL' ? 'PHONE_VERIFICATION' : 'MFA_SETUP';
      await tx.onboardingChallenge.update({ where, data: { consumedAt: now } });
      await tx.onboardingRegistration.update({
        where: { id: registration.id },
        data: { stage, ...(channel === 'EMAIL' ? { emailVerifiedAt: now } : { phoneVerifiedAt: now }) },
      });
      if (channel === 'SMS') {
        await tx.user.update({ where: { id: registration.userId }, data: {
          phoneVerifiedAt: now, phoneVerifiedNumber: registration.user.phone,
        } });
      }
      await this.audit(tx, registration, 'ONBOARDING_CONTACT_VERIFIED', channel);
      return { stage };
    }, { isolationLevel: 'ReadCommitted' });
    if (!result) throw new UnauthorizedException('The code is invalid, expired, or exhausted. Request a new code.');
    return result;
  }

  private async lockSession(tx: Prisma.TransactionClient, session: string, channel: VerificationChannel) {
    const sessionHash = tokenDigest(session);
    await tx.$queryRaw`SELECT id FROM public."OnboardingRegistration" WHERE "sessionHash" = ${sessionHash} FOR UPDATE`;
    const registration = await tx.onboardingRegistration.findUnique({
      where: { sessionHash },
      include: { user: { select: { email: true, phone: true, isActive: true, activationStatus: true } },
        invitation: { select: { revokedAt: true, expiresAt: true, org: { select: { isActive: true } } } } },
    });
    const now = new Date();
    if (!registration || !registration.sessionExpiresAt || registration.sessionExpiresAt <= now ||
        registration.invitation.revokedAt || registration.invitation.expiresAt <= now ||
        registration.orgId !== null && !registration.invitation.org?.isActive || registration.user.isActive ||
        registration.user.activationStatus !== 'PENDING_ACTIVATION') {
      throw new GoneException('Onboarding session is unavailable.');
    }
    if (registration.stage !== (channel === 'EMAIL' ? 'EMAIL_VERIFICATION' : 'PHONE_VERIFICATION')) {
      throw new ConflictException('This contact verification step is unavailable.');
    }
    return registration;
  }

  private crypto() {
    const key = this.config.get<string>('ONBOARDING_KEY');
    if (!key) throw new ServiceUnavailableException('Verification is unavailable.');
    return new OnboardingCrypto(key);
  }

  private audit(tx: Prisma.TransactionClient, registration: { id: string; orgId: string | null; userId: string }, action: string, channel: VerificationChannel) {
    return tx.auditLog.create({ data: {
      orgId: registration.orgId, userId: registration.userId, entity: 'OnboardingRegistration',
      entityId: registration.id, action, metadata: { channel },
    } });
  }
}
