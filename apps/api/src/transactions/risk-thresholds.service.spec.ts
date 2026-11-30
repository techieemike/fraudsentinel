import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RiskThresholdsService } from './risk-thresholds.service';

describe('RiskThresholdsService', () => {
  const admin = { id: 'admin-a', role: Role.ADMIN, orgId: 'a' };

  const client = {
    $queryRaw: jest.fn(),
    platformSetting: {
      findFirst: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
    },
    auditLog: { create: jest.fn() },
  };

  const prisma = {
    ...client,
    $transaction: jest.fn(),
  };

  const service = new RiskThresholdsService(
    prisma as unknown as PrismaService,
  );

  beforeEach(() => {
    jest.resetAllMocks();

    prisma.$transaction.mockImplementation(
      (callback: (tx: typeof client) => unknown) => callback(client),
    );
  });

  it('loads tenant settings independently and defaults when absent', async () => {
    client.platformSetting.findFirst.mockImplementation(({ where }) =>
      where.orgId === 'a'
        ? { value: { medium: 25, high: 55 } }
        : null,
    );

    await expect(service.get('a')).resolves.toEqual({
      medium: 25,
      high: 55,
      critical: 90,
    });

    await expect(service.get('b')).resolves.toEqual({
      medium: 40,
      high: 70,
      critical: 90,
    });
  });

  it('preserves legacy settings with high thresholds at or above 90', async () => {
    client.platformSetting.findFirst.mockResolvedValue({
      value: { medium: 40, high: 95 },
    });

    await expect(service.get('a')).resolves.toEqual({
      medium: 40,
      high: 95,
    });
  });

  it('serializes updates, scopes writes, and audits changes', async () => {
    const before = { medium: 25, high: 55 };

    const after = {
      medium: 35,
      high: 65,
      critical: 90,
    };

    client.platformSetting.findFirst.mockResolvedValue({
      id: 'setting-a',
      value: before,
    });

    client.platformSetting.update.mockResolvedValue({
      id: 'setting-a',
    });

    await expect(service.update(after, admin)).resolves.toEqual(after);

    expect(client.$queryRaw).toHaveBeenCalledWith(
      expect.any(Array),
      admin.orgId,
    );

    expect(client.platformSetting.update).toHaveBeenCalledWith({
      where: {
        id: 'setting-a',
        key: 'fraud.riskThresholds',
        orgId: 'a',
      },
      data: { value: after },
    });

    expect(client.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        orgId: 'a',
        metadata: { before, after },
      }),
    });
  });

  it('rejects invalid ordering and non-administrators', async () => {
    await expect(
      service.update(
        { medium: 80, high: 70, critical: 90 },
        admin,
      ),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      service.update(
        { medium: 40, high: 90, critical: 90 },
        admin,
      ),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      service.update(
        { medium: 40, high: 70, critical: 90 },
        { ...admin, role: Role.ANALYST },
      ),
    ).rejects.toMatchObject({ status: 403 });

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});