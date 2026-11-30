import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { isEmail } from 'class-validator';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { newOnboardingToken, OnboardingCrypto, tokenDigest } from './onboarding-crypto';

export interface InvitationActor { id: string; orgId: string | null; role: Role; }
export interface InvitationInput { role: Role; kind: 'INDIVIDUAL' | 'TEAM'; hours?: number; capacity?: number; email?: string; name?: string; phone?: string; orgId?: string; description?: string; }
const MEMBER_ROLES = new Set<Role>([Role.ANALYST, Role.MERCHANT_OWNER, Role.VIEWER]);
const COMPLETE = ['PENDING_APPROVAL', 'PENDING_PLATFORM_APPROVAL', 'ACTIVE', 'REJECTED', 'RECOVERY_ACKNOWLEDGMENT'] as const;
const HOUR = 3_600_000;

@Injectable()
export class InvitationService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}
  crypto() {
    const key = this.config.get<string>('ONBOARDING_KEY');
    if (!key) throw new ServiceUnavailableException('Onboarding encryption is not configured.');
    return new OnboardingCrypto(key);
  }
  publicUrl(path = '/onboarding') {
    const configured = this.config.get<string>('APP_PUBLIC_URL') || this.config.get<string>('ONBOARDING_PUBLIC_URL') ||
      (this.config.get('NODE_ENV') !== 'production' ? this.config.get<string>('CORS_ORIGIN') : undefined);
    if (!configured) throw new ServiceUnavailableException('Official application URL is not configured.');
    const url = new URL(configured);
    const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || local && url.protocol === 'http:' && this.config.get('NODE_ENV') !== 'production')) throw new ServiceUnavailableException('Official application URL is invalid.');
    return new URL(path, url);
  }
  private scope(actor: InvitationActor, input: InvitationInput): string | null {
    if (actor.role === Role.ADMIN && actor.orgId) {
      if (input.orgId !== undefined) throw new ForbiddenException('The organisation is assigned from your authenticated account.');
      if (!MEMBER_ROLES.has(input.role) && input.role !== Role.ADMIN) throw new ForbiddenException('This invitation role is not permitted.');
      return actor.orgId;
    }
    if (actor.role === Role.SUPER_ADMIN && actor.orgId === null) {
      if (input.role === Role.SUPER_ADMIN && input.orgId === undefined) return null;
      if (input.role === Role.ADMIN && input.orgId) return input.orgId;
    }
    throw new ForbiddenException('This invitation role or organisation is not permitted.');
  }
  private async create(tx: Prisma.TransactionClient, actor: InvitationActor, orgId: string | null,
    input: { role: Role; kind: 'INITIAL_ADMIN' | 'INDIVIDUAL' | 'TEAM'; hours: number; capacity: number; email?: string; name?: string; phone?: string; targetUserId?: string; description?: string }) {
    const token = newOnboardingToken();
    const link = this.publicUrl(); link.hash = token;
    const id = newOnboardingToken();
    const invitation = await tx.onboardingInvitation.create({ data: {
      id, orgId, issuerId: actor.id, targetUserId: input.targetUserId,
      role: input.role, kind: input.kind, tokenHash: tokenDigest(token),
      encryptedLink: this.crypto().seal(id, link.href), emailRestriction: input.email,
      nameRestriction: input.name, phoneRestriction: input.phone, description: input.description,
      maxRegistrations: input.capacity, expiresAt: new Date(Date.now() + input.hours * HOUR),
    } });
    if (input.email) await tx.onboardingMessage.create({ data: {
      orgId, invitationId: id, channel: 'EMAIL', purpose: input.kind === 'INITIAL_ADMIN' ? 'INITIAL_ADMIN_INVITATION' : 'MEMBER_INVITATION',
      expiresAt: invitation.expiresAt, deduplicationKey: 'invitation:' + id,
      encryptedPayload: this.crypto().seal(id, JSON.stringify({ to: input.email, name: input.name, url: link.href })),
    } });
    await this.audit(tx, actor, orgId, id, 'ONBOARDING_INVITATION_CREATED', { role: input.role, maximum: input.capacity });
    return { id, kind: invitation.kind, role: invitation.role, expiresAt: invitation.expiresAt, maxRegistrations: input.capacity, link: link.href };
  }
  async issueInitial(tx: Prisma.TransactionClient, actor: InvitationActor, account: { id: string; orgId: string; email: string }) {
    if (actor.role !== Role.SUPER_ADMIN || actor.orgId !== null) throw new ForbiddenException();
    const created = await this.create(tx, actor, account.orgId, { role: Role.ADMIN, kind: 'INITIAL_ADMIN', hours: 24, capacity: 1, email: account.email, targetUserId: account.id });
    return { id: created.id, expiresAt: created.expiresAt };
  }
  async issueMember(actor: InvitationActor, input: InvitationInput, transaction?: Prisma.TransactionClient) {
    const orgId = this.scope(actor, input);
    const hours = input.hours ?? 24;
    const maximum = Number(this.config.get('INVITATION_MAX_REGISTRATIONS') ?? 100);
    const capacity = input.kind === 'INDIVIDUAL' ? 1 : input.capacity ?? 1;
    const email = input.email?.trim().toLowerCase(), name = input.name?.trim(), phone = input.phone?.trim();
    if (!Number.isInteger(maximum) || maximum < 1 || maximum > 10000) throw new ServiceUnavailableException('Invitation limits are not configured.');
    if (!['INDIVIDUAL','TEAM'].includes(input.kind) || !Number.isInteger(hours) || hours < 1 || hours > 168 ||
      !Number.isInteger(capacity) || capacity < 1 || capacity > maximum || input.description && input.description.length > 500 ||
      input.kind === 'INDIVIDUAL' && (!email || !isEmail(email) || email.length > 254 || !name || name.length < 2 || name.length > 100 || !phone || !/^\+[1-9]\d{1,14}$/.test(phone)) ||
      input.kind === 'TEAM' && (email !== undefined || name !== undefined || phone !== undefined)) throw new BadRequestException('Provide valid invitation identity, role, capacity and expiration.');
    this.crypto(); this.publicUrl();
    const issue = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRawUnsafe('SELECT id FROM public."User" WHERE id=$1 FOR UPDATE', actor.id);
      const issuer = await tx.user.findUnique({ where: { id: actor.id }, select: { role: true, orgId: true, isActive: true } });
      if (!issuer?.isActive || issuer.role !== actor.role || issuer.orgId !== actor.orgId) throw new ForbiddenException();
      if (orgId) {
        const org = await tx.organization.findUnique({ where: { id: orgId }, select: { isActive: true } });
        if (!org?.isActive) throw new ForbiddenException('Select an existing active organisation.');
      }
      const recent = await tx.onboardingInvitation.count({ where: { issuerId: actor.id, createdAt: { gte: new Date(Date.now() - HOUR) } } });
      if (recent >= 20) throw new ConflictException('Invitation creation limit reached. Try later.');
      if (email) {
        if (await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, NOT: { activationStatus: 'PENDING_ACTIVATION' } }, select: { id: true } })) throw new ConflictException('This identity already has an account.');
        if (await tx.onboardingInvitation.findFirst({ where: { emailRestriction: email, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } })) throw new ConflictException('An invitation for these details already exists.');
      }
      return this.create(tx, actor, orgId, { role: input.role, kind: input.kind, hours, capacity, email, name, phone, description: input.description?.trim() });
    };
    return transaction ? issue(transaction) : this.prisma.$transaction(issue);
  }
  async issueUser(actor: InvitationActor, input: { name: string; email: string; phone: string; role: Role }) {
    const result = await this.issueMember(actor, { ...input, kind: 'INDIVIDUAL' });
    return { id: result.id, expiresAt: result.expiresAt, deliveryStatus: 'QUEUED' as const };
  }
  private readScope(actor: InvitationActor): Prisma.OnboardingInvitationWhereInput {
    if (actor.role === Role.SUPER_ADMIN && actor.orgId === null) return {};
    if (actor.role === Role.ADMIN && actor.orgId) return { orgId: actor.orgId };
    throw new ForbiddenException();
  }
  async list(actor: InvitationActor, page = 1) {
    const where = this.readScope(actor);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.onboardingInvitation.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 25, take: 25,
        include: { issuer: { select: { id: true, name: true } }, org: { select: { name: true } } } }),
      this.prisma.onboardingInvitation.count({ where }),
    ]);
    const data = await Promise.all(rows.map(async row => {
      const usage = await this.usage(this.prisma, row.id);
      return { id: row.id, role: row.role, kind: row.kind, organizationName: row.org?.name ?? 'FraudSentinel platform', creator: row.issuer, createdAt: row.createdAt,
        description: row.description, expiresAt: row.expiresAt, maxRegistrations: row.maxRegistrations, ...usage,
        remaining: Math.max(0, row.maxRegistrations - usage.reservedRegistrations),
        status: row.revokedAt ? 'REVOKED' : row.expiresAt <= new Date() ? 'EXPIRED' : usage.reservedRegistrations >= row.maxRegistrations ? 'EXHAUSTED' : 'ACTIVE',
        link: row.encryptedLink && (row.issuerId === actor.id || actor.role === Role.SUPER_ADMIN) ? this.crypto().open(row.id, row.encryptedLink) : undefined,
        canRevoke: row.issuerId === actor.id || actor.role === Role.SUPER_ADMIN };
    }));
    return { data, pagination: { page, pageSize: 25, total, totalPages: Math.ceil(total / 25) } };
  }
  async status(id: string, actor: InvitationActor) {
    const row = await this.prisma.onboardingInvitation.findFirst({ where: { id, ...this.readScope(actor) }, select: { id: true, role: true, expiresAt: true, revokedAt: true, maxRegistrations: true } });
    if (!row) throw new NotFoundException('Invitation is unavailable.');
    return { ...row, ...await this.usage(this.prisma, id) };
  }
  async revokeMember(id: string, actor: InvitationActor) {
    const where = this.readScope(actor);
    return this.prisma.$transaction(async tx => {
      const row = await tx.onboardingInvitation.findFirst({ where: { ...where, id } });
      if (!row || actor.role !== Role.SUPER_ADMIN && row.issuerId !== actor.id) throw new NotFoundException('Invitation is unavailable.');
      await tx.onboardingInvitation.update({ where: { id, orgId: row.orgId, ...(actor.role === Role.ADMIN ? { issuerId: actor.id } : {}) }, data: { revokedAt: row.revokedAt ?? new Date() } });
      if (!row.revokedAt) await this.audit(tx, actor, row.orgId, id, 'ONBOARDING_INVITATION_REVOKED');
    });
  }
  private digestToken(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundException('Invitation is unavailable.');
    return tokenDigest(token);
  }
  async usage(db: Prisma.TransactionClient, invitationId: string, excludeUserId?: string) {
    const now = new Date();
    const base = { invitationId, ...(excludeUserId ? { userId: { not: excludeUserId } } : {}) };
    const completedRegistrations = await db.onboardingRegistration.count({ where: { ...base, stage: { in: [...COMPLETE] } } });
    const reservedRegistrations = await db.onboardingRegistration.count({ where: { ...base, OR: [{ sessionExpiresAt: { gt: now } }, { stage: { in: [...COMPLETE] } }] } });
    return { completedRegistrations, reservedRegistrations };
  }
  private async available(db: Prisma.TransactionClient, tokenHash: string) {
    const row = await db.onboardingInvitation.findUnique({ where: { tokenHash }, include: {
      org: { select: { name: true, isActive: true } }, issuer: { select: { id: true, role: true, orgId: true, isActive: true } },
      targetUser: { select: { id: true, name: true, email: true, phone: true } },
    } });
    if (!row || row.orgId && !row.org?.isActive || !row.issuer.isActive) throw new NotFoundException('Invitation is unavailable.');
    if (row.revokedAt) throw new GoneException('Invitation has been revoked.');
    if (row.expiresAt <= new Date()) throw new GoneException('Invitation has expired.');
    if (row.role === Role.SUPER_ADMIN ? row.orgId !== null || row.issuer.role !== Role.SUPER_ADMIN : !row.orgId ||
      !(row.issuer.role === Role.SUPER_ADMIN && row.issuer.orgId === null || row.issuer.role === Role.ADMIN && row.issuer.orgId === row.orgId)) throw new GoneException('Invitation authority is no longer valid.');
    return row;
  }
  async inspect(token: string) {
    const row = await this.available(this.prisma, this.digestToken(token));
    const usage = await this.usage(this.prisma, row.id);
    return { organizationName: row.org?.name ?? 'FraudSentinel platform', role: row.role, kind: row.kind, expiresAt: row.expiresAt,
      emailRestricted: !!row.emailRestriction, ...usage,
      administrator: row.kind === 'INITIAL_ADMIN' && row.targetUser ? { name: row.targetUser.name, email: row.targetUser.email, phone: row.targetUser.phone } : undefined };
  }
  async register(input: { token: string; password: string; name: string; email: string; phone: string }) {
    const digest = this.digestToken(input.token), email = input.email.trim().toLowerCase(), name = input.name.trim(), phone = input.phone.trim();
    if (!isEmail(email) || email.length > 254 || name.length < 2 || name.length > 100 || !/^\+[1-9]\d{1,14}$/.test(phone) || input.password.length < 16 || input.password.length > 128) throw new BadRequestException('Provide valid identity details and a password of 16–128 characters.');
    const password = await argon2.hash(input.password);
    const session = newOnboardingToken();
    try {
      return await this.prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe('SELECT id FROM public."OnboardingInvitation" WHERE "tokenHash"=$1 FOR UPDATE', digest);
        const row = await this.available(tx, digest);
        if (row.emailRestriction && row.emailRestriction !== email || row.nameRestriction && row.nameRestriction !== name || row.phoneRestriction && row.phoneRestriction !== phone) throw new BadRequestException('The identity details do not match this invitation.');
        const existing = await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, include: { onboarding: true } });
        const initial = row.kind === 'INITIAL_ADMIN';
        if (initial && (!row.targetUser || row.targetUser.email.toLowerCase() !== email || row.targetUser.phone !== phone || row.targetUser.name !== name)) throw new BadRequestException('The identity details do not match this invitation.');
        if (existing && (existing.orgId !== row.orgId || existing.role !== row.role || existing.phone !== phone)) throw new ConflictException('This identity cannot register with this invitation.');
        if (existing && (!initial || existing.id !== row.targetUserId || existing.onboarding) &&
          (existing.isActive || existing.activationStatus !== 'PENDING_ACTIVATION' || existing.orgId !== row.orgId || existing.role !== row.role || existing.phone !== phone || !existing.onboarding || existing.onboarding.invitationId !== row.id || !await argon2.verify(existing.password, input.password))) throw new ConflictException('This identity cannot register with this invitation.');
        const previous = existing?.onboarding;
        const usage = await this.usage(tx, row.id, previous ? existing!.id : undefined);
        if (usage.reservedRegistrations >= row.maxRegistrations) throw new ConflictException('Invitation registration limit reached.');
        const now = new Date(), expires = new Date(Math.min(Date.now() + HOUR, row.expiresAt.getTime()));
        let userId: string;
        if (existing) {
          if (existing.isActive || existing.activationStatus !== 'PENDING_ACTIVATION') throw new ConflictException('This identity already has an account.');
          userId = existing.id;
          if (initial && !previous) await tx.user.update({ where: { id: userId, orgId: row.orgId, isActive: false, activationStatus: 'PENDING_ACTIVATION' }, data: { password } });
        } else {
          const user = await tx.user.create({ data: { orgId: row.orgId, role: row.role, name, email, phone, password, isActive: false, activationStatus: 'PENDING_ACTIVATION' } }); userId = user.id;
        }
        const registration = previous
          ? await tx.onboardingRegistration.update({ where: { id: previous.id }, data: { sessionHash: tokenDigest(session), sessionExpiresAt: expires } })
          : await tx.onboardingRegistration.create({ data: { orgId: row.orgId, invitationId: row.id, userId, sessionHash: tokenDigest(session), sessionExpiresAt: expires } });
        await tx.auditLog.create({ data: { orgId: row.orgId, userId, action: previous ? 'ONBOARDING_REGISTRATION_RESUMED' : 'ONBOARDING_REGISTRATION_STARTED', entity: 'OnboardingRegistration', entityId: registration.id } });
        return { session, sessionExpiresAt: expires, stage: registration.stage };
      }, { timeout: 15000 });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('Registration could not be created with these details.');
      throw error;
    }
  }
  async audit(tx: Prisma.TransactionClient, actor: InvitationActor, orgId: string | null, entityId: string, action: string, metadata?: Prisma.InputJsonValue) {
    return tx.auditLog.create({ data: { userId: actor.id, orgId, entity: 'OnboardingInvitation', entityId, action, metadata } });
  }
}
