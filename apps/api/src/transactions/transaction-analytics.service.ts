import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AnalyticsQueryDto } from './dto/analytics-query.dto';
import {
  CORE_PAYMENT_CHANNELS,
  PAYMENT_CHANNEL_SQL,
  displayPaymentChannel,
  paymentChannelFilterValues,
} from './payment-channel';

interface AnalyticsActor {
  id: string;
  role: Role;
  orgId: string | null;
}

type BucketInterval = 'hour' | 'day' | 'week';

interface Scope {
  orgId: string | null;
  merchantIds: string[] | null;
  platform: boolean;
}

interface TotalsRow {
  total: number;
  today: number;
  low: number;
  medium: number;
  high: number;
  critical: number;
  unclassified: number;
  flagged: number;
  unflagged: number;
  reviewed: number;
  unreviewed: number;
  synthetic: number;
  non_synthetic: number;
  unmarked: number;
}

interface ChannelRow {
  channel: string;
  risk_level: string | null;
  decision: string;
  currency: string;
  count: number;
  confirmed_fraud: number;
  value: Prisma.Decimal | string;
}

interface SeriesRow {
  bucket: string;
  risk_level: string | null;
  count: number;
}

interface GroupRow {
  label: string | null;
  id?: string | null;
  count: number;
  value?: Prisma.Decimal | string;
}

interface OutcomeRow {
  labelled_fraud: number;
  labelled_legitimate: number;
  true_positives: number;
  false_positives: number;
  true_negatives: number;
  false_negatives: number;
}

interface InvestigationRow {
  pending: number;
  approved: number;
  rejected: number;
  resolved: number;
}

function number(value: unknown): number {
  return Number(value ?? 0);
}

function amountString(value: unknown): string {
  return value === null || value === undefined
    ? '0'
    : Number(value).toFixed(2);
}

/** PostgreSQL to_char cannot emit fractional seconds as literal digits. */
function normaliseBucket(raw: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?$/.exec(raw);
  return match ? `${match[1]}.000Z` : raw;
}

/**
 * Read-only transaction analytics. Every figure is aggregated in PostgreSQL
 * from persisted Transaction rows after scope and filter enforcement. No
 * values are generated, cached from a previous period or inferred from risk.
 */
