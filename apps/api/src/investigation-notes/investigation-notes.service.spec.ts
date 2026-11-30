import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { InvestigationNotesService } from './investigation-notes.service';

describe('InvestigationNotesService active investigations', () => {
  const actor = { id: 'analyst', orgId: 'tenant-a', role: Role.ANALYST };
  const dto = { transactionId: 'transaction-a', note: 'Review evidence' };
  const client = {
    $queryRaw: jest.fn(), transaction: { findFirst: jest.fn(), update: jest.fn() },
    investigationNote: { create: jest.fn() }, auditLog: { create: jest.fn() },
  };
  const prisma = { $transaction: async (callback: (tx: typeof client) => unknown) => callback(client) };
  const service = new InvestigationNotesService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    client.$queryRaw.mockResolvedValue([{ id: dto.transactionId }]);
  });

  it.each([
    ['MEDIUM', 'CLOSED', []],
    ['MEDIUM', 'OPEN', [{ id: 'pending' }]],
    ['HIGH', 'ESCALATED', []],
  ])('rejects a note on a %s case in %s with escalations %j', async (riskLevel, reviewStatus, escalations) => {
    client.transaction.findFirst.mockResolvedValue({ riskLevel, reviewStatus, escalations });
    await expect(service.create(dto, actor)).rejects.toMatchObject({ status: 409 });
    expect(client.investigationNote.create).not.toHaveBeenCalled();
  });

  it.each(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])(
    'allows a note on an OPEN %s risk transaction',
    async (riskLevel) => {
      client.transaction.findFirst.mockResolvedValue({
        riskLevel,
        reviewStatus: 'OPEN',
        escalations: [],
      });

      client.investigationNote.create.mockResolvedValue({ id: 'note' });

      await expect(service.create(dto, actor))
        .resolves.toEqual({ id: 'note' });

      expect(client.transaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: dto.transactionId,
            orgId: actor.orgId,
          },
          data: expect.objectContaining({
            reviewStatus: 'IN_PROGRESS',
          }),
        }),
      );

      expect(client.investigationNote.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orgId: actor.orgId,
            transactionId: dto.transactionId,
            userId: actor.id,
            note: dto.note,
          }),
        }),
      );
    },
  );

  it.each(['IN_PROGRESS', 'INVESTIGATED'])(
    'allows additional notes on an active %s review',
    async (reviewStatus) => {
      client.transaction.findFirst.mockResolvedValue({
        riskLevel: 'HIGH',
        reviewStatus,
        escalations: [],
      });

      client.investigationNote.create.mockResolvedValue({ id: 'note' });

      await expect(service.create(dto, actor))
        .resolves.toEqual({ id: 'note' });
    },
  );

  it('rejects whitespace-only notes', async () => {
    client.transaction.findFirst.mockResolvedValue({
      riskLevel: 'LOW',
      reviewStatus: 'OPEN',
      escalations: [],
    });

    await expect(service.create({
      ...dto, note: '   ',
    }, actor)).rejects.toMatchObject({ status: 409 });

    expect(client.investigationNote.create).not.toHaveBeenCalled();
    expect(client.transaction.update).not.toHaveBeenCalled();
  });

  it('denies investigation note creation by a viewer', async () => {
    await expect(service.create(dto, {
      ...actor, role: Role.VIEWER,
    })).rejects.toMatchObject({ status: 403 });

    expect(client.investigationNote.create).not.toHaveBeenCalled();
  });

  it('checks the transaction under the tenant review lock before writing the note and audit entry', async () => {
    client.transaction.findFirst.mockResolvedValue({ riskLevel: 'MEDIUM', reviewStatus: 'OPEN', escalations: [] });
    client.investigationNote.create.mockResolvedValue({ id: 'note' });
    await expect(service.create(dto, actor)).resolves.toEqual({ id: 'note' });
    expect(client.$queryRaw).toHaveBeenCalledWith(expect.any(Array), dto.transactionId, actor.orgId);
    expect(client.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ orgId: actor.orgId, action: 'INVESTIGATION_NOTE_CREATED' }),
    }));
  });

  it('hides a foreign transaction', async () => {
    client.$queryRaw.mockResolvedValue([]);
    await expect(service.create(dto, actor)).rejects.toMatchObject({ status: 404 });
    expect(client.transaction.findFirst).not.toHaveBeenCalled();
  });
});
