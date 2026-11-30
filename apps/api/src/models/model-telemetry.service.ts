import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ModelTelemetryQueryDto } from './dto/model-telemetry-query.dto';

interface Actor {
  id: string;
  role: Role;
  orgId: string | null;
}

interface Scope {
  orgId: string | null;
  platformAggregate: boolean;
  merchantIds: string[] | null;
}

type Interval = 'hour' | 'day';

type ServiceStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNAVAILABLE';

interface LatencyRow {
  avg_inference_ms: number | null;
  processing_samples: number;
  inference_samples: number;
  explanation_samples: number;
  processing_p50: number | null;
  processing_p95: number | null;
  processing_p99: number | null;
  inference_p50: number | null;
  inference_p95: number | null;
  inference_p99: number | null;
  explanation_p50: number | null;
  explanation_p95: number | null;
  explanation_p99: number | null;
}

interface ThroughputRow {
  bucket: string;
  accepted: number;
  published: number;
  scored: number;
  failed: number;
}

interface GroupRow {
  label: string | null;
  count: number;
}

interface BacklogRow {
  pending: number;
  oldest_pending_at: Date | null;
}

interface StalenessRow {
  last_scored_at: Date | null;
  age_seconds: number | null;
}

interface ModelLatencyRow {
  model: string;
  samples: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

interface RetryRow {
  retries: number;
}

function count(value: unknown): number {
  return Number(value ?? 0);
}

function ms(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

/** Service-level status derived only from scorer health and measured pipeline state. */
function serviceView(input: {
  generatedAt: string;
  scope: { platformAggregate: boolean; orgId: string | null };
  health: { available: boolean; status: string | null; observedAt: string };
  backlog: { pending: number; oldestAgeSeconds: number | null };
  staleness: { ageSeconds: number | null };
  throughput: { totals: { accepted: number; failed: number } };
  actorRole: Role;
}) {
  const reported = (input.health.status ?? '').toUpperCase();
  let fraudDetection: ServiceStatus = 'HEALTHY';
  if (!input.health.available || !reported) fraudDetection = 'UNAVAILABLE';
  else if (/CRITICAL|DOWN|UNHEALTHY|FAILED/.test(reported)) fraudDetection = 'CRITICAL';
  else if (/DEGRADED|DEGRADED_MODE|LIMITED/.test(reported)) fraudDetection = 'DEGRADED';

  const oldest = input.backlog.oldestAgeSeconds ?? 0;
  const freshness = input.staleness.ageSeconds ?? 0;
  let transactionMonitoring: ServiceStatus = 'HEALTHY';
  if (oldest >= 900 || freshness >= 3600) transactionMonitoring = 'CRITICAL';
  else if (input.backlog.pending > 0 && oldest >= 300) transactionMonitoring = 'DEGRADED';
  else if (freshness >= 900) transactionMonitoring = 'DEGRADED';

  const alerts: { code: string; message: string }[] = [];
  if (fraudDetection !== 'HEALTHY') {
    alerts.push({
      code: `FRAUD_DETECTION_${fraudDetection}`,
      message: `Fraud detection service is ${fraudDetection.toLowerCase()}.`,
    });
  }
  if (transactionMonitoring !== 'HEALTHY') {
    alerts.push({
      code: `TRANSACTION_MONITORING_${transactionMonitoring}`,
      message: `Transaction monitoring is ${transactionMonitoring.toLowerCase()}.`,
    });
  }
  if (input.throughput.totals.failed > 0) {
    alerts.push({
      code: 'PROCESSING_FAILURES',
      message: `${input.throughput.totals.failed} failed processing events in the selected window.`,
    });
  }

  return {
    generatedAt: input.generatedAt,
    scope: input.scope,
    service: {
      fraudDetection,
      transactionMonitoring,
      available: input.health.available,
      lastUpdatedAt: input.generatedAt,
      observedAt: input.health.observedAt,
      // VIEWER is read-only and receives status alone; no alert detail.
      alerts: input.actorRole === Role.MERCHANT_OWNER ? alerts : [],
    },
  };
}

function normaliseBucket(raw: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/.exec(raw);
  return match ? `${match[1]}.000Z` : raw;
}

function nextBucket(value: Date, interval: Interval): Date {
  const next = new Date(value);
  next.setUTCMinutes(0, 0, 0);
  if (interval === 'hour') next.setUTCHours(next.getUTCHours() + 1);
  else {
    next.setUTCHours(0, 0, 0, 0);
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

function truncate(value: Date, interval: Interval): Date {
  const bucket = new Date(value);
  bucket.setUTCMinutes(0, 0, 0);
  if (interval === 'hour') return bucket;
  bucket.setUTCHours(0, 0, 0, 0);
  return bucket;
}

/** Live model telemetry. Values come from persisted ingestion records and the scorer health endpoint. */
@Injectable()
export class ModelTelemetryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private async resolveScope(dto: ModelTelemetryQueryDto, actor: Actor): Promise<Scope> {
    const requested = dto.orgId?.trim() ?? null;
    if (actor.role === Role.SUPER_ADMIN) {
      return {
        orgId: requested,
        platformAggregate: requested === null,
        merchantIds: null,
      };
    }
    if (!actor.orgId) {
      throw new ForbiddenException('Tenant context is required for model telemetry.');
    }
    if (requested && requested !== actor.orgId) {
      throw new ForbiddenException('Cross-tenant model telemetry is not permitted.');
    }
    if (actor.role === Role.MERCHANT_OWNER) {
      const ownerships = await this.prisma.merchantOwnership.findMany({
        where: { orgId: actor.orgId, userId: actor.id },
        select: { merchantId: true },
      });
      return {
        orgId: actor.orgId,
        platformAggregate: false,
        merchantIds: ownerships.map((row) => row.merchantId),
      };
    }
    return { orgId: actor.orgId, platformAggregate: false, merchantIds: null };
  }

  private resolveWindow(dto: ModelTelemetryQueryDto) {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from
      ? new Date(dto.from)
      : new Date(to.getTime() - 24 * 60 * 60 * 1000);
    if (from.getTime() > to.getTime()) {
      throw new BadRequestException('from must not be later than to.');
    }
    const hours = (to.getTime() - from.getTime()) / 3_600_000;
    let interval: Interval =
      dto.interval && dto.interval !== 'auto'
        ? dto.interval
        : hours <= 48
          ? 'hour'
          : 'day';
    if (interval === 'hour' && hours > 1000) interval = 'day';
    return {
      from,
      to,
      interval,
      requestedRange: Boolean(dto.from && dto.to),
    };
  }

  private base(
    scope: Scope,
    dto: ModelTelemetryQueryDto,
    from: Date,
    to: Date,
  ): Prisma.Sql {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (scope.orgId) conditions.push(Prisma.sql`i."orgId" = ${scope.orgId}`);
    if (scope.merchantIds) {
      if (scope.merchantIds.length === 0) {
        conditions.push(Prisma.sql`FALSE`);
      } else {
        conditions.push(
          Prisma.sql`i."merchantId" IN (${Prisma.join(scope.merchantIds)})`,
        );
      }
    }
    if (dto.currency) {
      conditions.push(Prisma.sql`i."payload"->>'currency' = ${dto.currency}`);
    }
    conditions.push(Prisma.sql`i."createdAt" >= ${from}`);
    conditions.push(Prisma.sql`i."createdAt" <= ${to}`);
    return Prisma.sql`
      WITH scoped AS (
        SELECT i.* FROM "TransactionIngestion" i
        WHERE ${Prisma.join(conditions, ' AND ')}
      )
    `;
  }

  private buildThroughput(
    rows: ThroughputRow[],
    interval: Interval,
    from: Date,
    to: Date,
  ) {
    const buckets = new Map<string, ThroughputRow>();
    for (const row of rows) {
      const key = normaliseBucket(row.bucket);
      const existing = buckets.get(key);
      if (existing) {
        existing.accepted = count(existing.accepted) + count(row.accepted);
        existing.published = count(existing.published) + count(row.published);
        existing.scored = count(existing.scored) + count(row.scored);
        existing.failed = count(existing.failed) + count(row.failed);
      } else {
        buckets.set(key, { ...row, bucket: key });
      }
    }

    let cursor = truncate(from, interval);
    const end = truncate(to, interval);
    for (let i = 0; cursor.getTime() <= end.getTime() && i <= 1100; i += 1) {
      const key = cursor.toISOString();
      if (!buckets.has(key)) {
        buckets.set(key, { bucket: key, accepted: 0, published: 0, scored: 0, failed: 0 });
      }
      cursor = nextBucket(cursor, interval);
    }

    const ordered = [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
    return {
      interval,
      buckets: ordered,
      totals: ordered.reduce(
        (sum, row) => ({
          accepted: sum.accepted + count(row.accepted),
          published: sum.published + count(row.published),
          scored: sum.scored + count(row.scored),
          failed: sum.failed + count(row.failed),
        }),
        { accepted: 0, published: 0, scored: 0, failed: 0 },
      ),
      emptyIntervals: ordered.filter((row) => count(row.accepted) === 0).length,
    };
  }

  private async health() {
    const configured = this.config.get<string>('FRAUD_SCORER_URL');
    const observedAt = new Date().toISOString();
    if (!configured) {
      return { available: false, status: null, version: null, weights: null, fallbackWeights: null, observedAt };
    }
    try {
      const url = new URL(configured);
      url.pathname = '/health';
      const key = this.config.get<string>('FRAUD_SCORER_API_KEY');
      const response = await fetch(url, {
        signal: AbortSignal.timeout(2500),
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      });
      if (!response.ok) {
        return { available: false, status: null, version: null, weights: null, fallbackWeights: null, observedAt };
      }
      const result = (await response.json()) as {
        status?: string;
        version?: string;
        weights?: number[];
        fallbackWeights?: number[];
      };
      return {
        available: true,
        status: result.status ?? null,
        version: result.version ?? null,
        weights: result.weights ?? null,
        fallbackWeights: result.fallbackWeights ?? null,
        observedAt,
      };
    } catch {
      return { available: false, status: null, version: null, weights: null, fallbackWeights: null, observedAt };
    }
  }

  /** Role-dependent projections make a fixed response type misleading. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async overview(dto: ModelTelemetryQueryDto, actor: Actor): Promise<any> {
    const scope = await this.resolveScope(dto, actor);
    const window = this.resolveWindow(dto);
    const base = this.base(scope, dto, window.from, window.to);
    const backlogConditions: Prisma.Sql[] = [];
    if (scope.orgId) backlogConditions.push(Prisma.sql`i."orgId" = ${scope.orgId}`);
    if (scope.merchantIds) {
      if (scope.merchantIds.length === 0) {
        backlogConditions.push(Prisma.sql`FALSE`);
      } else {
        backlogConditions.push(
          Prisma.sql`i."merchantId" IN (${Prisma.join(scope.merchantIds)})`,
        );
      }
    }
    const backlogCondition = backlogConditions.length
      ? Prisma.sql`${Prisma.join(backlogConditions, ' AND ')}`
      : Prisma.sql`TRUE`;

    const [latencyRows, throughputRows, statusRows, errorRows, backlogRows, stalenessRows, versionRows, fallbackRows, explanationRows, modelLatencyRows, health, retryRows] =
      await Promise.all([
        this.prisma.$queryRaw<LatencyRow[]>(Prisma.sql`
          ${base}
          SELECT
            avg("inferenceMs")::float AS avg_inference_ms,
            count("processingMs")::int AS processing_samples,
            count("inferenceMs")::int AS inference_samples,
            count("explanationMs")::int AS explanation_samples,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY "processingMs") AS processing_p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY "processingMs") AS processing_p95,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY "processingMs") AS processing_p99,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY "inferenceMs") AS inference_p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY "inferenceMs") AS inference_p95,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY "inferenceMs") AS inference_p99,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY "explanationMs") AS explanation_p50,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY "explanationMs") AS explanation_p95,
            percentile_cont(0.99) WITHIN GROUP (ORDER BY "explanationMs") AS explanation_p99
          FROM scoped
        `),
        this.prisma.$queryRaw<ThroughputRow[]>(Prisma.sql`
          ${base}
          SELECT to_char(
                   date_trunc(${window.interval}::text, "createdAt" AT TIME ZONE 'UTC'),
                   'YYYY-MM-DD"T"HH24:00:00"Z"'
                 ) AS bucket,
                 count(*)::int AS accepted,
                 count("publishedAt")::int AS published,
                 count("scoredAt")::int AS scored,
                 count("failedAt")::int AS failed
          FROM scoped
          GROUP BY bucket ORDER BY bucket
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT status::text AS label, count(*)::int AS count
          FROM scoped GROUP BY label ORDER BY count DESC
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT "errorCode" AS label, count(*)::int AS count
          FROM scoped WHERE "errorCode" IS NOT NULL
          GROUP BY label ORDER BY count DESC
        `),
        this.prisma.$queryRaw<BacklogRow[]>(Prisma.sql`
          SELECT count(*)::int AS pending, min("createdAt") AS oldest_pending_at
          FROM "TransactionIngestion" i
          WHERE ${backlogCondition} AND i.status NOT IN ('SCORED', 'FAILED')
        `),
        this.prisma.$queryRaw<StalenessRow[]>(Prisma.sql`
          ${base}
          SELECT max("scoredAt") AS last_scored_at,
                 CASE WHEN max("scoredAt") IS NULL THEN NULL
                      ELSE extract(epoch FROM now() - max("scoredAt"))::float END AS age_seconds
          FROM scoped
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT coalesce(nullif(t."modelVersion", ''), 'UNRECORDED') AS label,
                 count(*)::int AS count
          FROM scoped i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."orgId" = i."orgId"
          GROUP BY label ORDER BY count DESC
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT coalesce(nullif(t."features"->>'fallbackReason', ''), 'NONE') AS label,
                 count(*)::int AS count
          FROM scoped i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."orgId" = i."orgId"
          GROUP BY label ORDER BY count DESC
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT coalesce(nullif(t."features"->'explanationEvidence'->>'status', ''), 'UNRECORDED') AS label,
                 count(*)::int AS count
          FROM scoped i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."orgId" = i."orgId"
          GROUP BY label ORDER BY count DESC
        `),
        this.prisma.$queryRaw<ModelLatencyRow[]>(Prisma.sql`
          ${base}
          SELECT model.key AS model, count(*)::int AS samples,
                 percentile_cont(0.5) WITHIN GROUP (ORDER BY (model.value)::text::double precision) AS p50,
                 percentile_cont(0.95) WITHIN GROUP (ORDER BY (model.value)::text::double precision) AS p95,
                 percentile_cont(0.99) WITHIN GROUP (ORDER BY (model.value)::text::double precision) AS p99
          FROM scoped i
          JOIN "Transaction" t ON t."id" = i."transactionId" AND t."orgId" = i."orgId"
          CROSS JOIN LATERAL jsonb_each(t."features"->'modelInferenceMs') model
          WHERE jsonb_typeof(model.value) = 'number'
          GROUP BY model.key ORDER BY count(*) DESC
        `),
        this.health(),
        this.prisma.$queryRaw<RetryRow[]>(Prisma.sql`
          ${base}
          SELECT coalesce(sum(greatest(coalesce("attempts", 0) - 1, 0)), 0)::int AS retries
          FROM scoped
        `),
      ]);

    const latency = latencyRows[0];
    const backlog = backlogRows[0];
    const staleness = stalenessRows[0];
    const throughput = this.buildThroughput(
      throughputRows,
      window.interval,
      window.from,
      window.to,
    );
    const olderPendingSeconds =
      backlog?.oldest_pending_at instanceof Date
        ? Math.max(0, (Date.now() - backlog.oldest_pending_at.getTime()) / 1000)
        : null;
    const generatedAt = new Date().toISOString();
    const accepted = throughput.totals.accepted;
    const inferenceErrors = errorRows
      .filter((row) => /SCOR|INFERENCE|MODEL|SCORER/i.test(row.label ?? ''))
      .reduce((sum, row) => sum + count(row.count), 0);
    const fallbackEvents = fallbackRows
      .filter((row) => row.label && row.label !== 'NONE')
      .reduce((sum, row) => sum + count(row.count), 0);

    const full = {
      generatedAt,
      scope: {
        platformAggregate: scope.platformAggregate,
        orgId: scope.orgId,
      },
      window: {
        from: window.from.toISOString(),
        to: window.to.toISOString(),
        interval: window.interval,
        source: window.requestedRange ? 'REQUESTED' : 'DEFAULT_24H',
      },
      sources: {
        latency: 'TransactionIngestion processingMs, inferenceMs and explanationMs',
        modelLatency: 'Transaction.features.modelInferenceMs',
        health: 'FRAUD_SCORER_URL /health',
      },
      health,
      latency: {
        samples: {
          processing: count(latency?.processing_samples),
          inference: count(latency?.inference_samples),
          explanation: count(latency?.explanation_samples),
        },
        processingMs: {
          p50: ms(latency?.processing_p50),
          p95: ms(latency?.processing_p95),
          p99: ms(latency?.processing_p99),
        },
        inferenceMs: {
          p50: ms(latency?.inference_p50),
          p95: ms(latency?.inference_p95),
          p99: ms(latency?.inference_p99),
        },
        explanationMs: {
          p50: ms(latency?.explanation_p50),
          p95: ms(latency?.explanation_p95),
          p99: ms(latency?.explanation_p99),
        },
      },
      modelLatency: modelLatencyRows.map((row) => ({
        model: row.model,
        samples: count(row.samples),
        p50: ms(row.p50),
        p95: ms(row.p95),
        p99: ms(row.p99),
      })),
      throughput,
      processing: {
        statuses: statusRows.map((row) => ({ status: row.label ?? 'UNKNOWN', count: count(row.count) })),
        errors: errorRows.map((row) => ({ code: row.label ?? 'UNKNOWN', count: count(row.count) })),
      },
      backlog: {
        pending: count(backlog?.pending),
        oldestPendingAt: backlog?.oldest_pending_at instanceof Date
          ? backlog.oldest_pending_at.toISOString()
          : null,
        oldestAgeSeconds: olderPendingSeconds,
      },
      staleness: {
        lastScoredAt: staleness?.last_scored_at instanceof Date
          ? staleness.last_scored_at.toISOString()
          : null,
        ageSeconds: staleness?.age_seconds === null || staleness?.age_seconds === undefined
          ? null
          : Number(staleness.age_seconds),
      },
      governance: {
        modelVersions: versionRows.map((row) => ({ version: row.label ?? 'UNRECORDED', count: count(row.count) })),
        fallbackReasons: fallbackRows.map((row) => ({ reason: row.label ?? 'NONE', count: count(row.count) })),
        explanationStatuses: explanationRows.map((row) => ({ status: row.label ?? 'UNRECORDED', count: count(row.count) })),
      },
      metrics: {
        averageInferenceMs: ms(latency?.avg_inference_ms),
        inferenceErrorRate: accepted
          ? Number(((inferenceErrors / accepted) * 100).toFixed(2))
          : null,
        fallbackRate: accepted
          ? Number(((fallbackEvents / accepted) * 100).toFixed(2))
          : null,
        processingRetries: count(retryRows[0]?.retries),
        // Not recorded by the ingestion ledger; null is returned rather than
        // presenting an inferred or fabricated operational value.
        featureDriftPsi: null,
        missingFeatureValues: null,
      },
    };

    if (actor.role === Role.MERCHANT_OWNER || actor.role === Role.VIEWER) {
      return serviceView({
        generatedAt: full.generatedAt,
        scope: full.scope,
        health: full.health,
        backlog: full.backlog,
        staleness: full.staleness,
        throughput: full.throughput,
        actorRole: actor.role,
      });
    }

    return full;
  }
}
