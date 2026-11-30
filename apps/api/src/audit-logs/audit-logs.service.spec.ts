import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuditLogsService } from './audit-logs.service';

describe('AuditLogsService category filtering', () => {
  const actor = {
    id: 'platform-admin',
    role: Role.SUPER_ADMIN,
    orgId: null,
  };

  const count = jest.fn().mockResolvedValue(0);
  const findMany = jest.fn().mockResolvedValue([]);

  const prisma = {
    auditLog: { count, findMany },
    $transaction: jest.fn(async (queries: Promise<unknown>[]) =>
      Promise.all(queries),
    ),
  };

  const service = new AuditLogsService(prisma as any);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['USER', ['User', 'Organization']],
    ['TRANSACTION', ['Transaction', 'Escalation', 'InvestigationNote']],
    ['SYSTEM', ['PlatformSetting']],
  ] as const)('filters %s records', async (category, entities) => {
    await service.findAll({ category, page: 1, pageSize: 25 }, actor);

    const countWhere = count.mock.calls[0][0].where;
    const listWhere = findMany.mock.calls[0][0].where;

    expect(countWhere.entity).toEqual({ in: entities });
    expect(listWhere.entity).toEqual({ in: entities });
  });

  it('combines category and entity filters', async () => {
    await service.findAll(
      { category: 'TRANSACTION', entity: 'Transaction', page: 1, pageSize: 25 },
      actor,
    );

    const where = count.mock.calls[0][0].where;

    expect(where.entity).toEqual({
      in: ['Transaction', 'Escalation', 'InvestigationNote'],
    });
    expect(where.AND).toEqual([{ entity: 'Transaction' }]);
  });

  it('preserves unfiltered requests', async () => {
    await service.findAll({ page: 1, pageSize: 25 }, actor);

    const where = count.mock.calls[0][0].where;

    expect(where.entity).toBeUndefined();
  });

  it('rejects unauthorized actors', async () => {
    await expect(
      service.findAll(
        { page: 1, pageSize: 25 },
        { id: 'tenant-viewer', role: Role.VIEWER, orgId: 'tenant-1' },
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(count).not.toHaveBeenCalled();
  });

  it('uses database filtering before pagination', async () => {
    await service.findAll(
      { category: 'USER', page: 2, pageSize: 10 },
      actor,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: expect.objectContaining({
          entity: { in: ['User', 'Organization'] },
        }),
      }),
    );
  });
  it('forces tenant scope in both count and paginated record queries', async () => {
    await service.findAll({ page: 2, pageSize: 10, search: 'other', actorId: 'some-actor' }, { id: 'admin', role: Role.ADMIN, orgId: 'tenant-1' });
    expect(count.mock.calls[0][0].where).toMatchObject({ orgId: 'tenant-1', userId: 'some-actor' });
    expect(findMany.mock.calls[0][0]).toMatchObject({ where: { orgId: 'tenant-1' }, skip: 10, take: 10 });
  });
  it.each([{ orgId: 'tenant-2' }, { scope: 'PLATFORM' as const }])('rejects tenant scope overrides %j', async filter => {
    await expect(service.findAll({ ...filter, page: 1, pageSize: 25 }, { id: 'admin', role: Role.ADMIN, orgId: 'tenant-1' })).rejects.toThrow(ForbiddenException);
    expect(count).not.toHaveBeenCalled();
  });
  it('allows platform administrators to select a tenant or platform-only events', async () => {
    await service.findAll({ orgId: 'tenant-2', page: 1, pageSize: 25 }, actor);
    expect(count.mock.calls[0][0].where.orgId).toBe('tenant-2');
    await service.findAll({ scope: 'PLATFORM', page: 1, pageSize: 25 }, actor);
    expect(count.mock.calls[1][0].where.orgId).toBeNull();
  });
});

