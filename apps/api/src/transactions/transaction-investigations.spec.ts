import {
  ReviewStatus,
  RiskLevel,
  Role,
} from '@prisma/client';

import { ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { QueryTransactionsDto } from './dto/query-transactions.dto';
import { TransactionsService } from './transactions.service';

describe('Tenant administrator investigation workspace', () => {
  const orgId = 'tenant-a';

  const admin = {
    id: 'admin-a',
    orgId,
    role: Role.ADMIN,
  };

  const prisma = {
    transaction: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const service = new TransactionsService(
    prisma as unknown as PrismaService,
  );

  const views = [
    'MY_INVESTIGATIONS',
    'ACQUIRED',
    'UNASSIGNED',
    'ALL_ACTIVE',
    'CLOSED_INVESTIGATIONS',
  ] as const;

  beforeEach(() => {
    jest.resetAllMocks();

    prisma.$transaction.mockResolvedValue([51, []]);
  });

  async function query(
    view: QueryTransactionsDto['investigationView'],
    overrides: Partial<QueryTransactionsDto> = {},
  ) {
    return service.findAll(
      {
        page: 1,
        pageSize: 25,
        investigationView: view,
        ...overrides,
      },
      admin,
    );
  }

  function where() {
    return prisma.transaction.count.mock.calls[0][0].where;
  }

  function investigationFilter() {
    const filters = where().AND;
    return filters[filters.length - 1];
  }

  it.each(views)(
    'scopes %s to the authenticated tenant',
    async (view) => {
      await query(view);

      expect(where().orgId).toBe(orgId);

      expect(
        prisma.transaction.findMany.mock.calls[0][0].where,
      ).toEqual(where());
    },
  );

  it.each([
    Role.ANALYST,
    Role.MERCHANT_OWNER,
    Role.VIEWER,
    Role.SUPER_ADMIN,
  ])(
    'rejects investigation workspace access for %s',
    async (role) => {
      await expect(
        service.findAll(
          {
            page: 1,
            pageSize: 25,
            investigationView: 'ALL_ACTIVE',
          },
          { ...admin, role },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(prisma.transaction.findMany)
        .not.toHaveBeenCalled();
    },
  );

  it('restricts My Investigations to the current administrator', async () => {
    await query('MY_INVESTIGATIONS');

    expect(investigationFilter().acquiredById)
      .toBe(admin.id);
  });

  it('uses the authenticated administrator identity', async () => {
    await service.findAll(
      {
        page: 1,
        pageSize: 25,
        investigationView: 'MY_INVESTIGATIONS',
      },
      { ...admin, id: 'admin-b' },
    );

    expect(investigationFilter().acquiredById)
      .toBe('admin-b');
  });

  it('restricts Acquired to assigned transactions', async () => {
    await query('ACQUIRED');

    expect(investigationFilter().acquiredById)
      .toEqual({ not: null });
  });

  it('restricts Unassigned to transactions without an owner', async () => {
    await query('UNASSIGNED');

    expect(investigationFilter().acquiredById)
      .toBeNull();
  });

  it('excludes unclassified transactions from Unassigned', async () => {
    await query('UNASSIGNED');

    expect(investigationFilter().riskLevel)
      .toEqual({ not: null });
  });

  it('includes assigned and unassigned transactions in All Active', async () => {
    await query('ALL_ACTIVE');

    expect(investigationFilter())
      .not.toHaveProperty('acquiredById');
  });

  it.each([
    'MY_INVESTIGATIONS',
    'ACQUIRED',
    'UNASSIGNED',
    'ALL_ACTIVE',
  ] as const)(
    'excludes closed transactions from %s',
    async (view) => {
      await query(view);

      expect(investigationFilter().reviewStatus.in)
        .not.toContain(ReviewStatus.CLOSED);
    },
  );

  it.each([
    'MY_INVESTIGATIONS',
    'ACQUIRED',
    'UNASSIGNED',
    'ALL_ACTIVE',
  ] as const)(
    'keeps escalated transactions separate from %s',
    async (view) => {
      await query(view);

      expect(investigationFilter().reviewStatus.in)
        .not.toContain(ReviewStatus.ESCALATED);
    },
  );

  it.each([
    'MY_INVESTIGATIONS',
    'ACQUIRED',
    'UNASSIGNED',
    'ALL_ACTIVE',
  ] as const)(
    'excludes pending escalations from %s',
    async (view) => {
      await query(view);

      expect(investigationFilter()).toMatchObject({
        escalations: {
          none: {
            orgId,
            status: 'PENDING',
          },
        },
      });
    },
  );

  it('excludes unclassified transactions from All Active', async () => {
    await query('ALL_ACTIVE');

    expect(investigationFilter().riskLevel)
      .toEqual({ not: null });
  });

  it('requires CLOSED status in Closed Investigations', async () => {
    await query('CLOSED_INVESTIGATIONS');

    expect(investigationFilter().AND)
      .toContainEqual({
        reviewStatus: ReviewStatus.CLOSED,
        escalations: {
          none: {
            orgId,
            status: 'PENDING',
          },
        },
      });
  });

  it('requires investigation history for closed records', async () => {
    await query('CLOSED_INVESTIGATIONS');

    const history = investigationFilter().AND.find(
      (filter: { OR?: unknown[] }) =>
        Array.isArray(filter.OR),
    );

    expect(history).toBeDefined();

    expect(history.OR).toContainEqual({
      investigationNotes: {
        some: { orgId },
      },
    });
  });

  it.each([
    RiskLevel.LOW,
    RiskLevel.MEDIUM,
    RiskLevel.HIGH,
    RiskLevel.CRITICAL,
  ])(
    'preserves the selected %s risk filter',
    async (riskLevel) => {
      await query('ALL_ACTIVE', { riskLevel });

      expect(where().riskLevel).toBe(riskLevel);
    },
  );

  it('applies risk ordering before database pagination', async () => {
    await query('ALL_ACTIVE', { page: 2 });

    expect(
      prisma.transaction.findMany.mock.calls[0][0],
    ).toMatchObject({
      orderBy: [
        {
          riskLevel: {
            sort: 'desc',
            nulls: 'last',
          },
        },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      skip: 25,
      take: 25,
    });
  });

  it('returns correct pagination metadata', async () => {
    const result = await query(
      'ALL_ACTIVE',
      { page: 2 },
    );

    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 25,
      total: 51,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
  });

  it('preserves ordinary transaction ordering', async () => {
    await query(undefined);

    expect(
      prisma.transaction.findMany.mock.calls[0][0].orderBy,
    ).toEqual([
      { createdAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('preserves merchant filtering', async () => {
    await query('ALL_ACTIVE', {
      merchantId: 'merchant-a',
    });

    expect(where().merchantId)
      .toBe('merchant-a');
  });

  it('preserves transaction search filtering', async () => {
    await query('ALL_ACTIVE', {
      search: 'TXN-123',
    });

    expect(where().OR).toContainEqual({
      transactionRef: {
        contains: 'TXN-123',
        mode: 'insensitive',
      },
    });
  });
});