import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationService } from './invitation.service';
import { newOnboardingToken, OnboardingCrypto, tokenDigest } from './onboarding-crypto';

describe('InvitationService', () => {
  const key = 'ab'.repeat(32);
  const admin = { id: 'admin-a', orgId: 'a', role: Role.ADMIN };
  const platform = { id: 'platform', orgId: null, role: Role.SUPER_ADMIN };
  const tx = {
    $queryRawUnsafe: jest.fn(),
    onboardingInvitation: { count: jest.fn(), create: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    onboardingRegistration: { count: jest.fn(), create: jest.fn() },
    user: { create: jest.fn(), updateMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    organization: { findUnique: jest.fn() },
    onboardingMessage: { create: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { ...tx, $transaction: jest.fn() };
  const service = new InvitationService(prisma as unknown as PrismaService, new ConfigService({
    ONBOARDING_KEY: key, ONBOARDING_PUBLIC_URL: 'https://fraudsentinel.example',
  }));

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((callback: (db: typeof tx) => unknown) => callback(tx));
    tx.onboardingInvitation.count.mockResolvedValue(0);
    tx.onboardingInvitation.create.mockImplementation(async ({ data }) => ({ ...data }));
    tx.user.findUnique.mockResolvedValue({ ...admin, isActive: true });
    tx.organization.findUnique.mockResolvedValue({ isActive: true });
  });

  it('queues the bound initial-admin email and keeps the token out of invitation and audit records', async () => {
    await service.issueInitial(tx as unknown as Prisma.TransactionClient, platform, {
      id: 'pending-admin', orgId: 'a', email: 'admin@example.com',
    });
    const { data: message } = tx.onboardingMessage.create.mock.calls[0][0];
    const payload = JSON.parse(new OnboardingCrypto(key).open(message.invitationId, message.encryptedPayload));
    const token = new URL(payload.url).hash.slice(1);
    expect(tx.onboardingInvitation.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        orgId: 'a', issuerId: platform.id, targetUserId: 'pending-admin',
        kind: 'INITIAL_ADMIN', role: Role.ADMIN, maxRegistrations: 1, tokenHash: tokenDigest(token),
      }),
    }));
    expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(token);
  });

  it('issues a tenant-scoped team link with a capacity of 20 and 48-hour lifetime', async () => {
    const started = Date.now();
    const invite = await service.issueMember(admin, { kind: 'TEAM', role: Role.ANALYST, hours: 48, capacity: 20 });
    const { data } = tx.onboardingInvitation.create.mock.calls[0][0];
    expect(data).toMatchObject({ orgId: 'a', issuerId: admin.id, maxRegistrations: 20, role: Role.ANALYST });
    expect(data.tokenHash).toBe(tokenDigest(new URL(invite.link).hash.slice(1)));
    expect(data.expiresAt.getTime() - started).toBeGreaterThanOrEqual(48 * 3_600_000);
  });

  describe('issueUser', () => {
    const input = {
      name: ' Invited Analyst ', email: ' ANALYST@EXAMPLE.COM ',
      phone: ' +2348012345678 ', role: Role.ANALYST,
    };

    beforeEach(() => tx.organization.findUnique.mockResolvedValue({ isActive: true }));

    it('queues a single-use email-bound invitation with required contacts and creates no account or password', async () => {
      await expect(service.issueUser(admin, input)).resolves.toMatchObject({ id: expect.any(String), deliveryStatus: 'QUEUED' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const message = tx.onboardingMessage.create.mock.calls[0][0].data;
      const payload = JSON.parse(new OnboardingCrypto(key).open(message.invitationId, message.encryptedPayload));
      expect(payload).toMatchObject({ name: 'Invited Analyst', to: 'analyst@example.com' });
      expect(tx.onboardingInvitation.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          orgId: admin.orgId, role: Role.ANALYST, kind: 'INDIVIDUAL',
          emailRestriction: 'analyst@example.com', maxRegistrations: 1,
        }),
      }));
      expect(tx.user.create).not.toHaveBeenCalled();
      expect(tx.user.updateMany).not.toHaveBeenCalled();
      expect(JSON.stringify(tx.auditLog.create.mock.calls)).not.toContain(payload.url);
    });

    it.each([{ phone: '' }, { email: '' }, { role: Role.SUPER_ADMIN }])(
      'rejects missing contacts or privileged roles (%j)',
      async (change) => {
        await expect(service.issueUser(admin, { ...input, ...change })).rejects.toMatchObject({ status: change.role === Role.SUPER_ADMIN ? 403 : 400 });
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('rejects duplicate identities and never queues a second invitation', async () => {
      tx.user.findFirst.mockResolvedValue({ id: 'existing' });
      await expect(service.issueUser(admin, input)).rejects.toMatchObject({ status: 409 });
      expect(tx.onboardingMessage.create).not.toHaveBeenCalled();
    });

    it('denies non-administrators before writing', async () => {
      await expect(service.issueUser({ ...admin, role: Role.ANALYST }, input)).rejects.toMatchObject({ status: 403 });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  it('rejects privileged member roles and non-admin issuers before writing', async () => {
    await expect(service.issueMember(admin, { kind: 'TEAM', role: Role.SUPER_ADMIN })).rejects.toMatchObject({ status: 403 });
    await expect(service.issueMember({ ...admin, role: Role.ANALYST }, { kind: 'TEAM', role: Role.VIEWER }))
      .rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('revokes only a tenant administrator’s own invitation', async () => {
    tx.onboardingInvitation.findFirst.mockResolvedValue(null);
    await expect(service.revokeMember('foreign-invite', admin)).rejects.toMatchObject({ status: 404 });
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  describe('registration', () => {
    const token = newOnboardingToken();
    const input = {
      token, name: 'Tenant Analyst', email: 'analyst@example.com',
      phone: '+2348012345678', password: 'test-password-for-registration',
    };
    const invitation = {
      id: 'invite-a', orgId: 'a', kind: 'TEAM', role: 'ANALYST', maxRegistrations: 20,
      expiresAt: new Date(Date.now() + 120_000), revokedAt: null, emailRestriction: null,
      org: { name: 'Tenant A', isActive: true }, targetUser: null, issuer: { ...admin, isActive: true },
    };

    beforeEach(() => {
      tx.onboardingInvitation.findUnique.mockResolvedValue(invitation);
      tx.onboardingRegistration.count.mockResolvedValue(19);
      tx.onboardingRegistration.create.mockResolvedValue({ id: 'registration-a', stage: 'EMAIL_VERIFICATION' });
      tx.user.create.mockResolvedValue({ id: 'user-a' });
    });

    it('takes a row lock, creates an inactive tenant user, and stores only the session digest', async () => {
      const result = await service.register(input);
      expect(tx.$queryRawUnsafe).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), tokenDigest(token));
      expect(tx.user.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          orgId: 'a', role: 'ANALYST', email: input.email, isActive: false, activationStatus: 'PENDING_ACTIVATION',
          password: expect.stringMatching(/^\$argon2/),
        }),
      }));
      expect(tx.onboardingRegistration.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ orgId: 'a', sessionHash: tokenDigest(result.session) }),
      }));
      expect(result.stage).toBe('EMAIL_VERIFICATION');
    });

    it('rechecks capacity after locking and prevents the twenty-first reservation', async () => {
      tx.onboardingRegistration.count.mockResolvedValueOnce(19).mockResolvedValueOnce(20);
      await expect(service.register(input)).rejects.toMatchObject({ status: 409 });
      expect(tx.$queryRawUnsafe).toHaveBeenCalledTimes(1);
      expect(tx.user.create).not.toHaveBeenCalled();
    });

    it.each([
      [{ revokedAt: new Date() }, 410],
      [{ expiresAt: new Date(0) }, 410],
    ])('rejects an unavailable invitation (%j)', async (changes, status) => {
      tx.onboardingInvitation.findUnique.mockResolvedValue({ ...invitation, ...changes });
      await expect(service.inspect(token)).rejects.toMatchObject({ status });
    });
    it('rejects exhausted individual registration even when the invitation can be inspected', async () => {
      tx.onboardingInvitation.findUnique.mockResolvedValue({ ...invitation, kind: 'INDIVIDUAL', maxRegistrations: 1 });
      await expect(service.register(input)).rejects.toMatchObject({ status: 409 });
      expect(tx.user.create).not.toHaveBeenCalled();
    });
  });
});


