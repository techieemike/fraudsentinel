import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MfaService } from '../auth/mfa.service';
import { InvitationActor, InvitationService } from './invitation.service';
import { tokenDigest } from './onboarding-crypto';

const members: Role[] = [Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER];
@Injectable()
export class ApplicationService {
  constructor(private readonly prisma: PrismaService, private readonly invitations: InvitationService, private readonly mfa: MfaService) {}
  private async registration(tx: Prisma.TransactionClient, token: string, readStatus = false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new GoneException('Registration session is unavailable.');
    await tx.$queryRawUnsafe('SELECT id FROM public."OnboardingRegistration" WHERE "sessionHash"=$1 FOR UPDATE', tokenDigest(token));
    const row = await tx.onboardingRegistration.findUnique({ where: { sessionHash: tokenDigest(token) }, include: { user: true, invitation: { include: { org: true } } } });
    if (!row || !row.sessionExpiresAt || row.sessionExpiresAt <= new Date() || row.invitation.revokedAt || (!readStatus && (row.user.isActive || row.user.activationStatus !== 'PENDING_ACTIVATION')) || row.orgId !== row.user.orgId || row.orgId && !row.invitation.org?.isActive) throw new GoneException('Registration session is unavailable.');
    return row;
  }
  async status(token: string) {
    return this.prisma.$transaction(async tx => {
      const row = await this.registration(tx, token, true);
      return { stage: row.stage, emailVerified: !!row.emailVerifiedAt, phoneVerified: !!row.phoneVerifiedAt, role: row.invitation.role, organizationName: row.invitation.org?.name ?? 'FraudSentinel platform' };
    });
  }
  async setup(token: string) {
    const userId = await this.prisma.$transaction(async tx => {
      const row = await this.registration(tx, token);
      if (row.stage !== 'MFA_SETUP' || !row.emailVerifiedAt || !row.phoneVerifiedAt || row.invitation.expiresAt <= new Date()) throw new ConflictException('Complete identity verification first.');
      return row.userId;
    });
    return this.mfa.setupUser(userId);
  }
  async submit(token: string, code: string) {
    return this.prisma.$transaction(async tx => {
      const row = await this.registration(tx, token);
      if (row.stage !== 'MFA_SETUP' || !row.emailVerifiedAt || !row.phoneVerifiedAt || row.invitation.expiresAt <= new Date()) throw new ConflictException('Complete identity verification first.');
      const recovery = await this.mfa.confirmEnrollment(row.userId, code, tx);
      const stage = row.invitation.role === Role.ADMIN || row.invitation.role === Role.SUPER_ADMIN ? 'PENDING_PLATFORM_APPROVAL' : 'PENDING_APPROVAL';
      await tx.onboardingRegistration.update({ where: { id: row.id }, data: { stage, submittedAt: new Date() } });
      for (const action of ['ONBOARDING_REGISTRATION_SUBMITTED','ONBOARDING_APPROVAL_REQUESTED']) await tx.auditLog.create({ data: { orgId: row.orgId, userId: row.userId, entity: 'OnboardingRegistration', entityId: row.id, action, metadata: { requestedRole: row.invitation.role } } });
      return { ...recovery, stage, message: 'Your verified application is awaiting administrator approval. No dashboard access has been granted.' };
    }, { timeout: 15000 });
  }
  private scope(actor: InvitationActor): Prisma.OnboardingRegistrationWhereInput {
    if (actor.role === Role.SUPER_ADMIN && actor.orgId === null) return { invitation: { role: { in: [Role.ADMIN, Role.SUPER_ADMIN] } } };
    if (actor.role === Role.ADMIN && actor.orgId) return { orgId: actor.orgId };
    throw new ForbiddenException();
  }
  private authority(actor: InvitationActor, row: { userId: string; orgId: string | null; invitation: { role: Role; issuerId: string } }) {
    if (actor.id === row.userId) throw new ForbiddenException('Applicants cannot approve themselves.');
    const role = row.invitation.role;
    if (members.includes(role)) {
      if (actor.role !== Role.ADMIN || actor.orgId !== row.orgId) throw new ForbiddenException('Only an administrator of this organisation may decide this application.');
    } else {
      if (actor.role !== Role.SUPER_ADMIN || actor.orgId !== null) throw new ForbiddenException('Platform approval is required.');
      if (role === Role.SUPER_ADMIN && actor.id === row.invitation.issuerId) throw new ForbiddenException('A different SUPER_ADMIN must approve this invitation.');
    }
  }
  async list(actor: InvitationActor, state = 'PENDING', page = 1) {
    const stages = state === 'PENDING' ? ['PENDING_APPROVAL','PENDING_PLATFORM_APPROVAL'] as const : state === 'APPROVED' ? ['ACTIVE'] as const : ['REJECTED'] as const;
    if (!['PENDING','APPROVED','REJECTED'].includes(state)) throw new BadRequestException('Invalid application filter.');
    const where: Prisma.OnboardingRegistrationWhereInput = { ...this.scope(actor), stage: { in: [...stages] } };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.onboardingRegistration.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 25, take: 25,
        include: { user: { select: { id: true, name: true, email: true, phone: true, role: true, isActive: true, mfaCredentials: { where: { revokedAt: null, enabledAt: { not: null } }, select: { id: true } } } }, invitation: { include: { org: { select: { name: true } }, issuer: { select: { id: true, name: true, role: true } } } } } }),
      this.prisma.onboardingRegistration.count({ where }),
    ]);
    const data = await Promise.all(rows.map(async row => {
      let canDecide = false; try { this.authority(actor, row); canDecide = true; } catch {}
      const approver = row.decidedById ? await this.prisma.user.findUnique({ where: { id: row.decidedById }, select: { id: true, name: true, role: true } }) : null;
      return { id: row.id, stage: row.stage, role: row.invitation.role, organizationName: row.invitation.org?.name ?? 'FraudSentinel platform',
        applicant: { id: row.user.id, name: row.user.name, email: row.user.email, phone: row.user.phone }, emailVerified: !!row.emailVerifiedAt,
        phoneVerified: !!row.phoneVerifiedAt, mfaEnabled: row.user.mfaCredentials.length > 0, requestedBy: row.invitation.issuer,
        invitationId: row.invitationId, invitationKind: row.invitation.kind, submittedAt: row.submittedAt, decidedAt: row.decidedAt, approver, canDecide };
    }));
    return { data, pagination: { page, pageSize: 25, total, totalPages: Math.ceil(total / 25) } };
  }
  async decide(id: string, decision: 'APPROVED' | 'REJECTED', actor: InvitationActor, note?: string) {
    if (!['APPROVED','REJECTED'].includes(decision) || note && note.length > 1000) throw new BadRequestException('Invalid decision.');
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM public."OnboardingRegistration" WHERE id=$1 FOR UPDATE', id);
      const row = await tx.onboardingRegistration.findFirst({ where: { id, ...this.scope(actor) }, include: { user: true, invitation: { include: { org: true, issuer: { select: { id: true, name: true, email: true, role: true, orgId: true, isActive: true } } } } } });
      if (!row) throw new NotFoundException('Application is unavailable.');
      this.authority(actor, row);
      const targetStage = decision === 'APPROVED' ? 'ACTIVE' : 'REJECTED';
      if (row.stage === targetStage) return { status: targetStage, alreadyDecided: true };
      if (!['PENDING_APPROVAL','PENDING_PLATFORM_APPROVAL'].includes(row.stage)) throw new ConflictException('Application has already been decided or is incomplete.');
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', row.userId);
      const approver = await tx.user.findUnique({ where: { id: actor.id }, include: { org: { select: { isActive: true } } } });
      if (!approver?.isActive || approver.activationStatus !== 'ACTIVE' || approver.role !== actor.role || approver.orgId !== actor.orgId || approver.orgId && !approver.org?.isActive) throw new ForbiddenException('Approval authority has changed.');
      const user = await tx.user.findUniqueOrThrow({ where: { id: row.userId } });
      if (decision === 'APPROVED') {
        const credential = await tx.mfaCredential.findFirst({ where: { userId: user.id, enabledAt: { not: null }, revokedAt: null } });
        if (!row.submittedAt || !row.emailVerifiedAt || !row.phoneVerifiedAt || !credential || user.isActive || user.activationStatus !== 'PENDING_ACTIVATION' ||
          user.role !== row.invitation.role || user.orgId !== row.orgId || row.orgId !== row.invitation.orgId || row.invitation.revokedAt ||
          !row.invitation.issuer.isActive || (row.invitation.issuer.role === Role.SUPER_ADMIN ? row.invitation.issuer.orgId !== null : row.invitation.issuer.role !== Role.ADMIN || row.invitation.issuer.orgId !== row.orgId) || row.orgId && !row.invitation.org?.isActive || !user.phoneVerifiedAt || user.phoneVerifiedNumber !== user.phone) throw new ConflictException('Application no longer meets activation requirements.');
        await tx.user.update({ where: { id: user.id, orgId: row.orgId, role: row.invitation.role, isActive: false, activationStatus: 'PENDING_ACTIVATION' }, data: { isActive: true, activationStatus: 'ACTIVE', authVersion: { increment: 1 } } });
      }
      await tx.onboardingRegistration.update({ where: { id }, data: { stage: targetStage, decidedAt: new Date(), decidedById: actor.id } });
      await tx.auditLog.create({ data: { orgId: row.orgId, userId: actor.id, action: 'ONBOARDING_APPLICATION_' + decision, entity: 'OnboardingRegistration', entityId: id,
        metadata: { requestedRole: row.invitation.role, note: note?.trim() ?? '' } } });
      if (decision === 'APPROVED') await tx.auditLog.create({ data: { orgId: row.orgId, userId: actor.id, action: 'USER_ACTIVATED', entity: 'User', entityId: row.userId } });
      const organizationName = row.invitation.org?.name ?? 'FraudSentinel platform';
      const payload = { to: row.user.email, name: row.user.name, role: row.invitation.role, organizationName, url: this.invitations.publicUrl('/').href, decision };
      const expiresAt = new Date(Date.now() + 7 * 86400000);
      await tx.onboardingMessage.create({ data: { orgId: row.orgId, invitationId: row.invitationId, channel: 'EMAIL', purpose: 'ACCOUNT_' + decision,
        deduplicationKey: 'application:' + id + ':' + decision, expiresAt, encryptedPayload: this.invitations.crypto().seal(row.invitationId, JSON.stringify(payload)) } });
      if (row.invitation.role === Role.ADMIN && row.invitation.issuer.role === Role.ADMIN) {
        await tx.onboardingMessage.create({ data: { orgId: row.orgId, invitationId: row.invitationId, channel: 'EMAIL', purpose: 'ADMIN_APPLICATION_DECIDED',
          deduplicationKey: 'requester:' + id + ':' + decision, expiresAt, encryptedPayload: this.invitations.crypto().seal(row.invitationId, JSON.stringify({ ...payload, to: row.invitation.issuer.email, requesterName: row.invitation.issuer.name })) } });
      }
      await tx.auditLog.create({ data: { orgId: row.orgId, userId: actor.id, action: 'ONBOARDING_DECISION_NOTIFICATION_QUEUED', entity: 'OnboardingRegistration', entityId: id } });
      return { status: targetStage, alreadyDecided: false };
    }, { timeout: 15000 });
  }
}
