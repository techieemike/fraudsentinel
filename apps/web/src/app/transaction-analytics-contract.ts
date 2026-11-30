export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const RISK_LEVELS: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

/** Mandated graph palette: green, yellow, orange, red. */
export const RISK_COLOURS: Record<RiskLevel, string> = {
  LOW: '#34d399',
  MEDIUM: '#fbbf24',
  HIGH: '#f97316',
  CRITICAL: '#f87171',
};

export interface ChannelSummary {
  channel: string;
  LOW: number;
  MEDIUM: number;
  HIGH: number;
  CRITICAL: number;
  UNCLASSIFIED: number;
  flagged: number;
  unflagged: number;
  confirmedFraud: number | null;
  total: number;
  percentageOfTotal: number;
  flaggedPercentage: number;
  valueByCurrency: Record<string, string>;
}

/** The dashboard's fixed channel view: four core channels plus one residual bucket. */
export const DISPLAY_CHANNELS = [
  'Mobile Money',
  'Card',
  'Bank Transfer',
  'USSD',
  'Other / unknown',
] as const;
export type DisplayChannel = (typeof DISPLAY_CHANNELS)[number];

/** Backend filter sentinel for every non-core and unclassified channel. */
export const CHANNEL_FILTER_VALUE: Record<DisplayChannel, string> = {
  'Mobile Money': 'Mobile Money',
  Card: 'Card',
  'Bank Transfer': 'Bank Transfer',
  USSD: 'USSD',
  'Other / unknown': 'OTHER_UNKNOWN',
};

export interface ChannelDisplayRow {
  channel: DisplayChannel;
  LOW: number;
  MEDIUM: number;
  HIGH: number;
  CRITICAL: number;
  UNCLASSIFIED: number;
  flagged: number;
  unflagged: number;
  confirmedFraud: number | null;
  total: number;
  percentageOfTotal: number;
  flaggedPercentage: number;
  valueByCurrency: Record<string, string>;
}

export interface RiskBucket {
  bucket: string;
  LOW: number;
  MEDIUM: number;
  HIGH: number;
  CRITICAL: number;
  UNCLASSIFIED: number;
  total: number;
}

export interface AnalyticsOverview {
  generatedAt: string;
  scope: {
    platformAggregate: boolean;
    orgId: string | null;
    merchantIds: string[] | null;
  };
  filters: {
    from: string | null;
    to: string | null;
    interval: string;
    channel: string | null;
    riskLevel: string | null;
    merchantId: string | null;
    currency: string | null;
    provenance: string | null;
  };
  definitions: {
    flagged: string;
    confirmedFraud: string;
    rateBasis: string;
  };
  kpis: {
    totalTransactions: number;
    transactionsToday: number;
    flagged: number;
    unflagged: number;
    flaggedPercentage: number;
    reviewed: number;
    unreviewed: number;
    low: number;
    medium: number;
    high: number;
    critical: number;
    unclassified: number;
    synthetic: number;
    nonSynthetic: number;
    unmarked: number;
    confirmedFraud: number | null;
    confirmedFalsePositives: number | null;
    confirmedFraudRate: number | null;
    falsePositiveRate: number | null;
    amountAtRiskByCurrency: Record<string, string>;
  };
  channels: ChannelSummary[];
  riskSeries: {
    interval: string;
    buckets: RiskBucket[];
    totals: Record<RiskLevel, number> & { UNCLASSIFIED: number };
    emptyIntervals: number;
  };
  riskDistribution: Record<RiskLevel | 'UNCLASSIFIED', number>;
  merchantCounts: { merchantId: string; merchant: string; count: number }[];
  currencyTotals: { currency: string; count: number; totalValue: string }[];
  processingStatuses: { status: string; count: number }[];
  reviewStatuses: { status: string; count: number }[];
  investigations: {
    pendingEscalations: number;
    approvedEscalations: number;
    rejectedEscalations: number;
    resolvedEscalations: number;
  };
  outcomes: {
    source: string | null;
    labelledTransactions: number;
    truePositives: number;
    falsePositives: number;
    trueNegatives: number;
    falseNegatives: number;
  };
  reconciliation: {
    total: number;
    riskClassificationSum: number;
    channelSum: number;
    flaggedPlusUnflagged: number;
    reviewedPlusUnreviewed: number;
    riskSeriesTotal: number;
    consistent: boolean;
  };
}

export interface AnalyticsRangePreset {
  from: string;
  to: string;
  interval: 'hour' | 'day' | 'week';
}

