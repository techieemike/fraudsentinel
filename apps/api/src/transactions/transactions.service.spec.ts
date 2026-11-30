import { Decision, ReviewStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from './transactions.service';

describe('TransactionsService effective review status', () => {
  const actor = { id: 'analyst', orgId: 'tenant-a', role: Role.ANALYST };

  it('includes legacy pending escalations in the escalated queue and maps their status', async () => {
    const row = { reviewStatus: 'OPEN', escalations: [{ status: 'PENDING' }] };
    const prisma = {
      transaction: { count: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn().mockResolvedValue([1, [row]]),
    };
    const service = new TransactionsService(prisma as unknown as PrismaService);
    const result = await service.findAll({ page: 1, pageSize: 25, reviewStatus: ReviewStatus.ESCALATED }, actor);
    expect(result.data[0].reviewStatus).toBe('ESCALATED');
    expect(prisma.transaction.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        orgId: actor.orgId,
        AND: [{ OR: [{ reviewStatus: 'ESCALATED' }, { escalations: { some: { status: 'PENDING', orgId: actor.orgId } } }] }],
      }),
    });
  });

  it('preserves CLOSED after the administrator decides the escalation', async () => {
    const row = { reviewStatus: 'CLOSED', escalations: [{ status: 'APPROVED' }] };
    const prisma = { transaction: { findFirst: jest.fn().mockResolvedValue(row) } };
    const service = new TransactionsService(prisma as unknown as PrismaService);
    await expect(service.findOne('transaction', actor)).resolves.toMatchObject({ reviewStatus: 'CLOSED' });
  });
});

