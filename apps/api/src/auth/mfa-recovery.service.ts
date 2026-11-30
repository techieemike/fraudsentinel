import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MfaService } from './mfa.service';
interface Actor { id: string; role: Role; orgId: string | null; }

@Injectable()
export class MfaRecoveryService {
  constructor(private readonly prisma: PrismaService, private readonly mfa: MfaService) {}
  async request(challenge: string, reason: string) {
    const session = await this.mfa.session(challenge);
    if (session.mode !== 'LOGIN') throw new ConflictException('Authenticator reset is unavailable.');
    if (reason.trim().length < 20 || reason.length > 1000) throw new BadRequestException('Describe the recovery request in 20–1000 characters.');
    await this.mfa.limit('reset-request', session.userId, 3);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', session.userId);
      const user = await tx.user.findUniqueOrThrow({ where: { id: session.userId } });
      if (!user.isActive || user.authVersion !== session.version) throw new ForbiddenException('Sign in again.');
      const existing = await tx.mfaResetRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } });
      if (existing) return { id: existing.id, status: 'PENDING' };
      const row = await tx.mfaResetRequest.create({ data: { userId: user.id, orgId: user.orgId, role: user.role, reason: reason.trim() } });
      await tx.auditLog.create({ data: { orgId: user.orgId, userId: user.id, action: 'MFA_RESET_REQUESTED', entity: 'MfaResetRequest', entityId: row.id } });
      return { id: row.id, status: row.status };
    });
  }
  private scope(actor: Actor): Prisma.MfaResetRequestWhereInput {
    if (actor.role === Role.SUPER_ADMIN && actor.orgId === null) return { role: { in: [Role.ADMIN, Role.SUPER_ADMIN] } };
    if (actor.role === Role.ADMIN && actor.orgId) return { orgId: actor.orgId, role: { in: [Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER] } };
    throw new ForbiddenException();
  }
  async list(actor: Actor) {
    const rows = await this.prisma.mfaResetRequest.findMany({ where: { ...this.scope(actor), status: 'PENDING' }, take: 100, orderBy: { createdAt: 'asc' } });
    return Promise.all(rows.map(async row => ({ ...row, user: await this.prisma.user.findUnique({ where: { id: row.userId }, select: { name: true, email: true, phone: true } }) })));
  }
  async decide(id: string, actor: Actor, code: string, approved: boolean, evidence: string) {
    this.scope(actor);
    if (evidence.trim().length < 30 || evidence.length > 1000) throw new BadRequestException('Document independent identity verification in 30–1000 characters. Never enter OTPs or recovery codes.');
    await this.mfa.limit('reset-decision', actor.id, 10);
    return this.prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT id FROM public."MfaResetRequest" WHERE id=$1 FOR UPDATE', id);
      const row = await tx.mfaResetRequest.findFirst({ where: { id, ...this.scope(actor) } });
      if (!row) throw new NotFoundException('Recovery request is unavailable.');
      if (row.userId === actor.id || row.firstApproverId === actor.id) throw new ForbiddenException('Independent approval is required.');
      if (row.status !== 'PENDING') throw new ConflictException('Recovery request has already been decided.');
      // Lock both identities in a consistent order before consuming approver TOTP or revoking credentials.
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id IN ($1,$2) ORDER BY id FOR UPDATE', actor.id, row.userId);
      const [approver, target] = await Promise.all([tx.user.findUniqueOrThrow({ where: { id: actor.id }, include: { org: true } }), tx.user.findUniqueOrThrow({ where: { id: row.userId } })]);
      if (!approver.isActive || approver.activationStatus !== 'ACTIVE' || approver.role !== actor.role || approver.orgId !== actor.orgId || approver.orgId && !approver.org?.isActive || target.role !== row.role || target.orgId !== row.orgId) throw new ForbiddenException('Account authority has changed.');
      await this.mfa.verifyUser(tx, actor.id, code);
      // Platform-administrator recovery requires TWO independent platform approvers.
      if (approved && row.role === Role.SUPER_ADMIN && !row.firstApproverId) {
        await tx.mfaResetRequest.update({ where: { id }, data: { firstApproverId: actor.id } });
        await tx.auditLog.create({ data: { orgId: row.orgId, userId: actor.id, entity: 'MfaResetRequest', entityId: id, action: 'MFA_RESET_FIRST_APPROVAL', metadata: { identityVerification: evidence.trim() } } });
        return { status: 'PENDING', requiresSecondIndependentApproval: true };
      }
      if (approved) {
        if (row.role === Role.SUPER_ADMIN) {
          const first = await tx.user.findUnique({ where: { id: row.firstApproverId! }, include: { mfaCredentials: { where: { revokedAt: null, enabledAt: { not: null } }, select: { id: true } } } });
          if (!first?.isActive || first.activationStatus !== 'ACTIVE' || first.role !== Role.SUPER_ADMIN || first.orgId !== null || !first.mfaCredentials.length) throw new ConflictException('First approver authority is no longer valid.');
        }
        await tx.mfaCredential.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date(), recoveryHashes: Prisma.JsonNull } });
        await tx.user.update({ where: { id: row.userId }, data: { authVersion: { increment: 1 } } });
      }
      const status = approved ? 'APPROVED' : 'REJECTED';
      await tx.mfaResetRequest.update({ where: { id }, data: { status, decidedAt: new Date(), decidedById: actor.id } });
      await tx.auditLog.create({ data: { orgId: row.orgId, userId: actor.id, entity: 'MfaResetRequest', entityId: id, action: 'MFA_RESET_' + status, metadata: { identityVerification: evidence.trim() } } });
      return { status };
    });
  }
}
