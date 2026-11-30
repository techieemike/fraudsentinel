import { Decision, Prisma, ReviewStatus, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from './transactions.service';
import { EscalationsService } from '../escalations/escalations.service';
import { InvestigationNotesService } from '../investigation-notes/investigation-notes.service';

describe('Transaction acquisition and ownership', () => {
  const id = 'transaction-a';
  const orgId = 'tenant-a';

  const admin = {
    id: 'admin-a',
    orgId,
    role: Role.ADMIN,
  };

  const otherAdmin = {
    ...admin,
    id: 'admin-b',
  };

  const analyst = {
    id: 'analyst-a',
    orgId,
    role: Role.ANALYST,
  };

  const acquiredAt = new Date('2026-11-29T09:00:00Z');

  const tx = {
    $queryRaw: jest.fn(),
    transaction: {
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    escalation: {
      findFirst: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    investigationNote: {
      create: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
      createMany: jest.fn(),
    },
    alertOutbox: {
      create: jest.fn(),
    },
    permission: {
      findFirst: jest.fn(),
    },
  };

  const prisma = {
    $transaction: jest.fn(),
  };

  const transactions = new TransactionsService(
    prisma as unknown as PrismaService,
  );

  const notes = new InvestigationNotesService(
    prisma as unknown as PrismaService,
  );

  const escalations = new EscalationsService(
    prisma as unknown as PrismaService,
  );

  function setTransaction(overrides: Record<string, unknown> = {}) {
    tx.transaction.findFirst.mockResolvedValue({
      id,
      orgId,
      riskLevel: 'CRITICAL',
      reviewStatus: ReviewStatus.OPEN,
      decision: Decision.REVIEW,
      acquiredById: null,
      acquiredAt: null,
      escalations: [],
      ...overrides,
    });
  }

  function expectNoWrites() {
    expect(tx.transaction.update).not.toHaveBeenCalled();
    expect(tx.transaction.updateMany).not.toHaveBeenCalled();
    expect(tx.investigationNote.create).not.toHaveBeenCalled();
    expect(tx.escalation.create).not.toHaveBeenCalled();
    expect(tx.escalation.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
    expect(tx.auditLog.createMany).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.resetAllMocks();

    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
    );

    tx.$queryRaw.mockResolvedValue([{ id }]);

    setTransaction();

    tx.transaction.update.mockImplementation(
      async ({ data }) => ({
        id,
        orgId,
        reviewStatus: ReviewStatus.IN_PROGRESS,
        escalations: [],
        ...data,
      }),
    );

    tx.transaction.updateMany.mockResolvedValue({ count: 1 });
    tx.escalation.updateMany.mockResolvedValue({ count: 1 });
    tx.investigationNote.create.mockResolvedValue({ id: 'note-a' });
    tx.escalation.create.mockResolvedValue({ id: 'escalation-a' });
    tx.escalation.findFirst.mockResolvedValue(null);
  });

  it.each(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])(
    'allows an administrator to acquire a %s risk transaction',
    async (riskLevel) => {
      setTransaction({ riskLevel });

      await expect(
        transactions.acquireTransaction(id, admin),
      ).resolves.toMatchObject({
        id,
        acquiredById: admin.id,
        acquiredAt: expect.any(Date),
        reviewStatus: ReviewStatus.IN_PROGRESS,
      });

      expect(tx.$queryRaw).toHaveBeenCalledWith(
        expect.any(Array),
        id,
        orgId,
      );

      expect(tx.transaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id, orgId },
          data: {
            acquiredById: admin.id,
            acquiredAt: expect.any(Date),
            reviewStatus: ReviewStatus.IN_PROGRESS,
          },
        }),
      );

      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orgId,
          userId: admin.id,
          action: 'TRANSACTION_ACQUIRED',
          entityId: id,
          metadata: expect.objectContaining({
            acquiredById: admin.id,
            riskLevel,
            previousStatus: ReviewStatus.OPEN,
            reviewStatus: ReviewStatus.IN_PROGRESS,
          }),
        }),
      });

      expect(prisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        {
          isolationLevel:
            Prisma.TransactionIsolationLevel.ReadCommitted,
        },
      );
    },
  );

  it('allows takeover without overwriting existing investigation history', async () => {
    setTransaction({
      reviewStatus: ReviewStatus.IN_PROGRESS,
      reviewedById: analyst.id,
      reviewedNote: 'Previous analyst investigation',
    });

    await transactions.acquireTransaction(id, admin);

    expect(tx.transaction.update.mock.calls[0][0].data).toEqual({
      acquiredById: admin.id,
      acquiredAt: expect.any(Date),
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    expect(tx.investigationNote.create).not.toHaveBeenCalled();
    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it('allows acquisition of a legacy investigated transaction', async () => {
    setTransaction({
      reviewStatus: ReviewStatus.INVESTIGATED,
    });

    await expect(
      transactions.acquireTransaction(id, admin),
    ).resolves.toMatchObject({
      acquiredById: admin.id,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });
  });

  it('preserves a pending escalation during acquisition', async () => {
    setTransaction({
      reviewStatus: ReviewStatus.ESCALATED,
      escalations: [{ id: 'escalation-a' }],
    });

    await expect(
      transactions.acquireTransaction(id, admin),
    ).resolves.toMatchObject({
      acquiredById: admin.id,
      reviewStatus: ReviewStatus.ESCALATED,
    });

    expect(tx.escalation.updateMany).not.toHaveBeenCalled();
  });

  it.each(['same', 'different'])(
    'rejects duplicate acquisition by the %s administrator',
    async (owner) => {
      setTransaction({
        acquiredById: owner === 'same' ? admin.id : otherAdmin.id,
        acquiredAt,
      });

      await expect(
        transactions.acquireTransaction(id, admin),
      ).rejects.toMatchObject({ status: 409 });

      expectNoWrites();
    },
  );

  it.each([
    Role.ANALYST,
    Role.VIEWER,
    Role.MERCHANT_OWNER,
    Role.SUPER_ADMIN,
  ])('denies acquisition by role %s', async (role) => {
    await expect(
      transactions.acquireTransaction(id, { ...admin, role }),
    ).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('denies acquisition without a tenant', async () => {
    await expect(
      transactions.acquireTransaction(id, {
        ...admin,
        orgId: null,
      }),
    ).rejects.toMatchObject({ status: 403 });

    expectNoWrites();
  });

  it('hides transactions belonging to another tenant', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      transactions.acquireTransaction(id, {
        ...admin,
        orgId: 'tenant-b',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expect(tx.$queryRaw).toHaveBeenCalledWith(
      expect.any(Array),
      id,
      'tenant-b',
    );

    expect(tx.transaction.findFirst).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('rejects acquisition of a closed transaction', async () => {
    setTransaction({
      reviewStatus: ReviewStatus.CLOSED,
    });

    await expect(
      transactions.acquireTransaction(id, admin),
    ).rejects.toMatchObject({ status: 409 });

    expectNoWrites();
  });

  it('rejects acquisition of an unclassified transaction', async () => {
    setTransaction({ riskLevel: null });

    await expect(
      transactions.acquireTransaction(id, admin),
    ).rejects.toMatchObject({ status: 409 });

    expectNoWrites();
  });

  it('rejects an escalated transaction without a pending escalation', async () => {
    setTransaction({
      reviewStatus: ReviewStatus.ESCALATED,
      escalations: [],
    });

    await expect(
      transactions.acquireTransaction(id, admin),
    ).rejects.toMatchObject({ status: 409 });

    expectNoWrites();
  });

  it('releases ownership and preserves the active review', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    await expect(
      transactions.releaseTransaction(id, admin),
    ).resolves.toMatchObject({
      acquiredById: null,
      acquiredAt: null,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    expect(tx.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id, orgId },
        data: {
          acquiredById: null,
          acquiredAt: null,
          reviewStatus: ReviewStatus.IN_PROGRESS,
        },
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId,
        userId: admin.id,
        action: 'TRANSACTION_RELEASED',
        entityId: id,
        metadata: expect.objectContaining({
          previousAcquiredById: admin.id,
          previousAcquiredAt: acquiredAt.toISOString(),
        }),
      }),
    });

    expect(tx.investigationNote.create).not.toHaveBeenCalled();
  });

  it('preserves pending escalation status when released', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.ESCALATED,
      escalations: [{ id: 'escalation-a' }],
    });

    await expect(
      transactions.releaseTransaction(id, admin),
    ).resolves.toMatchObject({
      acquiredById: null,
      acquiredAt: null,
      reviewStatus: ReviewStatus.ESCALATED,
    });
  });

  it('prevents another administrator from releasing ownership', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
    });

    await expect(
      transactions.releaseTransaction(id, otherAdmin),
    ).rejects.toMatchObject({ status: 403 });

    expectNoWrites();
  });

  it('prevents analyst release', async () => {
    await expect(
      transactions.releaseTransaction(id, analyst),
    ).rejects.toMatchObject({ status: 403 });

    expectNoWrites();
  });

  it('prevents release of an unacquired transaction', async () => {
    await expect(
      transactions.releaseTransaction(id, admin),
    ).rejects.toMatchObject({ status: 409 });

    expectNoWrites();
  });

  it('prevents release of a closed transaction', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.CLOSED,
    });

    await expect(
      transactions.releaseTransaction(id, admin),
    ).rejects.toMatchObject({ status: 409 });

    expectNoWrites();
  });

  it('prevents cross-tenant release', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      transactions.releaseTransaction(id, {
        ...admin,
        orgId: 'tenant-b',
      }),
    ).rejects.toMatchObject({ status: 404 });

    expectNoWrites();
  });

  it.each([analyst, otherAdmin])(
    'prevents non-owner review updates by $id',
    async (actor) => {
      setTransaction({
        acquiredById: admin.id,
        acquiredAt,
        reviewStatus: ReviewStatus.IN_PROGRESS,
      });

      await expect(
        transactions.reviewTransaction(
          id,
          { reviewedNote: 'Unauthorized review update' },
          actor,
        ),
      ).rejects.toMatchObject({ status: 403 });

      expectNoWrites();
    },
  );

  it.each([analyst, otherAdmin])(
    'prevents non-owner investigation notes by $id',
    async (actor) => {
      setTransaction({
        acquiredById: admin.id,
        acquiredAt,
        reviewStatus: ReviewStatus.IN_PROGRESS,
      });

      await expect(
        notes.create(
          {
            transactionId: id,
            note: 'Unauthorized note',
          },
          actor,
        ),
      ).rejects.toMatchObject({ status: 403 });

      expectNoWrites();
    },
  );

  it('allows the acquiring administrator to save investigation notes', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    await expect(
      notes.create(
        {
          transactionId: id,
          note: 'Administrator reviewed evidence',
        },
        admin,
      ),
    ).resolves.toEqual({ id: 'note-a' });

    expect(tx.investigationNote.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          orgId,
          transactionId: id,
          userId: admin.id,
          note: 'Administrator reviewed evidence',
        }),
      }),
    );
  });

  it('allows the acquiring administrator to close a critical review', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    await transactions.reviewTransaction(
      id,
      {
        reviewStatus: ReviewStatus.CLOSED,
        reviewedNote: 'Administrator completed investigation',
      },
      admin,
    );

    const update = tx.transaction.update.mock.calls[0][0].data;

    expect(update.reviewStatus).toBe(ReviewStatus.CLOSED);
    expect(update).not.toHaveProperty('acquiredById');
    expect(update).not.toHaveProperty('acquiredAt');

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'TRANSACTION_REVIEW_CLOSED',
        userId: admin.id,
        entityId: id,
      }),
    });
  });

  it('allows analyst investigation after ownership is released', async () => {
    setTransaction({
      acquiredById: null,
      acquiredAt: null,
      reviewStatus: ReviewStatus.IN_PROGRESS,
      riskLevel: 'LOW',
    });

    await expect(
      notes.create(
        {
          transactionId: id,
          note: 'Analyst continued investigation',
        },
        analyst,
      ),
    ).resolves.toEqual({ id: 'note-a' });
  });

  it('prevents analyst escalation of an acquired transaction', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    await expect(
      escalations.create(
        {
          transactionId: id,
          reason: 'Escalation attempt',
        },
        analyst,
      ),
    ).rejects.toMatchObject({ status: 403 });

    expectNoWrites();
  });

  it('prevents administrators from escalating to administrators', async () => {
    await expect(
      escalations.create(
        {
          transactionId: id,
          reason: 'Administrator escalation attempt',
        },
        admin,
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expectNoWrites();
  });

  it('prevents non-owner escalation resolution', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.ESCALATED,
    });

    tx.escalation.findFirst.mockResolvedValue({
      id: 'escalation-a',
      transactionId: id,
      status: 'PENDING',
    });

    await expect(
      escalations.decide(
        'escalation-a',
        {
          decision: 'APPROVED',
          resolution: 'Unauthorized resolution',
        },
        otherAdmin,
      ),
    ).rejects.toMatchObject({ status: 403 });

    expectNoWrites();
  });

  it('allows the owner to resolve an acquired escalation', async () => {
    setTransaction({
      acquiredById: admin.id,
      acquiredAt,
      reviewStatus: ReviewStatus.ESCALATED,
    });

    tx.escalation.findFirst
      .mockResolvedValueOnce({
        id: 'escalation-a',
        transactionId: id,
        status: 'PENDING',
      })
      .mockResolvedValueOnce({
        id: 'escalation-a',
        status: 'APPROVED',
      });

    await expect(
      escalations.decide(
        'escalation-a',
        {
          decision: 'APPROVED',
          resolution: 'Administrator resolved the escalation',
        },
        admin,
      ),
    ).resolves.toMatchObject({ status: 'APPROVED' });

    const update = tx.transaction.updateMany.mock.calls[0][0];

    expect(update.where).toEqual({ id, orgId });
    expect(update.data.reviewStatus).toBe(ReviewStatus.CLOSED);
    expect(update.data).not.toHaveProperty('acquiredById');
    expect(update.data).not.toHaveProperty('acquiredAt');

    expect(tx.auditLog.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          action: 'ESCALATION_APPROVED',
        }),
        expect.objectContaining({
          action: 'TRANSACTION_REVIEW_CLOSED',
        }),
      ],
    });
  });
});