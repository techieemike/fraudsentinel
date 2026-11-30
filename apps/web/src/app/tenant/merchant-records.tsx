'use client';
import { useEffect, useState } from 'react';
export default function MerchantRecords({ refreshKey = 0 }: { refreshKey?: number }) {
  const [rows, setRows] = useState<Array<{ id: string; name: string; email: string | null; riskProfile: string }>>([]);
  const [error, setError] = useState(''); const [ready, setReady] = useState(false); const [page, setPage] = useState(1);
  useEffect(() => { const abort = new AbortController(); setReady(false); setError(''); void fetch('/api/merchants', { cache: 'no-store', signal: abort.signal }).then(async response => {
    if (!response.ok) throw new Error('Unable to load authorised merchants.');
    const result = await response.json(); if (!abort.signal.aborted) setRows(Array.isArray(result) ? result : result.merchants ?? result.data ?? []);
  }).catch(error => { if (!abort.signal.aborted) setError(error.message); }).finally(() => { if (!abort.signal.aborted) setReady(true); }); return () => abort.abort(); }, [refreshKey]);
  return <section id="merchants" tabIndex={-1} className="my-8 rounded-2xl border border-white/10 bg-[#101b2e] p-6">
    <button type="button" onClick={() => { setPage(1); document.getElementById('merchant-table')?.scrollIntoView({ behavior: 'smooth' }); }} className="text-left text-lg font-semibold">Total merchants: {ready && !error ? rows.length : '—'}</button>
    {error && <p role="alert">{error}</p>}
    <div id="merchant-table" className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-3">Merchant</th><th className="p-3">Email</th><th className="p-3">Risk profile</th></tr></thead><tbody>{rows.slice((page - 1) * 10, page * 10).map(row => <tr key={row.id}><td className="p-3">{row.name}</td><td className="p-3">{row.email ?? 'Not recorded'}</td><td className="p-3">{row.riskProfile}</td></tr>)}</tbody></table></div>
    {ready && !error && !rows.length && <p className="p-4">No merchants in your organisation.</p>}
    <div className="mt-4 flex justify-between"><button disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button onClick={() => setPage(1)}>Reset / page {page}</button><button disabled={page * 10 >= rows.length} onClick={() => setPage(value => value + 1)}>Next</button></div>
  </section>;
}
