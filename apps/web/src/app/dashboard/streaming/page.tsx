"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import LiveTransactions from '../../live-transactions';
import TransactionAnalytics from '../../transaction-analytics';
import ModelHealth from '../../model-health';

interface Operations {
  consumer:{state:string;members:number}|null;
  deadLetterMessages:string|null;
  scorer:{status:string;version:string;weights:number[]|null;fallbackWeights:number[]|null}|null;
  recent: {
    published: number;
    completed: number;
    windowSeconds: number;
    errors: number;
    retries: number;
    meanProcessingMs: number | null;
    meanInferenceHttpMs: number | null;
  };
  risk: {
    riskLevel: string | null;
    _count: { _all: number };
  }[];
  delivery: {
    status: string;
    _count: { _all: number };
  }[];
  pendingInvestigations: number;
  pendingEscalations: number;
  lag: {
    partition: number;
    messages: string;
  }[] | null;
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail?: string;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-[#0c1424] p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-bold tracking-tight text-slate-100">
        {value}
      </p>
      {detail && (
        <p className="mt-1 text-xs text-slate-400">{detail}</p>
      )}
    </div>
  );
}

export default function StreamingPage() {
  const [data, setData] = useState<Operations>();
  const [failed, setFailed] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function refresh() {
      try {
        const response = await fetch(
          "/api/transactions/stream-operations",
          {
            signal: controller.signal,
            cache: "no-store",
          },
        );

        if (!response.ok) {
          throw new Error("Metrics request failed");
        }

        const result: Operations = await response.json();

        setData(result);
        setFailed(false);
        setUpdatedAt(new Date().toLocaleTimeString());
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          timer = setTimeout(refresh, 15000);
        }
      }
    }

    void refresh();

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);

  const latency = (value: number | null) =>
    value === null ? "No samples" : `${value.toFixed(1)} ms`;

  const rate = (count: number, seconds: number) =>
    seconds > 0 ? (count / seconds).toFixed(2) : "0.00";

  const riskCount = (level: string) =>
    data?.risk
      .filter((row) => row.riskLevel === level)
      .reduce((total, row) => total + row._count._all, 0) ?? 0;

  const low = riskCount("LOW");
  const medium = riskCount("MEDIUM");
  const high = riskCount("HIGH");
  const critical = riskCount("CRITICAL");

  const total = data?.risk.reduce(
    (sum, row) => sum + row._count._all,
    0,
  ) ?? 0;

  const riskGroups = [
    { label: "Low risk", count: low, color: "bg-emerald-500", text: "text-emerald-400" },
    { label: "Medium risk", count: medium, color: "bg-amber-500", text: "text-amber-400" },
    { label: "High risk", count: high, color: "bg-red-500", text: "text-red-400" },
    ...(critical > 0
      ? [{ label: "Critical risk", count: critical, color: "bg-purple-600", text: "text-purple-400" }]
      : []),
  ];

  return (
    <main className="min-h-screen bg-[#080d18] px-4 py-8 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-7">

        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link
              href="/dashboard"
              className="text-sm font-medium text-blue-300 hover:underline"
            >
              Back to Platform Dashboard
            </Link>

            <h1 className="mt-3 text-3xl font-bold tracking-tight text-white">
              Streaming Operations
            </h1>

            <p className="mt-2 text-sm text-slate-300">
              Monitor Kafka ingestion, ML scoring, fraud risks,
              and investigation workflows.
            </p>
          </div>

          <div className="rounded-full border border-white/10 bg-[#0c1424] px-4 py-2 text-xs font-medium text-slate-300 shadow-sm">
            {failed
              ? "Metrics refresh failed"
              : updatedAt
                ? `Last updated: ${updatedAt}`
                : "Connecting..."}
          </div>
        </header>

        <LiveTransactions platform/>
        <TransactionAnalytics/>
        <ModelHealth/>
        {failed && (
          <div
            role="status"
            className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300"
          >
            Unable to refresh metrics. The last successful
            snapshot is shown if available.
          </div>
        )}

        {!data && !failed && (
          <div className="rounded-xl border border-white/10 bg-[#0c1424] p-8 text-center text-slate-300">
            Loading streaming metrics...
          </div>
        )}

        {data && (
          <>
            <section aria-labelledby="activity-heading">
              <div className="mb-4 grid gap-3 sm:grid-cols-3">
                <MetricCard label="Consumer group" value={data.consumer?.state??'Unavailable'} detail={data.consumer?`${data.consumer.members} connected members`:'Broker observation unavailable'}/>
                <MetricCard label="Retained dead-letter messages" value={data.deadLetterMessages??'Unavailable'} detail="Measured topic offsets; retention affects this count"/>
                <MetricCard label="Scorer health" value={data.scorer?.status??'Unavailable'} detail={data.scorer?`${data.scorer.version}; weights ${data.scorer.weights?.map(value=>(value*100).toFixed(0)+'%').join(' / ')??'unavailable'}`:'No inferred health or fabricated status'}/>
              </div>
              <div className="mb-4">
                <h2
                  id="activity-heading"
                  className="text-lg font-semibold text-slate-100"
                >
                  Streaming Performance
                </h2>
                <p className="text-sm text-slate-400">
                  Measured persisted activity across workers, trailing60seconds
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <MetricCard
                  label="Kafka Ingestion"
                  value={rate(data.recent.published, data.recent.windowSeconds)}
                  detail="Events per second"
                />
                <MetricCard
                  label="Completed Scoring"
                  value={rate(data.recent.completed, data.recent.windowSeconds)}
                  detail="Transactions per second"
                />
                <MetricCard
                  label="Mean Processing Latency"
                  value={latency(data.recent.meanProcessingMs)}
                />
                <MetricCard
                  label="ML Scoring Round Trip"
                  value={latency(data.recent.meanInferenceHttpMs)}
                />
                <MetricCard
                  label="Processing Errors"
                  value={data.recent.errors}
                />
                <MetricCard
                  label="Retries"
                  value={data.recent.retries}
                />
              </div>
            </section>

            <section
              aria-labelledby="risk-heading"
              className="rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm"
            >
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2
                    id="risk-heading"
                    className="text-lg font-semibold text-slate-100"
                  >
                    Transaction Risk Distribution
                  </h2>
                  <p className="text-sm text-slate-400">
                    Persisted risk classifications
                  </p>
                </div>

                <span className="rounded-lg bg-[#101b2e] px-3 py-2 text-sm font-semibold text-slate-200">
                  {total.toLocaleString()} transactions
                </span>
              </div>

              {total > 0 ? (
                <div
                  className="flex h-4 overflow-hidden rounded-full bg-[#101b2e]"
                  role="img"
                  aria-label={riskGroups.map((group) =>
                    `${group.label}: ${group.count}`
                  ).join(", ")}
                >
                  {riskGroups.map((group) => (
                    <div
                      key={group.label}
                      className={group.color}
                      style={{ width: `${(group.count / total) * 100}%` }}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400">
                  No scored transactions available.
                </p>
              )}

              <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {riskGroups.map((group) => (
                  <div
                    key={group.label}
                    className="rounded-lg border border-white/10 bg-[#101b2e] p-4"
                  >
                    <p className={`text-sm font-medium ${group.text}`}>
                      {group.label}
                    </p>
                    <p className="mt-2 text-2xl font-bold text-slate-100">
                      {group.count.toLocaleString()}
                    </p>
                    <p className="text-xs text-slate-400">
                      {total > 0
                        ? `${((group.count / total) * 100).toFixed(1)}% of total`
                        : "0% of total"}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            <section className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm">
                <h2 className="text-lg font-semibold text-slate-100">
                  Investigation Workflow
                </h2>

                <div className="mt-5 grid grid-cols-2 gap-4">
                  <MetricCard
                    label="Active Reviews"
                    value={data.pendingInvestigations}
                  />
                  <MetricCard
                    label="Pending Escalations"
                    value={data.pendingEscalations}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm">
                <h2 className="text-lg font-semibold text-slate-100">
                  Kafka Consumer Lag
                </h2>

                <div className="mt-5">
                  {data.lag === null ? (
                    <p className="text-sm text-amber-400">
                      Broker lag metrics are currently unavailable.
                    </p>
                  ) : data.lag.length === 0 ? (
                    <p className="text-sm text-slate-400">
                      No partition lag data available.
                    </p>
                  ) : (
                    <ul className="space-y-3">
                      {data.lag.map((row) => (
                        <li
                          key={row.partition}
                          className="flex justify-between rounded-lg bg-[#101b2e] p-3 text-sm"
                        >
                          <span>Partition {row.partition}</span>
                          <strong>{row.messages} messages</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-white/10 bg-[#0c1424] p-6 shadow-sm">
              <h2 className="text-lg font-semibold text-slate-100">
                External / Sandbox Alert Outbox
              </h2>

              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {data.delivery.length === 0 ? (
                  <p className="text-sm text-slate-400">
                    No alert delivery records available.
                  </p>
                ) : (
                  data.delivery.map((row) => (
                    <MetricCard
                      key={row.status}
                      label={row.status.replaceAll("_", " ")}
                      value={row._count._all}
                      detail="Alert outbox records"
                    />
                  ))
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

