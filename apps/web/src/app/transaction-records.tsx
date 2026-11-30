'use client';
import {
  handleHorizontalTableKeyDown,
  focusHorizontalTable,
} from "./horizontal-table-navigation";
import { useEffect, useState } from 'react';
import { Activity, CreditCard, ShieldCheck, TriangleAlert } from 'lucide-react';
import RiskExplanation from './risk-explanation';
import TransactionAcquisition from './tenant/transaction-acquisition';

const risks = ['ALL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
type Risk = typeof risks[number];
interface Row { id: string; transactionRef: string; merchant?: { name: string }; merchantId: string; amount: string | number; currency: string; riskLevel: string | null; decision: string | null; transactionTimestamp: string; provenance?:string; reviewStatus: string; acquiredById: string | null; acquiredAt: string | null; acquiredBy?: { id: string; name: string } | null }
type InvestigationView =
  | 'MY_INVESTIGATIONS'
  | 'ACQUIRED'
  | 'UNASSIGNED'
  | 'ALL_ACTIVE'
  | 'CLOSED_INVESTIGATIONS';

interface InvestigationCounts {
  myInvestigations: number;
  acquired: number;
  unassigned: number;
  allActive: number;
  closedInvestigations: number;
}

const investigationViews: Array<{
  value: InvestigationView;
  label: string;
  counter: keyof InvestigationCounts;
}> = [
  {
    value: 'MY_INVESTIGATIONS',
    label: 'My Investigations',
    counter: 'myInvestigations',
  },
  {
    value: 'ACQUIRED',
    label: 'Acquired',
    counter: 'acquired',
  },
  {
    value: 'UNASSIGNED',
    label: 'Unassigned',
    counter: 'unassigned',
  },
  {
    value: 'ALL_ACTIVE',
    label: 'All Active',
    counter: 'allActive',
  },
  {
    value: 'CLOSED_INVESTIGATIONS',
    label: 'Closed Investigations',
    counter: 'closedInvestigations',
  },
];

interface Stats { investigationWorkspace?: InvestigationCounts; totalTransactions: number; risk: { low: number; medium: number; high: number; critical: number } }

export default function TransactionRecords({
  title = 'Transactions',
  refreshKey = 0,
  investigationMode = false,
  administratorId,
  onReviewChanged,
}: {
  title?: string;
  refreshKey?: number;
  investigationMode?: boolean;
  administratorId?: string;
  onReviewChanged?: () => void;
}) {
  const [investigationView, setInvestigationView] =
    useState<InvestigationView>('MY_INVESTIGATIONS');

  const workspaceEnabled =
    investigationMode && Boolean(administratorId);

  const recordsSectionId = investigationMode
    ? 'investigation-records'
    : 'transaction-records';

  const recordsTitle = workspaceEnabled
    ? investigationViews.find(view => view.value === investigationView)?.label ?? title
    : title;

  const [risk, setRisk] = useState<Risk>('ALL');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ownershipRefresh, setOwnershipRefresh] = useState(0);

  useEffect(() => {
    if (!administratorId) return;

    function refreshOwnership() {
      if (document.visibilityState === 'visible') {
        setOwnershipRefresh(value => value + 1);
      }
    }

    const timer = window.setInterval(refreshOwnership, 15000);
    window.addEventListener('focus', refreshOwnership);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshOwnership);
    };
  }, [administratorId]);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError('');
    if (!administratorId) setRows([]);
    const query = new URLSearchParams({ page: String(page), pageSize: '25' });
    if (risk !== 'ALL') query.set('riskLevel', risk);
    if (investigationMode && !administratorId) {
      setRows([]);
      setStats(null);
      setTotal(0);
      setLoading(false);
      return () => abort.abort();
    }

    if (workspaceEnabled) {
      query.set('investigationView', investigationView);
    }

    void Promise.all(['/api/transactions?' + query, '/api/transactions/stats'].map(async url => {
      const response = await fetch(url, { cache: 'no-store', signal: abort.signal });
      if (response.status === 401) { window.location.replace('/api/auth/session-expired'); throw new Error('Session expired.'); }
      if (!response.ok) throw new Error('Unable to load authorised transaction records.');
      return response.json();
    })).then(([result, summary]) => {
      if (abort.signal.aborted) return;
      const last = Math.max(1, Math.ceil(result.pagination.total / 25));
      if (page > last) { setPage(last); return; }
      setRows(result.data); setTotal(result.pagination.total); setStats(summary);
    }).catch(error => { if (!abort.signal.aborted) setError(error.message); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [risk, page, refreshKey, ownershipRefresh, administratorId, investigationMode, workspaceEnabled, investigationView]);
  function select(value: Risk) {
    if (value !== risk || page !== 1) {
      setRows([]);
    }
    setRisk(value); setPage(1);
    requestAnimationFrame(() => { const section = document.getElementById(recordsSectionId); section?.scrollIntoView({ behavior: 'smooth', block: 'start' }); section?.focus({ preventScroll: true }); });
  }
  function selectInvestigation(value: InvestigationView) {
    if (value !== investigationView || page !== 1) {
      setRows([]);
      setTotal(0);
    }

    setInvestigationView(value);
    setPage(1);
  }

  if (investigationMode && !administratorId) {
    return null;
  }

  return <div className="my-8 space-y-5">
    {workspaceEnabled && (
      <>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {investigationViews.map(view => {
            const count = stats?.investigationWorkspace?.[view.counter];

            return (
              <button
                key={view.value}
                type="button"
                aria-pressed={investigationView === view.value}
                onClick={() => selectInvestigation(view.value)}
                className={
                  'rounded-2xl border bg-slate-900 p-5 text-left focus-visible:outline-2 focus-visible:outline-blue-400 ' +
                  (investigationView === view.value
                    ? 'border-blue-400'
                    : 'border-white/10')
                }
              >
                <span className="text-sm text-slate-300">
                  {view.label}
                </span>
                <span className="mt-3 block text-3xl font-semibold">
                  {error || count === undefined
                    ? '-'
                    : count.toLocaleString()}
                </span>
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Investigation risk filters"
          className="flex flex-wrap gap-2"
        >
          {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as Risk[]).map(value => (
            <button
              key={value}
              type="button"
              aria-pressed={risk === value}
              onClick={() => select(value)}
              className={
                'rounded-lg border px-4 py-2 text-sm focus-visible:outline-2 focus-visible:outline-blue-400 ' +
                (risk === value
                  ? 'border-blue-400 bg-blue-500/10 text-blue-300'
                  : 'border-white/10 text-slate-300')
              }
            >
              {value === 'ALL' ? 'All risks' : value}
            </button>
          ))}
        </div>

        <p className="text-xs text-slate-400">
          Tenant-wide investigation totals.
          Records are ordered by risk priority.
          Pending escalations are resolved in Escalations.
        </p>
      </>
    )}

    {!workspaceEnabled && (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {risks.map((value, index) => {
        const Icon = [CreditCard, ShieldCheck, Activity, TriangleAlert, TriangleAlert][index];
        const count = value === 'ALL' ? stats?.totalTransactions : stats?.risk[value.toLowerCase() as keyof Stats['risk']];
        return <button key={value} type="button" aria-pressed={risk === value} onClick={() => select(value)} className={'rounded-2xl border bg-slate-900 p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400 ' + (risk === value ? 'border-blue-400' : 'border-white/10')}>
          <span className="flex justify-between text-sm text-slate-300">{value === 'ALL' ? 'Total transactions' : value.charAt(0) + value.slice(1).toLowerCase() + ' risk'}<Icon className="h-5 w-5 text-blue-300" aria-hidden="true" /></span>
          <span className="mt-4 block text-3xl font-semibold">{count === undefined ? '—' : count.toLocaleString()}</span>
        </button>;
      })}
    </div>
    )}
    <section id={recordsSectionId} tabIndex={-1} aria-label={recordsTitle} className="overflow-hidden rounded-2xl border border-white/10 bg-slate-900">
      <header className="flex flex-wrap justify-between gap-3 border-b border-white/10 p-5">
        <h3 className="text-lg font-semibold">{recordsTitle} — {risk === 'ALL' ? 'All risk levels' : risk}</h3>
        <div className="flex flex-wrap items-center gap-3">
          {administratorId && (
            <button
              type="button"
              onClick={() => select('CRITICAL')}
              aria-pressed={risk === 'CRITICAL'}
              className="rounded-lg border border-red-500/40 bg-red-600/10 px-3 py-2 text-sm font-semibold text-red-300 transition hover:bg-red-600/20"
            >
              Critical acquisition queue
            </button>
          )}
          <button type="button" onClick={() => select('ALL')} className="text-sm text-blue-300">Reset filters</button>
        </div>
      </header>
      <p role="status" className="px-5 pt-3 text-sm text-slate-400">{loading ? 'Loading records…' : error ? 'Record count unavailable' : `${total} matching records`}</p>
      {error && <p role="alert" className="p-5 text-red-300">{error}</p>}
      <div
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400"
        tabIndex={0}
        role="region"
        aria-label={`${recordsTitle} table`}
        aria-description="Use the left and right arrow keys to scroll horizontally."
        onKeyDown={handleHorizontalTableKeyDown}
        onMouseDown={focusHorizontalTable}
      ><table className="w-full min-w-[700px] text-left text-sm">
        <thead><tr>{['Transaction', 'Merchant', 'Amount', 'Risk', 'Decision', 'Date', ...(administratorId ? ['Review / Ownership'] : [])].map(label => <th key={label} className="px-5 py-4">{label}</th>)}</tr></thead>
        <tbody>{(administratorId && !workspaceEnabled
          ? [...rows].sort((a, b) => {
              const priority = (row: Row) =>
                row.riskLevel === 'CRITICAL' &&
                row.acquiredById === null &&
                ['OPEN', 'IN_PROGRESS', 'INVESTIGATED', 'ESCALATED'].includes(row.reviewStatus)
                  ? 0 : 1;
              return priority(a) - priority(b);
            })
          : rows).map(row => <tr key={row.id} className="border-t border-white/5">
          <td className="px-5 py-4">{row.transactionRef}<span className="block text-xs text-slate-400">{row.provenance??'UNMARKED'}</span><RiskExplanation id={row.id}/></td><td className="px-5 py-4">{row.merchant?.name ?? row.merchantId}</td>
          <td className="px-5 py-4">{Number(row.amount).toLocaleString()} {row.currency}</td><td className="px-5 py-4">{row.riskLevel ?? 'Unclassified'}</td><td className="px-5 py-4">{row.decision ?? 'Pending'}</td><td className="px-5 py-4">{new Date(row.transactionTimestamp).toLocaleString()}</td>
          {administratorId && (
            <td className="px-5 py-4">
              <TransactionAcquisition
                key={row.id}
                transaction={row}
                administratorId={administratorId}
                onChanged={() => { if (workspaceEnabled) setOwnershipRefresh(value => value + 1); onReviewChanged?.(); }}
              />
            </td>
          )}
        </tr>)}</tbody>
      </table></div>
      {!loading && !error && rows.length === 0 && <p className="p-8 text-center text-slate-400">No authorised transactions match this filter.</p>}
      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 p-5 text-sm">
        <button disabled={loading || !!error || page <= 1} onClick={() => { setRows([]); setPage(value => value - 1); }} className="disabled:opacity-40">Previous</button>
        <span>Page {page} of {Math.max(1, Math.ceil(total / 25))} · {administratorId ? 'Administrator review records' : 'Read-only records'}</span>
        <button disabled={loading || !!error || page * 25 >= total} onClick={() => { setRows([]); setPage(value => value + 1); }} className="disabled:opacity-40">Next</button>
      </footer>
    </section>
  </div>;
}
