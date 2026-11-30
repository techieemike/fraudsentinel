import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertTransactionOwnership, lockTransactionReview } from '../transactions/lock-transaction-review';
import { QueryEscalationsDto } from './dto/query-escalations.dto';
import { CreateEscalationDto } from './dto/create-escalation.dto';
import { EscalationDecisionDto } from './dto/escalation-decision.dto';
import { queueNotification } from '../notifications/notification-events';

interface TenantActor {
  id: string;
  role: Role;
  orgId: string | null;
}

const PENDING_ESCALATION_CONFLICT =
  'A pending escalation already exists for this transaction.';

function isPendingEscalationConflict(error: unknown): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }

  const target = error.meta?.target;
  return (
    target === 'Escalation_one_pending_per_transaction_idx' ||
    (Array.isArray(target) &&
      target.length === 2 &&
      target.includes('orgId') &&
      target.includes('transactionId'))
  );
}

const SAFE_ESCALATION_SELECT = {
  id: true,
  orgId: true,
  transactionId: true,
  originalRiskLevel: true,
  riskScore: true,
  aiExplanation: true,
  createdById: true,
  resolvedById: true,
  escalatedAt: true,
  resolvedAt: true,
  status: true,
  reason: true,
  resolution: true,
  createdAt: true,
  updatedAt: true,
  transaction: {
    select: {
      id: true,
      transactionRef: true,
      amount: true,
      currency: true,
      riskLevel: true,
      riskScore: true,
      reviewStatus: true,
    },
  },
  createdBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  resolvedBy: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.EscalationSelect;

@Injectable()
export class EscalationsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenantActor(actor: TenantActor): string {
    if (!actor.orgId) {
      throw new ForbiddenException(
        'Only tenant-level users can access escalation data.',
      );
    }

    return actor.orgId;
  }

  async findAll(
    dto: QueryEscalationsDto,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    const page = dto.page ?? 1;
    const pageSize = dto.pageSize ?? 25;
    const skip = (page - 1) * pageSize;

    const from = dto.from ? new Date(dto.from) : undefined;
    const to = dto.to ? new Date(dto.to) : undefined;

    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'The start date cannot be later than the end date.',
      );
    }

    const search = dto.search?.trim();

    const where: Prisma.EscalationWhereInput = {
      orgId,
      ...(dto.status ? { status: dto.status } : {}),
      ...(from || to
        ? {
            escalatedAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              {
                reason: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                transaction: {
                  transactionRef: {
                    contains: search,
                    mode: 'insensitive',
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [total, records] = await this.prisma.$transaction([
      this.prisma.escalation.count({ where }),
      this.prisma.escalation.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: pageSize,
        select: SAFE_ESCALATION_SELECT,
      }),
    ]);

    return {
      data: records,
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

  async findOne(id: string, actor: TenantActor) {
    const orgId = this.requireTenantActor(actor);

    const escalation = await this.prisma.escalation.findFirst({
      where: {
        id,
        orgId,
      },
      select: SAFE_ESCALATION_SELECT,
    });

    if (!escalation) {
      throw new NotFoundException('Escalation not found.');
    }

    return escalation;
  }

  async create(
    dto: CreateEscalationDto,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    if (actor.role !== Role.ANALYST) {
      throw new ForbiddenException(
        'Only tenant analysts can escalate transactions to administrators.',
      );
    }

    const reason = dto.reason?.trim();

    if (!reason || reason.length > 1000) {
      throw new BadRequestException(
        'An escalation note between 1 and 1000 characters is required.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, dto.transactionId, orgId);
      const transaction = await tx.transaction.findFirst({
        where: { id: dto.transactionId, orgId },
        select: {
          reviewStatus: true,
          riskLevel: true,
          riskScore: true,
          aiExplanation: true,
          acquiredById: true,
        },
      });

      if (!transaction) {
        throw new NotFoundException('Transaction not found.');
      }

      assertTransactionOwnership(
        transaction.acquiredById,
        actor.id,
      );

      const existing = await tx.escalation.findFirst({
        where: { transactionId: dto.transactionId, orgId, status: 'PENDING' },
        select: { id: true },
      });

      if (existing) {
        throw new ConflictException(PENDING_ESCALATION_CONFLICT);
      }

      if (
        !['OPEN', 'IN_PROGRESS', 'INVESTIGATED'].includes(
          transaction.reviewStatus,
        )
      ) {
        throw new ConflictException(
          'This transaction is unavailable for escalation.',
        );
      }

      if (!transaction.riskLevel) {
        throw new ConflictException(
          'The transaction must be risk classified before escalation.',
        );
      }

await tx.transaction.update({
        where: { id: dto.transactionId, orgId },
        data: {
          reviewStatus: 'ESCALATED',
          reviewedById: actor.id,
          reviewedAt: new Date(),
          reviewedNote: reason,
        },
      });

      const escalation = await tx.escalation.create({
        data: {
          orgId,
          transactionId: dto.transactionId,
          originalRiskLevel: transaction.riskLevel ?? 'LOW',
          riskScore: transaction.riskScore,
          aiExplanation: transaction.aiExplanation,
          createdById: actor.id,
          reason,
          status: 'PENDING',
        },
        select: SAFE_ESCALATION_SELECT,
      }).catch((error: unknown) => {
        if (isPendingEscalationConflict(error)) {
          throw new ConflictException(PENDING_ESCALATION_CONFLICT);
        }
        throw error;
      });

      const savedNote = await tx.investigationNote.create({
        data: {
          orgId,
          transactionId: dto.transactionId,
          escalationId: escalation.id,
          userId: actor.id,
          note: reason,
        },
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'INVESTIGATION_NOTE_CREATED',
          entity: 'InvestigationNote',
          entityId: savedNote.id,
          metadata: {
            transactionId: dto.transactionId,
            escalationId: escalation.id,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'ESCALATION_CREATED',
          entity: 'Escalation',
          entityId: escalation.id,
          metadata: {
            transactionId: dto.transactionId,
            reason,
          },
        },
      });

      if (actor.role === Role.ANALYST)
        await queueNotification(tx,orgId,dto.transactionId,{type:'ESCALATION_CREATED',eventKey:'escalation:'+escalation.id,escalationId:escalation.id});

      return escalation;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  async decide(
    id: string,
    dto: EscalationDecisionDto,
    actor: TenantActor,
  ) {
    if (actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant administrators can decide escalations.',
      );
    }

    const orgId = this.requireTenantActor(actor);
    const resolution = dto.resolution.trim();

    if (resolution.length < 5 || resolution.length > 2000) {
      throw new BadRequestException(
        'The resolution note must contain between 5 and 2000 characters.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.escalation.findFirst({
        where: {
          id,
          orgId,
        },
        select: {
          id: true,
          transactionId: true,
          status: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Escalation not found.');
      }

      if (existing.status !== 'PENDING') {
        throw new ConflictException(
          'This escalation has already received a decision.',
        );
      }

      await lockTransactionReview(tx, existing.transactionId, orgId);

      const transaction = await tx.transaction.findFirst({
        where: {
          id: existing.transactionId,
          orgId,
        },
        select: {
          acquiredById: true,
          reviewStatus: true,
        },
      });

      if (!transaction) {
        throw new NotFoundException('Transaction not found.');
      }

      assertTransactionOwnership(
        transaction.acquiredById,
        actor.id,
      );

      if (transaction.reviewStatus === 'CLOSED') {
        throw new ConflictException(
          'A closed transaction cannot be resolved again.',
        );
      }

      const decisionAt = new Date();

      const updated = await tx.escalation.updateMany({
        where: {
          id,
          orgId,
          status: 'PENDING',
        },
        data: {
          status: dto.decision,
          resolvedById: actor.id,
          resolvedAt: decisionAt,
          resolution,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'This escalation has already received a decision.',
        );
      }

      const transactionUpdated = await tx.transaction.updateMany({
        where: {
          id: existing.transactionId,
          orgId,
        },
        data: {
          reviewStatus: 'CLOSED',
          reviewedById: actor.id,
          reviewedAt: decisionAt,
          reviewedNote: resolution,
        },
      });

      if (transactionUpdated.count !== 1) {
        throw new NotFoundException(
          'The transaction associated with this escalation was not found.',
        );
      }

      await tx.auditLog.createMany({
        data: [
          {
            orgId,
            userId: actor.id,
            action:
              dto.decision === 'APPROVED'
                ? 'ESCALATION_APPROVED'
                : 'ESCALATION_REJECTED',
            entity: 'Escalation',
            entityId: id,
            metadata: {
              transactionId: existing.transactionId,
              decision: dto.decision,
              resolution,
              transactionReviewStatus: 'CLOSED',
            },
          },
          {
            orgId,
            userId: actor.id,
            action: 'TRANSACTION_REVIEW_CLOSED',
            entity: 'Transaction',
            entityId: existing.transactionId,
            metadata: {
              escalationId: id,
              decision: dto.decision,
              reviewStatus: 'CLOSED',
              resolution,
            },
          },
        ],
      });

      const escalation = await tx.escalation.findFirst({
        where: {
          id,
          orgId,
        },
        select: SAFE_ESCALATION_SELECT,
      });

      if (!escalation) {
        throw new NotFoundException('Escalation not found.');
      }

      await queueNotification(tx,orgId,existing.transactionId,{type:'ESCALATION_DECIDED',eventKey:'decision:'+id,escalationId:id});

      return escalation;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }
}
