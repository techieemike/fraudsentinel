import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueryAuditLogsDto } from './dto/query-audit-logs.dto';
import { redactAuditMetadata } from './redact-audit-metadata';

interface PlatformAdmin {
  id: string;
  role: Role;
  orgId: string | null;
}

@Injectable()
export class AuditLogsService {
  constructor(private readonly prisma: PrismaService) {}

  private verifyAuditAdmin(actor: PlatformAdmin): void {
    if (!(actor.role === Role.SUPER_ADMIN && actor.orgId === null) &&
        !(actor.role === Role.ADMIN && actor.orgId)) {
      throw new ForbiddenException(
        'Only platform SUPER_ADMIN and tenant ADMIN accounts can view audit logs.',
      );
    }
  }

  async findAll(dto: QueryAuditLogsDto, actor: PlatformAdmin) {
    this.verifyAuditAdmin(actor);
    const tenant = actor.role === Role.ADMIN;
    if (tenant && (dto.scope === 'PLATFORM' || dto.orgId && dto.orgId !== actor.orgId)) {
      throw new ForbiddenException('Audit records are restricted to your organisation.');
    }
    if (dto.orgId && dto.scope === 'PLATFORM') throw new BadRequestException('Select an organisation or platform-level events.');

    const from = dto.from ? new Date(dto.from) : undefined;
    const to = dto.to ? new Date(dto.to) : undefined;

    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'The start date cannot be later than the end date.',
      );
    }

    if (to && /^\d{4}-\d{2}-\d{2}$/.test(dto.to ?? '')) {
      to.setUTCHours(23, 59, 59, 999);
    }

    const search = dto.search?.trim();

    const categoryEntities: Record<
      NonNullable<QueryAuditLogsDto['category']>,
      string[]
    > = {
      USER: ['User', 'Organization'],
      TRANSACTION: ['Transaction', 'Escalation', 'InvestigationNote'],
      SYSTEM: ['PlatformSetting'],
    };

    const where: Prisma.AuditLogWhereInput = {
      ...(tenant ? { orgId: actor.orgId! } : dto.orgId ? { orgId: dto.orgId } : dto.scope === 'PLATFORM' ? { orgId: null } : {}),
      ...(dto.category
        ? { entity: { in: categoryEntities[dto.category] } }
        : {}),
      ...(dto.action ? { action: dto.action } : {}),
      ...(dto.entity
        ? {
            AND: [
              { entity: dto.entity },
            ],
          }
        : {}),
      ...(dto.actorId ? { userId: dto.actorId } : {}),
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              {
                action: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                entity: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                entityId: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                user: {
                  is: {
                    name: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
              {
                user: {
                  is: {
                    email: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
              {
                org: {
                  is: {
                    name: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 25;
    const skip = (page - 1) * pageSize;

    const [total, records] = await this.prisma.$transaction([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
        select: {
          id: true,
          orgId: true,
          userId: true,
          action: true,
          entity: true,
          entityId: true,
          metadata: true,
          ipAddress: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: true,
            },
          },
          org: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      }),
    ]);

    return {
      data: records.map(record => ({ ...record, metadata: redactAuditMetadata(record.metadata) })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
        hasNextPage: page * pageSize < total,
        hasPreviousPage: page > 1,
      },
    };
  }
}
