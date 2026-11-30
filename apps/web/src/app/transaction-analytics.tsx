'use client';

import { useEffect, useState } from 'react';
import {
  AnalyticsOverview,
  CHANNEL_FILTER_VALUE,
  DISPLAY_CHANNELS,
  RISK_COLOURS,
  RISK_LEVELS,
  RiskLevel,
  buildChannelGeometry,
  buildChannelRows,
  buildTrendGeometry,
  currencySummary,
  isStale,
  rangePreset,
  sumChannelCurrencies,
} from './transaction-analytics-contract';
import { canExportReports } from './report-contract';

const control =
  'rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-slate-100';
const card = 'rounded-lg border border-white/10 bg-[#101b2e] p-4';

function number(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toLocaleString();
}

function percentage(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${value.toFixed(2)}%`;
}

function confirmed(value: number | null | undefined): string {
  return value === null || value === undefined
    ? 'Not recorded'
    : number(value);
}

function iso(local: string): string | null {
  if (!local) return null;
  const date = new Date(local);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export default function TransactionAnalytics({
  merchantFilterLocked = false,
  view = 'full',
}: { merchantFilterLocked?: boolean; view?: 'full' | 'channels' | 'risk' } = {}) {
  const [channel, setChannel] = useState('');
  const [intervalPreset, setIntervalPreset] = useState('auto');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [visible, setVisible] = useState<RiskLevel[]>(RISK_LEVELS);
  const [data, setData] = useState<AnalyticsOverview>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [merchantId, setMerchantId] = useState('');

  const [currency, setCurrency] = useState('');
  const [provenance, setProvenance] = useState('');
  const [riskLevel, setRiskLevel] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [role, setRole] = useState('');
  const [range, setRange] = useState('');
  const [orgId, setOrgId] = useState('');
  const [organisations, setOrganisations] = useState<
    { id: string; name: string }[]
  >([]);
  const [organisationsLoading, setOrganisationsLoading] = useState(false);
  const [organisationsError, setOrganisationsError] = useState('');

  function query(): URLSearchParams {
    const params = new URLSearchParams({ interval: intervalPreset });
    const fromIso = iso(from);
    const toIso = iso(to);
    if (fromIso) params.set('from', fromIso);
    if (toIso) params.set('to', toIso);
    if (channel) params.set('channel', channel);
    if (role === 'SUPER_ADMIN' && orgId) {
      params.set('orgId', orgId);
    }
    if (merchantId) params.set('merchantId', merchantId);
    if (currency) params.set('currency', currency.toUpperCase());
    if (provenance) params.set('provenance', provenance);
    if (riskLevel) params.set('riskLevel', riskLevel);
    return params;
  }

  useEffect(() => {
    const abort = new AbortController();
    const current = query();

    async function load() {
      setLoading(true);
      try {
        const response = await fetch(`/api/transactions/analytics?${current}`, {
          cache: 'no-store',
          signal: abort.signal,
        });
        if (response.status === 401) {
          window.location.replace('/api/auth/session-expired');
          return;
        }
        if (!response.ok) throw new Error('Transaction analytics unavailable.');
        const result = await response.json();
        if (abort.signal.aborted) return;
        setData(result);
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
  }, [channel, intervalPreset, from, to, merchantId, currency, provenance, riskLevel, refresh, orgId, role]);

  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/auth/me', {
          cache: 'no-store',
          signal: abort.signal,
        });
        if (!response.ok) return;
        const result: unknown = await response.json();
        if (result && typeof result === 'object' && 'user' in result) {
          const user = (result as { user?: { role?: unknown } }).user;
          if (user && typeof user.role === 'string') setRole(user.role);
        }
      } catch {
        // Export visibility stays hidden until an authorised role is known.
      }
    })();
    return () => abort.abort();
  }, []);

  useEffect(() => {
    if (role !== 'SUPER_ADMIN') return;

    const abort = new AbortController();

    async function loadOrganisations() {
      setOrganisationsLoading(true);
      setOrganisationsError('');

      try {
        const response = await fetch('/api/tenants', {
          cache: 'no-store',
          signal: abort.signal,
        });

        if (response.status === 401 || response.status === 403) {
          window.location.replace('/api/auth/session-expired');
          return;
        }

        if (!response.ok) {
          throw new Error('Unable to retrieve organisations.');
        }

        const result = await response.json();

        if (!Array.isArray(result.tenants)) {
          throw new Error('Invalid organisation response.');
        }

        const tenants = result.tenants
          .filter(
            (tenant: { id?: unknown; name?: unknown }) =>
              typeof tenant.id === 'string' &&
              typeof tenant.name === 'string',
          )
          .map((tenant: { id: string; name: string }) => ({
            id: tenant.id,
            name: tenant.name,
          }))
          .sort(
            (a: { name: string }, b: { name: string }) =>
              a.name.localeCompare(b.name),
          );

        if (!abort.signal.aborted) {
          setOrganisations(tenants);
        }
      } catch (reason) {
        if (!abort.signal.aborted) {
          setOrganisationsError(
            reason instanceof Error
              ? reason.message
              : 'Unable to retrieve organisations.',
          );
        }
      } finally {
        if (!abort.signal.aborted) {
          setOrganisationsLoading(false);
        }
      }
    }

    void loadOrganisations();

    return () => abort.abort();
  }, [role]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => setRefresh((value) => value + 1), 30_000);
    return () => clearInterval(timer);
  }, [autoRefresh]);

  async function downloadCsv() {
    if (!canExportReports(role)) return;
    setError('');
    try {
      const response = await fetch(`/api/reports/export?${query()}`, {
        cache: 'no-store',
      });
      if (response.status === 401) {
        window.location.replace('/api/auth/session-expired');
        return;
      }
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null);
        const message = result && typeof result === 'object' && 'message' in result
          ? String((result as { message: unknown }).message)
          : 'Authorised CSV export failed.';
        throw new Error(message);
      }
      const disposition = response.headers.get('content-disposition') ?? '';
      const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? 'analytics.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Authorised CSV export failed.');
    }
  }

  function applyPreset(value: string) {
    if (!value) return;
    const preset = rangePreset(value as '24h' | '7d' | '30d' | '90d');
    setFrom(preset.from);
    setTo(preset.to);
    setIntervalPreset(preset.interval);
    setRange(value);
  }

  function resetFilters() {
    setChannel('');
    setIntervalPreset('auto');
    setFrom('');
    setTo('');
    setRange('');
    setVisible(RISK_LEVELS);
    setData(undefined);
    setOrgId('');
    setMerchantId('');
    setCurrency('');
    setProvenance('');
    setRiskLevel('');
    setAutoRefresh(false);
    setRefresh((value) => value + 1);
  }

  const buckets = data?.riskSeries.buckets ?? [];
  const geometry = buildTrendGeometry(
    buckets,
    visible,
    720,
    240,
    data?.riskSeries.interval ?? 'day',
  );
  const channelRows = buildChannelRows(
    data?.channels ?? [],
    data?.kpis.totalTransactions ?? 0,
    Boolean(data?.outcomes.source),
  );
  const channelGeometry = buildChannelGeometry(channelRows);
  const displayedChannelTotal = channelRows.reduce((sum, row) => sum + row.total, 0);
  const displayedChannelCurrencies = sumChannelCurrencies(channelRows);
  const displayedConfirmedFraud = data?.outcomes.source
    ? channelRows.reduce((sum, row) => sum + (row.confirmedFraud ?? 0), 0)
    : null;
  const stale = isStale(data?.generatedAt);
  const showRisk = view === 'full' || view === 'risk';
  const showChannels = view === 'full' || view === 'channels';

  return (
    <section
      aria-labelledby="analytics-heading"
      className="space-y-5 rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="analytics-heading" className="text-xl font-semibold text-slate-100">
            Transaction analytics
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Aggregated in PostgreSQL from authorised transaction records.
            {data
              ? data.scope.platformAggregate
                ? ' Platform aggregate only.'
                : data.scope.orgId
                  ? ` Tenant: ${data.scope.orgId}.`
                  : ' Your organisation.'
              : ''}
            {data ? ` Last updated: ${new Date(data.generatedAt).toLocaleTimeString()}.` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {stale && (
            <span
              role="status"
              className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs text-amber-300"
            >
              Stale — refresh required
            </span>
          )}
          <button
            type="button"
            className={control}
            aria-label="Refresh analytics"
            onClick={() => setRefresh((value) => value + 1)}
          >
            Refresh analytics
          </button>
          <button
            type="button"
            className={control}
            aria-label="Reset analytics filters"
            onClick={resetFilters}
          >
            Reset filters
          </button>
          {canExportReports(role) && (
            <button type="button" className={control} onClick={() => void downloadCsv()}>
              Download authorised CSV
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <label>
          Range
          <select
            aria-label="Analytics range preset"
            className={`${control} ml-2`}
            value={range}
            onChange={(event) => applyPreset(event.target.value)}
          >
            <option value="">Custom</option>
            <option value="24h">Last 24 hours</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
          </select>
        </label>
        <label>
          Channel
          <select
            aria-label="Analytics channel"
            className={`${control} ml-2`}
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
          >
            <option value="">All channels</option>
            {DISPLAY_CHANNELS.map((option) => (
              <option key={option} value={CHANNEL_FILTER_VALUE[option]}>
                {option}
              </option>
            ))}
          </select>
        </label>
        {role === 'SUPER_ADMIN' && (
          <label>
            Organisation
            <select
              aria-label="Analytics organisation"
              className={`${control} ml-2`}
              value={orgId}
              disabled={organisationsLoading || Boolean(organisationsError)}
              onChange={(event) => {
                setData(undefined);
                setLoading(true);
                setOrgId(event.target.value);
                setMerchantId('');
                setCurrency('');
              }}
            >
              <option value="">
                {organisationsLoading
                  ? 'Loading organisations...'
                  : 'All organisations'}
              </option>
              {organisations.map((organisation) => (
                <option key={organisation.id} value={organisation.id}>
                  {organisation.name}
                </option>
              ))}
            </select>
            {organisationsError && (
              <span role="alert" className="ml-2 text-xs text-red-300">
                {organisationsError}
              </span>
            )}
          </label>
        )}
        <label>
          Merchant
          <select
            aria-label="Analytics merchant"
            className={`${control} ml-2`}
            value={merchantId}
            disabled={merchantFilterLocked || loading}
            onChange={(event) => setMerchantId(event.target.value)}
          >
            <option value="">All merchants</option>
            {(data?.merchantCounts ?? []).map((row) => (
              <option key={`${row.merchantId}-${row.merchant}`} value={row.merchantId}>
                {row.merchant} ({row.count})
              </option>
            ))}
          </select>
          {merchantFilterLocked && (
            <span className="ml-2 text-xs text-slate-500">Scoped to assigned merchants</span>
          )}
        </label>
        <label>
          Currency
          <select
            aria-label="Analytics currency"
            className={`${control} ml-2`}
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
          >
            <option value="">All currencies</option>
            {(data?.currencyTotals ?? []).map((row) => (
              <option key={row.currency} value={row.currency}>
                {row.currency}
              </option>
            ))}
          </select>
        </label>
        <label>
          Provenance
          <select
            aria-label="Analytics provenance"
            className={`${control} ml-2`}
            value={provenance}
            onChange={(event) => setProvenance(event.target.value)}
          >
            <option value="">All provenance</option>
            <option value="SYNTHETIC">Synthetic</option>
            <option value="NON_SYNTHETIC">Real / non-synthetic</option>
            <option value="UNMARKED">Unmarked</option>
          </select>
        </label>
        <label>
          Risk
          <select
            aria-label="Analytics risk filter"
            className={`${control} ml-2`}
            value={riskLevel}
            onChange={(event) => setRiskLevel(event.target.value)}
          >
            <option value="">All risks</option>
            {RISK_LEVELS.map((level) => (
              <option key={level} value={level}>{level}</option>
            ))}
          </select>
        </label>
        <label>
          Interval
          <select
            aria-label="Analytics interval"
            className={`${control} ml-2`}
            value={intervalPreset}
            onChange={(event) => setIntervalPreset(event.target.value)}
          >
            <option value="auto">Auto</option>
            <option value="hour">Hour</option>
            <option value="day">Day</option>
            <option value="week">Week</option>
          </select>
        </label>
        <label>
          From
          <input
            aria-label="Analytics from"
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
            aria-label="Analytics to"
            className={`${control} ml-2`}
            type="datetime-local"
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setRange('');
            }}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input
            aria-label="Analytics auto refresh"
            type="checkbox"
            checked={autoRefresh}
            onChange={(event) => setAutoRefresh(event.target.checked)}
          />
          Auto refresh
        </label>
      </div>

      {loading && <p role="status" className="text-sm text-slate-400">Loading analytics…</p>}
      {error && (
        <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {data && (
        <>
          {view === 'full' && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <div className={card}>Transactions<strong className="block text-2xl">{number(data.kpis.totalTransactions)}</strong><small>Today {number(data.kpis.transactionsToday)}</small></div>
            <div className={card}>Flagged / unflagged<strong className="block text-2xl">{number(data.kpis.flagged)} / {number(data.kpis.unflagged)}</strong><small>{percentage(data.kpis.flaggedPercentage)} flagged</small></div>
            <div className={card}>Reviewed / unreviewed<strong className="block text-2xl">{number(data.kpis.reviewed)} / {number(data.kpis.unreviewed)}</strong></div>
            <div className={card}>Risk counts<strong className="block text-sm">{RISK_LEVELS.map((level) => `${level} ${number(data.kpis[level.toLowerCase() as 'low' | 'medium' | 'high' | 'critical'])}`).join(' · ')}</strong><small>Unclassified {number(data.kpis.unclassified)}</small></div>
            <div className={card}>Synthetic / real<strong className="block text-2xl">{number(data.kpis.synthetic)} / {number(data.kpis.nonSynthetic)}</strong><small>Unmarked {number(data.kpis.unmarked)}</small></div>
            <div className={card}>Confirmed fraud<strong className="block text-2xl">{number(data.kpis.confirmedFraud)}</strong><small>{percentage(data.kpis.confirmedFraudRate)} · {data.outcomes.source ?? 'no verified labels'}</small></div>
            <div className={card}>Amount at risk<strong className="block text-sm">{currencySummary(data.kpis.amountAtRiskByCurrency)}</strong><small>Flagged decisions, currency-separated</small></div>
          </div>
          )}

          {showRisk && (
          <div className="rounded-lg border border-white/10 bg-[#101b2e] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold text-slate-100">Transaction Risk Distribution Over Time</h3>
              <div className="flex flex-wrap gap-3">
                {RISK_LEVELS.map((level) => (
                  <label key={level} className="flex items-center gap-2 text-sm text-slate-300">
                    <input
                      type="checkbox"
                      aria-label={`Toggle ${level} series`}
                      checked={visible.includes(level)}
                      onChange={() =>
                        setVisible((current) =>
                          current.includes(level)
                            ? current.filter((item) => item !== level)
                            : [...current, level],
                        )
                      }
                    />
                    <span style={{ color: RISK_COLOURS[level] }}>{level}</span>
                  </label>
                ))}
              </div>
            </div>
            {buckets.length === 0 || visible.length === 0 ? (
              <p className="text-sm text-slate-400">
                {buckets.length === 0
                  ? 'No transactions fall in the selected range.'
                  : 'Select at least one risk level.'}
              </p>
            ) : (
              <svg
                viewBox={`0 0 ${geometry.width} ${geometry.height}`}
                role="img"
                aria-label={`Transaction risk distribution with ${buckets.length} ${data.riskSeries.interval} buckets; actual peak ${geometry.peak} transactions; count axis 0 to ${geometry.axisMax}`}
                className="h-60 w-full"
              >
                {geometry.yTicks.map((tick) => (
                  <g key={tick}>
                    <line
                      x1={geometry.pad.left}
                      x2={geometry.width - geometry.pad.right}
                      y1={geometry.y(tick)}
                      y2={geometry.y(tick)}
                      stroke="rgba(148,163,184,0.18)"
                    />
                    <text
                      x={geometry.pad.left - 8}
                      y={geometry.y(tick) + 4}
                      fill="#94a3b8"
                      fontSize="11"
                      textAnchor="end"
                    >
                      {tick}
                    </text>
                  </g>
                ))}
                {geometry.lines.map((line) => (
                  <polyline
                    key={line.level}
                    points={line.points}
                    fill="none"
                    stroke={line.colour}
                    strokeWidth="2"
                    strokeLinejoin="round"
                  />
                ))}
                {geometry.markers.map((marker) => (
                  <circle
                    key={`${marker.bucket}-${marker.level}`}
                    cx={marker.x}
                    cy={marker.y}
                    r={3}
                    fill={RISK_COLOURS[marker.level]}
                    stroke="none"
                  >
                    <title>{marker.title}</title>
                  </circle>
                ))}
                {geometry.xTicks.map((tick) => (
                  <text
                    key={tick.x}
                    x={tick.x}
                    y={geometry.height - 32}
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
                  y={geometry.pad.top + geometry.plotHeight / 2}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="middle"
                  transform={`rotate(-90 14 ${geometry.pad.top + geometry.plotHeight / 2})`}
                >
                  Count
                </text>
                <text
                  x={geometry.pad.left + geometry.plotWidth / 2}
                  y={geometry.height - 8}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="middle"
                >
                  Date / time (UTC) · {data.riskSeries.interval}
                </text>
              </svg>
            )}
            <p className="mt-2 text-xs text-slate-400">
              {data.riskSeries.emptyIntervals} empty intervals shown as zero. Category totals{' '}
              {RISK_LEVELS.map((level) => `${level} ${number(data.riskSeries.totals[level])}`).join(' · ')}
              {' · '}UNCLASSIFIED {number(data.riskSeries.totals.UNCLASSIFIED)}. Hover a point for its exact count.
            </p>
          </div>
          )}

          {showChannels && (
          <div className="rounded-lg border border-white/10 bg-[#101b2e] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">
                  Transaction Count by Channel
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Fixed channel view sharing every active date, channel, merchant,
                  currency, provenance and risk filter.
                </p>
              </div>
              <span className="rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-xs text-blue-300">
                Total {number(displayedChannelTotal)}
              </span>
            </div>

            {displayedChannelTotal === 0 ? (
              <p className="text-sm text-slate-400">
                No channel records match these filters.
              </p>
            ) : (
              <svg
                viewBox={`0 0 ${channelGeometry.width} ${channelGeometry.height}`}
                role="img"
                aria-label={`Transaction counts by channel; total ${displayedChannelTotal}`}
                className="h-56 w-full"
              >
                {channelGeometry.bars.map((bar) => (
                  <g key={bar.channel}>
                    <text x={4} y={bar.y + bar.height / 2 + 4} fill="#94a3b8" fontSize="11">
                      {bar.channel}
                    </text>
                    <rect
                      x={channelGeometry.pad.left}
                      y={bar.y}
                      width={Math.max(1, bar.width)}
                      height={bar.height}
                      rx={3}
                      fill="#60a5fa"
                    >
                      <title>{bar.title}</title>
                    </rect>
                    <text
                      x={channelGeometry.pad.left + Math.max(1, bar.width) + 6}
                      y={bar.y + bar.height / 2 + 4}
                      fill="#e2e8f0"
                      fontSize="11"
                    >
                      {number(bar.count)}
                    </text>
                  </g>
                ))}
                <text x={channelGeometry.pad.left} y={channelGeometry.height - 4} fill="#64748b" fontSize="10">
                  0
                </text>
                <text
                  x={channelGeometry.width - channelGeometry.pad.right}
                  y={channelGeometry.height - 4}
                  fill="#64748b"
                  fontSize="10"
                  textAnchor="end"
                >
                  Count · peak {number(channelGeometry.peak)}
                </text>
              </svg>
            )}

            <div className="mt-3 overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full min-w-[1180px] text-left text-sm">
                <thead>
                  <tr>
                    {[
                      'Channel', 'Total', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL',
                      'Unclassified', 'Flagged', 'Unflagged', 'Confirmed fraud',
                      'Contribution to total', 'Flagged percentage', 'Value by currency',
                    ].map((heading) => (
                      <th key={heading} className="p-2 font-medium text-slate-400">{heading}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {channelRows.map((row) => (
                    <tr key={row.channel} className="border-t border-white/10">
                      <td className="p-2 font-medium text-slate-200">{row.channel}</td>
                      <td className="p-2 tabular-nums">{number(row.total)}</td>
                      {RISK_LEVELS.map((level) => (
                        <td key={level} className="p-2 tabular-nums" style={{ color: RISK_COLOURS[level] }}>
                          {number(row[level])}
                        </td>
                      ))}
                      <td className="p-2 tabular-nums">{number(row.UNCLASSIFIED)}</td>
                      <td className="p-2 tabular-nums">{number(row.flagged)}</td>
                      <td className="p-2 tabular-nums">{number(row.unflagged)}</td>
                      <td className="p-2 tabular-nums">{confirmed(row.confirmedFraud)}</td>
                      <td className="p-2 tabular-nums">{percentage(row.percentageOfTotal)}</td>
                      <td className="p-2 tabular-nums">{percentage(row.flaggedPercentage)}</td>
                      <td className="p-2">{currencySummary(row.valueByCurrency)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-white/20 bg-white/5">
                  <tr>
                    <td className="p-2 font-semibold">All channels</td>
                    <td className="p-2 font-semibold tabular-nums">{number(displayedChannelTotal)}</td>
                    {RISK_LEVELS.map((level) => (
                      <td key={level} className="p-2 font-semibold tabular-nums">
                        {number(channelRows.reduce((sum, row) => sum + row[level], 0))}
                      </td>
                    ))}
                    <td className="p-2 font-semibold tabular-nums">
                      {number(channelRows.reduce((sum, row) => sum + row.UNCLASSIFIED, 0))}
                    </td>
                    <td className="p-2 font-semibold tabular-nums">{number(data.kpis.flagged)}</td>
                    <td className="p-2 font-semibold tabular-nums">{number(data.kpis.unflagged)}</td>
                    <td className="p-2 font-semibold tabular-nums">{confirmed(displayedConfirmedFraud)}</td>
                    <td className="p-2 font-semibold tabular-nums">
                      {displayedChannelTotal ? '100.00%' : '0.00%'}
                    </td>
                    <td className="p-2 font-semibold tabular-nums">{percentage(data.kpis.flaggedPercentage)}</td>
                    <td className="p-2 font-semibold">{currencySummary(displayedChannelCurrencies)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <p className="mt-3 text-xs text-slate-400">
              Reconciliation: authoritative total {number(data.kpis.totalTransactions)} ·
              displayed channel total {number(displayedChannelTotal)} ·
              difference {number(displayedChannelTotal - data.kpis.totalTransactions)}.
              Confirmed fraud is shown only where verified synthetic ground-truth
              labels exist; otherwise it reads &ldquo;Not recorded&rdquo;.
            </p>
          </div>
          )}

          {view === 'full' && (
          <>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e] p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-200">Counts by merchant</h3>
              <table className="w-full text-left text-sm">
                <thead><tr><th className="p-2 text-slate-400">Merchant</th><th className="p-2 text-slate-400">Transactions</th></tr></thead>
                <tbody>
                  {data.merchantCounts.map((row) => (
                    <tr key={`${row.merchantId}-${row.merchant}`} className="border-t border-white/10"><td className="p-2">{row.merchant}</td><td className="p-2">{row.count}</td></tr>
                  ))}
                  {data.merchantCounts.length === 0 && <tr><td className="p-2 text-slate-400" colSpan={2}>No merchants in range.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e] p-4">
              <h3 className="mb-2 text-sm font-semibold text-slate-200">Counts by currency</h3>
              <table className="w-full text-left text-sm">
                <thead><tr><th className="p-2 text-slate-400">Currency</th><th className="p-2 text-slate-400">Transactions</th><th className="p-2 text-slate-400">Value</th></tr></thead>
                <tbody>
                  {data.currencyTotals.map((row) => (
                    <tr key={row.currency} className="border-t border-white/10"><td className="p-2">{row.currency}</td><td className="p-2">{row.count}</td><td className="p-2">{Number(row.totalValue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
                  ))}
                  {data.currencyTotals.length === 0 && <tr><td className="p-2 text-slate-400" colSpan={3}>No currencies in range.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <p className="text-xs text-slate-400">
            {data.definitions.flagged} {data.outcomes.source ? 'Outcomes come only from recorded synthetic ground truth.' : data.definitions.confirmedFraud}{' '}
            {data.reconciliation.consistent
              ? 'Channel, risk, decision and review totals reconcile.'
              : 'Totals did not reconcile; investigate before using these figures.'}
          </p>
          </>
          )}
        </>
      )}
    </section>
  );
}
