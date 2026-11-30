export type TelemetryInterval = 'auto' | 'hour' | 'day';

export const PERCENTILES = ['p50', 'p95', 'p99'] as const;
export type Percentile = (typeof PERCENTILES)[number];

export const PERCENTILE_COLOURS: Record<Percentile, string> = {
  p50: '#34d399',
  p95: '#fbbf24',
  p99: '#f87171',
};

export const THROUGHPUT_SERIES = ['accepted', 'published', 'scored', 'failed'] as const;
export type ThroughputSeries = (typeof THROUGHPUT_SERIES)[number];

export const THROUGHPUT_COLOURS: Record<ThroughputSeries, string> = {
  accepted: '#60a5fa',
  published: '#34d399',
  scored: '#a78bfa',
  failed: '#f87171',
};

/** Distinct line styles keep overlapping series readable without changing recorded values. */
export const THROUGHPUT_DASH: Record<ThroughputSeries, string> = {
  accepted: '',
  published: '7 4',
  scored: '2 4',
  failed: '1 5',
};

export const THROUGHPUT_MARKERS: Record<ThroughputSeries, string> = {
  accepted: 'circle',
  published: 'square',
  scored: 'diamond',
  failed: 'triangle',
};

export interface LatencyTriple {
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

export type ServiceStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNAVAILABLE';

export const SERVICE_STATUS_CLASSES: Record<ServiceStatus, string> = {
  HEALTHY: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300',
  DEGRADED: 'border-amber-400/30 bg-amber-500/10 text-amber-300',
  CRITICAL: 'border-red-400/30 bg-red-500/10 text-red-300',
  UNAVAILABLE: 'border-slate-400/30 bg-slate-500/10 text-slate-300',
};

export interface ServiceOverview {
  generatedAt: string;
  scope: { platformAggregate: boolean; orgId: string | null };
  service: {
    fraudDetection: ServiceStatus;
    transactionMonitoring: ServiceStatus;
    available: boolean;
    lastUpdatedAt: string;
    observedAt: string;
    alerts: { code: string; message: string }[];
  };
}

/** Operational metrics are measured only when the ingestion ledger recorded them. */
export interface OperationalMetrics {
  averageInferenceMs: number | null;
  inferenceErrorRate: number | null;
  fallbackRate: number | null;
  processingRetries: number;
  featureDriftPsi: number | null;
  missingFeatureValues: number | null;
}

export interface CountRow {
  count: number;
}

export interface ModelTelemetryOverview {
  generatedAt: string;
  scope: { platformAggregate: boolean; orgId: string | null };
  window: { from: string; to: string; interval: string; source: string };
  health: {
    available: boolean;
    status: string | null;
    version: string | null;
    weights: number[] | null;
    fallbackWeights: number[] | null;
    observedAt: string;
  };
  latency: {
    samples: { processing: number; inference: number; explanation: number };
    processingMs: LatencyTriple;
    inferenceMs: LatencyTriple;
    explanationMs: LatencyTriple;
  };
  modelLatency: { model: string; samples: number; p50: number | null; p95: number | null; p99: number | null }[];
  throughput: {
    interval: string;
    buckets: { bucket: string; accepted: number; published: number; scored: number; failed: number }[];
    totals: { accepted: number; published: number; scored: number; failed: number };
    emptyIntervals: number;
  };
  processing: {
    statuses: { status: string; count: number }[];
    errors: { code: string; count: number }[];
  };
  backlog: { pending: number; oldestPendingAt: string | null; oldestAgeSeconds: number | null };
  staleness: { lastScoredAt: string | null; ageSeconds: number | null };
  governance: {
    modelVersions: { version: string; count: number }[];
    fallbackReasons: { reason: string; count: number }[];
    explanationStatuses: { status: string; count: number }[];
  };
  metrics?: OperationalMetrics;
}

export type ModelTelemetryPayload = ModelTelemetryOverview | ServiceOverview;

/** Simplified roles receive service state only; detailed telemetry stays hidden. */
export function isServiceOverview(
  value: ModelTelemetryPayload | undefined,
): value is ServiceOverview {
  return Boolean(value && 'service' in value && !('latency' in value));
}

export const TELEMETRY_STALE_AFTER_MS = 120_000;

export function isTelemetryStale(
  generatedAt: string | undefined,
  now = Date.now(),
): boolean {
  if (!generatedAt) return false;
  const timestamp = new Date(generatedAt).getTime();
  return !Number.isFinite(timestamp) || now - timestamp > TELEMETRY_STALE_AFTER_MS;
}

export function shortBucket(bucket: string, interval: string): string {
  if (interval === 'hour') return bucket.slice(11, 16);
  return bucket.slice(5, 10);
}

/** datetime-local controls use the browser timezone; the API receives ISO UTC. */
export function localInputValue(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export type TelemetryRangePreset = 'hour' | '24h' | '7d' | '30d' | '90d';

export function telemetryRangePreset(
  preset: TelemetryRangePreset,
  now = new Date(),
): { from: string; to: string; interval: 'hour' | 'day' } {
  const hours = {
    hour: 1,
    '24h': 24,
    '7d': 24 * 7,
    '30d': 24 * 30,
    '90d': 24 * 90,
  }[preset];
  return {
    from: localInputValue(new Date(now.getTime() - hours * 3_600_000)),
    to: localInputValue(now),
    interval: preset === 'hour' || preset === '24h' ? 'hour' : 'day',
  };
}

/** Integer count ticks avoid raw floating-point axis labels. */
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

/** Measured throughput is count divided by the actual requested window duration. */
export function measuredTps(
  window: { from: string; to: string } | undefined,
  total: number | undefined,
): { tps: number | null; seconds: number | null } {
  if (!window || total === undefined || total === null) return { tps: null, seconds: null };
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  const duration = (to - from) / 1000;
  if (!Number.isFinite(duration) || duration <= 0) return { tps: null, seconds: null };
  return { tps: Number((total / duration).toFixed(2)), seconds: Math.round(duration) };
}

export function seconds(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  if (value < 60) return `${value.toFixed(0)}s`;
  if (value < 3600) return `${(value / 60).toFixed(1)}m`;
  return `${(value / 3600).toFixed(1)}h`;
}

export function count(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString();
}

/** Grouped bars use only recorded percentiles; null samples render as no bar. */
export function buildPercentileGeometry(
  latency: {
    processingMs: LatencyTriple;
    inferenceMs: LatencyTriple;
    explanationMs: LatencyTriple;
  },
  width = 720,
  height = 240,
) {
  const pad = { left: 58, right: 12, top: 18, bottom: 52 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const phases = [
    { key: 'processingMs', label: 'Processing' },
    { key: 'inferenceMs', label: 'Inference' },
    { key: 'explanationMs', label: 'Explanation' },
  ] as const;
  const values = phases.flatMap((phase) =>
    PERCENTILES.map((percentile) => latency[phase.key][percentile]),
  );
  const peak = Math.max(1, ...values.filter((value): value is number => value !== null));
  const scale = niceIntegerScale(peak, 4);
  const y = (value: number) => pad.top + plotHeight - (value / scale.max) * plotHeight;
  const groupWidth = plotWidth / phases.length;
  const barWidth = Math.max(4, (groupWidth - 24) / PERCENTILES.length);

  const bars = phases.flatMap((phase, phaseIndex) =>
    PERCENTILES.map((percentile, percentileIndex) => {
      const value = latency[phase.key][percentile];
      const label = `${phase.label} ${percentile.toUpperCase()}`;
      const x = pad.left + phaseIndex * groupWidth + 12 + percentileIndex * barWidth;
      return {
        key: `${phase.key}-${percentile}`,
        label,
        colour: PERCENTILE_COLOURS[percentile],
        value,
        x,
        y: value === null ? pad.top + plotHeight : y(value),
        width: barWidth - 2,
        height: value === null ? 0 : plotHeight - (y(value) - pad.top),
        title: `${label}: ${value === null ? 'No samples' : `${value.toFixed(2)} ms`}`,
      };
    }),
  );

  return {
    width,
    height,
    pad,
    peak,
    axisMax: scale.max,
    bars,
    yTicks: scale.ticks,
    y,
    groupWidth,
    plotHeight,
  };
}

/** Pure SVG geometry; empty telemetry intervals stay on the baseline. */
export function buildThroughputGeometry(
  buckets: ModelTelemetryOverview['throughput']['buckets'],
  visible: ThroughputSeries[],
  interval = 'hour',
  width = 720,
  height = 240,
) {
  const pad = { left: 58, right: 24, top: 18, bottom: 56 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const peak = Math.max(
    1,
    ...buckets.flatMap((bucket) => visible.map((series) => bucket[series] ?? 0)),
  );
  const scale = niceIntegerScale(peak, 4);
  const y = (value: number) => pad.top + plotHeight - (value / scale.max) * plotHeight;

  // Buckets are spaced by their recorded timestamps, not their array position.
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

  const lines = visible.map((series) => ({
    series,
    colour: THROUGHPUT_COLOURS[series],
    dash: THROUGHPUT_DASH[series],
    marker: THROUGHPUT_MARKERS[series],
    points: buckets
      .map((bucket, index) => `${xPositions[index].toFixed(2)},${y(bucket[series] ?? 0).toFixed(2)}`)
      .join(' '),
  }));

  const markers = visible.flatMap((series) =>
    buckets.map((bucket, index) => ({
      series,
      x: xPositions[index],
      y: y(bucket[series] ?? 0),
      title: `${bucket.bucket} · ${series}: ${bucket[series] ?? 0} transactions`,
    })),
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
