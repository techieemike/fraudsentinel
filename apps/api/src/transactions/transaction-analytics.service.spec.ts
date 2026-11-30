import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsQueryDto } from './dto/analytics-query.dto';
import { TransactionAnalyticsService } from './transaction-analytics.service';

describe('TransactionAnalyticsService', () => {
  const actor = { id: 'user-a', role: Role.ADMIN, orgId: 'tenant-a' };
  const prisma = {
    $queryRaw: jest.fn(),
    merchantOwnership: { findMany: jest.fn() },
  };
  const service = new TransactionAnalyticsService(
    prisma as unknown as PrismaService,
  );

  const emptyTotals = {
    total: 0,
    today: 0,
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
    unclassified: 0,
    flagged: 0,
    unflagged: 0,
    reviewed: 0,
    unreviewed: 0,
    synthetic: 0,
    non_synthetic: 0,
    unmarked: 0,
  };

  let rawResults: unknown[][];

  const setRawResults = (results: unknown[][]) => {
    rawResults = [...results];
    prisma.$queryRaw.mockImplementation(() =>
      Promise.resolve(rawResults.shift() ?? []),
    );
  };

  const allEmpty = () =>
    [
      [emptyTotals],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [{}],
    ] as unknown[][];

  beforeEach(() => {
    jest.resetAllMocks();
    setRawResults(allEmpty());
    prisma.merchantOwnership.findMany.mockResolvedValue([]);
  });

  it('forces tenant users to their own organisation', async () => {
    await expect(
      service.overview({ orgId: 'tenant-b' } as AnalyticsQueryDto, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('denies users without a tenant organisation', async () => {
    await expect(
      service.overview({}, { ...actor, orgId: null }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('limits merchant owners to assigned merchants', async () => {
    prisma.merchantOwnership.findMany.mockResolvedValue([
      { merchantId: 'merchant-a' },
    ]);

    await expect(
      service.overview(
        { merchantId: 'merchant-b' } as AnalyticsQueryDto,
        { ...actor, role: Role.MERCHANT_OWNER },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const result = await service.overview(
      { merchantId: 'merchant-a' } as AnalyticsQueryDto,
      { ...actor, role: Role.MERCHANT_OWNER },
    );
    expect(prisma.merchantOwnership.findMany).toHaveBeenCalledWith({
      where: { orgId: 'tenant-a', userId: 'user-a' },
      select: { merchantId: true },
    });
    expect(result.scope).toMatchObject({
      platformAggregate: false,
      orgId: 'tenant-a',
      merchantIds: ['merchant-a'],
    });
  });

  it('returns platform aggregates for super admins without tenant case detail', async () => {
    setRawResults(allEmpty());
    const platform = await service.overview(
      {},
      { id: 'root', role: Role.SUPER_ADMIN, orgId: null },
    );
    expect(platform.scope).toEqual({
      platformAggregate: true,
      orgId: null,
      merchantIds: null,
    });

    setRawResults(allEmpty());
    const tenant = await service.overview(
      { orgId: 'tenant-b' } as AnalyticsQueryDto,
      { id: 'root', role: Role.SUPER_ADMIN, orgId: null },
    );
    expect(tenant.scope).toEqual({
      platformAggregate: false,
      orgId: 'tenant-b',
      merchantIds: null,
    });
    expect(JSON.stringify(platform)).not.toMatch(/evidence|aiExplanation|rawPayload/i);
  });

  it('rejects an inverted date range', async () => {
    await expect(
      service.overview(
        {
          from: '2026-01-02T00:00:00.000Z',
          to: '2026-01-01T00:00:00.000Z',
        } as AnalyticsQueryDto,
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('normalises channel aliases and keeps currency amounts separate', async () => {
    setRawResults([
      [
        {
          ...emptyTotals,
          total: 6,
          today: 6,
          low: 2,
          high: 3,
          critical: 1,
          flagged: 4,
          unflagged: 2,
        },
      ],
      [
        { channel: 'MOMO', risk_level: 'LOW', decision: 'ALLOW', currency: 'NGN', count: 1, confirmed_fraud: 0, value: '100.00' },
        { channel: 'momo', risk_level: 'HIGH', decision: 'BLOCK', currency: 'NGN', count: 1, confirmed_fraud: 1, value: '200.00' },
        { channel: 'card', risk_level: 'HIGH', decision: 'REVIEW', currency: 'USD', count: 1, confirmed_fraud: 0, value: '10.00' },
        { channel: 'wire', risk_level: 'CRITICAL', decision: 'BLOCK', currency: 'USD', count: 1, confirmed_fraud: 0, value: '20.00' },
        { channel: 'ussd', risk_level: 'LOW', decision: 'ALLOW', currency: 'NGN', count: 1, confirmed_fraud: 0, value: '50.00' },
        { channel: 'unknown', risk_level: null, decision: 'BLOCK', currency: 'NGN', count: 1, confirmed_fraud: 0, value: '30.00' },
      ],
      [],
      [],
      [],
      [],
      [],
      [
        {
          labelled_fraud: 1,
          labelled_legitimate: 1,
          true_positives: 1,
          false_positives: 0,
          true_negatives: 1,
          false_negatives: 0,
        },
      ],
      [{}],
    ]);

    const result = await service.overview({}, actor);
    expect(result.channels.map((channel) => channel.channel)).toEqual([
      'Mobile Money',
      'Card',
      'Bank Transfer',
      'USSD',
      'Unknown / unclassified',
    ]);
    expect(result.channels[0]).toMatchObject({
      total: 2,
      LOW: 1,
      HIGH: 1,
      flagged: 1,
      unflagged: 1,
      confirmedFraud: 1,
      valueByCurrency: { NGN: '300.00' },
    });
    expect(result.channels[1].confirmedFraud).toBe(0);
    expect(prisma.$queryRaw.mock.calls[1][0].text).toMatch(/syntheticGroundTruthFraud/);
    expect(result.channels[2]).toMatchObject({
      channel: 'Bank Transfer',
      valueByCurrency: { USD: '20.00' },
    });
    expect(result.kpis.amountAtRiskByCurrency).toEqual({
      NGN: '230.00',
      USD: '30.00',
    });
    expect(result.reconciliation.consistent).toBe(true);
  });

  it('returns null channel confirmed fraud when no verified labels exist', async () => {
    setRawResults([
      [emptyTotals],
      [
        {
          channel: 'card',
          risk_level: 'HIGH',
          decision: 'BLOCK',
          currency: 'USD',
          count: 1,
          confirmed_fraud: 1,
          value: '10.00',
        },
      ],
      [],
      [],
      [],
      [],
      [],
      [{}],
      [{}],
    ]);

    const result = await service.overview({}, actor);
    expect(result.outcomes.source).toBeNull();
    expect(result.channels[0].confirmedFraud).toBeNull();
  });

  it('maps the other/unknown channel filter to every non-core persisted channel', async () => {
    await service.overview({ channel: 'OTHER_UNKNOWN' } as AnalyticsQueryDto, actor);
    const query = prisma.$queryRaw.mock.calls[0][0] as {
      text: string;
      values?: unknown[];
    };
    expect(query.text).toMatch(/NOT\s*\(/);
    // Prisma parameterises aliases, so assert the bound values, not SQL literals.
    for (const coreValue of [
      'mobilemoney', 'momo', 'card', 'debitcard', 'creditcard',
      'banktransfer', 'wire', 'wiretransfer', 'ussd',
    ]) {
      expect(query.values).toContain(coreValue);
    }
  });

  it('zero-fills missing intervals with one bucket per risk series', async () => {
    setRawResults([
      [emptyTotals],
      [],
      [
        { bucket: '2026-01-01T00:00:00Z', risk_level: 'LOW', count: 2 },
        { bucket: '2026-01-01T00:00:00Z', risk_level: 'HIGH', count: 1 },
        { bucket: '2026-01-01T01:00:00.000Z', risk_level: 'CRITICAL', count: 3 },
      ],
      [],
      [],
      [],
      [],
      [{}],
      [{}],
    ]);

    const result = await service.overview(
      {
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-01T02:00:00.000Z',
        interval: 'hour',
      } as AnalyticsQueryDto,
      actor,
    );

    expect(result.riskSeries.buckets).toEqual([
      { bucket: '2026-01-01T00:00:00.000Z', LOW: 2, MEDIUM: 0, HIGH: 1, CRITICAL: 0, UNCLASSIFIED: 0, total: 3 },
      { bucket: '2026-01-01T01:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 3, UNCLASSIFIED: 0, total: 3 },
      { bucket: '2026-01-01T02:00:00.000Z', LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0, UNCLASSIFIED: 0, total: 0 },
    ]);
    expect(result.riskSeries.emptyIntervals).toBe(1);
    expect(result.riskSeries.totals).toEqual({
      LOW: 2,
      MEDIUM: 0,
      HIGH: 1,
      CRITICAL: 3,
      UNCLASSIFIED: 0,
    });
  });

  it('aligns weekly zero-filled buckets with PostgreSQL Monday boundaries', async () => {
    setRawResults([
      [emptyTotals],
      [],
      [{ bucket: '2026-01-05T00:00:00Z', risk_level: 'LOW', count: 2 }],
      [],
      [],
      [],
      [],
      [{}],
      [{}],
    ]);

    const result = await service.overview(
      {
        from: '2026-01-04T00:00:00.000Z',
        to: '2026-01-10T00:00:00.000Z',
        interval: 'week',
      } as AnalyticsQueryDto,
      actor,
    );

    expect(result.riskSeries.buckets.map((bucket) => bucket.bucket)).toEqual([
      '2025-12-29T00:00:00.000Z',
      '2026-01-05T00:00:00.000Z',
    ]);
    expect(result.riskSeries.buckets[1].LOW).toBe(2);
  });

  it('returns merchant IDs with counts so filters target persisted records', async () => {
    setRawResults([
      [emptyTotals],
      [],
      [],
      [{ id: 'merchant-a', label: 'Acme', count: 4 }],
      [],
      [],
      [],
      [{}],
      [{}],
    ]);

    const result = await service.overview({}, actor);
    expect(result.merchantCounts).toEqual([
      { merchantId: 'merchant-a', merchant: 'Acme', count: 4 },
    ]);
  });

  it('returns null rates instead of inferring labels from risk', async () => {
    setRawResults([
      [
        {
          ...emptyTotals,
          total: 3,
          high: 3,
          flagged: 3,
        },
      ],
      [],
      [],
      [],
      [],
      [],
      [],
      [{}],
      [{}],
    ]);

    const result = await service.overview({}, actor);
    expect(result.outcomes).toMatchObject({
      source: null,
      labelledTransactions: 0,
    });
    expect(result.kpis.confirmedFraud).toBeNull();
    expect(result.kpis.confirmedFraudRate).toBeNull();
    expect(result.kpis.falsePositiveRate).toBeNull();
    expect(result.definitions.confirmedFraud).toMatch(/No verified real-world outcome labels/);
  });

  it('computes rates from recorded synthetic ground truth only', async () => {
    setRawResults([
      [emptyTotals],
      [],
      [],
      [],
      [],
      [],
      [],
      [
        {
          labelled_fraud: 2,
          labelled_legitimate: 2,
          true_positives: 2,
          false_positives: 1,
          true_negatives: 1,
          false_negatives: 0,
        },
      ],
      [{}],
    ]);

    const result = await service.overview({}, actor);
    expect(result.outcomes.source).toBe('SYNTHETIC_GROUND_TRUTH');
    expect(result.kpis.confirmedFraud).toBe(2);
    expect(result.kpis.confirmedFraudRate).toBe(50);
    expect(result.kpis.falsePositiveRate).toBe(33.3333);
  });
});
