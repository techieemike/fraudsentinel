import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Decision, Prisma, Role, ReviewStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { ReviewTransactionDto } from './dto/review-transaction.dto';
import { assertTransactionOwnership, lockTransactionReview } from './lock-transaction-review';
import { provenance } from './live-transactions.service';

interface TenantActor {
  id: string;
  role: Role;
  orgId: string | null;
}

const SAFE_TRANSACTION_SELECT = {
  id: true,
  orgId: true,
  merchantId: true,
  transactionRef: true,
  amount: true,
  currency: true,
  paymentChannel: true,
  country: true,
  riskScore: true,
  confidence: true,
  riskLevel: true,
  decision: true,
  decisionReason: true,
  modelVersion: true,
  aiExplanation: true,
  rawPayload: true,
  reviewStatus: true,
  acquiredById: true,
  acquiredAt: true,
  acquiredBy: {
    select: {
      id: true,
      name: true,
    },
  },
  reviewedById: true,
  reviewedAt: true,
  reviewedNote: true,
  transactionTimestamp: true,
  createdAt: true,
  updatedAt: true,
  merchant: {
    select: {
      id: true,
      name: true,
      email: true,
      riskProfile: true,
    },
  },
  fraudFeatures: {
    select: {
      id: true,
      signalType: true,
      signalValue: true,
      riskContribution: true,
    },
  },
  escalations: {
    select: {
      id: true,
      originalRiskLevel: true,
      riskScore: true,
      status: true,
      reason: true,
      escalatedAt: true,
      resolvedAt: true,
      createdBy: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
  },
  investigationNotes: {
    select: {
      id: true,
      note: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
  },
} satisfies Prisma.TransactionSelect;

function withEffectiveReviewStatus<T extends {
  reviewStatus: ReviewStatus;
  escalations: { status: string }[];
  rawPayload?: Prisma.JsonValue;
}>(transaction: T) {
  const {rawPayload,...safe}=transaction;
  return {...safe,provenance:provenance(rawPayload??null),reviewStatus:transaction.escalations.some(({status})=>status==='PENDING')?ReviewStatus.ESCALATED:transaction.reviewStatus};
}

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenantActor(actor: TenantActor): string {
    if (!actor.orgId) {
      throw new ForbiddenException(
        'Only tenant-level users can access transaction data.',
      );
    }

    return actor.orgId;
  }

  private buildInvestigationFilter(
    view: QueryTransactionsDto['investigationView'],
    actor: TenantActor,
    orgId: string,
  ): Prisma.TransactionWhereInput {
    const active: Prisma.TransactionWhereInput = {
      reviewStatus: {
        in: [
          ReviewStatus.OPEN,
          ReviewStatus.IN_PROGRESS,
          ReviewStatus.INVESTIGATED,
        ],
      },
      riskLevel: { not: null },
      escalations: {
        none: {
          orgId,
          status: 'PENDING',
        },
      },
    };

    const history: Prisma.TransactionWhereInput = {
      OR: [
        { acquiredById: { not: null } },
        { reviewedById: { not: null } },
        { reviewedAt: { not: null } },
        { reviewedNote: { not: null } },
        { investigationNotes: { some: { orgId } } },
        { escalations: { some: { orgId } } },
        { reviewStatus: ReviewStatus.INVESTIGATED },
      ],
    };

    switch (view) {
      case 'MY_INVESTIGATIONS':
        return { ...active, acquiredById: actor.id };

      case 'ACQUIRED':
        return { ...active, acquiredById: { not: null } };

      case 'UNASSIGNED':
        return {
          ...active,
          acquiredById: null,
        };

      case 'ALL_ACTIVE':
        return active;

      case 'INVESTIGATION_HISTORY':
        return history;

      case 'CLOSED_INVESTIGATIONS':
        return {
          AND: [
            history,
            {
              reviewStatus: ReviewStatus.CLOSED,
              escalations: {
                none: { orgId, status: 'PENDING' },
              },
            },
          ],
        };

      default:
        return {};
    }
  }

  async findAll(
    dto: QueryTransactionsDto,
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

    const pending = { status: 'PENDING' as const, orgId };
    const reviewFilter: Prisma.TransactionWhereInput = dto.reviewStatus === ReviewStatus.ESCALATED
      ? { OR: [{ reviewStatus: ReviewStatus.ESCALATED }, { escalations: { some: pending } }] }
      : dto.reviewStatus
        ? { reviewStatus: dto.reviewStatus, escalations: { none: pending } }
        : {};
    const dashboardFilter: Prisma.TransactionWhereInput =
      dto.dashboardView === 'PENDING_REVIEWS'
        ? {
            reviewStatus: {
              in: [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS, ReviewStatus.INVESTIGATED],
            },
            escalations: { none: pending },
          }
        : dto.dashboardView === 'INVESTIGATED'
          ? {
              OR: [
                { investigationNotes: { some: { orgId } } },
                { reviewStatus: ReviewStatus.INVESTIGATED },
              ],
            }
          : dto.dashboardView === 'NOT_YET_ESCALATED'
            ? {
                riskLevel: { in: ['HIGH', 'CRITICAL'] },
                reviewStatus: {
                  in: [
                    ReviewStatus.OPEN,
                    ReviewStatus.IN_PROGRESS,
                    ReviewStatus.INVESTIGATED,
                  ],
                },
                escalations: { none: { status: 'PENDING' } },
              }
            : dto.dashboardView === 'PENDING_ESCALATIONS'
              ? {
                  escalations: { some: pending },
                }
              : {};
    if (dto.investigationView && actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant administrators can use investigation workspace filters.',
      );
    }

    const investigationFilter = this.buildInvestigationFilter(
      dto.investigationView,
      actor,
      orgId,
    );

    const where: Prisma.TransactionWhereInput = {
      orgId,
      ...(actor.role === Role.MERCHANT_OWNER ? { merchant: { ownerships: { some: { orgId, userId: actor.id } } } } : {}),
      ...(dto.riskLevel ? { riskLevel: dto.riskLevel } : {}),
      AND: [
        reviewFilter,
        ...(dto.dashboardView ? [dashboardFilter] : []),
        ...(dto.investigationView ? [investigationFilter] : []),
      ],
      ...(dto.decision ? { decision: dto.decision } : {}),
      ...(dto.merchantId ? { merchantId: dto.merchantId } : {}),
      ...(from || to
        ? {
            transactionTimestamp: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              {
                transactionRef: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                merchant: {
                  name: {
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
      this.prisma.transaction.count({ where }),
      this.prisma.transaction.findMany({
        where,
        orderBy: dto.investigationView
          ? [
              { riskLevel: { sort: 'desc', nulls: 'last' } },
              { createdAt: 'desc' },
              { id: 'desc' },
            ]
          : [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
        select: SAFE_TRANSACTION_SELECT,
      }),
    ]);

    return {
      data: records.map(withEffectiveReviewStatus),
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

    const transaction = await this.prisma.transaction.findFirst({
      where: {
        id,
        orgId,
        ...(actor.role === Role.MERCHANT_OWNER ? { merchant: { ownerships: { some: { orgId, userId: actor.id } } } } : {}),
      },
      select: SAFE_TRANSACTION_SELECT,
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found.');
    }

    return withEffectiveReviewStatus(transaction);
  }

  async reopenTransaction(
    id: string,
    reason: string,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    if (
      actor.role !== Role.ADMIN &&
      actor.role !== Role.ANALYST
    ) {
      throw new ForbiddenException(
        'Only tenant administrators and analysts can reopen transactions.',
      );
    }

    const cleanReason =
      typeof reason === 'string' ? reason.trim() : '';

    if (!cleanReason || cleanReason.length > 1000) {
      throw new BadRequestException(
        'A reopening reason of 1 to 1000 characters is required.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, id, orgId);

      const existing = await tx.transaction.findFirst({
        where: { id, orgId },
        select: {
          reviewStatus: true,
          riskLevel: true,
          decision: true,
          reviewedById: true,
          reviewedAt: true,
          reviewedNote: true,
          acquiredById: true,
          acquiredAt: true,
          escalations: {
            select: { id: true },
            take: 1,
          },
          investigationNotes: {
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!existing) {
        throw new NotFoundException(
          'Transaction not found.',
        );
      }

      if (
        existing.reviewStatus !== ReviewStatus.CLOSED ||
        existing.riskLevel !== 'LOW' ||
        existing.decision !== Decision.ALLOW
      ) {
        throw new ConflictException(
          'Only automatically closed LOW-risk allowed transactions can be reopened.',
        );
      }

      if (
        existing.reviewedById !== null ||
        existing.reviewedAt !== null ||
        existing.reviewedNote !== null ||
        existing.acquiredById !== null ||
        existing.acquiredAt !== null ||
        existing.escalations.length > 0 ||
        existing.investigationNotes.length > 0
      ) {
        throw new ConflictException(
          'Transactions with previous manual review or acquisition history cannot be reopened.',
        );
      }

      const previousManualActivity =
        await tx.auditLog.findFirst({
          where: {
            orgId,
            entity: 'Transaction',
            entityId: id,
            action: {
              in: [
                'TRANSACTION_REVIEWED',
                'TRANSACTION_REVIEW_CLOSED',
                'TRANSACTION_ACQUIRED',
                'TRANSACTION_RELEASED',
                'TRANSACTION_REOPENED',
              ],
            },
          },
          select: { id: true },
        });

      if (previousManualActivity) {
        throw new ConflictException(
          'This transaction has previous manual review activity.',
        );
      }

      const reopenedAt = new Date();

      const updated = await tx.transaction.update({
        where: { id, orgId },
        data: {
          reviewStatus: ReviewStatus.IN_PROGRESS,
          reviewedBy: {
            connect: { id: actor.id, orgId },
          },
          reviewedAt: reopenedAt,
          reviewedNote: cleanReason,
          ...(actor.role === Role.ADMIN
            ? {
                acquiredBy: {
                  connect: { id: actor.id, orgId },
                },
                acquiredAt: reopenedAt,
              }
            : {}),
        },
        select: SAFE_TRANSACTION_SELECT,
      });

      await tx.investigationNote.create({
        data: {
          orgId,
          transactionId: id,
          userId: actor.id,
          note: cleanReason,
        },
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'TRANSACTION_REOPENED',
          entity: 'Transaction',
          entityId: id,
          metadata: {
            reason: cleanReason,
            previousStatus: existing.reviewStatus,
            reviewStatus: ReviewStatus.IN_PROGRESS,
            riskLevel: existing.riskLevel,
            decision: existing.decision,
            reopenedAt: reopenedAt.toISOString(),
            acquiredById:
              actor.role === Role.ADMIN ? actor.id : null,
          },
        },
      });

      if (actor.role === Role.ADMIN) {
        await tx.auditLog.create({
          data: {
            orgId,
            userId: actor.id,
            action: 'TRANSACTION_ACQUIRED',
            entity: 'Transaction',
            entityId: id,
            metadata: {
              acquiredById: actor.id,
              acquiredAt: reopenedAt.toISOString(),
              previousStatus: existing.reviewStatus,
              reviewStatus: ReviewStatus.IN_PROGRESS,
              riskLevel: existing.riskLevel,
              pendingEscalation: false,
              source: 'REOPENING',
            },
          },
        });
      }

      const refreshed = await tx.transaction.findFirst({
        where: { id, orgId },
        select: SAFE_TRANSACTION_SELECT,
      });

      return withEffectiveReviewStatus(
        refreshed ?? updated,
      );
    }, {
      isolationLevel:
        Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async acquireTransaction(
    id: string,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    if (actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant administrators can acquire transactions.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, id, orgId);

      const existing = await tx.transaction.findFirst({
        where: { id, orgId },
        select: {
          reviewStatus: true,
          riskLevel: true,
          acquiredById: true,
          acquiredAt: true,
          escalations: {
            where: { orgId, status: 'PENDING' },
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!existing) {
        throw new NotFoundException('Transaction not found.');
      }

      if (existing.reviewStatus === ReviewStatus.CLOSED) {
        throw new ConflictException(
          'A closed transaction cannot be acquired.',
        );
      }

      if (!existing.riskLevel) {
        throw new ConflictException(
          'The transaction must be risk classified before acquisition.',
        );
      }

      if (existing.acquiredById) {
        throw new ConflictException(
          existing.acquiredById === actor.id
            ? 'You have already acquired this transaction.'
            : 'This transaction is already acquired by another administrator.',
        );
      }

      const pendingEscalation = existing.escalations.length > 0;

      if (
        existing.reviewStatus === ReviewStatus.ESCALATED &&
        !pendingEscalation
      ) {
        throw new ConflictException(
          'The escalated transaction has no pending escalation.',
        );
      }

      const activeStatuses: ReviewStatus[] = [
        ReviewStatus.OPEN,
        ReviewStatus.IN_PROGRESS,
        ReviewStatus.INVESTIGATED,
        ReviewStatus.ESCALATED,
      ];

      if (!activeStatuses.includes(existing.reviewStatus)) {
        throw new ConflictException(
          'This transaction is unavailable for acquisition.',
        );
      }

      const acquiredAt = new Date();

      const nextStatus = pendingEscalation
        ? ReviewStatus.ESCALATED
        : ReviewStatus.IN_PROGRESS;

      const updated = await tx.transaction.update({
        where: { id, orgId },
        data: {
          acquiredById: actor.id,
          acquiredAt,
          reviewStatus: nextStatus,
        },
        select: SAFE_TRANSACTION_SELECT,
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'TRANSACTION_ACQUIRED',
          entity: 'Transaction',
          entityId: id,
          metadata: {
            acquiredById: actor.id,
            acquiredAt: acquiredAt.toISOString(),
            previousStatus: existing.reviewStatus,
            reviewStatus: nextStatus,
            riskLevel: existing.riskLevel,
            pendingEscalation,
          },
        },
      });

      return withEffectiveReviewStatus(updated);
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async releaseTransaction(
    id: string,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    if (actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant administrators can release transactions.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, id, orgId);

      const existing = await tx.transaction.findFirst({
        where: { id, orgId },
        select: {
          reviewStatus: true,
          acquiredById: true,
          acquiredAt: true,
          escalations: {
            where: { orgId, status: 'PENDING' },
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!existing) {
        throw new NotFoundException('Transaction not found.');
      }

      if (existing.reviewStatus === ReviewStatus.CLOSED) {
        throw new ConflictException(
          'A closed transaction cannot be released.',
        );
      }

      if (!existing.acquiredById) {
        throw new ConflictException(
          'This transaction has not been acquired.',
        );
      }

      if (existing.acquiredById !== actor.id) {
        throw new ForbiddenException(
          'Only the acquiring administrator can release this transaction.',
        );
      }

      const pendingEscalation = existing.escalations.length > 0;

      if (
        existing.reviewStatus === ReviewStatus.ESCALATED &&
        !pendingEscalation
      ) {
        throw new ConflictException(
          'The escalated transaction has no pending escalation.',
        );
      }

      const nextStatus = pendingEscalation
        ? ReviewStatus.ESCALATED
        : ReviewStatus.IN_PROGRESS;

      const updated = await tx.transaction.update({
        where: { id, orgId },
        data: {
          acquiredById: null,
          acquiredAt: null,
          reviewStatus: nextStatus,
        },
        select: SAFE_TRANSACTION_SELECT,
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'TRANSACTION_RELEASED',
          entity: 'Transaction',
          entityId: id,
          metadata: {
            previousAcquiredById: existing.acquiredById,
            previousAcquiredAt:
              existing.acquiredAt?.toISOString() ?? null,
            releasedAt: new Date().toISOString(),
            previousStatus: existing.reviewStatus,
            reviewStatus: nextStatus,
            pendingEscalation,
          },
        },
      });

      return withEffectiveReviewStatus(updated);
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async reviewTransaction(
    id: string,
    dto: ReviewTransactionDto,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);
    if (actor.role !== Role.ANALYST && actor.role !== Role.ADMIN) {
      throw new ForbiddenException('Only tenant analysts and administrators can review transactions.');
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, id, orgId);
      const existing = await tx.transaction.findFirst({
        where: {
          id,
          orgId,
        },
        select: {
          reviewStatus: true,
          decision: true,
          riskLevel: true,
          acquiredById: true,
          escalations: {
            where: { orgId, status: 'PENDING' },
            select: { id: true },
            take: 1,
          },
        },
      });

      if (!existing) {
        throw new NotFoundException('Transaction not found.');
      }

      assertTransactionOwnership(
        existing.acquiredById,
        actor.id,
      );

      if (existing.escalations.length || existing.reviewStatus === ReviewStatus.ESCALATED) {
        throw new ConflictException('An escalated review must be resolved through its escalation.');
      }

      if (existing.reviewStatus === ReviewStatus.CLOSED) {
        throw new ConflictException('A closed review cannot be changed or reopened.');
      }

      const note = dto.reviewedNote?.trim();

      const nextStatus =
        dto.reviewStatus ??
        (note && existing.reviewStatus === ReviewStatus.OPEN
          ? ReviewStatus.IN_PROGRESS
          : existing.reviewStatus);

      const activeStatuses: ReviewStatus[] = [
        ReviewStatus.OPEN,
        ReviewStatus.IN_PROGRESS,
        ReviewStatus.INVESTIGATED,
      ];

      if (
        !activeStatuses.includes(existing.reviewStatus) ||
        (nextStatus !== existing.reviewStatus &&
          nextStatus !== ReviewStatus.IN_PROGRESS &&
          nextStatus !== ReviewStatus.CLOSED)
      ) {
        throw new ConflictException(
          'Invalid transaction review state transition.',
        );
      }

      const closingReview = nextStatus === ReviewStatus.CLOSED;

      if (
        closingReview &&
        actor.role === Role.ANALYST &&
        existing.riskLevel !== 'LOW' &&
        existing.riskLevel !== 'MEDIUM'
      ) {
        throw new ForbiddenException(
          'This transaction requires administrator resolution.',
        );
      }

      if (
        (closingReview ||
          dto.reviewStatus === ReviewStatus.IN_PROGRESS ||
          dto.reviewedNote !== undefined) &&
        !note
      ) {
        throw new BadRequestException(
          'A non-empty review note is required.',
        );
      }

const decision = dto.decision === existing.decision ? undefined : dto.decision;
      if (decision !== undefined) {
        if (actor.role !== Role.ADMIN) {
          throw new ForbiddenException('Only tenant administrators can change transaction decisions.');
        }
        if (decision === Decision.BLOCK || existing.decision === Decision.BLOCK) {
          const grant = await tx.permission.findFirst({
            where: {
              role: actor.role,
              action: 'transactions.block',
              OR: [{ orgId: null }, { orgId }],
            },
            select: { id: true },
          });
          if (!grant) {
            throw new ForbiddenException('Changing a block requires the transactions.block permission.');
          }
        }
      }

      const changes = {
        ...(nextStatus !== existing.reviewStatus ? { reviewStatus: nextStatus } : {}),
        ...(decision !== undefined ? { decision } : {}),
        ...(note !== undefined ? { reviewedNote: note } : {}),
      };
      if (Object.keys(changes).length === 0) {
        throw new BadRequestException('Provide a review status, decision change, or review note.');
      }
      if (note) {
        const savedNote = await tx.investigationNote.create({
          data: {
            orgId,
            transactionId: id,
            userId: actor.id,
            note,
          },
        });

        await tx.auditLog.create({
          data: {
            orgId,
            userId: actor.id,
            action: 'INVESTIGATION_NOTE_CREATED',
            entity: 'InvestigationNote',
            entityId: savedNote.id,
            metadata: { transactionId: id },
          },
        });
      }

      const updated = await tx.transaction.update({
        where: { id, orgId },
        data: {
          ...changes,
          reviewedBy: { connect: { id: actor.id, orgId } },
          reviewedAt: new Date(),
        },
        select: SAFE_TRANSACTION_SELECT,
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: closingReview
            ? 'TRANSACTION_REVIEW_CLOSED'
            : 'TRANSACTION_REVIEWED',
          entity: 'Transaction',
          entityId: id,
          metadata: { changes },
        },
      });

      const {rawPayload,...safeUpdated}=updated;
      return {...safeUpdated,provenance:provenance(rawPayload??null)};
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }
  private async getInvestigationWorkspaceCounts(
    actor: TenantActor,
    orgId: string,
  ) {
    if (actor.role !== Role.ADMIN || actor.orgId !== orgId) {
      throw new ForbiddenException(
        'Investigation workspace access is restricted.',
      );
    }

    const count = (view: QueryTransactionsDto['investigationView']) =>
      this.prisma.transaction.count({
        where: {
          orgId,
          AND: [this.buildInvestigationFilter(view, actor, orgId)],
        },
      });

    const [
      myInvestigations,
      acquired,
      unassigned,
      allActive,
      closedInvestigations,
    ] = await this.prisma.$transaction([
      count('MY_INVESTIGATIONS'),
      count('ACQUIRED'),
      count('UNASSIGNED'),
      count('ALL_ACTIVE'),
      count('CLOSED_INVESTIGATIONS'),
    ]);

    return {
      myInvestigations,
      acquired,
      unassigned,
      allActive,
      closedInvestigations,
    };
  }

  async getStats(actor: TenantActor) {
    const orgId = this.requireTenantActor(actor);
    const transactionScope: Prisma.TransactionWhereInput = actor.role === Role.MERCHANT_OWNER
      ? { orgId, merchant: { ownerships: { some: { orgId, userId: actor.id } } } }
      : { orgId };
    const escalationScope: Prisma.EscalationWhereInput = actor.role === Role.MERCHANT_OWNER
      ? { orgId, transaction: { merchant: { ownerships: { some: { orgId, userId: actor.id } } } } }
      : { orgId };

    const [
      totalTransactions,
      riskGroups,
      pendingReviews,
      investigated,
      notYetEscalated,
      escalationGroups,
    ] = await this.prisma.$transaction([
      this.prisma.transaction.count({
        where: transactionScope,
      }),

      this.prisma.transaction.groupBy({
        by: ['riskLevel'],
        where: transactionScope,
        _count: { _all: true },
      }),

      this.prisma.transaction.count({
        where: {
          ...transactionScope,
          reviewStatus: {
            in: [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS, ReviewStatus.INVESTIGATED],
          },
          escalations: {
            none: { status: 'PENDING' },
          },
        },
      }),

      this.prisma.transaction.count({
        where: {
          ...transactionScope,
          OR: [
                { investigationNotes: { some: { orgId } } },
                { reviewStatus: ReviewStatus.INVESTIGATED },
              ],
        },
      }),

      this.prisma.transaction.count({
        where: {
          ...transactionScope,
          riskLevel: { in: ['HIGH', 'CRITICAL'] },
                reviewStatus: {
                  in: [
                    ReviewStatus.OPEN,
                    ReviewStatus.IN_PROGRESS,
                    ReviewStatus.INVESTIGATED,
                  ],
                },
                escalations: { none: { status: 'PENDING' } },
        },
      }),

      this.prisma.escalation.groupBy({
        by: ['status'],
        where: escalationScope,
        _count: { _all: true },
      }),
    ]);

    const investigationWorkspace =
      actor.role === Role.ADMIN
        ? await this.getInvestigationWorkspaceCounts(actor, orgId)
        : undefined;

    const riskCounts = Object.fromEntries(
      riskGroups.map((group) => [
        group.riskLevel ?? 'UNCLASSIFIED',
        group._count._all,
      ]),
    );

    const escalationCounts = Object.fromEntries(
      escalationGroups.map((group) => [
        group.status,
        group._count._all,
      ]),
    );

    const approved = escalationCounts.APPROVED ?? 0;
    const rejected = escalationCounts.REJECTED ?? 0;
    const resolved = escalationCounts.RESOLVED ?? 0;
    const pendingEscalations = escalationCounts.PENDING ?? 0;

    return {
      ...(investigationWorkspace !== undefined
        ? { investigationWorkspace: investigationWorkspace }
        : {}),
      totalTransactions,
      risk: {
        low: riskCounts.LOW ?? 0,
        medium: riskCounts.MEDIUM ?? 0,
        high: riskCounts.HIGH ?? 0,
        critical: riskCounts.CRITICAL ?? 0,
        unclassified: riskCounts.UNCLASSIFIED ?? 0,
      },
      investigations: {
        pendingReviews,
        investigated,
        notYetEscalated,
      },
      escalations: {
        total: approved + rejected + resolved + pendingEscalations,
        pending: pendingEscalations,
        approved,
        rejected,
        resolved,
        completed: approved + rejected + resolved,
      },
    };
  }

}
