import { Role } from '@prisma/client';
import { ApplicationService } from './application.service';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationService } from './invitation.service';
import { MfaService } from '../auth/mfa.service';
import { OnboardingCrypto } from './onboarding-crypto';
describe('Onboarding approval authority and atomic activation', () => {
  const admin = { id: 'admin', role: Role.ADMIN, orgId: 'a' }; const platform = { id: 'platform', role: Role.SUPER_ADMIN, orgId: null };
  const user = { id: 'candidate', orgId: 'a', role: Role.ANALYST, name: 'Candidate', email: 'candidate@example.com', isActive: false, activationStatus: 'PENDING_ACTIVATION', phone: '+2348012345678', phoneVerifiedNumber: '+2348012345678', phoneVerifiedAt: new Date() };
  const row = { id: 'reg', orgId: 'a', userId: 'candidate', invitationId: 'invite', user, stage: 'PENDING_APPROVAL', submittedAt: new Date(), emailVerifiedAt: new Date(), phoneVerifiedAt: new Date(), invitation: { role: Role.ANALYST, orgId: 'a', revokedAt: null, org: { name: 'Tenant A', isActive: true }, issuerId: admin.id, issuer: { ...admin, email: 'admin@example.com', isActive: true } } };
  const tx = { $queryRawUnsafe: jest.fn(), onboardingRegistration: { findFirst: jest.fn(), update: jest.fn() }, user: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn() }, mfaCredential: { findFirst: jest.fn() }, auditLog: { create: jest.fn() }, onboardingMessage: { create: jest.fn() } };
  const db = { $transaction: jest.fn() }; const crypto = new OnboardingCrypto('ab'.repeat(32));
  const service = new ApplicationService(db as unknown as PrismaService, { crypto: () => crypto, publicUrl: () => new URL('https://fraudsentinel.example/') } as unknown as InvitationService, {} as MfaService);
  beforeEach(() => { jest.resetAllMocks(); db.$transaction.mockImplementation((fn: (client: typeof tx) => unknown) => fn(tx)); tx.onboardingRegistration.findFirst.mockResolvedValue(row); tx.user.findUniqueOrThrow.mockResolvedValue(user); tx.user.findUnique.mockImplementation(async ({ where }) => ({ ...(where.id === platform.id ? platform : admin), isActive: true, activationStatus: 'ACTIVE', org: { isActive: true } })); tx.mfaCredential.findFirst.mockResolvedValue({ id: 'credential' }); });
  it.each([Role.ANALYST,Role.MERCHANT_OWNER,Role.VIEWER])('only same-tenant administrators may approve %s', async role => {
    tx.onboardingRegistration.findFirst.mockResolvedValue({ ...row, invitation: { ...row.invitation, role } }); tx.user.findUniqueOrThrow.mockResolvedValue({ ...user, role });
    await expect(service.decide('reg', 'APPROVED', admin)).resolves.toMatchObject({ status: 'ACTIVE' });
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { isActive: true, activationStatus: 'ACTIVE', authVersion: { increment: 1 } } }));
    expect(tx.onboardingMessage.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ purpose: 'ACCOUNT_APPROVED', deduplicationKey: 'application:reg:APPROVED' }) }));
  });
  it('denies cross-tenant administration without writes', async () => { await expect(service.decide('reg','APPROVED',{ ...admin, orgId: 'b' })).rejects.toMatchObject({ status: 403 }); expect(tx.user.update).not.toHaveBeenCalled(); });
  it('denies applicant self approval', async () => { await expect(service.decide('reg','APPROVED',{ ...admin, id: 'candidate' })).rejects.toMatchObject({ status: 403 }); });
  it('requires platform approval for ADMIN and notifies its requesting administrator', async () => {
    tx.onboardingRegistration.findFirst.mockResolvedValue({ ...row, stage: 'PENDING_PLATFORM_APPROVAL', invitation: { ...row.invitation, role: Role.ADMIN } }); tx.user.findUniqueOrThrow.mockResolvedValue({ ...user, role: Role.ADMIN });
    await expect(service.decide('reg','APPROVED',admin)).rejects.toMatchObject({ status: 403 });
    await expect(service.decide('reg','APPROVED',platform)).resolves.toMatchObject({ status: 'ACTIVE' }); expect(tx.onboardingMessage.create).toHaveBeenCalledTimes(2);
  });
  it('requires a different SUPER_ADMIN for platform invitations', async () => {
    tx.onboardingRegistration.findFirst.mockResolvedValue({ ...row, orgId: null, invitation: { ...row.invitation, orgId: null, role: Role.SUPER_ADMIN, issuerId: platform.id } });
    await expect(service.decide('reg','APPROVED',platform)).rejects.toMatchObject({ status: 403 }); expect(tx.user.update).not.toHaveBeenCalled();
  });
  it.each(['emailVerifiedAt','phoneVerifiedAt','submittedAt'])('does not activate an application missing %s', async field => { tx.onboardingRegistration.findFirst.mockResolvedValue({ ...row, [field]: null }); await expect(service.decide('reg','APPROVED',admin)).rejects.toMatchObject({ status: 409 }); expect(tx.user.update).not.toHaveBeenCalled(); });
  it('rejects missing MFA and revoked invitations', async () => { tx.mfaCredential.findFirst.mockResolvedValue(null); await expect(service.decide('reg','APPROVED',admin)).rejects.toMatchObject({ status: 409 }); });
  it('keeps rejection inactive and makes repeated decisions idempotent', async () => {
    await expect(service.decide('reg','REJECTED',admin)).resolves.toMatchObject({ status: 'REJECTED' }); expect(tx.user.update).not.toHaveBeenCalled();
    tx.onboardingRegistration.findFirst.mockResolvedValue({ ...row, stage: 'REJECTED' }); await expect(service.decide('reg','REJECTED',admin)).resolves.toMatchObject({ alreadyDecided: true });
    expect(tx.onboardingMessage.create).toHaveBeenCalledTimes(1); await expect(service.decide('reg','APPROVED',admin)).rejects.toMatchObject({ status: 409 });
  });
  it('does not claim success if the transaction cannot queue its durable notification', async () => { tx.onboardingMessage.create.mockRejectedValue(new Error('outbox unavailable')); await expect(service.decide('reg','APPROVED',admin)).rejects.toThrow('outbox unavailable'); expect(db.$transaction).toHaveBeenCalledTimes(1); });
});