@Injectable()
export class TransactionAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveScope(
    dto: AnalyticsQueryDto,
    actor: AnalyticsActor,
  ): Promise<Scope> {
    const requestedOrg = dto.orgId?.trim() ?? null;

    if (actor.role === Role.SUPER_ADMIN) {
      // Platform administrators get aggregate figures only. A selected tenant
      // narrows the aggregate; it never grants access to case detail or XAI.
      return {
        orgId: requestedOrg,
        merchantIds: null,
        platform: requestedOrg === null,
      };
    }

    if (!actor.orgId) {
      throw new ForbiddenException(
        'Only tenant-level users can access transaction analytics.',
      );
    }
    if (requestedOrg && requestedOrg !== actor.orgId) {
      throw new ForbiddenException(
        'Cross-tenant analytics are not permitted.',
      );
    }

    if (actor.role === Role.MERCHANT_OWNER) {
      const ownerships = await this.prisma.merchantOwnership.findMany({
        where: { orgId: actor.orgId, userId: actor.id },
        select: { merchantId: true },
      });
      const owned = ownerships.map((row) => row.merchantId);
      if (dto.merchantId && !owned.includes(dto.merchantId)) {
        throw new ForbiddenException(
          'This merchant is not assigned to your account.',
        );
      }
      return { orgId: actor.orgId, merchantIds: owned, platform: false };
    }

    return { orgId: actor.orgId, merchantIds: null, platform: false };
  }

  private base(scope: Scope, dto: AnalyticsQueryDto): Prisma.Sql {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];

    if (scope.orgId) {
      conditions.push(Prisma.sql`t."orgId" = ${scope.orgId}`);
    }
    if (scope.merchantIds) {
      if (scope.merchantIds.length === 0) {
        conditions.push(Prisma.sql`FALSE`);
      } else {
        conditions.push(
          Prisma.sql`t."merchantId" IN (${Prisma.join(scope.merchantIds)})`,
        );
      }
    }
    if (dto.merchantId) {
      conditions.push(Prisma.sql`t."merchantId" = ${dto.merchantId}`);
    }
    if (dto.channel === 'OTHER_UNKNOWN') {
      // Analytics deliberately groups every non-core channel with unknown and
      // unclassified records so the channel table reconciles to the total.
      const coreValues = CORE_PAYMENT_CHANNELS.flatMap((channel) =>
        paymentChannelFilterValues(channel),
      );
      conditions.push(
        Prisma.sql`NOT (${PAYMENT_CHANNEL_SQL} IN (${Prisma.join(coreValues)}))`,
      );
    } else if (dto.channel) {
      const values = paymentChannelFilterValues(dto.channel);
      conditions.push(
        Prisma.sql`${PAYMENT_CHANNEL_SQL} IN (${Prisma.join(values)})`,
      );
    }
    if (dto.riskLevel) {
      conditions.push(
        Prisma.sql`t."riskLevel"::text = ${dto.riskLevel}`,
      );
    }
    if (dto.currency) {
      conditions.push(Prisma.sql`t."currency" = ${dto.currency}`);
    }
    if (dto.provenance) {
      conditions.push(Prisma.sql`provenance = ${dto.provenance}`);
    }
    if (dto.from) {
      conditions.push(
        Prisma.sql`t."transactionTimestamp" >= ${new Date(dto.from)}`,
      );
    }
    if (dto.to) {
      conditions.push(
        Prisma.sql`t."transactionTimestamp" <= ${new Date(dto.to)}`,
      );
    }

    return Prisma.sql`
      WITH scoped AS (
        SELECT
          t."id",
          t."orgId",
          t."merchantId",
          t."amount",
          t."currency",
          coalesce(nullif(t."paymentChannel", ''), 'UNKNOWN') AS channel,
          t."riskLevel"::text AS risk_level,
          t."decision"::text AS decision,
          t."reviewStatus"::text AS review_status,
          t."transactionTimestamp" AS occurred_at,
          CASE
            WHEN t."rawPayload"->>'synthetic' = 'true' THEN 'SYNTHETIC'
            WHEN t."rawPayload"->>'synthetic' = 'false' THEN 'NON_SYNTHETIC'
            ELSE 'UNMARKED'
          END AS provenance,
          coalesce(m."name", 'Unknown') AS merchant_name
        FROM "Transaction" t
        LEFT JOIN "Merchant" m
          ON m."id" = t."merchantId" AND m."orgId" = t."orgId"
        WHERE ${Prisma.join(conditions, ' AND ')}
      )
    `;
  }

  private chooseInterval(
    dto: AnalyticsQueryDto,
  ): { interval: BucketInterval; from: Date | null; to: Date | null } {
    let from = dto.from ? new Date(dto.from) : null;
    let to = dto.to ? new Date(dto.to) : null;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('from must not be later than to.');
    }
    let interval: BucketInterval;

    if (dto.interval && dto.interval !== 'auto') {
      interval = dto.interval;
    } else if (from && to) {
      const hours = (to.getTime() - from.getTime()) / 3_600_000;
      interval = hours <= 48 ? 'hour' : hours <= 45 * 24 ? 'day' : 'week';
    } else {
      interval = 'day';
    }

    // Keep response size bounded even for very wide custom ranges.
    while (from && to && this.bucketCount(from, to, interval) > 1000) {
      interval = interval === 'hour' ? 'day' : 'week';
    }
    return { interval, from, to };
  }

  private bucketCount(
    from: Date,
    to: Date,
    interval: BucketInterval,
  ): number {
    const ms = interval === 'hour' ? 3_600_000 : interval === 'day' ? 86_400_000 : 604_800_000;
    return Math.ceil((to.getTime() - from.getTime()) / ms) + 1;
  }

  private nextBucket(bucket: Date, interval: BucketInterval): Date {
    const next = new Date(bucket);
    if (interval === 'hour') next.setUTCHours(next.getUTCHours() + 1);
    else if (interval === 'day') next.setUTCDate(next.getUTCDate() + 1);
    else next.setUTCDate(next.getUTCDate() + 7);
    return next;
  }

  private truncateBucket(date: Date, interval: BucketInterval): Date {
    const value = new Date(date);
    value.setUTCMinutes(0, 0, 0);
    if (interval === 'hour') return value;
    value.setUTCHours(0, 0, 0, 0);
    if (interval === 'day') return value;
    // PostgreSQL date_trunc('week', ...) starts on Monday; align zero-filled
    // buckets to the same boundary so weekly graph points are not split.
    const daysSinceMonday = (value.getUTCDay() + 6) % 7;
    value.setUTCDate(value.getUTCDate() - daysSinceMonday);
    return value;
  }

  private buildSeries(
    rows: SeriesRow[],
    interval: BucketInterval,
    from: Date | null,
    to: Date | null,
  ) {
    const buckets = new Map<
      string,
      {
        bucket: string;
        LOW: number;
        MEDIUM: number;
        HIGH: number;
        CRITICAL: number;
        UNCLASSIFIED: number;
        total: number;
      }
    >();

    const ensureBucket = (key: string) => {
      let entry = buckets.get(key);
      if (!entry) {
        entry = {
          bucket: key,
          LOW: 0,
          MEDIUM: 0,
          HIGH: 0,
          CRITICAL: 0,
          UNCLASSIFIED: 0,
          total: 0,
        };
        buckets.set(key, entry);
      }
      return entry;
    };

    for (const row of rows) {
      const entry = ensureBucket(normaliseBucket(row.bucket));
      const level = row.risk_level;
      if (level === 'LOW' || level === 'MEDIUM' || level === 'HIGH' || level === 'CRITICAL') {
        entry[level] += number(row.count);
      } else {
        entry.UNCLASSIFIED += number(row.count);
      }
      entry.total += number(row.count);
    }

    if (from && to) {
      let cursor = this.truncateBucket(from, interval);
      const end = this.truncateBucket(to, interval);
      for (let i = 0; cursor.getTime() <= end.getTime(); i += 1) {
        ensureBucket(cursor.toISOString());
        cursor = this.nextBucket(cursor, interval);
        if (i > 1100) break;
      }
    }

    const ordered = [...buckets.values()].sort((a, b) =>
      a.bucket.localeCompare(b.bucket),
    );
    const totals = {
      LOW: ordered.reduce((sum, b) => sum + b.LOW, 0),
      MEDIUM: ordered.reduce((sum, b) => sum + b.MEDIUM, 0),
      HIGH: ordered.reduce((sum, b) => sum + b.HIGH, 0),
      CRITICAL: ordered.reduce((sum, b) => sum + b.CRITICAL, 0),
      UNCLASSIFIED: ordered.reduce((sum, b) => sum + b.UNCLASSIFIED, 0),
    };

    return {
      interval,
      buckets: ordered,
      totals,
      emptyIntervals: ordered.filter((b) => b.total === 0).length,
    };
  }

  private buildChannels(
    rows: ChannelRow[],
    total: number,
    hasVerifiedLabels: boolean,
  ) {
    const grouped = new Map<
      string,
      {
        channel: string;
        LOW: number;
        MEDIUM: number;
        HIGH: number;
        CRITICAL: number;
        UNCLASSIFIED: number;
        flagged: number;
        unflagged: number;
        confirmedFraud: number;
        valueByCurrency: Record<string, number>;
      }
    >();

    for (const row of rows) {
      const label = displayPaymentChannel(row.channel);
      if (!grouped.has(label)) {
        grouped.set(label, {
          channel: label,
          LOW: 0,
          MEDIUM: 0,
          HIGH: 0,
          CRITICAL: 0,
          UNCLASSIFIED: 0,
          flagged: 0,
          unflagged: 0,
          confirmedFraud: 0,
          valueByCurrency: {},
        });
      }
      const entry = grouped.get(label)!;
      if (row.risk_level && row.risk_level in entry) {
        (entry as unknown as Record<string, number>)[row.risk_level] +=
          number(row.count);
      } else {
        entry.UNCLASSIFIED += number(row.count);
      }
      if (row.decision === 'ALLOW') entry.unflagged += number(row.count);
      else entry.flagged += number(row.count);
      entry.confirmedFraud += number(row.confirmed_fraud);
      entry.valueByCurrency[row.currency] =
        (entry.valueByCurrency[row.currency] ?? 0) + Number(row.value);
    }

    const channels = [...grouped.values()]
      .map((entry) => {
        const count =
          entry.LOW +
          entry.MEDIUM +
          entry.HIGH +
          entry.CRITICAL +
          entry.UNCLASSIFIED;
        const valueByCurrency = Object.fromEntries(
          Object.entries(entry.valueByCurrency).map(([currency, value]) => [
            currency,
            value.toFixed(2),
          ]),
        );
        return {
          ...entry,
          confirmedFraud: hasVerifiedLabels ? entry.confirmedFraud : null,
          total: count,
          percentageOfTotal: total ? Number(((count / total) * 100).toFixed(4)) : 0,
          flaggedPercentage: count
            ? Number(((entry.flagged / count) * 100).toFixed(4))
            : 0,
          valueByCurrency,
        };
      })
      .sort((a, b) => {
        const ai = CORE_PAYMENT_CHANNELS.indexOf(
          a.channel as (typeof CORE_PAYMENT_CHANNELS)[number],
        );
        const bi = CORE_PAYMENT_CHANNELS.indexOf(
          b.channel as (typeof CORE_PAYMENT_CHANNELS)[number],
        );
        if (ai !== -1 || bi !== -1) {
          return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
        }
        return b.total - a.total;
      });

    return channels;
  }

  async overview(dto: AnalyticsQueryDto, actor: AnalyticsActor) {
    const scope = await this.resolveScope(dto, actor);
    const { interval, from, to } = this.chooseInterval(dto);
    const base = this.base(scope, dto);

    const [totalsRows, channelRows, seriesRows, merchantRows, currencyRows, decisionRows, reviewRows, outcomeRows, investigationRows] =
      await Promise.all([
        this.prisma.$queryRaw<TotalsRow[]>(Prisma.sql`
          ${base}
          SELECT
            count(*)::int AS total,
            count(*) FILTER (
              WHERE occurred_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
            )::int AS today,
            count(*) FILTER (WHERE risk_level = 'LOW')::int AS low,
            count(*) FILTER (WHERE risk_level = 'MEDIUM')::int AS medium,
            count(*) FILTER (WHERE risk_level = 'HIGH')::int AS high,
            count(*) FILTER (WHERE risk_level = 'CRITICAL')::int AS critical,
            count(*) FILTER (WHERE risk_level IS NULL)::int AS unclassified,
            count(*) FILTER (WHERE decision <> 'ALLOW')::int AS flagged,
            count(*) FILTER (WHERE decision = 'ALLOW')::int AS unflagged,
            count(*) FILTER (WHERE review_status = 'CLOSED')::int AS reviewed,
            count(*) FILTER (WHERE review_status <> 'CLOSED')::int AS unreviewed,
            count(*) FILTER (WHERE provenance = 'SYNTHETIC')::int AS synthetic,
            count(*) FILTER (WHERE provenance = 'NON_SYNTHETIC')::int AS non_synthetic,
            count(*) FILTER (WHERE provenance = 'UNMARKED')::int AS unmarked
          FROM scoped
        `),
        this.prisma.$queryRaw<ChannelRow[]>(Prisma.sql`
          ${base}
          SELECT s.channel, s.risk_level, s.decision, s.currency,
                 count(DISTINCT s."id")::int AS count,
                 sum(s.amount)::text AS value,
                 count(DISTINCT s."id") FILTER (
                   WHERE i."syntheticGroundTruthFraud" = true
                 )::int AS confirmed_fraud
          FROM scoped s
          LEFT JOIN "TransactionIngestion" i
            ON i."transactionId" = s."id" AND i."orgId" = s."orgId"
          GROUP BY s.channel, s.risk_level, s.decision, s.currency
        `),
        this.prisma.$queryRaw<SeriesRow[]>(Prisma.sql`
          ${base}
          SELECT to_char(
                   date_trunc(${interval}::text, occurred_at AT TIME ZONE 'UTC'),
                   'YYYY-MM-DD"T"HH24:00:00"Z"'
                 ) AS bucket,
                 risk_level,
                 count(*)::int AS count
          FROM scoped
          GROUP BY bucket, risk_level
          ORDER BY bucket
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT merchant_name AS label, "merchantId" AS id, count(*)::int AS count
          FROM scoped GROUP BY merchant_name, "merchantId" ORDER BY count DESC LIMIT 50
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT currency AS label, count(*)::int AS count, sum(amount)::text AS value
          FROM scoped GROUP BY currency ORDER BY count DESC
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT decision AS label, count(*)::int AS count
          FROM scoped GROUP BY decision ORDER BY count DESC
        `),
        this.prisma.$queryRaw<GroupRow[]>(Prisma.sql`
          ${base}
          SELECT review_status AS label, count(*)::int AS count
          FROM scoped GROUP BY review_status ORDER BY count DESC
        `),
        this.prisma.$queryRaw<OutcomeRow[]>(Prisma.sql`
          ${base}
          SELECT
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = true)::int AS labelled_fraud,
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = false)::int AS labelled_legitimate,
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = true AND s.decision <> 'ALLOW')::int AS true_positives,
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = false AND s.decision <> 'ALLOW')::int AS false_positives,
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = false AND s.decision = 'ALLOW')::int AS true_negatives,
            count(*) FILTER (WHERE i."syntheticGroundTruthFraud" = true AND s.decision = 'ALLOW')::int AS false_negatives
          FROM scoped s
          JOIN "TransactionIngestion" i
            ON i."transactionId" = s."id" AND i."orgId" = s."orgId"
          WHERE i."syntheticGroundTruthFraud" IS NOT NULL
        `),
        this.prisma.$queryRaw<InvestigationRow[]>(Prisma.sql`
          ${base}
          SELECT
            count(DISTINCT s."id") FILTER (WHERE e."status" = 'PENDING')::int AS pending,
            count(DISTINCT s."id") FILTER (WHERE e."status" = 'APPROVED')::int AS approved,
            count(DISTINCT s."id") FILTER (WHERE e."status" = 'REJECTED')::int AS rejected,
            count(DISTINCT s."id") FILTER (WHERE e."status" = 'RESOLVED')::int AS resolved
          FROM scoped s
          LEFT JOIN "Escalation" e
            ON e."transactionId" = s."id" AND e."orgId" = s."orgId"
        `),
      ]);

    const totals = totalsRows[0] ?? {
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

    const series = this.buildSeries(seriesRows, interval, from, to);
    const outcome = outcomeRows[0];
    const labelledTotal = outcome
      ? number(outcome.labelled_fraud) + number(outcome.labelled_legitimate)
      : 0;
    const channels = this.buildChannels(
      channelRows,
      number(totals.total),
      labelledTotal > 0,
    );
    const predictedFlagged = outcome
      ? number(outcome.true_positives) + number(outcome.false_positives)
      : 0;

    const riskTotal =
      number(totals.low) +
      number(totals.medium) +
      number(totals.high) +
      number(totals.critical) +
      number(totals.unclassified);
    const channelTotal = channels.reduce((sum, row) => sum + row.total, 0);

    return {
      generatedAt: new Date().toISOString(),
      scope: {
        platformAggregate: scope.platform,
        orgId: scope.orgId,
        merchantIds: scope.merchantIds,
      },
      filters: {
        from: from?.toISOString() ?? null,
        to: to?.toISOString() ?? null,
        interval,
        channel: dto.channel ?? null,
        riskLevel: dto.riskLevel ?? null,
        merchantId: dto.merchantId ?? null,
        currency: dto.currency ?? null,
        provenance: dto.provenance ?? null,
      },
      definitions: {
        flagged: 'Persisted decision is REVIEW or BLOCK; ALLOW is unflagged.',
        confirmedFraud:
          'Only synthetic ingestion ground-truth labels are available. No verified real-world outcome labels exist.',
        rateBasis:
          'Rates use verified labels only; unavailable values are returned as null.',
      },
      kpis: {
        totalTransactions: number(totals.total),
        transactionsToday: number(totals.today),
        flagged: number(totals.flagged),
        unflagged: number(totals.unflagged),
        flaggedPercentage: totals.total
          ? Number(((number(totals.flagged) / number(totals.total)) * 100).toFixed(4))
          : 0,
        reviewed: number(totals.reviewed),
        unreviewed: number(totals.unreviewed),
        low: number(totals.low),
        medium: number(totals.medium),
        high: number(totals.high),
        critical: number(totals.critical),
        unclassified: number(totals.unclassified),
        synthetic: number(totals.synthetic),
        nonSynthetic: number(totals.non_synthetic),
        unmarked: number(totals.unmarked),
        confirmedFraud: labelledTotal ? number(outcome?.labelled_fraud) : null,
        confirmedFalsePositives: labelledTotal
          ? number(outcome?.false_positives)
          : null,
        confirmedFraudRate: labelledTotal
          ? Number(((number(outcome?.labelled_fraud) / labelledTotal) * 100).toFixed(4))
          : null,
        falsePositiveRate: predictedFlagged
          ? Number(((number(outcome?.false_positives) / predictedFlagged) * 100).toFixed(4))
          : null,
        amountAtRiskByCurrency: Object.fromEntries(
          [...channelRows
            .filter((row) => row.decision !== 'ALLOW')
            .reduce((map, row) => {
              map.set(row.currency, (map.get(row.currency) ?? 0) + Number(row.value));
              return map;
            }, new Map<string, number>())
            .entries()].map(([currency, value]) => [currency, value.toFixed(2)]),
        ),
      },
      channels,
      riskSeries: series,
      riskDistribution: {
        LOW: number(totals.low),
        MEDIUM: number(totals.medium),
        HIGH: number(totals.high),
        CRITICAL: number(totals.critical),
        UNCLASSIFIED: number(totals.unclassified),
      },
      merchantCounts: merchantRows.map((row) => ({
        merchantId: row.id ?? '',
        merchant: row.label ?? 'Unknown',
        count: number(row.count),
      })),
      currencyTotals: currencyRows.map((row) => ({
        currency: row.label ?? 'UNKNOWN',
        count: number(row.count),
        totalValue: amountString(row.value),
      })),
      processingStatuses: decisionRows.map((row) => ({
        status: row.label ?? 'UNKNOWN',
        count: number(row.count),
      })),
      reviewStatuses: reviewRows.map((row) => ({
        status: row.label ?? 'UNKNOWN',
        count: number(row.count),
      })),
      investigations: {
        pendingEscalations: number(investigationRows[0]?.pending),
        approvedEscalations: number(investigationRows[0]?.approved),
        rejectedEscalations: number(investigationRows[0]?.rejected),
        resolvedEscalations: number(investigationRows[0]?.resolved),
      },
      outcomes: {
        source: labelledTotal ? 'SYNTHETIC_GROUND_TRUTH' : null,
        labelledTransactions: labelledTotal,
        truePositives: number(outcome?.true_positives),
        falsePositives: number(outcome?.false_positives),
        trueNegatives: number(outcome?.true_negatives),
        falseNegatives: number(outcome?.false_negatives),
      },
      reconciliation: {
        total: number(totals.total),
        riskClassificationSum: riskTotal,
        channelSum: channelTotal,
        flaggedPlusUnflagged:
          number(totals.flagged) + number(totals.unflagged),
        reviewedPlusUnreviewed:
          number(totals.reviewed) + number(totals.unreviewed),
        riskSeriesTotal:
          series.totals.LOW +
          series.totals.MEDIUM +
          series.totals.HIGH +
          series.totals.CRITICAL +
          series.totals.UNCLASSIFIED,
        consistent:
          riskTotal === number(totals.total) &&
          channelTotal === number(totals.total) &&
          number(totals.flagged) + number(totals.unflagged) ===
            number(totals.total),
      },
    };
  }
}
