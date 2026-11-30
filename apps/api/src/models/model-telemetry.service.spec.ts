import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ModelTelemetryQueryDto } from './dto/model-telemetry-query.dto';
import { ModelTelemetryService } from './model-telemetry.service';

describe('ModelTelemetryService', () => {
  const actor = { id: 'user-a', role: Role.ANALYST, orgId: 'tenant-a' };
  const prisma = {
    $queryRaw: jest.fn(),
    merchantOwnership: { findMany: jest.fn() },
  };
  const config = { get: jest.fn() };
  const service = new ModelTelemetryService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
  );

  let results: unknown[][];

  const setResults = (values: unknown[][]) => {
    results = [...values];
    prisma.$queryRaw.mockImplementation(() => Promise.resolve(results.shift() ?? []));
  };

  const empty = () => [
    [{}],
    [],
    [],
    [],
    [{}],
    [{}],
    [],
    [],
    [],
    [],
    [{}],
  ] as unknown[][];

  beforeEach(() => {
    jest.resetAllMocks();
    config.get.mockReturnValue(undefined);
    prisma.merchantOwnership.findMany.mockResolvedValue([]);
    setResults(empty());
  });

  it('forces tenant scope and denies cross-tenant telemetry', async () => {
    await expect(
      service.overview({ orgId: 'tenant-b' } as ModelTelemetryQueryDto, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();

    const result = await service.overview({}, actor);
    expect(result.scope).toEqual({ platformAggregate: false, orgId: 'tenant-a' });
    expect(result.window.source).toBe('DEFAULT_24H');
    expect(result.window.interval).toBe('hour');
  });

  it('returns platform aggregates for super admins without case evidence', async () => {
    setResults(empty());
    const platform = await service.overview(
      {},
      { id: 'root', role: Role.SUPER_ADMIN, orgId: null },
    );
    expect(platform.scope).toEqual({ platformAggregate: true, orgId: null });

    setResults(empty());
    const tenant = await service.overview(
      { orgId: 'tenant-b' } as ModelTelemetryQueryDto,
      { id: 'root', role: Role.SUPER_ADMIN, orgId: null },
    );
    expect(tenant.scope).toEqual({ platformAggregate: false, orgId: 'tenant-b' });
    expect(JSON.stringify(platform)).not.toMatch(/aiExplanation|rawPayload|evidence/);
  });

  it('rejects an inverted window', async () => {
    await expect(
      service.overview(
        {
          from: '2026-11-25T02:00:00.000Z',
          to: '2026-11-25T01:00:00.000Z',
        } as ModelTelemetryQueryDto,
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps measured percentiles, throughput, backlog and governance without inventing health', async () => {
    setResults([
      [{
        processing_samples: 4,
        inference_samples: 4,
        explanation_samples: 2,
        processing_p50: 120,
        processing_p95: 180,
        processing_p99: 195,
        inference_p50: 40,
        inference_p95: 55,
        inference_p99: 60,
        explanation_p50: 10,
        explanation_p95: 12,
        explanation_p99: 14,
      }],
      [
        { bucket: '2026-11-25T00:00:00Z', accepted: 3, published: 3, scored: 2, failed: 1 },
      ],
      [{ label: 'SCORED', count: 2 }, { label: 'FAILED', count: 1 }],
      [{ label: 'SCORING_FAILED', count: 1 }],
      [{ pending: 2, oldest_pending_at: new Date('2026-11-25T00:00:00.000Z') }],
      [{ last_scored_at: new Date('2026-11-25T01:00:00.000Z'), age_seconds: 42 }],
      [{ label: 'synthetic-trees-graphsage-v3.1', count: 2 }],
      [{ label: 'NO_PRIOR_RELATIONSHIPS', count: 1 }],
      [{ label: 'AVAILABLE', count: 2 }],
      [{ model: 'lightgbm', samples: 2, p50: 5, p95: 7, p99: 8 }],
      [{ retries: 2 }],
    ]);

    const result = await service.overview(
      {
        from: '2026-11-25T00:00:00.000Z',
        to: '2026-11-25T01:00:00.000Z',
        interval: 'hour',
      } as ModelTelemetryQueryDto,
      actor,
    );

    expect(result.health).toMatchObject({
      available: false,
      status: null,
      version: null,
    });
    expect(result.latency.processingMs).toEqual({ p50: 120, p95: 180, p99: 195 });
    expect(result.latency.samples).toEqual({ processing: 4, inference: 4, explanation: 2 });
    expect(result.modelLatency).toEqual([
      { model: 'lightgbm', samples: 2, p50: 5, p95: 7, p99: 8 },
    ]);
    expect(result.throughput.totals).toEqual({ accepted: 3, published: 3, scored: 2, failed: 1 });
    expect(result.throughput.buckets.map((bucket: { bucket: string }) => bucket.bucket)).toEqual([
      '2026-11-25T00:00:00.000Z',
      '2026-11-25T01:00:00.000Z',
    ]);
    expect(result.throughput.buckets[1]).toMatchObject({
      accepted: 0,
      published: 0,
      scored: 0,
      failed: 0,
    });
    expect(result.backlog.pending).toBe(2);
    expect(result.staleness.ageSeconds).toBe(42);
    expect(result.governance.fallbackReasons).toEqual([
      { reason: 'NO_PRIOR_RELATIONSHIPS', count: 1 },
    ]);
    expect(result.metrics).toEqual({
      averageInferenceMs: null,
      inferenceErrorRate: 33.33,
      fallbackRate: 33.33,
      processingRetries: 2,
      featureDriftPsi: null,
      missingFeatureValues: null,
    });
  });

  it('returns null percentiles when no latency samples exist', async () => {
    const result = await service.overview({}, actor);
    expect(result.latency.processingMs).toEqual({ p50: null, p95: null, p99: null });
    expect(result.latency.samples.processing).toBe(0);
    expect(result.backlog.pending).toBe(0);
    expect(result.staleness.lastScoredAt).toBeNull();
  });

  it('projects merchant owners to merchant-scoped service status only', async () => {
    prisma.merchantOwnership.findMany.mockResolvedValue([
      { merchantId: 'owned-a' },
      { merchantId: 'owned-b' },
    ]);
    const result = await service.overview(
      {},
      { id: 'owner-a', role: Role.MERCHANT_OWNER, orgId: 'tenant-a' },
    );

    expect(prisma.merchantOwnership.findMany).toHaveBeenCalledWith({
      where: { orgId: 'tenant-a', userId: 'owner-a' },
      select: { merchantId: true },
    });
    expect(JSON.stringify(prisma.$queryRaw.mock.calls)).toContain('owned-a');
    expect(result).toEqual({
      generatedAt: expect.any(String),
      scope: { platformAggregate: false, orgId: 'tenant-a' },
      service: {
        fraudDetection: 'UNAVAILABLE',
        transactionMonitoring: 'HEALTHY',
        available: false,
        lastUpdatedAt: expect.any(String),
        observedAt: expect.any(String),
        alerts: [
          {
            code: 'FRAUD_DETECTION_UNAVAILABLE',
            message: 'Fraud detection service is unavailable.',
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /weights|latency|modelVersion|fallbackReason|throughput|aiExplanation|rawPayload/,
    );
  });

  it('gives viewers status only with no alert detail', async () => {
    const result = await service.overview(
      {},
      { id: 'viewer-a', role: Role.VIEWER, orgId: 'tenant-a' },
    );
    expect(result.service.alerts).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(
      /latency|modelVersion|fallbackReason|throughput|aiExplanation|rawPayload/,
    );
  });
});