describe('TransactionsService.reviewTransaction', () => {
  const analyst = { id: 'analyst-a', orgId: 'tenant-a', role: Role.ANALYST };
  const admin = { ...analyst, id: 'admin-a', role: Role.ADMIN };
  const id = 'transaction-a';
  const tx = {
    $queryRaw: jest.fn(),
    transaction: { findFirst: jest.fn(), update: jest.fn() },
    permission: { findFirst: jest.fn() },
    investigationNote: { create: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn() };
  const service = new TransactionsService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );
    tx.$queryRaw.mockResolvedValue([{ id }]);
    setReview(ReviewStatus.OPEN);
    tx.transaction.update.mockResolvedValue({ id });
    tx.investigationNote.create.mockResolvedValue({ id: 'note-a' });
  });

  function setReview(
    reviewStatus: ReviewStatus,
    decision: Decision = Decision.REVIEW,
    riskLevel: string | null = 'MEDIUM',
  ) {
    tx.transaction.findFirst.mockResolvedValue({ reviewStatus, decision, riskLevel, escalations: [] });
  }

  it.each([
    [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS],
    [ReviewStatus.OPEN, ReviewStatus.CLOSED],
    [ReviewStatus.IN_PROGRESS, ReviewStatus.CLOSED],
    [ReviewStatus.INVESTIGATED, ReviewStatus.CLOSED],
  ])('allows an analyst to move %s to %s and audits the update', async (from, to) => {
    setReview(from);
    await service.reviewTransaction(id, { reviewStatus: to, reviewedNote: ' Checked ' }, analyst);

    expect(tx.transaction.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id, orgId: analyst.orgId },
      data: expect.objectContaining({ reviewStatus: to, reviewedNote: 'Checked' }),
    }));
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: analyst.orgId, userId: analyst.id, action: to === ReviewStatus.CLOSED
          ? 'TRANSACTION_REVIEW_CLOSED'
          : 'TRANSACTION_REVIEWED',
        metadata: { changes: { reviewStatus: to, reviewedNote: 'Checked' } },
      }),
    });
  });

  it.each([
    [ReviewStatus.IN_PROGRESS, ReviewStatus.OPEN],
    [ReviewStatus.CLOSED, ReviewStatus.OPEN],
    [ReviewStatus.ESCALATED, ReviewStatus.CLOSED],
    [ReviewStatus.OPEN, ReviewStatus.ESCALATED],
  ])('rejects a direct transition from %s to %s', async (from, to) => {
    setReview(from);
    await expect(service.reviewTransaction(id, { reviewStatus: to }, analyst))
      .rejects.toMatchObject({ status: 409 });
    expect(tx.transaction.update).not.toHaveBeenCalled();
  });

  it.each([
    { reviewStatus: ReviewStatus.CLOSED },
    { reviewStatus: ReviewStatus.OPEN },
    { decision: Decision.ALLOW },
    { reviewedNote: 'Overwrite reviewer note' },
  ])('protects legacy pending cases even when their review status is OPEN (%j)', async (dto) => {
    tx.transaction.findFirst.mockResolvedValue({
      reviewStatus: ReviewStatus.OPEN,
      decision: Decision.REVIEW,
      escalations: [{ id: 'pending-a' }],
    });
    await expect(service.reviewTransaction(id, dto, analyst))
      .rejects.toMatchObject({ status: 409 });
    expect(tx.transaction.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it.each(['LOW', 'MEDIUM'])(
    'allows analyst closure of %s risk and persists the note',
    async (riskLevel) => {
      setReview(ReviewStatus.OPEN, Decision.REVIEW, riskLevel);

      await service.reviewTransaction(id, {
        reviewStatus: ReviewStatus.CLOSED,
        reviewedNote: ' Checked evidence ',
      }, analyst);

      expect(tx.transaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id, orgId: analyst.orgId },
          data: expect.objectContaining({
            reviewStatus: ReviewStatus.CLOSED,
          }),
        }),
      );

      expect(tx.investigationNote.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orgId: analyst.orgId,
          transactionId: id,
          userId: analyst.id,
          note: 'Checked evidence',
        }),
      });
    },
  );

  it.each(['HIGH', 'CRITICAL', null])(
    'denies analyst closure of %s risk',
    async (riskLevel) => {
      setReview(ReviewStatus.OPEN, Decision.REVIEW, riskLevel);

      await expect(service.reviewTransaction(id, {
        reviewStatus: ReviewStatus.CLOSED,
        reviewedNote: 'Checked evidence',
      }, analyst)).rejects.toMatchObject({ status: 403 });

      expect(tx.transaction.update).not.toHaveBeenCalled();
      expect(tx.investigationNote.create).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    },
  );

  it.each(['HIGH', 'CRITICAL'])(
    'allows administrator closure of an active %s risk review',
    async (riskLevel) => {
      setReview(ReviewStatus.IN_PROGRESS, Decision.REVIEW, riskLevel);

      await service.reviewTransaction(id, {
        reviewStatus: ReviewStatus.CLOSED,
        reviewedNote: 'Administrator reviewed evidence',
      }, admin);

      expect(tx.transaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reviewStatus: ReviewStatus.CLOSED,
          }),
        }),
      );
    },
  );

  it('moves OPEN to IN_PROGRESS when a review note is saved', async () => {
    await service.reviewTransaction(id, {
      reviewedNote: 'Checked evidence',
    }, analyst);

    expect(tx.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reviewStatus: ReviewStatus.IN_PROGRESS,
          reviewedNote: 'Checked evidence',
        }),
      }),
    );

    expect(tx.investigationNote.create).toHaveBeenCalledTimes(1);
  });

  it('rejects IN_PROGRESS without a review note', async () => {
    await expect(service.reviewTransaction(id, {
      reviewStatus: ReviewStatus.IN_PROGRESS,
    }, analyst)).rejects.toMatchObject({ status: 400 });

    expect(tx.transaction.update).not.toHaveBeenCalled();
  });

  it('requires a nonblank note for closure', async () => {
    await expect(service.reviewTransaction(id, {
      reviewStatus: ReviewStatus.CLOSED, reviewedNote: '   ',
    }, analyst)).rejects.toMatchObject({ status: 400 });
  });

  it.each([Decision.ALLOW, Decision.BLOCK])('denies analyst decision changes to %s', async (decision) => {
    await expect(service.reviewTransaction(id, { decision }, analyst))
      .rejects.toMatchObject({ status: 403 });
    expect(tx.transaction.update).not.toHaveBeenCalled();
  });

  it('denies review access to a tenant viewer', async () => {
    await expect(service.reviewTransaction(id, { reviewedNote: 'Checked' }, {
      ...analyst, role: Role.VIEWER,
    })).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('allows a tenant administrator to set ALLOW on a non-blocked transaction', async () => {
    await service.reviewTransaction(id, { decision: Decision.ALLOW }, admin);
    expect(tx.transaction.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ decision: Decision.ALLOW }),
    }));
  });

  it.each([
    [Decision.REVIEW, Decision.BLOCK],
    [Decision.BLOCK, Decision.ALLOW],
  ])('requires a scoped block grant to change %s to %s', async (from, to) => {
    setReview(ReviewStatus.OPEN, from);
    tx.permission.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'grant' });
    await expect(service.reviewTransaction(id, { decision: to }, admin))
      .rejects.toMatchObject({ status: 403 });
    expect(tx.transaction.update).not.toHaveBeenCalled();

    await service.reviewTransaction(id, { decision: to }, admin);
    expect(tx.permission.findFirst).toHaveBeenCalledWith({
      where: { role: Role.ADMIN, action: 'transactions.block', OR: [{ orgId: null }, { orgId: admin.orgId }] },
      select: { id: true },
    });
    expect(tx.transaction.update).toHaveBeenCalledTimes(1);
  });

  it('hides cross-tenant transactions and makes no review or audit write', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.reviewTransaction(id, { reviewedNote: 'Checked' }, {
      ...analyst, orgId: 'tenant-b',
    })).rejects.toMatchObject({ status: 404 });
    expect(tx.$queryRaw).toHaveBeenCalledWith(expect.any(Array), id, 'tenant-b');
    expect(tx.transaction.findFirst).not.toHaveBeenCalled();
    expect(tx.transaction.update).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});

