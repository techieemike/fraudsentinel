import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ReportsService } from './reports.service';

const ADMIN = { id: 'admin-1', role: Role.ADMIN, orgId: 'tenant-a' };
const VIEWER = { id: 'viewer-1', role: Role.VIEWER, orgId: 'tenant-a' };
const SUPER = { id: 'platform-1', role: Role.SUPER_ADMIN, orgId: null };
const MERCHANT = { id: 'owner-1', role: Role.MERCHANT_OWNER, orgId: 'tenant-a' };

function service(queryRaw: jest.Mock, overrides: Record<string, unknown> = {}) {
  const prisma = {
    $queryRaw: queryRaw,
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    merchantOwnership: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides,
  };
  return { prisma, reports: new ReportsService(prisma as never) };
}

function sqlText(query: unknown): string {
  const sql = query as { strings?: readonly string[] };
  return (sql.strings ?? []).join('?');
}

describe('ReportsService', () => {
  it('keeps currency totals separate and defines flagged explicitly', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([
        { currency: 'NGN', risk: 'LOW', decision: 'ALLOW', count: 5, amount: '1000.00' },
        { currency: 'NGN', risk: 'HIGH', decision: 'BLOCK', count: 2, amount: '500.00' },
        { currency: 'USD', risk: 'MEDIUM', decision: 'REVIEW', count: 1, amount: '100.00' },
      ])
      .mockResolvedValueOnce([
        { channel: 'Mobile Money', count: 5, flagged: 1 },
        { channel: null, count: 3, flagged: 2 },
      ]);
    const { reports } = service(queryRaw);

    const result = await reports.summary({}, ADMIN);

    expect(result.totals).toEqual({ transactions: 8, flagged: 3, unflagged: 5 });
    expect(result.byCurrency).toEqual({
      NGN: { transactions: 7, flagged: 2, amount: '1500.00' },
      USD: { transactions: 1, flagged: 1, amount: '100.00' },
    });
    expect(result.definitions.flagged).toContain('REVIEW or BLOCK');
    expect(result.channels).toEqual([
      { channel: 'Mobile Money', count: 5, flagged: 1 },
      { channel: 'Unknown / unclassified', count: 3, flagged: 2 },
    ]);
  });

  it('groups by the persisted risk column rather than the output alias', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { reports } = service(queryRaw);

    await reports.summary({}, ADMIN);

    const sql = sqlText(queryRaw.mock.calls[0][0]);
    expect(sql).toContain('GROUP BY t."currency", t."riskLevel"::text, t."decision"');
    expect(sql).toContain('ORDER BY t."currency", t."riskLevel"::text, t."decision"');
    expect(sql).not.toContain('t."risk"');
  });

  it('forces tenant scope and rejects cross-tenant report requests', async () => {
    const { reports } = service(jest.fn().mockResolvedValue([]));

    await expect(reports.summary({ orgId: 'tenant-b' }, ADMIN)).rejects.toBeInstanceOf(ForbiddenException);
    const platform = await reports.summary({}, SUPER);
    expect(platform.scope).toEqual({ platformAggregate: true, orgId: null });
  });

  it('limits merchant owners to merchants they own', async () => {
    const { prisma, reports } = service(jest.fn().mockResolvedValue([]));
    prisma.merchantOwnership.findMany.mockResolvedValue([{ merchantId: 'merchant-a' }]);

    await expect(reports.summary({ merchantId: 'merchant-b' }, MERCHANT)).rejects.toBeInstanceOf(ForbiddenException);
    const result = await reports.summary({}, MERCHANT);
    expect(prisma.merchantOwnership.findMany).toHaveBeenCalledWith({
      where: { orgId: 'tenant-a', userId: 'owner-1' },
      select: { merchantId: true },
    });
    expect(result.scope).toEqual({ platformAggregate: false, orgId: 'tenant-a' });
  });

  it('denies CSV export to non-administrators even if the permission is present', async () => {
    const queryRaw = jest.fn();
    const { reports } = service(queryRaw);

    await expect(reports.exportCsv({}, VIEWER)).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('bounds exports, escapes spreadsheet formulas, and audits the download', async () => {
    const queryRaw = jest.fn().mockResolvedValue([
      {
        transactionRef: '=CMD()',
        createdAt: new Date('2026-11-26T10:00:00.000Z'),
        merchantId: 'merchant "A"',
        amount: '12500.50',
        currency: 'NGN',
        channel: 'momo',
        country: 'NG',
        risk: 'HIGH',
        score: 87,
        decision: 'REVIEW',
        review: 'OPEN',
        model: 'v3',
        provenance: 'SYNTHETIC',
      },
    ]);
    const { prisma, reports } = service(queryRaw);

    const result = await reports.exportCsv({ from: '2026-11-25T00:00:00.000Z', to: '2026-11-26T00:00:00.000Z', limit: 50000 }, ADMIN);

    expect(result.rows).toBe(1);
    expect(result.csv).toContain('"\'=CMD()"');
    expect(result.csv).toContain('"merchant ""A"""');
    expect(result.csv).toContain('"Mobile Money"');
    expect(result.csv).not.toContain('rawPayload');
    expect(result.csv).not.toContain('aiExplanation');
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        action: 'TRANSACTION_REPORT_EXPORTED',
        entity: 'TransactionReport',
        metadata: expect.objectContaining({ rows: 1, limit: 10000 }),
      }),
    }));
  });
});