/** Deterministic input format for datetime-local controls and exports. */
export function localInputValue(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function rangePreset(
  preset: '24h' | '7d' | '30d' | '90d',
  now = new Date(),
): AnalyticsRangePreset {
  const hours = preset === '24h' ? 24 : preset === '7d' ? 24 * 7 : preset === '30d' ? 24 * 30 : 24 * 90;
  return {
    from: localInputValue(new Date(now.getTime() - hours * 3_600_000)),
    to: localInputValue(now),
    interval: preset === '24h' ? 'hour' : preset === '90d' ? 'week' : 'day',
  };
}

export function currencySummary(values: Record<string, string>): string {
  const entries = Object.entries(values ?? {}).filter(([, value]) => value !== '0.00');
  if (!entries.length) return 'No recorded value';
  return entries.map(([currency, value]) => `${currency} ${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(' · ');
}

function addCurrencyValues(
  target: Record<string, number>,
  source: Record<string, string>,
): void {
  for (const [currency, value] of Object.entries(source ?? {})) {
    target[currency] = (target[currency] ?? 0) + Number(value ?? 0);
  }
}

function currencyStrings(values: Record<string, number>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([currency, value]) => [currency, value.toFixed(2)]),
  );
}

function emptyChannelRow(channel: DisplayChannel): ChannelDisplayRow {
  return {
    channel,
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 0,
    UNCLASSIFIED: 0,
    flagged: 0,
    unflagged: 0,
    confirmedFraud: 0,
    total: 0,
    percentageOfTotal: 0,
    flaggedPercentage: 0,
    valueByCurrency: {},
  };
}

/**
 * Collapses backend channel rows into the mandated dashboard view. Unknown,
 * unclassified and every non-core payment channel share "Other / unknown" so
 * the displayed channel counts sum to the authoritative dashboard total.
 */
export function buildChannelRows(
  channels: ChannelSummary[],
  total: number,
  hasVerifiedLabels: boolean,
): ChannelDisplayRow[] {
  const rows = new Map<DisplayChannel, ChannelDisplayRow>(
    DISPLAY_CHANNELS.map((channel) => [channel, emptyChannelRow(channel)]),
  );
  const currencyTotals = new Map<DisplayChannel, Record<string, number>>(
    DISPLAY_CHANNELS.map((channel) => [channel, {}]),
  );

  for (const row of channels ?? []) {
    const channel = (DISPLAY_CHANNELS as readonly string[]).includes(row.channel)
      ? (row.channel as DisplayChannel)
      : 'Other / unknown';
    const target = rows.get(channel)!;
    target.LOW += row.LOW ?? 0;
    target.MEDIUM += row.MEDIUM ?? 0;
    target.HIGH += row.HIGH ?? 0;
    target.CRITICAL += row.CRITICAL ?? 0;
    target.UNCLASSIFIED += row.UNCLASSIFIED ?? 0;
    target.flagged += row.flagged ?? 0;
    target.unflagged += row.unflagged ?? 0;
    target.confirmedFraud =
      (target.confirmedFraud ?? 0) + (row.confirmedFraud ?? 0);
    target.total += row.total ?? 0;
    addCurrencyValues(currencyTotals.get(channel)!, row.valueByCurrency);
  }

  return DISPLAY_CHANNELS.map((channel) => {
    const row = rows.get(channel)!;
    row.valueByCurrency = currencyStrings(currencyTotals.get(channel)!);
    row.confirmedFraud = hasVerifiedLabels ? row.confirmedFraud : null;
    row.percentageOfTotal = total ? Number(((row.total / total) * 100).toFixed(2)) : 0;
    row.flaggedPercentage = row.total
      ? Number(((row.flagged / row.total) * 100).toFixed(2))
      : 0;
    return row;
  });
}

export function sumChannelCurrencies(rows: ChannelDisplayRow[]): Record<string, string> {
  const values: Record<string, number> = {};
  for (const row of rows) addCurrencyValues(values, row.valueByCurrency);
  return currencyStrings(values);
}

export function shortBucket(bucket: string, interval: string): string {
  if (interval === 'hour') return bucket.slice(11, 16);
  if (interval === 'week') return bucket.slice(5, 10);
  return bucket.slice(5, 10);
}

/** Integer axis steps keep count labels honest; the raw peak stays available for aria text. */
export function niceIntegerScale(peak: number, tickCount = 4) {
  const target = Math.max(1, Math.ceil(peak));
  const rawStep = target / Math.max(1, tickCount);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const step = Math.max(1, Math.ceil(nice * magnitude));
  const max = step * Math.max(1, tickCount);
  return {
    max,
    step,
    ticks: Array.from({ length: Math.max(1, tickCount) + 1 }, (_, index) => index * step),
  };
}

/** Pure SVG geometry; no charting dependency and no fabricated data points. */
export function buildTrendGeometry(
  buckets: RiskBucket[],
  visible: RiskLevel[],
  width = 720,
  height = 240,
  interval = 'day',
) {
  const pad = { left: 58, right: 24, top: 18, bottom: 56 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const peak = Math.max(
    1,
    ...buckets.flatMap((bucket) => visible.map((level) => bucket[level] ?? 0)),
  );
  const scale = niceIntegerScale(peak, 4);
  const y = (value: number) => pad.top + plotHeight - (value / scale.max) * plotHeight;

  // Actual bucket timestamps, not array indices, determine horizontal spacing.
  const timeValues = buckets.map((bucket, index) => {
    const parsed = Date.parse(bucket.bucket);
    return Number.isFinite(parsed) ? parsed : index;
  });
  const minTime = timeValues.length ? Math.min(...timeValues) : 0;
  const maxTime = timeValues.length ? Math.max(...timeValues) : 0;
  const xPositions = buckets.map((_, index) =>
    buckets.length === 1
      ? pad.left + plotWidth / 2
      : pad.left + ((timeValues[index] - minTime) / (maxTime - minTime || 1)) * plotWidth,
  );

  const lines = visible.map((level) => ({
    level,
    colour: RISK_COLOURS[level],
    points: buckets
      .map((bucket, index) => `${xPositions[index].toFixed(2)},${y(bucket[level] ?? 0).toFixed(2)}`)
      .join(' '),
  }));

  // Native SVG titles give exact hover counts without a charting dependency.
  const markers = visible.flatMap((level) =>
    buckets.map((bucket, index) => {
      const count = bucket[level] ?? 0;
      return {
        level,
        bucket: bucket.bucket,
        count,
        x: xPositions[index],
        y: y(count),
        title: `${bucket.bucket} · ${level}: ${count} transactions`,
      };
    }),
  );

  const tickCount = Math.min(6, Math.max(1, buckets.length));
  const xTicks = Array.from({ length: tickCount }, (_, index) => {
    const fraction = tickCount === 1 ? 0.5 : index / (tickCount - 1);
    const targetTime = minTime + fraction * (maxTime - minTime);
    let nearestIndex = 0;
    timeValues.forEach((value, candidate) => {
      if (Math.abs(value - targetTime) < Math.abs(timeValues[nearestIndex] - targetTime)) {
        nearestIndex = candidate;
      }
    });
    return {
      x: pad.left + fraction * plotWidth,
      label: shortBucket(buckets[nearestIndex]?.bucket ?? '', interval),
      title: buckets[nearestIndex]?.bucket ?? '',
      anchor: (tickCount === 1 ? 'middle' : index === 0 ? 'start' : index === tickCount - 1 ? 'end' : 'middle') as 'start' | 'middle' | 'end',
    };
  });

  return {
    width,
    height,
    pad,
    peak,
    axisMax: scale.max,
    lines,
    markers,
    yTicks: scale.ticks,
    xTicks,
    xPositions,
    y,
    plotWidth,
    plotHeight,
  };
}

/** Horizontal bars for the fixed channel count view; no value is interpolated. */
export function buildChannelGeometry(
  rows: ChannelDisplayRow[],
  width = 720,
  height = 220,
) {
  const pad = { left: 130, right: 40, top: 10, bottom: 24 };
  const plotWidth = width - pad.left - pad.right;
  const peak = Math.max(1, ...rows.map((row) => row.total));
  const rowHeight = (height - pad.top - pad.bottom) / Math.max(1, rows.length);
  return {
    width,
    height,
    pad,
    peak,
    bars: rows.map((row, index) => ({
      channel: row.channel,
      count: row.total,
      y: pad.top + index * rowHeight + rowHeight * 0.2,
      height: Math.max(4, rowHeight * 0.6),
      width: (row.total / peak) * plotWidth,
      title: `${row.channel}: ${row.total} transactions`,
    })),
  };
}

export const STALE_AFTER_MS = 120_000;

export function isStale(generatedAt: string | undefined, now = Date.now()): boolean {
  if (!generatedAt) return false;
  const timestamp = new Date(generatedAt).getTime();
  return !Number.isFinite(timestamp) || now - timestamp > STALE_AFTER_MS;
}
