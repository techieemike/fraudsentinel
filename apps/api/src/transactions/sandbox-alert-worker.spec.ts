import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { SandboxAlertWorker } from './sandbox-alert-worker';

describe('SandboxAlertWorker', () => {
  const event = { id: 'alert', orgId: 'tenant-a', aggregateId: 'transaction-a', attempts: 0 };
  const outbox = { findFirst: jest.fn(), updateMany: jest.fn() };
  const client = {
    alertOutbox: outbox,
    transaction: { findFirstOrThrow: jest.fn() },
    notificationLog: { createMany: jest.fn() },
  };
  const prisma = { ...client, $transaction: jest.fn() };
  const worker = new SandboxAlertWorker(new ConfigService(), prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.resetAllMocks();
    outbox.findFirst.mockResolvedValue(event);
    outbox.updateMany.mockResolvedValue({ count: 1 });
    client.transaction.findFirstOrThrow.mockResolvedValue({ transactionRef: 'case-a', riskScore: 75, riskLevel: 'HIGH' });
    prisma.$transaction.mockImplementation((callback: (tx: typeof client) => unknown) => callback(client));
  });

  it('captures all three channels in the claiming transaction', async () => {
    await expect(worker.deliverNext()).resolves.toBe(true);
    expect(client.transaction.findFirstOrThrow).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'transaction-a', orgId: 'tenant-a' },
    }));
    expect(client.notificationLog.createMany).toHaveBeenCalledWith({
      data: ['EMAIL', 'SLACK', 'WHATSAPP'].map((channel) => expect.objectContaining({
        channel, orgId: 'tenant-a', transactionRef: 'case-a',
        messageContent: 'Sandbox capture only. No external recipient was contacted.',
      })),
    });
  });

  it.each([
    ['HIGH', 75],
    ['CRITICAL', 95],
  ])('preserves %s risk level across all notification channels', async (riskLevel, riskScore) => {
    client.transaction.findFirstOrThrow.mockResolvedValue({
      transactionRef: 'case-a',
      riskScore,
      riskLevel,
    });

    await expect(worker.deliverNext()).resolves.toBe(true);

    expect(client.transaction.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'transaction-a', orgId: 'tenant-a' },
        select: expect.objectContaining({ riskLevel: true }),
      }),
    );

    expect(client.notificationLog.createMany).toHaveBeenCalledWith({
      data: ['EMAIL', 'SLACK', 'WHATSAPP'].map((channel) =>
        expect.objectContaining({
          channel,
          orgId: 'tenant-a',
          transactionRef: 'case-a',
          riskScore,
          riskLevel,
        }),
      ),
    });
  });
  it('does not log duplicates when another poller claims the event', async () => {
    outbox.updateMany.mockResolvedValue({ count: 0 });
    await expect(worker.deliverNext()).resolves.toBe(false);
    expect(client.notificationLog.createMany).not.toHaveBeenCalled();
  });

  it.each([[0, 'PENDING'], [4, 'FAILED']])('records failed attempt %s as %s', async (attempts, status) => {
    outbox.findFirst.mockResolvedValue({ ...event, attempts });
    prisma.$transaction.mockRejectedValue(new Error('database write failed'));
    await expect(worker.deliverNext()).resolves.toBe(false);
    expect(outbox.updateMany).toHaveBeenCalledWith({
      where: { id: 'alert', orgId: 'tenant-a', status: 'PENDING', attempts },
      data: expect.objectContaining({ status, attempts: attempts + 1, availableAt: expect.any(Date) }),
    });
  });
});
