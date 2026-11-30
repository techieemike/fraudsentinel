
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { ProvisionTenantAdminDto } from './dto/provision-tenant-admin.dto';
import { InvitationService } from '../onboarding/invitation.service';
import { UpdateUserDto } from './dto/update-user.dto';

interface UserActor {
  id: string;
  email: string;
  name: string;
  role: Role;
  orgId: string | null;
}

const SAFE_USER_SELECT = {
  id: true,
  orgId: true,
  email: true,
  name: true,
  role: true,
  phone: true,
  avatar: true,
  isActive: true,
  activationStatus: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

const TENANT_USER_ROLES: Role[] = [
  Role.ANALYST,
  Role.MERCHANT_OWNER,
  Role.VIEWER,
];

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService, private readonly invitations: InvitationService) {}

  private requireTenantAdmin(actor: UserActor): string {
    if (actor.role !== Role.ADMIN || !actor.orgId) {
      throw new ForbiddenException(
        'Only an organisation ADMIN can perform this operation.',
      );
    }

    return actor.orgId;
  }

  private requirePlatformAdmin(actor: UserActor): void {
    if (actor.role !== Role.SUPER_ADMIN || actor.orgId !== null) {
      throw new ForbiddenException(
        'Only a platform SUPER_ADMIN can perform this operation.',
      );
    }
  }

  private assertTenantRole(role: Role): void {
    if (!TENANT_USER_ROLES.includes(role)) {
      throw new ForbiddenException(
        'Tenant administrators can only assign ANALYST, MERCHANT_OWNER or VIEWER roles.',
      );
    }
  }

  private async ensureActiveOrganization(orgId: string): Promise<void> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { isActive: true },
    });

    if (!organization || !organization.isActive) {
      throw new ForbiddenException(
        'This organisation is inactive or unavailable.',
      );
    }
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    input: {
      orgId: string;
      actorId: string;
      action: string;
      entityId: string;
      metadata?: Prisma.InputJsonValue;
      ipAddress?: string;
    },
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        orgId: input.orgId,
        userId: input.actorId,
        action: input.action,
        entity: 'User',
        entityId: input.entityId,
        metadata: input.metadata,
        ipAddress: input.ipAddress,
      },
    });
  }

  private handleDatabaseError(error: unknown): never {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(
        'A user with this email address already exists.',
      );
    }

    throw error;
  }

  async findAll(actor: UserActor) {
    const orgId = this.requireTenantAdmin(actor);

    await this.ensureActiveOrganization(orgId);

    return this.prisma.user.findMany({
      where: { orgId },
      select: SAFE_USER_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string, actor: UserActor) {
    const orgId = this.requireTenantAdmin(actor);

    await this.ensureActiveOrganization(orgId);

    const user = await this.prisma.user.findFirst({
      where: {
        id,
        orgId,
      },
      select: SAFE_USER_SELECT,
    });

    if (!user) {
      throw new NotFoundException('User not found.');
    }

    return user;
  }

  async create(
    dto: CreateUserDto,
    actor: UserActor,
    ipAddress?: string,
  ) {
    const orgId = this.requireTenantAdmin(actor);

    await this.ensureActiveOrganization(orgId);
    this.assertTenantRole(dto.role);

    const invitation = await this.invitations.issueUser(actor, {
      name: dto.name, email: dto.email, phone: dto.phone, role: dto.role,
    });
    return {
      invitation: {
        id: invitation.id,
        expiresAt: invitation.expiresAt,
        deliveryStatus: invitation.deliveryStatus,
      },
    };
  }

  async provisionTenantAdmin(orgId: string, dto: ProvisionTenantAdminDto, actor: UserActor, ipAddress?: string) {
    this.requirePlatformAdmin(actor);
    if (dto.role !== Role.ADMIN) throw new BadRequestException('Only ADMIN invitations can be provisioned here.');
    const invitation = await this.invitations.issueMember(actor, { orgId, role: Role.ADMIN, kind: 'INDIVIDUAL', capacity: 1, name: dto.name, email: dto.email, phone: dto.phone });
    return { invitation: { id: invitation.id, expiresAt: invitation.expiresAt, deliveryStatus: 'QUEUED' } };
  }

  async update(
    id: string,
    dto: UpdateUserDto,
    actor: UserActor,
    ipAddress?: string,
  ) {
    const orgId = this.requireTenantAdmin(actor);

    await this.ensureActiveOrganization(orgId);

    if (dto.name !== undefined || dto.email !== undefined || dto.phone !== undefined) {
      throw new ForbiddenException(
        'Administrators cannot change another user’s personal contact information.',
      );
    }
    if (dto.role === undefined) {
      throw new BadRequestException('Provide an authorised role change.');
    }

    if (dto.role !== undefined) {
      this.assertTenantRole(dto.role);
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM public."User" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`;
        const existing = await tx.user.findFirst({
          where: {
            id,
            orgId,
          },
          select: SAFE_USER_SELECT,
        });

        if (!existing) {
          throw new NotFoundException('User not found.');
        }

        if (existing.activationStatus === 'PENDING_ACTIVATION') {
          throw new ForbiddenException('An onboarding applicant’s assigned role cannot be changed before approval.');
        }

        if (
          existing.role === Role.ADMIN ||
          existing.role === Role.SUPER_ADMIN
        ) {
          throw new ForbiddenException(
            'Tenant administrators cannot modify platform or organisation administrator accounts.',
          );
        }

        const user = await tx.user.update({
          where: { id, orgId, role: { in: TENANT_USER_ROLES } },
          data: {
            role: dto.role,
          },
          select: SAFE_USER_SELECT,
        });

        await this.recordAudit(tx, {
          orgId,
          actorId: actor.id,
          action: 'USER_UPDATED',
          entityId: user.id,
          metadata: {
            changes: {
              role: dto.role,
            },
          },
          ipAddress,
        });

        return user;
      });
    } catch (error) {
      this.handleDatabaseError(error);
    }
  }

  async deactivate(
    id: string,
    actor: UserActor,
    ipAddress?: string,
  ) {
    if (id === actor.id) {
      throw new BadRequestException(
        'You cannot deactivate your own account.',
      );
    }

    return this.updateAccountStatus(
      id,
      false,
      actor,
      ipAddress,
    );
  }

  async activate(
    id: string,
    actor: UserActor,
    ipAddress?: string,
  ) {
    return this.updateAccountStatus(
      id,
      true,
      actor,
      ipAddress,
    );
  }

  private async updateAccountStatus(
    id: string,
    isActive: boolean,
    actor: UserActor,
    ipAddress?: string,
  ) {
    const orgId = this.requireTenantAdmin(actor);

    await this.ensureActiveOrganization(orgId);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public."User" WHERE id = ${id} AND "orgId" = ${orgId} FOR UPDATE`;
      const existing = await tx.user.findFirst({
        where: {
          id,
          orgId,
        },
        select: {
          id: true,
          role: true,
          isActive: true,
          activationStatus: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('User not found.');
      }

      if (
        existing.role === Role.ADMIN ||
        existing.role === Role.SUPER_ADMIN
      ) {
        throw new ForbiddenException(
          'Tenant administrators cannot change the status of platform or organisation administrator accounts.',
        );
      }

      if (existing.isActive === isActive) {
        throw new BadRequestException(
          `This user account is already ${isActive ? 'active' : 'inactive'}.`,
        );
      }

      if (isActive && existing.activationStatus !== 'ACTIVE') {
        throw new ConflictException(
          'This account must complete onboarding and approval before activation.',
        );
      }

      const user = await tx.user.update({
        where: {
          id,
          orgId,
          role: { in: TENANT_USER_ROLES },
          isActive: existing.isActive,
          ...(isActive ? { activationStatus: 'ACTIVE' as const } : {}),
        },
        data: { isActive },
        select: SAFE_USER_SELECT,
      });

      await this.recordAudit(tx, {
        orgId,
        actorId: actor.id,
        action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        entityId: user.id,
        metadata: {
          previousStatus: existing.isActive,
          newStatus: isActive,
        },
        ipAddress,
      });

      return user;
    });
  }
}
