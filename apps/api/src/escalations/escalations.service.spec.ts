import { NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EscalationsService } from './escalations.service';

describe('EscalationsService.create', () => {
  const actor = { id: 'analyst-a', orgId: 'tenant-a', role: Role.ANALYST };
  const dto = { transactionId: 'transaction-a', reason: 'Investigate activity' };
  const conflict = {
    status: 409,
    message: 'A pending escalation already exists for this transaction.',
  };
  const tx = {
    $queryRaw: jest.fn(),
    transaction: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    escalation: { findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
    alertOutbox: { create: jest.fn() },
    investigationNote: { create: jest.fn() },
    auditLog: { create: jest.fn(), createMany: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(),
  };
  const service = new EscalationsService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    tx.$queryRaw.mockResolvedValue([{ id: dto.transactionId }]);
    tx.transaction.findFirst.mockResolvedValue({
      id: dto.transactionId,
      reviewStatus: 'OPEN',
      riskLevel: 'HIGH',
    });
    tx.escalation.findFirst.mockResolvedValue(null);
    tx.investigationNote.create.mockResolvedValue({ id: 'note-a' });
    prisma.$transaction.mockImplementation(
      (callback: (transaction: typeof tx) => Promise<unknown>) => callback(tx),
    );
  });

  it('returns 409 when the tenant transaction already has a pending escalation', async () => {
    tx.escalation.findFirst.mockResolvedValue({ id: 'pending-a' });

    await expect(service.create(dto, actor)).rejects.toMatchObject(conflict);
    expect(tx.escalation.findFirst).toHaveBeenCalledWith({
      where: {
        orgId: actor.orgId,
        transactionId: dto.transactionId,
        status: 'PENDING',
      },
      select: { id: true },
    });
    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it.each([
    { target: ['orgId', 'transactionId'] },
    { target: 'Escalation_one_pending_per_transaction_idx' },
  ])('returns one success and one 409 when concurrent requests race (%j)', async (meta) => {
    // Both reads miss; the database uniqueness check rejects the second insert.
    tx.escalation.create
      .mockResolvedValueOnce({ id: 'pending-a' })
      .mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
          meta,
        }),
      );

    const results = await Promise.allSettled([
      service.create(dto, actor),
      service.create(dto, actor),
    ]);

    expect(results).toEqual(
      expect.arrayContaining([
        { status: 'fulfilled', value: { id: 'pending-a' } },
        { status: 'rejected', reason: expect.objectContaining(conflict) },
      ]),
    );
    expect(tx.escalation.create).toHaveBeenCalledTimes(2);
    expect(tx.transaction.update).toHaveBeenCalledWith({
      where: { id: dto.transactionId, orgId: actor.orgId },
      data: {
        reviewStatus: 'ESCALATED',
        reviewedById: actor.id,
        reviewedAt: expect.any(Date),
        reviewedNote: dto.reason,
      },
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(2);

    expect(tx.investigationNote.create).toHaveBeenCalledTimes(1);
    expect(tx.investigationNote.create).toHaveBeenCalledWith({
      data: {
        orgId: actor.orgId,
        transactionId: dto.transactionId,
        escalationId: 'pending-a',
        userId: actor.id,
        note: dto.reason,
      },
    });

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'INVESTIGATION_NOTE_CREATED',
        entityId: 'note-a',
      }),
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: actor.orgId,
        action: 'ESCALATION_CREATED',
        entityId: 'pending-a',
      }),
    });
  });

  it('rejects another tenant’s transaction before checking pending escalations', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    const otherTenantActor = { ...actor, id: 'analyst-b', orgId: 'tenant-b' };

    await expect(service.create(dto, otherTenantActor)).rejects.toThrow(
      NotFoundException,
    );
    expect(tx.$queryRaw).toHaveBeenCalledWith(
      expect.any(Array), dto.transactionId, otherTenantActor.orgId,
    );
    expect(tx.escalation.findFirst).not.toHaveBeenCalled();
    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it.each(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])(
    'allows escalation of an active %s risk transaction',
    async (riskLevel) => {
      tx.transaction.findFirst.mockResolvedValue({
        reviewStatus: 'OPEN',
        riskLevel,
      });

      tx.escalation.create.mockResolvedValue({ id: 'pending-a' });

      await expect(service.create(dto, actor))
        .resolves.toEqual({ id: 'pending-a' });

      expect(tx.transaction.update).toHaveBeenCalledWith({
        where: { id: dto.transactionId, orgId: actor.orgId },
        data: expect.objectContaining({
          reviewStatus: 'ESCALATED',
          reviewedNote: dto.reason,
        }),
      });

      expect(tx.investigationNote.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orgId: actor.orgId,
          escalationId: 'pending-a',
          note: dto.reason,
        }),
      });
    },
  );

  it.each(['IN_PROGRESS', 'INVESTIGATED'])(
    'allows escalation from active status %s',
    async (reviewStatus) => {
      tx.transaction.findFirst.mockResolvedValue({
        reviewStatus,
        riskLevel: 'MEDIUM',
      });

      tx.escalation.create.mockResolvedValue({ id: 'pending-a' });

      await expect(service.create(dto, actor))
        .resolves.toEqual({ id: 'pending-a' });
    },
  );

  it.each(['', '   ', 'x'.repeat(1001)])(
    'rejects an invalid escalation note',
    async (reason) => {
      await expect(service.create({ ...dto, reason }, actor))
        .rejects.toMatchObject({ status: 400 });

      expect(tx.escalation.create).not.toHaveBeenCalled();
      expect(tx.investigationNote.create).not.toHaveBeenCalled();
    },
  );

  it('denies escalation by a viewer', async () => {
    await expect(service.create(dto, {
      ...actor, role: Role.VIEWER,
    })).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects escalation of an unclassified transaction', async () => {
    tx.transaction.findFirst.mockResolvedValue({
      reviewStatus: 'OPEN',
      riskLevel: null,
    });

    await expect(service.create(dto, actor))
      .rejects.toMatchObject({ status: 409 });

    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it('rejects escalation of a closed review', async () => {
    tx.transaction.findFirst.mockResolvedValue({ reviewStatus: 'CLOSED' });
    await expect(service.create(dto, actor)).rejects.toMatchObject({ status: 409 });
    expect(tx.escalation.create).not.toHaveBeenCalled();
  });

  it('rejects escalation decisions from analysts', async () => {
    await expect(service.decide('pending-a', {
      decision: 'APPROVED', resolution: 'Reviewed evidence',
    }, actor)).rejects.toMatchObject({ status: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('scopes an administrator’s escalation lookup to their tenant', async () => {
    const admin = { ...actor, role: Role.ADMIN, orgId: 'tenant-b' };
    await expect(service.decide('pending-a', {
      decision: 'APPROVED', resolution: 'Reviewed evidence',
    }, admin)).rejects.toMatchObject({ status: 404 });
    expect(tx.escalation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pending-a', orgId: 'tenant-b' } }),
    );
    expect(tx.escalation.updateMany).not.toHaveBeenCalled();
  });

  it.each(['APPROVED', 'REJECTED'] as const)(
    'records %s, closes the review, and writes both audits in one transaction',
    async (decision) => {
      const admin = { ...actor, id: 'admin-a', role: Role.ADMIN };
      const resolution = 'Reviewed evidence';
      tx.escalation.findFirst
        .mockResolvedValueOnce({ id: 'pending-a', transactionId: dto.transactionId, status: 'PENDING' })
        .mockResolvedValueOnce({ id: 'pending-a', status: decision });
      tx.escalation.updateMany.mockResolvedValue({ count: 1 });
      tx.transaction.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.decide('pending-a', { decision, resolution }, admin))
        .resolves.toMatchObject({ status: decision });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.escalation.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'pending-a', orgId: actor.orgId, status: 'PENDING' },
        data: expect.objectContaining({ status: decision }),
      }));
      expect(tx.transaction.updateMany).toHaveBeenCalledWith({
        where: { id: dto.transactionId, orgId: actor.orgId },
        data: {
          reviewStatus: 'CLOSED', reviewedById: admin.id,
          reviewedAt: expect.any(Date), reviewedNote: resolution,
        },
      });
      expect(tx.auditLog.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({ action: `ESCALATION_${decision}`, orgId: actor.orgId }),
          expect.objectContaining({ action: 'TRANSACTION_REVIEW_CLOSED', orgId: actor.orgId }),
        ],
      });
    },
  );

  it('propagates unrelated unique constraint failures', async () => {
    const error = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      { code: 'P2002', clientVersion: 'test', meta: { target: ['id'] } },
    );
    tx.escalation.create.mockRejectedValue(error);

    await expect(service.create(dto, actor)).rejects.toBe(error);
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });
});