describe('TransactionsService.getStats', () => {
  const analyst = {
    id: 'analyst-a',
    orgId: 'tenant-a',
    role: Role.ANALYST,
  };

  function createPrismaMock(
    total = 0,
    risks: Array<{ riskLevel: string | null; _count: { _all: number } }> = [],
    pending = 0,
    investigated = 0,
    notEscalated = 0,
    escalations: Array<{ status: string; _count: { _all: number } }> = [],
  ) {
    return {
      transaction: {
        count: jest.fn(),
        groupBy: jest.fn(),
      },
      escalation: {
        groupBy: jest.fn(),
      },
      $transaction: jest.fn().mockResolvedValue([
        total,
        risks,
        pending,
        investigated,
        notEscalated,
        escalations,
      ]),
    };
  }

  it('returns tenant-wide risk, investigation and escalation statistics', async () => {
    const prisma = createPrismaMock(
      20,
      [
        { riskLevel: 'LOW', _count: { _all: 8 } },
        { riskLevel: 'MEDIUM', _count: { _all: 5 } },
        { riskLevel: 'HIGH', _count: { _all: 4 } },
        { riskLevel: 'CRITICAL', _count: { _all: 2 } },
        { riskLevel: null, _count: { _all: 1 } },
      ],
      6,
      9,
      3,
      [
        { status: 'PENDING', _count: { _all: 2 } },
        { status: 'APPROVED', _count: { _all: 3 } },
        { status: 'REJECTED', _count: { _all: 1 } },
        { status: 'RESOLVED', _count: { _all: 2 } },
      ],
    );

    const service = new TransactionsService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getStats(analyst)).resolves.toEqual({
      totalTransactions: 20,
      risk: {
        low: 8,
        medium: 5,
        high: 4,
        critical: 2,
        unclassified: 1,
      },
      investigations: {
        pendingReviews: 6,
        investigated: 9,
        notYetEscalated: 3,
      },
      escalations: {
        total: 8,
        pending: 2,
        approved: 3,
        rejected: 1,
        resolved: 2,
        completed: 6,
      },
    });
  });

  it('returns zero counts for an empty tenant', async () => {
    const prisma = createPrismaMock();

    const service = new TransactionsService(
      prisma as unknown as PrismaService,
    );

    await expect(service.getStats(analyst)).resolves.toEqual({
      totalTransactions: 0,
      risk: {
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
        unclassified: 0,
      },
      investigations: {
        pendingReviews: 0,
        investigated: 0,
        notYetEscalated: 0,
      },
      escalations: {
        total: 0,
        pending: 0,
        approved: 0,
        rejected: 0,
        resolved: 0,
        completed: 0,
      },
    });
  });

  it('scopes every statistics query to the actor tenant', async () => {
    const prisma = createPrismaMock();

    const service = new TransactionsService(
      prisma as unknown as PrismaService,
    );

    await service.getStats(analyst);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(6);

    expect(prisma.transaction.count).toHaveBeenCalledTimes(4);
    expect(prisma.transaction.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.escalation.groupBy).toHaveBeenCalledTimes(1);

    for (const call of prisma.transaction.count.mock.calls) {
      expect(call[0].where.orgId).toBe(analyst.orgId);
    }

    expect(prisma.transaction.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: analyst.orgId },
      }),
    );

    expect(prisma.escalation.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: analyst.orgId },
      }),
    );

    expect(prisma.transaction.count).toHaveBeenCalledWith({
      where: {
        orgId: analyst.orgId,
        riskLevel: {
          in: ['HIGH', 'CRITICAL'],
        },
        reviewStatus: {
          in: [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS, ReviewStatus.INVESTIGATED],
        },
        escalations: { none: { status: 'PENDING' } },
      },
    });
  });

  it('rejects an actor without a tenant organization', async () => {
    const prisma = createPrismaMock();

    const service = new TransactionsService(
      prisma as unknown as PrismaService,
    );

    await expect(
      service.getStats({
        ...analyst,
        orgId: null,
      }),
    ).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('TransactionsService.dashboardView', () => {
  const actor = {
    id: 'analyst-a',
    orgId: 'tenant-a',
    role: Role.ANALYST,
  };

  const cases = [
    {
      view: 'PENDING_REVIEWS',
      expected: {
        reviewStatus: {
          in: [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS, ReviewStatus.INVESTIGATED],
        },
        escalations: {
          none: { status: 'PENDING', orgId: 'tenant-a' },
        },
      },
    },
    {
      view: 'INVESTIGATED',
      expected: {
        OR: [
          { investigationNotes: { some: { orgId: 'tenant-a' } } },
          { reviewStatus: ReviewStatus.INVESTIGATED },
        ],
      },
    },
    {
      view: 'NOT_YET_ESCALATED',
      expected: {
        riskLevel: { in: ['HIGH', 'CRITICAL'] },
        reviewStatus: {
          in: [ReviewStatus.OPEN, ReviewStatus.IN_PROGRESS, ReviewStatus.INVESTIGATED],
        },
        escalations: { none: { status: 'PENDING' } },
      },
    },
    {
      view: 'PENDING_ESCALATIONS',
      expected: {
        escalations: {
          some: { status: 'PENDING', orgId: 'tenant-a' },
        },
      },
    },
  ] as const;

  it.each(cases)(
    'applies tenant-scoped $view filtering',
    async ({ view, expected }) => {
      const prisma = {
        transaction: {
          count: jest.fn(),
          findMany: jest.fn(),
        },
        $transaction: jest.fn().mockResolvedValue([0, []]),
      };

      const service = new TransactionsService(
        prisma as unknown as PrismaService,
      );

      await service.findAll(
        { page: 1, pageSize: 25, dashboardView: view },
        actor,
      );

      const countWhere =
        prisma.transaction.count.mock.calls[0][0].where;

      const listWhere =
        prisma.transaction.findMany.mock.calls[0][0].where;

      expect(countWhere.orgId).toBe(actor.orgId);
      expect(countWhere.AND).toContainEqual(expected);
      expect(listWhere).toEqual(countWhere);
    },
  );
});