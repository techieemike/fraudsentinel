'use client';

import { useEffect, useState } from 'react';
import {
  PERCENTILE_COLOURS,
  PERCENTILES,
  SERVICE_STATUS_CLASSES,
  THROUGHPUT_COLOURS,
  THROUGHPUT_DASH,
  THROUGHPUT_MARKERS,
  THROUGHPUT_SERIES,
  ThroughputSeries,
  buildPercentileGeometry,
  buildThroughputGeometry,
  count,
  isServiceOverview,
  isTelemetryStale,
  measuredTps,
  seconds,
  telemetryRangePreset,
} from './model-telemetry-contract';
import type { TelemetryRangePreset } from './model-telemetry-contract';
import type {
  ModelTelemetryOverview,
  ModelTelemetryPayload,
  OperationalMetrics,
  ServiceStatus,
} from './model-telemetry-contract';

const control =
  'rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-slate-100';
const card = 'rounded-lg border border-white/10 bg-[#101b2e] p-4';

const PHASES = [
  { key: 'processingMs', label: 'Processing' },
  { key: 'inferenceMs', label: 'Inference' },
  { key: 'explanationMs', label: 'Explanation' },
] as const;

const EMPTY_METRICS: OperationalMetrics = {
  averageInferenceMs: null,
  inferenceErrorRate: null,
  fallbackRate: null,
  processingRetries: 0,
  featureDriftPsi: null,
  missingFeatureValues: null,
};

function latency(value: number | null): string {
  return value === null ? 'No samples' : `${value.toFixed(1)} ms`;
}

function metric(value: number | null | undefined, suffix = ''): string {
  return value === null || value === undefined
    ? 'Not recorded'
    : `${value.toFixed(2)}${suffix}`;
}

function percentageMetric(value: number | null | undefined): string {
  return value === null || value === undefined ? 'Not recorded' : `${value.toFixed(2)}%`;
}

function statusBadge(status: ServiceStatus): string {
  return SERVICE_STATUS_CLASSES[status] ?? SERVICE_STATUS_CLASSES.UNAVAILABLE;
}

function ThroughputMarker({
  series,
  x,
  y,
  title,
}: {
  series: ThroughputSeries;
  x: number;
  y: number;
  title: string;
}) {
  const fill = THROUGHPUT_COLOURS[series];
  const shape = THROUGHPUT_MARKERS[series];
  if (shape === 'square') {
    return <rect x={x - 2.5} y={y - 2.5} width={5} height={5} fill={fill}><title>{title}</title></rect>;
  }
  if (shape === 'diamond') {
    return (
      <polygon points={`${x},${y - 3} ${x + 3},${y} ${x},${y + 3} ${x - 3},${y}`} fill={fill}>
        <title>{title}</title>
      </polygon>
    );
  }
  if (shape === 'triangle') {
    return (
      <polygon points={`${x},${y - 3} ${x + 3},${y + 3} ${x - 3},${y + 3}`} fill={fill}>
        <title>{title}</title>
      </polygon>
    );
  }
  return <circle cx={x} cy={y} r={2.5} fill={fill}><title>{title}</title></circle>;
}

