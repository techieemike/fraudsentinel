import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { ContactVerificationService } from './contact-verification.service';
import { OnboardingCrypto } from './onboarding-crypto';

describe('ContactVerificationService', () => {
  const key = 'ab'.repeat(32);
  const crypto = new OnboardingCrypto(key);
  const registration = {
    id: 'reg', orgId: 'tenant', invitationId: 'invite', userId: 'actor',
    sessionExpiresAt: new Date(Date.now() + 600_000), stage: 'EMAIL_VERIFICATION',
    user: { email: 'test@example.com', phone: '+2348012345678', isActive: false, activationStatus: 'PENDING_ACTIVATION' },
    invitation: { revokedAt: null, expiresAt: new Date(Date.now() + 600_000), org: { isActive: true } },
  };
  const client = {
    $queryRaw: jest.fn(),
    onboardingRegistration: { findUnique: jest.fn(), update: jest.fn() },
    onboardingChallenge: { findUnique: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    onboardingMessage: { create: jest.fn() },
    auditLog: { create: jest.fn() },
    user: { update: jest.fn() },
  };
  const prisma = { $transaction: async (callback: (tx: typeof client) => unknown) => callback(client) };
  const service = new ContactVerificationService(prisma as unknown as PrismaService, new ConfigService({
    ONBOARDING_KEY: key, ONBOARDING_EMAIL_ENDPOINT: 'http://localhost:4000', ONBOARDING_SMS_ENDPOINT: 'http://localhost:4000',
  }));

  beforeEach(() => {
    jest.resetAllMocks();
    client.onboardingRegistration.findUnique.mockResolvedValue(registration);
  });

  it('queues only encrypted code material and enforces the resend cooldown', async () => {
    await expect(service.request('session', 'EMAIL')).resolves.toMatchObject({ status: 'QUEUED' });
    const data = client.onboardingMessage.create.mock.calls[0][0].data;
    const { code } = JSON.parse(crypto.open('invite', data.encryptedPayload));
    expect(client.onboardingChallenge.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ codeDigest: crypto.digest('reg:EMAIL', code), attempts: 0 }),
    }));
    expect(JSON.stringify(client.auditLog.create.mock.calls)).not.toContain(code);
    client.onboardingChallenge.findUnique.mockResolvedValue({ resendAfter: new Date(Date.now() + 1000) });
    await expect(service.request('session', 'EMAIL')).rejects.toMatchObject({ status: 429 });
    expect(client.onboardingMessage.create).toHaveBeenCalledTimes(1);
  });

  it('records an incorrect attempt and never advances on an exhausted code', async () => {
    const challenge = { codeDigest: crypto.digest('reg:EMAIL', '123456'), expiresAt: new Date(Date.now() + 60_000), attempts: 4 };
    client.onboardingChallenge.findUnique.mockResolvedValueOnce(challenge).mockResolvedValueOnce({ ...challenge, attempts: 5 });
    await expect(service.verify('session', 'EMAIL', '654321')).rejects.toMatchObject({ status: 401 });
    await expect(service.verify('session', 'EMAIL', '123456')).rejects.toMatchObject({ status: 401 });
    expect(client.onboardingChallenge.update).toHaveBeenCalledTimes(1);
    expect(client.onboardingChallenge.update).toHaveBeenCalledWith(expect.objectContaining({ data: { attempts: { increment: 1 } } }));
    expect(client.onboardingRegistration.update).not.toHaveBeenCalled();
  });

  it('consumes an email code, advances to the phone step, and rejects replay', async () => {
    const challenge = { codeDigest: crypto.digest('reg:EMAIL', '123456'), expiresAt: new Date(Date.now() + 60_000), attempts: 0 };
    client.onboardingChallenge.findUnique.mockResolvedValue(challenge);
    await expect(service.verify('session', 'SMS', '123456')).rejects.toMatchObject({ status: 409 });
    await expect(service.verify('session', 'EMAIL', '123456')).resolves.toEqual({ stage: 'PHONE_VERIFICATION' });
    client.onboardingRegistration.findUnique.mockResolvedValue({ ...registration, stage: 'PHONE_VERIFICATION' });
    await expect(service.verify('session', 'EMAIL', '123456')).rejects.toMatchObject({ status: 409 });
  });

  it('rejects expired codes without writing', async () => {
    client.onboardingChallenge.findUnique.mockResolvedValue({ expiresAt: new Date(0), attempts: 0 });
    await expect(service.verify('session', 'EMAIL', '123456')).rejects.toMatchObject({ status: 401 });
    expect(client.onboardingChallenge.update).not.toHaveBeenCalled();
  });
  it('binds verified SMS ownership to the user phone without activating the account', async () => {
    client.onboardingRegistration.findUnique.mockResolvedValue({ ...registration, stage: 'PHONE_VERIFICATION' });
    client.onboardingChallenge.findUnique.mockResolvedValue({ codeDigest: crypto.digest('reg:SMS', '123456'),
      expiresAt: new Date(Date.now() + 60000), consumedAt: null, attempts: 0 });
    await expect(service.verify('session', 'SMS', '123456')).resolves.toEqual({ stage: 'MFA_SETUP' });
    expect(client.user.update).toHaveBeenCalledWith({ where: { id: 'actor' }, data: {
      phoneVerifiedAt: expect.any(Date), phoneVerifiedNumber: registration.user.phone,
    } });
  });
});
