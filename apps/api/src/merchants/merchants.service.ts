import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

interface MerchantActor {
  id: string;
  role: Role;
  orgId: string | null;
}

@Injectable()
export class MerchantsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenant(actor: MerchantActor): string {
    if (!actor.orgId || actor.role === Role.SUPER_ADMIN) {
      throw new ForbiddenException(
        'Tenant merchant access is not available to this user.',
      );
    }

    return actor.orgId;
  }

  private requireAdmin(actor: MerchantActor): string {
    const orgId = this.requireTenant(actor);

    if (actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant administrators can manage merchant ownership.',
      );
    }

    return orgId;
  }

  private merchantScope(
    actor: MerchantActor,
  ): Prisma.MerchantWhereInput {
    const orgId = this.requireTenant(actor);

    if (actor.role === Role.MERCHANT_OWNER) {
      return {
        orgId,
        ownerships: {
          some: {
            orgId,
            userId: actor.id,
          },
        },
      };
    }

    if (
      actor.role === Role.ADMIN ||
      actor.role === Role.ANALYST ||
      actor.role === Role.VIEWER
    ) {
      return { orgId };
    }

    throw new ForbiddenException('Merchant access denied.');
  }

  async findAll(actor: MerchantActor) {
    return this.prisma.merchant.findMany({
      where: this.merchantScope(actor),
      select: {
        id: true,
        orgId: true,
        name: true,
        email: true,
        riskProfile: true,
        alertThreshold: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async findOne(id: string, actor: MerchantActor) {
    const merchant = await this.prisma.merchant.findFirst({
      where: {
        AND: [
          { id },
          this.merchantScope(actor),
        ],
      },
      select: {
        id: true,
        orgId: true,
        name: true,
        email: true,
        riskProfile: true,
        alertThreshold: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!merchant) {
      throw new NotFoundException('Merchant not found.');
    }

    return merchant;
  }

  async listOwners(merchantId: string, actor: MerchantActor) {
    const orgId = this.requireAdmin(actor);

    const merchant = await this.prisma.merchant.findFirst({
      where: { id: merchantId, orgId },
      select: { id: true },
    });

    if (!merchant) {
      throw new NotFoundException('Merchant not found.');
    }

    return this.prisma.merchantOwnership.findMany({
      where: { orgId, merchantId },
      select: {
        id: true,
        userId: true,
        createdAt: true,
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            isActive: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async assignOwner(
    merchantId: string,
    userId: string,
    actor: MerchantActor,
  ) {
    const orgId = this.requireAdmin(actor);

    if (!merchantId?.trim() || !userId?.trim()) {
      throw new BadRequestException(
        'Merchant ID and user ID are required.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const merchant = await tx.merchant.findFirst({
        where: { id: merchantId, orgId },
        select: { id: true },
      });

      if (!merchant) {
        throw new NotFoundException('Merchant not found.');
      }

      const owner = await tx.user.findFirst({
        where: {
          id: userId,
          orgId,
          role: Role.MERCHANT_OWNER,
          isActive: true,
        },
        select: { id: true },
      });

      if (!owner) {
        throw new BadRequestException(
          'The selected user must be an active merchant owner in this organisation.',
        );
      }

      const existing = await tx.merchantOwnership.findUnique({
        where: {
          orgId_merchantId_userId: {
            orgId,
            merchantId,
            userId,
          },
        },
      });

      if (existing) {
        throw new ConflictException(
          'This merchant is already assigned to the selected user.',
        );
      }

      const assignment = await tx.merchantOwnership.create({
        data: {
          orgId,
          merchantId,
          userId,
        },
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'MERCHANT_OWNER_ASSIGNED',
          entity: 'MerchantOwnership',
          entityId: assignment.id,
          metadata: {
            merchantId,
            ownerUserId: userId,
          },
        },
      });

      return assignment;
    });
  }

  async removeOwner(
    merchantId: string,
    userId: string,
    actor: MerchantActor,
  ) {
    const orgId = this.requireAdmin(actor);

    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.merchantOwnership.findUnique({
        where: {
          orgId_merchantId_userId: {
            orgId,
            merchantId,
            userId,
          },
        },
      });

      if (!assignment) {
        throw new NotFoundException(
          'Merchant ownership assignment not found.',
        );
      }

      await tx.merchantOwnership.delete({
        where: { id: assignment.id },
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'MERCHANT_OWNER_REMOVED',
          entity: 'MerchantOwnership',
          entityId: assignment.id,
          metadata: {
            merchantId,
            ownerUserId: userId,
          },
        },
      });

      return {
        success: true,
        merchantId,
        userId,
      };
    });
  }
}
