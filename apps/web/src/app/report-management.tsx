'use client';

import { useEffect, useState, type FormEvent } from 'react';
import {
  ReportSummary,
  canExportReports,
  currencyList,
  percentage,
} from './report-contract';

const control =
  'rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm text-slate-100';
const card = 'rounded-lg border border-white/10 bg-[#101b2e] p-4';

function toIso(local: string): string | null {
  if (!local) return null;
  const date = new Date(local);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export default function ReportManagement({ role }: { role: string }) {
  const exportable = canExportReports(role);
  const platform = role === 'SUPER_ADMIN';

  const [organisations, setOrganisations] = useState<{ id: string; name: string }[]>([]);
  const [orgId, setOrgId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [currency, setCurrency] = useState('');
  const [riskLevel, setRiskLevel] = useState('');
  const [channel, setChannel] = useState('');
  const [merchantId, setMerchantId] = useState('');
  const [limit, setLimit] = useState('1000');
  const [data, setData] = useState<ReportSummary>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    if (!platform) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/tenants', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) return;
        const result: unknown = await response.json();
        if (result && typeof result === 'object' && Array.isArray((result as { tenants?: unknown }).tenants)) {
          setOrganisations(
            ((result as { tenants: unknown[] }).tenants as { id: string; name: string }[])
              .map((tenant) => ({ id: tenant.id, name: tenant.name })),
          );
        }
      } catch {
        // The summary still loads; the optional tenant filter stays empty.
      }
    })();
    return () => controller.abort();
  }, [platform]);

  function query(includeLimit = false): URLSearchParams {
    const params = new URLSearchParams();
    const fromIso = toIso(from);
    const toIsoValue = toIso(to);
    if (fromIso) params.set('from', fromIso);
    if (toIsoValue) params.set('to', toIsoValue);
    if (currency) params.set('currency', currency.toUpperCase());
    if (riskLevel) params.set('riskLevel', riskLevel);
    if (channel) params.set('channel', channel);
    if (merchantId) params.set('merchantId', merchantId);
    if (orgId) params.set('orgId', orgId);
    if (includeLimit) params.set('limit', limit);
    return params;
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setLoading(true);
      try {
        const response = await fetch(`/api/reports/summary?${query()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.status === 401) {
          window.location.replace('/api/auth/session-expired');
          return;
        }
        if (!response.ok) throw new Error('Report summary unavailable.');
        setData(await response.json());
        setError('');
      } catch (reason) {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : 'Refresh failed.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, from, to, currency, riskLevel, channel, merchantId, refresh]);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!exportable) return;
    setExporting(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/reports/export?${query(true)}`, { cache: 'no-store' });
      if (response.status === 401) {
        window.location.replace('/api/auth/session-expired');
        return;
      }
      if (!response.ok) {
        const result: unknown = await response.json().catch(() => null);
        const message = result && typeof result === 'object' && 'message' in result
          ? String((result as { message: unknown }).message)
          : 'Report export failed.';
        throw new Error(message);
      }
      const disposition = response.headers.get('content-disposition') ?? '';
      const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? 'fraudsentinel-report.csv';
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice('CSV download prepared.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Report export failed.');
    } finally {
      setExporting(false);
    }
  }

  const currencies = currencyList(data);
  const windowLabel = data
    ? `${new Date(data.window.from).toLocaleString()} – ${new Date(data.window.to).toLocaleString()}`
    : '';

  return (
    <section aria-labelledby="reports-heading" className="space-y-5 rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="reports-heading" className="text-xl font-semibold text-slate-100">Reports</h2>
          <p className="mt-1 text-sm text-slate-400">
            Database-scoped summaries and bounded CSV exports. Currency totals are never added together.
            {data ? data.scope.platformAggregate ? ' Platform aggregate.' : ` Tenant: ${data.scope.orgId}.` : ''}
          </p>
        </div>
        <button type="button" className={control} onClick={() => setRefresh((value) => value + 1)}>Refresh report</button>
      </div>

      <form onSubmit={(event) => void download(event)} className="space-y-3" aria-label="Report filters and export">
        <div className="flex flex-wrap gap-3">
          {platform && (
            <label>Organisation<select aria-label="Report organisation" className={`${control} ml-2`} value={orgId} onChange={(event) => setOrgId(event.target.value)}><option value="">All organisations</option>{organisations.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}</select></label>
          )}
          <label>From<input aria-label="Report from" className={`${control} ml-2`} type="datetime-local" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label>To<input aria-label="Report to" className={`${control} ml-2`} type="datetime-local" value={to} onChange={(event) => setTo(event.target.value)} /></label>
          <label>Currency<input aria-label="Report currency" className={`${control} ml-2`} value={currency} onChange={(event) => setCurrency(event.target.value)} maxLength={3} placeholder="NGN" /></label>
          <label>Risk<select aria-label="Report risk" className={`${control} ml-2`} value={riskLevel} onChange={(event) => setRiskLevel(event.target.value)}><option value="">All risks</option><option>LOW</option><option>MEDIUM</option><option>HIGH</option><option>CRITICAL</option></select></label>
          <label>Channel<input aria-label="Report channel" className={`${control} ml-2`} value={channel} onChange={(event) => setChannel(event.target.value)} maxLength={64} placeholder="Mobile Money" /></label>
          <label>Merchant ID<input aria-label="Report merchant" className={`${control} ml-2`} value={merchantId} onChange={(event) => setMerchantId(event.target.value)} maxLength={128} /></label>
          {exportable && <label>Max rows<select aria-label="Report limit" className={`${control} ml-2`} value={limit} onChange={(event) => setLimit(event.target.value)}><option value="1000">1,000</option><option value="5000">5,000</option><option value="10000">10,000</option></select></label>}
        </div>
        {exportable && <button type="submit" className={control} disabled={exporting}>{exporting ? 'Preparing CSV…' : 'Download CSV'}</button>}
        {!exportable && <p className="text-sm text-slate-400">CSV export requires an administrator role.</p>}
      </form>

      {loading && <p role="status" className="text-sm text-slate-400">Loading report…</p>}
      {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-300">{notice}</p>}

      {data && (
        <>
          <p className="text-xs text-slate-500">Window: {windowLabel}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className={card}>Transactions<strong className="block text-2xl">{data.totals.transactions.toLocaleString()}</strong></div>
            <div className={card}>Flagged<strong className="block text-2xl">{data.totals.flagged.toLocaleString()}</strong><small>{percentage(data.totals.flagged, data.totals.transactions)} of matching records</small></div>
            <div className={card}>Unflagged<strong className="block text-2xl">{data.totals.unflagged.toLocaleString()}</strong></div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/10 text-slate-400"><tr><th className="p-3">Currency</th><th className="p-3">Transactions</th><th className="p-3">Flagged</th><th className="p-3">Amount</th></tr></thead>
              <tbody>
                {currencies.map(([code, row]) => <tr key={code} className="border-b border-white/5 last:border-0"><td className="p-3 text-slate-100">{code}</td><td className="p-3">{row.transactions.toLocaleString()}</td><td className="p-3">{row.flagged.toLocaleString()}</td><td className="p-3">{Number(row.amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>)}
                {currencies.length === 0 && <tr><td className="p-4 text-slate-400" colSpan={4}>No transactions fall in the selected range.</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e]">
              <h3 className="p-3 text-lg font-semibold text-slate-100">Channel breakdown</h3>
              <table className="w-full text-left text-sm"><thead className="border-b border-white/10 text-slate-400"><tr><th className="p-3">Channel</th><th className="p-3">Count</th><th className="p-3">Flagged</th></tr></thead><tbody>{data.channels.map((row) => <tr key={row.channel} className="border-b border-white/5 last:border-0"><td className="p-3 text-slate-100">{row.channel}</td><td className="p-3">{row.count.toLocaleString()}</td><td className="p-3">{row.flagged.toLocaleString()}</td></tr>)}</tbody></table>
            </div>
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#101b2e]">
              <h3 className="p-3 text-lg font-semibold text-slate-100">Risk and decision groups</h3>
              <table className="w-full text-left text-sm"><thead className="border-b border-white/10 text-slate-400"><tr><th className="p-3">Currency</th><th className="p-3">Risk</th><th className="p-3">Decision</th><th className="p-3">Count</th></tr></thead><tbody>{data.groups.slice(0, 20).map((row, index) => <tr key={`${row.currency}-${row.risk}-${row.decision}-${index}`} className="border-b border-white/5 last:border-0"><td className="p-3 text-slate-100">{row.currency}</td><td className="p-3">{row.risk}</td><td className="p-3">{row.decision}</td><td className="p-3">{row.count.toLocaleString()}</td></tr>)}</tbody></table>
            </div>
          </div>
          <p className="text-xs text-slate-500">{data.definitions.flagged} {data.definitions.amounts}</p>
        </>
      )}
    </section>
  );
}
