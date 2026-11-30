import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_CHANNEL_SQL, paymentChannelFilterValues, displayPaymentChannel } from '../transactions/payment-channel';
import { ReportQueryDto } from './dto/report-query.dto';

interface Actor {
  id: string;
  role: Role;
  orgId: string | null;
}

interface SummaryRow {
  currency: string;
  risk: string | null;
  decision: string;
  count: number;
  amount: string | null;
}

interface ChannelRow {
  channel: string | null;
  count: number;
  flagged: number;
}

interface ExportRow {
  transactionRef: string;
  createdAt: Date;
  merchantId: string;
  amount: string;
  currency: string;
  channel: string | null;
  country: string | null;
  risk: string | null;
  score: number | null;
  decision: string;
  review: string;
  model: string | null;
  provenance: string;
}

const EXPORT_COLUMNS = [
  'Transaction reference',
  'Created at (UTC)',
  'Merchant ID',
  'Amount',
  'Currency',
  'Payment channel',
  'Country',
  'Risk level',
  'Risk score',
  'Decision',
  'Review status',
  'Model version',
  'Provenance',
] as const;

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function normaliseChannelValue(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/** Read-only, tenant-scoped reporting and bounded CSV exports. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveScope(dto: Partial<ReportQueryDto>, actor: Actor, exporting: boolean) {
    if (exporting && actor.role !== Role.SUPER_ADMIN && actor.role !== Role.ADMIN) {
      throw new ForbiddenException('Only platform and tenant administrators can export reports.');
    }
    const requested = dto.orgId?.trim() ?? null;
    if (actor.role === Role.SUPER_ADMIN) {
      return { orgId: requested, platformAggregate: requested === null, merchantIds: null };
    }
    if (!actor.orgId) throw new ForbiddenException('Tenant context is required for reports.');
    if (requested && requested !== actor.orgId) {
      throw new ForbiddenException('Cross-tenant reports are not permitted.');
    }
    if (actor.role === Role.MERCHANT_OWNER) {
      const ownerships = await this.prisma.merchantOwnership.findMany({
        where: { orgId: actor.orgId, userId: actor.id },
        select: { merchantId: true },
      });
      const owned = ownerships.map((row) => row.merchantId);
      if (dto.merchantId && !owned.includes(dto.merchantId)) {
        throw new ForbiddenException('Only owned merchants are visible to merchant owners.');
      }
      return { orgId: actor.orgId, platformAggregate: false, merchantIds: owned };
    }
    return { orgId: actor.orgId, platformAggregate: false, merchantIds: null };
  }

  private window(dto: Partial<ReportQueryDto>) {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from ? new Date(dto.from) : new Date(to.getTime() - 24 * 60 * 60 * 1000);
    if (from.getTime() > to.getTime()) throw new BadRequestException('from must not be later than to.');
    return { from, to };
  }

  private conditions(dto: Partial<ReportQueryDto>, orgId: string | null, merchantIds: string[] | null, from: Date, to: Date): Prisma.Sql[] {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (orgId) conditions.push(Prisma.sql`t."orgId" = ${orgId}`);
    if (merchantIds) {
      conditions.push(merchantIds.length
        ? Prisma.sql`t."merchantId" IN (${Prisma.join(merchantIds)})`
        : Prisma.sql`FALSE`);
    }
    conditions.push(Prisma.sql`t."createdAt" >= ${from}`, Prisma.sql`t."createdAt" <= ${to}`);
    if (dto.currency) conditions.push(Prisma.sql`t."currency" = ${dto.currency}`);
    if (dto.riskLevel) conditions.push(Prisma.sql`t."riskLevel"::text = ${dto.riskLevel}`);
    if (dto.merchantId) conditions.push(Prisma.sql`t."merchantId" = ${dto.merchantId}`);
    if (dto.channel) {
      const values = paymentChannelFilterValues(dto.channel).map(normaliseChannelValue);
      conditions.push(Prisma.sql`${PAYMENT_CHANNEL_SQL} IN (${Prisma.join(values)})`);
    }
    return conditions;
  }

  async summary(dto: Partial<ReportQueryDto>, actor: Actor) {
    const scope = await this.resolveScope(dto, actor, false);
    const window = this.window(dto);
    const where = Prisma.join(this.conditions(dto, scope.orgId, scope.merchantIds, window.from, window.to), ' AND ');

    const [groups, channels] = await Promise.all([
      this.prisma.$queryRaw<SummaryRow[]>(Prisma.sql`
        SELECT t."currency" AS currency, t."riskLevel"::text AS risk, t."decision"::text AS decision,
               count(*)::int AS count, sum(t."amount")::text AS amount
        FROM "Transaction" t WHERE ${where}
        GROUP BY t."currency", t."riskLevel"::text, t."decision"
        ORDER BY t."currency", t."riskLevel"::text, t."decision"
      `),
      this.prisma.$queryRaw<ChannelRow[]>(Prisma.sql`
        SELECT CASE WHEN ${PAYMENT_CHANNEL_SQL} IN ('')
          THEN 'Unknown / unclassified' ELSE coalesce(nullif(t."paymentChannel", ''), 'Unknown / unclassified') END AS channel,
               count(*)::int AS count,
               count(*) FILTER (WHERE t."decision" <> 'ALLOW')::int AS flagged
        FROM "Transaction" t WHERE ${where}
        GROUP BY channel ORDER BY count DESC
      `),
    ]);

    const byCurrency: Record<string, { transactions: number; flagged: number; amount: string }> = {};
    for (const row of groups) {
      const current = byCurrency[row.currency] ?? { transactions: 0, flagged: 0, amount: '0.00' };
      current.transactions += Number(row.count);
      current.flagged += row.decision === 'ALLOW' ? 0 : Number(row.count);
      current.amount = (Number(current.amount) + Number(row.amount ?? 0)).toFixed(2);
      byCurrency[row.currency] = current;
    }

    const total = Object.values(byCurrency).reduce((sum, row) => sum + row.transactions, 0);
    const flagged = Object.values(byCurrency).reduce((sum, row) => sum + row.flagged, 0);
    return {
      generatedAt: new Date().toISOString(),
      scope: { platformAggregate: scope.platformAggregate, orgId: scope.orgId },
      window: { from: window.from.toISOString(), to: window.to.toISOString() },
      definitions: {
        flagged: 'Persisted decision REVIEW or BLOCK; ALLOW is unflagged.',
        amounts: 'Currency totals are never added across different currencies.',
      },
      totals: { transactions: total, flagged, unflagged: total - flagged },
      byCurrency,
      groups: groups.map((row) => ({
        currency: row.currency,
        risk: row.risk ?? 'UNCLASSIFIED',
        decision: row.decision,
        count: Number(row.count),
        amount: row.amount,
      })),
      channels: channels.map((row) => ({
        channel: displayPaymentChannel(row.channel),
        count: Number(row.count),
        flagged: Number(row.flagged),
      })),
    };
  }

  async exportCsv(dto: Partial<ReportQueryDto>, actor: Actor) {
    const scope = await this.resolveScope(dto, actor, true);
    const window = this.window(dto);
    const where = Prisma.join(this.conditions(dto, scope.orgId, scope.merchantIds, window.from, window.to), ' AND ');
    const limit = Math.min(dto.limit ?? 1000, 10000);

    const rows = await this.prisma.$queryRaw<ExportRow[]>(Prisma.sql`
      SELECT t."transactionRef" AS "transactionRef", t."createdAt" AS "createdAt",
             t."merchantId" AS "merchantId", t."amount"::text AS amount, t."currency" AS currency,
             t."paymentChannel" AS channel, t."country" AS country,
             t."riskLevel"::text AS risk, t."riskScore" AS score, t."decision"::text AS decision,
             t."reviewStatus"::text AS review, t."modelVersion" AS model,
             CASE WHEN t."rawPayload"->>'synthetic' = 'true' THEN 'SYNTHETIC' ELSE 'UNCLASSIFIED' END AS provenance
      FROM "Transaction" t WHERE ${where}
      ORDER BY t."createdAt" DESC, t."id" DESC
      LIMIT ${limit}
    `);

    const lines = [EXPORT_COLUMNS.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push([
        row.transactionRef,
        row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
        row.merchantId,
        row.amount,
        row.currency,
        displayPaymentChannel(row.channel),
        row.country,
        row.risk ?? 'UNCLASSIFIED',
        row.score,
        row.decision,
        row.review,
        row.model,
        row.provenance,
      ].map(csvCell).join(','));
    }

    await this.prisma.auditLog.create({
      data: {
        orgId: scope.orgId,
        userId: actor.id,
        action: 'TRANSACTION_REPORT_EXPORTED',
        entity: 'TransactionReport',
        metadata: {
          rows: rows.length,
          limit,
          from: window.from.toISOString(),
          to: window.to.toISOString(),
          scope: scope.platformAggregate ? 'PLATFORM' : 'TENANT',
          columns: EXPORT_COLUMNS,
        },
      },
    });

    return {
      csv: `${lines.join('\r\n')}\r\n`,
      filename: `fraudsentinel-report-${new Date().toISOString().slice(0, 10)}.csv`,
      rows: rows.length,
      scope: { platformAggregate: scope.platformAggregate, orgId: scope.orgId },
      window: { from: window.from.toISOString(), to: window.to.toISOString() },
    };
  }
}
