import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertTransactionOwnership, lockTransactionReview } from '../transactions/lock-transaction-review';
import { CreateInvestigationNoteDto } from './dto/create-investigation-note.dto';

interface TenantActor {
  id: string;
  role: Role;
  orgId: string | null;
}

const SAFE_NOTE_SELECT = {
  id: true,
  orgId: true,
  transactionId: true,
  escalationId: true,
  userId: true,
  note: true,
  createdAt: true,
  user: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} satisfies Prisma.InvestigationNoteSelect;

@Injectable()
export class InvestigationNotesService {
  constructor(private readonly prisma: PrismaService) {}

  private requireTenantActor(actor: TenantActor): string {
    if (!actor.orgId) {
      throw new ForbiddenException(
        'Only tenant-level users can access investigation notes.',
      );
    }

    return actor.orgId;
  }

  async findAllByTransaction(
    transactionId: string,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    const transaction = await this.prisma.transaction.findFirst({
      where: {
        id: transactionId,
        orgId,
      },
      select: { id: true },
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found.');
    }

    return this.prisma.investigationNote.findMany({
      where: {
        orgId,
        transactionId,
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: SAFE_NOTE_SELECT,
    });
  }

  async create(
    dto: CreateInvestigationNoteDto,
    actor: TenantActor,
  ) {
    const orgId = this.requireTenantActor(actor);

    if (actor.role !== Role.ANALYST && actor.role !== Role.ADMIN) {
      throw new ForbiddenException(
        'Only tenant analysts and administrators can add review notes.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await lockTransactionReview(tx, dto.transactionId, orgId);
      const transaction = await tx.transaction.findFirst({
        where: { id: dto.transactionId, orgId },
        select: {
          riskLevel: true, reviewStatus: true, acquiredById: true,
          escalations: { where: { orgId, status: 'PENDING' }, select: { id: true }, take: 1 },
        },
      });
      if (!transaction) throw new NotFoundException('Transaction not found.');

      assertTransactionOwnership(
        transaction.acquiredById,
        actor.id,
      );
      if (
        !['OPEN', 'IN_PROGRESS', 'INVESTIGATED'].includes(
          transaction.reviewStatus,
        ) ||
        transaction.escalations.length
      ) {
        throw new ConflictException('This transaction is unavailable for active investigation.');
      }
      if (dto.escalationId && !await tx.escalation.findFirst({
        where: { id: dto.escalationId, orgId, transactionId: dto.transactionId },
        select: { id: true },
      })) {
        throw new NotFoundException('Escalation not found.');
      }
      if (!dto.note.trim()) {
        throw new ConflictException('Investigation note cannot be empty.');
      }

      if (transaction.reviewStatus === 'OPEN') {
        await tx.transaction.update({
          where: {
            id: dto.transactionId,
            orgId,
          },
          data: {
            reviewStatus: 'IN_PROGRESS',
          },
        });

        await tx.auditLog.create({
          data: {
            orgId,
            userId: actor.id,
            action: 'INVESTIGATION_STARTED',
            entity: 'Transaction',
            entityId: dto.transactionId,
            metadata: {
              previousStatus: 'OPEN',
              reviewStatus: 'IN_PROGRESS',
            },
          },
        });
      }

      const note = await tx.investigationNote.create({
        data: {
          orgId,
          transactionId: dto.transactionId,
          escalationId: dto.escalationId || null,
          userId: actor.id,
          note: dto.note.trim(),
        },
        select: SAFE_NOTE_SELECT,
      });

      await tx.auditLog.create({
        data: {
          orgId,
          userId: actor.id,
          action: 'INVESTIGATION_NOTE_CREATED',
          entity: 'InvestigationNote',
          entityId: note.id,
          metadata: {
            transactionId: dto.transactionId,
            escalationId: dto.escalationId || null,
          },
        },
      });

      return note;
    }, { isolationLevel: 'ReadCommitted' });
  }
}
