
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationService } from '../onboarding/invitation.service';
import { CreateTenantDto } from './dto/create-tenant.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

interface PlatformAdmin {
  id: string;
  role: Role;
  orgId: string | null;
}

@Injectable()
export class TenantsService {
  constructor(private readonly prisma: PrismaService, private readonly invitations: InvitationService) {}

  private verifyPlatformAdmin(actor: PlatformAdmin): void {
    if (actor.role !== Role.SUPER_ADMIN || actor.orgId !== null) {
      throw new ForbiddenException(
        'Only the platform-level SUPER_ADMIN can manage tenants.',
      );
    }
  }

  private async recordAudit(
    tx: Prisma.TransactionClient,
    actor: PlatformAdmin,
    organizationId: string,
    action: string,
    metadata: Prisma.InputJsonValue,
    ipAddress?: string,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        orgId: organizationId,
        userId: actor.id,
        action,
        entity: 'Organization',
        entityId: organizationId,
        metadata,
        ipAddress: ipAddress ?? null,
      },
    });
  }

  async create(
    dto: CreateTenantDto,
    actor: PlatformAdmin,
    ipAddress?: string,
  ) {
    this.verifyPlatformAdmin(actor);

    // The required password column stores an unusable hash until password setup.
    const passwordHash = await argon2.hash(randomBytes(32));

    try {
      return await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name: dto.name,
            slug: dto.slug,
            email: dto.organizationEmail,
            phone: dto.organizationPhone,
          },
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        const administrator = await tx.user.create({
          data: {
            orgId: organization.id,
            name: dto.adminName,
            email: dto.adminEmail,
            password: passwordHash,
            phone: dto.adminPhone,
            role: Role.ADMIN,
            activationStatus: 'PENDING_ACTIVATION',
            isActive: false,
          },
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
          },
        });

        await this.recordAudit(
          tx,
          actor,
          organization.id,
          'ORGANIZATION_CREATED',
          {
            name: organization.name,
            slug: organization.slug,
          },
          ipAddress,
        );

        await tx.auditLog.create({
          data: {
            orgId: organization.id,
            userId: actor.id,
            action: 'TENANT_ADMIN_PROVISIONED',
            entity: 'User',
            entityId: administrator.id,
            metadata: {
              email: administrator.email,
              role: administrator.role,
              activationStatus: 'PENDING_ACTIVATION',
            },
            ipAddress: ipAddress ?? null,
          },
        });

        const invitation = await this.invitations.issueInitial(tx, actor, {
          id: administrator.id,
          orgId: organization.id,
          email: administrator.email,
        });
        return { ...organization, invitation: { ...invitation, deliveryStatus: 'QUEUED' as const } };
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const target = error.meta?.target;
        const fields = Array.isArray(target)
          ? target.map(String)
          : typeof target === 'string'
            ? [target]
            : [];

        if (fields.includes('email')) {
          throw new ConflictException(
            'An account with this administrator email already exists.',
          );
        }

        if (fields.includes('slug')) {
          throw new ConflictException(
            'An organisation with this slug already exists.',
          );
        }

        throw new ConflictException(
          'The organisation slug or administrator email is already in use.',
        );
      }

      throw error;
    }
  }
  async findAll(actor: PlatformAdmin) {
    this.verifyPlatformAdmin(actor);

    return this.prisma.organization.findMany({
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            merchants: true,
            transactions: true,
          },
        },
      },
    });
  }

  async findOne(id: string, actor: PlatformAdmin) {
    this.verifyPlatformAdmin(actor);

    const organization = await this.prisma.organization.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            users: true,
            merchants: true,
            transactions: true,
          },
        },
      },
    });

    if (!organization) {
      throw new NotFoundException('Organisation not found.');
    }

    return organization;
  }

  async update(
    id: string,
    dto: UpdateTenantDto,
    actor: PlatformAdmin,
    ipAddress?: string,
  ) {
    this.verifyPlatformAdmin(actor);

    if (dto.name === undefined && dto.slug === undefined) {
      throw new BadRequestException(
        'Provide at least one organisation field to update.',
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.organization.findUnique({
          where: { id },
          select: {
            id: true,
            name: true,
            slug: true,
          },
        });

        if (!existing) {
          throw new NotFoundException('Organisation not found.');
        }

        const updated = await tx.organization.update({
          where: { id },
          data: {
            ...(dto.name !== undefined ? { name: dto.name } : {}),
            ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
          },
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await this.recordAudit(
          tx,
          actor,
          id,
          'ORGANIZATION_UPDATED',
          {
            before: {
              name: existing.name,
              slug: existing.slug,
            },
            after: {
              name: updated.name,
              slug: updated.slug,
            },
          },
          ipAddress,
        );

        return updated;
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'An organisation with this slug already exists.',
        );
      }

      throw error;
    }
  }

  async suspend(
    id: string,
    actor: PlatformAdmin,
    ipAddress?: string,
  ) {
    return this.updateStatus(
      id,
      false,
      actor,
      'ORGANIZATION_SUSPENDED',
      ipAddress,
    );
  }

  async reactivate(
    id: string,
    actor: PlatformAdmin,
    ipAddress?: string,
  ) {
    return this.updateStatus(
      id,
      true,
      actor,
      'ORGANIZATION_REACTIVATED',
      ipAddress,
    );
  }

  private async updateStatus(
    id: string,
    isActive: boolean,
    actor: PlatformAdmin,
    action: string,
    ipAddress?: string,
  ) {
    this.verifyPlatformAdmin(actor);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.organization.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Organisation not found.');
      }

      if (existing.isActive === isActive) {
        return existing;
      }

      const updated = await tx.organization.update({
        where: { id },
        data: { isActive },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await this.recordAudit(
        tx,
        actor,
        id,
        action,
        {
          previousStatus: existing.isActive ? 'ACTIVE' : 'SUSPENDED',
          newStatus: isActive ? 'ACTIVE' : 'SUSPENDED',
        },
        ipAddress,
      );

      return updated;
    });
  }
}
