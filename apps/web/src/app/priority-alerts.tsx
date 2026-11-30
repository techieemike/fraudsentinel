"use client";

import { useEffect, useState } from "react";

interface PriorityAlert {
  id: string;
  aggregateId: string;
  createdAt: string;
}

export default function PriorityAlerts() {
  const [alerts, setAlerts] = useState<PriorityAlert[]>();
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function refresh() {
      try {
        const response = await fetch("/api/transactions/priority-alerts", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Unable to load alerts");
        setAlerts(await response.json());
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  return (
    <section aria-label="Priority fraud alerts" className="mb-6 rounded-2xl border border-white/10 bg-slate-950 p-5">
      <h2 className="font-semibold text-slate-200">Priority fraud alerts</h2>
      {error && <p role="status" className="mt-2 text-sm text-amber-300">Alerts could not refresh.</p>}
      {!error && !alerts && <p className="mt-2 text-sm text-slate-400">Loading alerts…</p>}
      {!error && alerts?.length === 0 && <p className="mt-2 text-sm text-slate-400">No high-risk alerts.</p>}
      {!!alerts?.length && (
        <ul className="mt-2 divide-y divide-white/10">
          {alerts.map((alert) => (
            <li key={alert.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm text-slate-300">
              <span>High-risk transaction {alert.aggregateId}</span>
              <time dateTime={alert.createdAt}>{new Date(alert.createdAt).toLocaleString()}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
