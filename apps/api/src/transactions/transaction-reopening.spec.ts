import { Decision, Prisma, ReviewStatus, Role } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { TransactionsService } from './transactions.service';
import { ReopenTransactionDto } from './dto/reopen-transaction.dto';

describe('TransactionsService.reopenTransaction', () => {
  const id = 'transaction-a';

  const analyst = {
    id: 'analyst-a',
    orgId: 'tenant-a',
    role: Role.ANALYST,
  };

  const admin = {
    ...analyst,
    id: 'admin-a',
    role: Role.ADMIN,
  };

  const tx = {
    $queryRaw: jest.fn(),
    transaction: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    investigationNote: {
      create: jest.fn(),
    },
    auditLog: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
  };

  const prisma = {
    $transaction: jest.fn(),
  };

  const service = new TransactionsService(
    prisma as unknown as PrismaService,
  );

  const eligible = {
    id,
    orgId: analyst.orgId,
    reviewStatus: ReviewStatus.CLOSED,
    riskLevel: 'LOW',
    decision: Decision.ALLOW,
    reviewedById: null,
    reviewedAt: null,
    reviewedNote: null,
    acquiredById: null,
    acquiredAt: null,
    escalations: [],
    investigationNotes: [],
  };

  function assertNoWrites() {
    expect(tx.transaction.update).not.toHaveBeenCalled();
    expect(tx.investigationNote.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.resetAllMocks();

    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
    );

    tx.$queryRaw.mockResolvedValue([{ id }]);

    tx.transaction.findFirst.mockResolvedValue({
      ...eligible,
    });

    tx.auditLog.findFirst.mockResolvedValue(null);

    tx.transaction.update.mockResolvedValue({
      ...eligible,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    });

    tx.investigationNote.create.mockResolvedValue({
      id: 'note-a',
    });

    tx.auditLog.create.mockResolvedValue({
      id: 'audit-a',
    });
  });

  it('allows an analyst to reopen an eligible LOW transaction', async () => {
    tx.transaction.findFirst
      .mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce({
        ...eligible,
        reviewStatus: ReviewStatus.IN_PROGRESS,
        reviewedById: analyst.id,
      });

    const result = await service.reopenTransaction(
      id,
      ' Check unusual activity ',
      analyst,
    );

    expect(result).toMatchObject({
      reviewStatus: ReviewStatus.IN_PROGRESS,
      riskLevel: 'LOW',
      decision: Decision.ALLOW,
      acquiredById: null,
    });

    expect(tx.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id, orgId: analyst.orgId },
        data: expect.objectContaining({
          reviewStatus: ReviewStatus.IN_PROGRESS,
          reviewedNote: 'Check unusual activity',
          reviewedAt: expect.any(Date),
          reviewedBy: {
            connect: {
              id: analyst.id,
              orgId: analyst.orgId,
            },
          },
        }),
      }),
    );

    const data =
      tx.transaction.update.mock.calls[0][0].data;

    expect(data).not.toHaveProperty('acquiredBy');
    expect(data).not.toHaveProperty('acquiredAt');
    expect(data).not.toHaveProperty('riskLevel');
    expect(data).not.toHaveProperty('decision');

    expect(tx.investigationNote.create).toHaveBeenCalledWith({
      data: {
        orgId: analyst.orgId,
        transactionId: id,
        userId: analyst.id,
        note: 'Check unusual activity',
      },
    });

    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: analyst.orgId,
        userId: analyst.id,
        entityId: id,
        action: 'TRANSACTION_REOPENED',
        metadata: expect.objectContaining({
          reason: 'Check unusual activity',
          previousStatus: ReviewStatus.CLOSED,
          reviewStatus: ReviewStatus.IN_PROGRESS,
          acquiredById: null,
        }),
      }),
    });
  });

  it('automatically acquires a transaction reopened by an administrator', async () => {
    tx.transaction.findFirst
      .mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce({
        ...eligible,
        reviewStatus: ReviewStatus.IN_PROGRESS,
        acquiredById: admin.id,
      });

    const result = await service.reopenTransaction(
      id,
      'Administrator investigation',
      admin,
    );

    expect(result).toMatchObject({
      reviewStatus: ReviewStatus.IN_PROGRESS,
      acquiredById: admin.id,
      riskLevel: 'LOW',
      decision: Decision.ALLOW,
    });

    expect(tx.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          acquiredBy: {
            connect: {
              id: admin.id,
              orgId: admin.orgId,
            },
          },
          acquiredAt: expect.any(Date),
        }),
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'TRANSACTION_ACQUIRED',
        userId: admin.id,
        metadata: expect.objectContaining({
          source: 'REOPENING',
          acquiredById: admin.id,
        }),
      }),
    });
  });

  it.each([
    Role.SUPER_ADMIN,
    Role.MERCHANT_OWNER,
    Role.VIEWER,
  ])('rejects unauthorized role %s', async (role) => {
    await expect(
      service.reopenTransaction(
        id,
        'Investigate',
        { ...analyst, role },
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    assertNoWrites();
  });

  it('rejects a user without a tenant', async () => {
    await expect(
      service.reopenTransaction(
        id,
        'Investigate',
        { ...admin, orgId: null },
      ),
    ).rejects.toMatchObject({ status: 403 });

    assertNoWrites();
  });

  it.each([
    '',
    '   ',
    'x'.repeat(1001),
  ])('rejects an invalid reopening reason', async (reason) => {
    await expect(
      service.reopenTransaction(id, reason, analyst),
    ).rejects.toMatchObject({ status: 400 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
    assertNoWrites();
  });

  it('accepts a reason of exactly 1000 characters', async () => {
    await service.reopenTransaction(
      id,
      'x'.repeat(1000),
      analyst,
    );

    expect(tx.transaction.update).toHaveBeenCalledTimes(1);
  });

  it.each([
    'MEDIUM',
    'HIGH',
    'CRITICAL',
    null,
  ])('rejects a closed transaction with risk %s', async (riskLevel) => {
    tx.transaction.findFirst.mockResolvedValue({
      ...eligible,
      riskLevel,
    });

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toMatchObject({ status: 409 });

    assertNoWrites();
  });

  it('rejects a transaction without an ALLOW decision', async () => {
    tx.transaction.findFirst.mockResolvedValue({
      ...eligible,
      decision: Decision.REVIEW,
    });

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toMatchObject({ status: 409 });

    assertNoWrites();
  });

  it.each([
    ReviewStatus.OPEN,
    ReviewStatus.IN_PROGRESS,
    ReviewStatus.INVESTIGATED,
    ReviewStatus.ESCALATED,
  ])('rejects reopening from status %s', async (reviewStatus) => {
    tx.transaction.findFirst.mockResolvedValue({
      ...eligible,
      reviewStatus,
    });

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toMatchObject({ status: 409 });

    assertNoWrites();
  });

  it.each([
    { reviewedById: 'previous-reviewer' },
    { reviewedAt: new Date() },
    { reviewedNote: 'Previously reviewed' },
    { acquiredById: 'previous-admin' },
    { acquiredAt: new Date() },
    { escalations: [{ id: 'escalation-a' }] },
    { investigationNotes: [{ id: 'note-a' }] },
  ])('protects transactions with manual history %j', async (history) => {
    tx.transaction.findFirst.mockResolvedValue({
      ...eligible,
      ...history,
    });

    await expect(
      service.reopenTransaction(id, 'Investigate', admin),
    ).rejects.toMatchObject({ status: 409 });

    assertNoWrites();
  });

  it('rejects transactions with previous manual audit activity', async () => {
    tx.auditLog.findFirst.mockResolvedValue({
      id: 'previous-audit',
    });

    await expect(
      service.reopenTransaction(id, 'Investigate', admin),
    ).rejects.toMatchObject({ status: 409 });

    assertNoWrites();
  });

  it('scopes manual activity lookup to the tenant and transaction', async () => {
    await service.reopenTransaction(
      id,
      'Investigate',
      analyst,
    );

    expect(tx.auditLog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orgId: analyst.orgId,
          entity: 'Transaction',
          entityId: id,
          action: {
            in: expect.arrayContaining([
              'TRANSACTION_REVIEW_CLOSED',
              'TRANSACTION_REOPENED',
              'TRANSACTION_ACQUIRED',
            ]),
          },
        }),
      }),
    );
  });

  it('rejects a missing or cross-tenant transaction at the row lock', async () => {
    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toMatchObject({ status: 404 });

    expect(tx.transaction.findFirst).not.toHaveBeenCalled();
    assertNoWrites();
  });

  it('rejects a transaction missing from the scoped lookup', async () => {
    tx.transaction.findFirst.mockResolvedValue(null);

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toMatchObject({ status: 404 });

    assertNoWrites();
  });

  it('uses a tenant-scoped lookup and interactive transaction', async () => {
    await service.reopenTransaction(
      id,
      'Investigate',
      analyst,
    );

    expect(prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);

    expect(
      tx.$queryRaw.mock.invocationCallOrder[0],
    ).toBeLessThan(
      tx.transaction.findFirst.mock.invocationCallOrder[0],
    );

    expect(tx.transaction.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id, orgId: analyst.orgId },
      }),
    );
  });

  it('rejects a second reopening after the first changes the state', async () => {
    const reopened = {
      ...eligible,
      reviewStatus: ReviewStatus.IN_PROGRESS,
    };

    tx.transaction.findFirst
      .mockResolvedValueOnce(eligible)
      .mockResolvedValueOnce(reopened)
      .mockResolvedValueOnce(reopened);

    await service.reopenTransaction(
      id,
      'First investigation',
      analyst,
    );

    await expect(
      service.reopenTransaction(
        id,
        'Duplicate investigation',
        admin,
      ),
    ).rejects.toMatchObject({ status: 409 });

    expect(tx.transaction.update).toHaveBeenCalledTimes(1);
    expect(tx.investigationNote.create).toHaveBeenCalledTimes(1);
  });

  it('propagates investigation note persistence failures', async () => {
    const error = new Error('Note persistence failed');

    tx.investigationNote.create.mockRejectedValue(error);

    await expect(
      service.reopenTransaction(id, 'Investigate', admin),
    ).rejects.toBe(error);

    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('propagates audit persistence failures', async () => {
    const error = new Error('Audit persistence failed');

    tx.auditLog.create.mockRejectedValue(error);

    await expect(
      service.reopenTransaction(id, 'Investigate', analyst),
    ).rejects.toBe(error);
  });
});

describe('ReopenTransactionDto', () => {
  it('trims a valid reopening reason', async () => {
    const dto = plainToInstance(
      ReopenTransactionDto,
      { reason: '  Investigate activity  ' },
    );

    expect(dto.reason).toBe('Investigate activity');
    expect(await validate(dto)).toHaveLength(0);
  });

  it.each([
    {},
    { reason: '' },
    { reason: '   ' },
    { reason: 123 },
    { reason: null },
    { reason: 'x'.repeat(1001) },
  ])('rejects an invalid payload %j', async (payload) => {
    const dto = plainToInstance(
      ReopenTransactionDto,
      payload,
    );

    expect((await validate(dto)).length).toBeGreaterThan(0);
  });

  it('accepts the maximum reason length', async () => {
    const dto = plainToInstance(
      ReopenTransactionDto,
      { reason: 'x'.repeat(1000) },
    );

    expect(await validate(dto)).toHaveLength(0);
  });
});