function SummaryList({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  return (
    <div className="rounded-lg border border-white/10 bg-[#101b2e] p-4">
      <h3 className="text-sm font-semibold text-slate-300">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-slate-400">No records in the selected window.</p>
      ) : (
        <ul className="mt-2 space-y-1 text-xs text-slate-300">
          {rows.map((row) => (
            <li key={row.label} className="flex justify-between gap-3">
              <span className="truncate">{row.label}</span>
              <span className="tabular-nums text-slate-100">{row.count.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RefreshControls({
  refresh,
  stale,
  autoRefresh,
  onAutoRefresh,
  detailHref,
  detailLabel,
}: {
  refresh: () => void;
  stale: boolean;
  autoRefresh: boolean;
  onAutoRefresh: (value: boolean) => void;
  detailHref?: string;
  detailLabel: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {stale && (
        <span
          role="status"
          className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-300"
        >
          Stale — refresh required
        </span>
      )}
      <button type="button" className={control} onClick={refresh}>
        Refresh telemetry
      </button>
      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input
          aria-label="Telemetry auto refresh"
          type="checkbox"
          checked={autoRefresh}
          onChange={(event) => onAutoRefresh(event.target.checked)}
        />
        Auto refresh
      </label>
      {detailHref && (
        <a
          href={detailHref}
          className="rounded-lg border border-blue-400/30 bg-blue-500/10 px-3 py-2 text-sm text-blue-300 hover:bg-blue-500/20"
        >
          {detailLabel}
        </a>
      )}
    </div>
  );
}

export default function ModelHealth({
  detailHref,
  readOnly = false,
}: { detailHref?: string; readOnly?: boolean } = {}) {
  const [interval, setIntervalValue] = useState('auto');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [visible, setVisible] = useState<ThroughputSeries[]>([...THROUGHPUT_SERIES]);
  const [data, setData] = useState<ModelTelemetryPayload>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [range, setRange] = useState('');

  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ interval });
    if (from) query.set('from', new Date(from).toISOString());
    if (to) query.set('to', new Date(to).toISOString());

    async function load() {
      setLoading(true);
      try {
        const response = await fetch(`/api/models/telemetry?${query}`, {
          cache: 'no-store',
          signal: abort.signal,
        });
        if (response.status === 401) {
          window.location.replace('/api/auth/session-expired');
          return;
        }
        if (!response.ok) throw new Error('Model telemetry unavailable.');
        setData(await response.json());
        setError('');
      } catch (reason) {
        if (!abort.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Refresh failed.');
        }
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => abort.abort();
  }, [interval, from, to, refresh]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => setRefresh((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, [autoRefresh]);

  const serviceData = isServiceOverview(data) ? data : null;
  const overview: ModelTelemetryOverview | undefined =
    data && !serviceData ? (data as ModelTelemetryOverview) : undefined;
  const stale = isTelemetryStale(data?.generatedAt);
  const refreshNow = () => setRefresh((value) => value + 1);
  const detailLabel = readOnly ? 'Open read-only detail' : 'Open ML health detail';

  function applyPreset(value: string) {
    if (!value) return;
    const preset = telemetryRangePreset(value as TelemetryRangePreset);
    setFrom(preset.from);
    setTo(preset.to);
    setIntervalValue(preset.interval);
    setRange(value);
  }

  function resetFilters() {
    setIntervalValue('auto');
    setFrom('');
    setTo('');
    setRange('');
    setVisible([...THROUGHPUT_SERIES]);
    setAutoRefresh(false);
    setRefresh((value) => value + 1);
  }

  if (serviceData) {
    return (
      <section
        aria-labelledby="model-health-heading"
        className="space-y-5 rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="model-health-heading" className="text-xl font-semibold text-slate-100">
              ML service status
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Read-only service status for the records you are authorised to see.
              {serviceData.scope.platformAggregate
                ? ' Platform aggregate only.'
                : serviceData.scope.orgId
                  ? ` Tenant: ${serviceData.scope.orgId}.`
                  : ''}
            </p>
          </div>
          <RefreshControls
            refresh={refreshNow}
            stale={stale}
            autoRefresh={autoRefresh}
            onAutoRefresh={setAutoRefresh}
            detailHref={detailHref}
            detailLabel={detailLabel}
          />
        </div>

        {loading && <p role="status" className="text-sm text-slate-400">Loading ML service status…</p>}
        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div className={card}>
            Fraud detection
            <strong className={`mt-2 block rounded-full border px-3 py-1 text-sm ${statusBadge(serviceData.service.fraudDetection)}`}>
              {serviceData.service.fraudDetection}
            </strong>
          </div>
          <div className={card}>
            Transaction monitoring
            <strong className={`mt-2 block rounded-full border px-3 py-1 text-sm ${statusBadge(serviceData.service.transactionMonitoring)}`}>
              {serviceData.service.transactionMonitoring}
            </strong>
          </div>
          <div className={card}>
            Last updated
            <strong className="mt-2 block text-sm">
              {new Date(serviceData.service.lastUpdatedAt).toLocaleString()}
            </strong>
            <small>Observed {new Date(serviceData.service.observedAt).toLocaleString()}</small>
          </div>
        </div>

        {serviceData.service.alerts.length > 0 && (
          <div className="rounded-lg border border-amber-400/20 bg-amber-500/5 p-4">
            <h3 className="text-sm font-semibold text-amber-200">Service alerts</h3>
            <ul className="mt-2 space-y-1 text-sm text-amber-100">
              {serviceData.service.alerts.map((alert) => (
                <li key={alert.code}>{alert.message}</li>
              ))}
            </ul>
          </div>
        )}

        <p className="text-xs text-slate-400">
          Service availability only. Detailed model telemetry, case content,
          XAI evidence and technical model fields are not exposed at this role.
        </p>
      </section>
    );
  }

  const metrics = overview?.metrics ?? EMPTY_METRICS;
  const latencyData = overview?.latency ?? {
    samples: { processing: 0, inference: 0, explanation: 0 },
    processingMs: { p50: null, p95: null, p99: null },
    inferenceMs: { p50: null, p95: null, p99: null },
    explanationMs: { p50: null, p95: null, p99: null },
  };
  const percentileGeometry = buildPercentileGeometry(latencyData, 720, 240);
  const throughputGeometry = buildThroughputGeometry(
    overview?.throughput.buckets ?? [],
    visible,
    overview?.throughput.interval ?? 'hour',
    720,
    240,
  );
  const hasLatencySamples =
    latencyData.samples.processing + latencyData.samples.inference + latencyData.samples.explanation > 0;
  const buckets = overview?.throughput.buckets ?? [];
  const measured = measuredTps(overview?.window, overview?.throughput.totals.accepted);
  const healthLabel = !overview
    ? 'Checking scorer…'
    : overview.health.available
      ? `${overview.health.status ?? 'health status unavailable'} · ${overview.health.version ?? 'version unavailable'}`
      : 'Scorer health unavailable';

  return (
    <section
      aria-labelledby="model-health-heading"
      className="space-y-5 rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="model-health-heading" className="text-xl font-semibold text-slate-100">
            ML health and governance
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Measured telemetry from persisted ingestion records and the scorer health endpoint.
            {readOnly
              ? ' Read-only monitoring; simulation controls remain in the existing streaming operations view.'
              : ''}
            {overview
              ? overview.scope.platformAggregate
                ? ' Platform aggregate only.'
                : overview.scope.orgId
                  ? ` Tenant: ${overview.scope.orgId}.`
                  : ' Your organisation.'
              : ''}
          </p>
        </div>
        <RefreshControls
          refresh={refreshNow}
          stale={stale}
          autoRefresh={autoRefresh}
          onAutoRefresh={setAutoRefresh}
          detailHref={detailHref}
          detailLabel={detailLabel}
        />
      </div>

      <div className="flex flex-wrap gap-3">
        <label>
          Range
          <select
            aria-label="Telemetry range preset"
            className={`${control} ml-2`}
            value={range}
            onChange={(event) => applyPreset(event.target.value)}
          >
            <option value="">Custom</option>
            <option value="hour">Last hour</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
          </select>
        </label>
        <label>
          Interval
          <select
            aria-label="Telemetry interval"
            className={`${control} ml-2`}
            value={interval}
            onChange={(event) => setIntervalValue(event.target.value)}
          >
            <option value="auto">Auto</option>
            <option value="hour">Hour</option>
            <option value="day">Day</option>
          </select>
        </label>
        <label>
          From
          <input
            aria-label="Telemetry from"
            className={`${control} ml-2`}
            type="datetime-local"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
              setRange('');
            }}
          />
        </label>
        <label>
          To
          <input
            aria-label="Telemetry to"
            className={`${control} ml-2`}
            type="datetime-local"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setRange('');
            }}
          />
        </label>
        <button
          type="button"
          className={control}
          aria-label="Reset telemetry filters"
          onClick={resetFilters}
        >
          Reset filters
        </button>
        <p className="w-full text-xs text-slate-400">
          Range inputs use your browser timezone and are converted to UTC for the API; chart
          labels show UTC buckets.
        </p>
      </div>

      {loading && <p role="status" className="text-sm text-slate-400">Loading model telemetry…</p>}
      {!loading && !data && !error && (
        <p role="status" className="text-sm text-slate-400">
          Disconnected — no telemetry has been received yet.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
          Disconnected — {error}
        </p>
      )}

      {overview && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <div className={card}>Pending backlog<strong className="block text-2xl">{count(overview.backlog.pending)}</strong><small>Oldest {seconds(overview.backlog.oldestAgeSeconds)}</small></div>
            <div className={card}>Last scored<strong className="block text-sm">{overview.staleness.lastScoredAt ? new Date(overview.staleness.lastScoredAt).toLocaleString() : '—'}</strong><small>{seconds(overview.staleness.ageSeconds)} ago</small></div>
            <div className={card}>Accepted<strong className="block text-2xl">{count(overview.throughput.totals.accepted)}</strong><small>{overview.window.interval} buckets</small></div>
            <div className={card}>Scored / failed<strong className="block text-2xl">{count(overview.throughput.totals.scored)} / {count(overview.throughput.totals.failed)}</strong></div>
            <div className={card}>Latency samples<strong className="block text-2xl">{count(latencyData.samples.processing)}</strong><small>Processing measurements</small></div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className={card}>Average inference<strong className="block text-lg">{metric(metrics.averageInferenceMs, ' ms')}</strong></div>
            <div className={card}>Inference error rate<strong className="block text-lg">{percentageMetric(metrics.inferenceErrorRate)}</strong></div>
            <div className={card}>Fallback rate<strong className="block text-lg">{percentageMetric(metrics.fallbackRate)}</strong></div>
            <div className={card}>Processing retries<strong className="block text-lg">{count(metrics.processingRetries)}</strong></div>
            <div className={card}>Feature drift (PSI)<strong className="block text-lg">{metric(metrics.featureDriftPsi)}</strong><small>Not recorded by the ingestion ledger</small></div>
            <div className={card}>Missing feature values<strong className="block text-lg">{metric(metrics.missingFeatureValues)}</strong><small>Not recorded by the ingestion ledger</small></div>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#101b2e] p-4">
            <h3 className="text-lg font-semibold text-slate-100">Measured latency percentiles</h3>
            {!hasLatencySamples ? (
              <p className="mt-2 text-sm text-slate-400">No latency samples were recorded in this window.</p>
            ) : (
              <svg
                viewBox={`0 0 ${percentileGeometry.width} ${percentileGeometry.height}`}
                role="img"
                aria-label={`Processing, inference and explanation latency percentiles; actual peak ${percentileGeometry.peak} ms; axis 0 to ${percentileGeometry.axisMax} ms`}
                className="mt-3 h-60 w-full"
              >
                {percentileGeometry.yTicks.map((tick) => (
                  <g key={tick}>
                    <line
                      x1={percentileGeometry.pad.left}
                      x2={percentileGeometry.width - percentileGeometry.pad.right}
                      y1={percentileGeometry.y(tick)}
                      y2={percentileGeometry.y(tick)}
                      stroke="rgba(148,163,184,0.18)"
                    />
                    <text
                      x={percentileGeometry.pad.left - 8}
                      y={percentileGeometry.y(tick) + 4}
                      fill="#94a3b8"
                      fontSize="11"
                      textAnchor="end"
                    >
                      {tick}
                    </text>
                  </g>
                ))}
                {percentileGeometry.bars
                  .filter((bar) => bar.value !== null)
                  .map((bar) => (
                    <rect
                      key={bar.key}
                      x={bar.x}
                      y={bar.y}
                      width={bar.width}
                      height={bar.height}
                      fill={bar.colour}
                      aria-label={bar.title}
                    >
                      <title>{bar.title}</title>
                    </rect>
                  ))}
                {PHASES.map((phase, index) => (
                  <text
                    key={phase.key}
                    x={percentileGeometry.pad.left + percentileGeometry.groupWidth * (index + 0.5)}
                    y={percentileGeometry.height - 32}
                    fill="#94a3b8"
                    fontSize="11"
                    textAnchor="middle"
                  >
                    {phase.label}
                  </text>
                ))}
                <text
                  x={14}
                  y={percentileGeometry.pad.top + percentileGeometry.plotHeight / 2}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="middle"
                  transform={`rotate(-90 14 ${percentileGeometry.pad.top + percentileGeometry.plotHeight / 2})`}
                >
                  Latency (ms)
                </text>
              </svg>
            )}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">
              {PHASES.flatMap((phase) =>
                PERCENTILES.map((percentile) => (
                  <span key={`${phase.key}-${percentile}`} style={{ color: PERCENTILE_COLOURS[percentile] }}>
                    {phase.label} {percentile.toUpperCase()} {latency(latencyData[phase.key][percentile])}
                  </span>
                )),
              )}
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Colour = P50 / P95 / P99; groups = Processing · Inference · Explanation. Hover a
              bar for its exact measured latency.
            </p>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#101b2e] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-slate-100">Processing throughput</h3>
              <div className="flex flex-wrap gap-3">
                {THROUGHPUT_SERIES.map((series) => (
                  <label key={series} className="flex items-center gap-2 text-sm capitalize text-slate-300">
                    <input
                      type="checkbox"
                      checked={visible.includes(series)}
                      onChange={() =>
                        setVisible((current) =>
                          current.includes(series)
                            ? current.filter((item) => item !== series)
                            : [...current, series],
                        )
                      }
                    />
                    <span
                      aria-hidden="true"
                      className="inline-block w-5"
                      style={{
                        borderTop: `2px ${THROUGHPUT_DASH[series] ? 'dashed' : 'solid'} ${THROUGHPUT_COLOURS[series]}`,
                      }}
                    />
                    {series}
                  </label>
                ))}
              </div>
            </div>
            {buckets.length === 0 || visible.length === 0 ? (
              <p className="text-sm text-slate-400">
                {buckets.length === 0
                  ? 'No ingestion records fall in the selected range.'
                  : 'Select at least one throughput series.'}
              </p>
            ) : (
              <svg
                viewBox={`0 0 ${throughputGeometry.width} ${throughputGeometry.height}`}
                role="img"
                aria-label={`Processing throughput with ${buckets.length} ${overview.throughput.interval} UTC buckets; actual peak ${throughputGeometry.peak} per interval`}
                className="h-60 w-full"
              >
                {throughputGeometry.yTicks.map((tick) => (
                  <g key={tick}>
                    <line
                      x1={throughputGeometry.pad.left}
                      x2={throughputGeometry.width - throughputGeometry.pad.right}
                      y1={throughputGeometry.y(tick)}
                      y2={throughputGeometry.y(tick)}
                      stroke="rgba(148,163,184,0.18)"
                    />
                    <text
                      x={throughputGeometry.pad.left - 8}
                      y={throughputGeometry.y(tick) + 4}
                      fill="#94a3b8"
                      fontSize="11"
                      textAnchor="end"
                    >
                      {tick}
                    </text>
                  </g>
                ))}
                {throughputGeometry.lines.map((line) => (
                  <polyline
                    key={line.series}
                    points={line.points}
                    fill="none"
                    stroke={line.colour}
                    strokeDasharray={line.dash || undefined}
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                ))}
                {throughputGeometry.markers.map((marker) => (
                  <ThroughputMarker
                    key={`${marker.series}-${marker.title}`}
                    series={marker.series}
                    x={marker.x}
                    y={marker.y}
                    title={marker.title}
                  />
                ))}
                {throughputGeometry.xTicks.map((tick) => (
                  <text
                    key={tick.x}
                    x={tick.x}
                    y={throughputGeometry.height - 32}
                    fill="#94a3b8"
                    fontSize="11"
                    textAnchor={tick.anchor}
                  >
                    {tick.label}
                    <title>{tick.title}</title>
                  </text>
                ))}
                <text
                  x={14}
                  y={throughputGeometry.pad.top + throughputGeometry.plotHeight / 2}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="middle"
                  transform={`rotate(-90 14 ${throughputGeometry.pad.top + throughputGeometry.plotHeight / 2})`}
                >
                  Transactions per interval
                </text>
                <text
                  x={throughputGeometry.pad.left + throughputGeometry.plotWidth / 2}
                  y={throughputGeometry.height - 8}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="middle"
                >
                  Date / time (UTC) · {overview.throughput.interval}
                </text>
              </svg>
            )}
            <p className="mt-2 text-xs text-slate-400">
              {overview.throughput.emptyIntervals} empty intervals shown as zero. Totals:{' '}
              {THROUGHPUT_SERIES.map((series) => `${series} ${overview.throughput.totals[series]}`).join(' · ')}.
              {' '}Measured accepted throughput {measured.tps === null ? 'not available' : `${measured.tps} TPS`}
              {measured.seconds === null ? '' : ` over ${measured.seconds}s from ${overview.window.from} to ${overview.window.to}`}.
              {' '}Lines use distinct dash styles; hover a point for its exact UTC-bucket count.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            <SummaryList
              title="Model versions"
              rows={overview.governance.modelVersions.map((row) => ({ label: row.version, count: row.count }))}
            />
            <SummaryList
              title="Fallback reasons"
              rows={overview.governance.fallbackReasons.map((row) => ({ label: row.reason, count: row.count }))}
            />
            <SummaryList
              title="Explanation statuses"
              rows={overview.governance.explanationStatuses.map((row) => ({ label: row.status, count: row.count }))}
            />
            <SummaryList
              title="Processing statuses"
              rows={overview.processing.statuses.map((row) => ({ label: row.status, count: row.count }))}
            />
            <SummaryList
              title="Processing errors"
              rows={overview.processing.errors.map((row) => ({ label: row.code, count: row.count }))}
            />
            <SummaryList
              title="Per-model inference latency"
              rows={overview.modelLatency.map((row) => ({ label: `${row.model} p95 ${latency(row.p95)}`, count: row.samples }))}
            />
          </div>

          <div className="rounded-full border border-slate-400/30 bg-slate-500/10 px-3 py-1 text-xs text-slate-300 w-fit">
            {healthLabel}
          </div>

          <p className="text-xs text-slate-400">
            Aggregate counts only. No transaction content, case detail, or explanations are shown at any role level.
            {' '}Health observed at {new Date(overview.health.observedAt).toLocaleString()}; telemetry generated at{' '}
            {new Date(overview.generatedAt).toLocaleString()}.
          </p>
        </>
      )}
    </section>
  );
}
