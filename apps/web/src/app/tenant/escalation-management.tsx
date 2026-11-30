"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  FileText,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";

interface Escalation {
  id: string;
  orgId: string;
  transactionId: string;
  status: string;
  reason: string | null;
  originalRiskLevel: string | null;
  riskScore: number | null;
  escalatedAt: string;
  createdAt: string;
  resolvedAt?: string | null;
  resolution?: string | null;
  transaction: {
    id: string;
    transactionRef: string;
    amount: number;
    currency: string;
    riskLevel: string | null;
    riskScore: number | null;
    reviewStatus: string;
  } | null;
  createdBy: {
    id: string;
    name: string;
    email: string;
  } | null;
  resolvedBy?: {
    id: string;
    name: string;
    email: string;
  } | null;
}

interface EscalationManagementProps {
  initialEscalations: Escalation[];
  administratorId?: string;
  onDecisionChanged?: () => void;
}

interface TransactionOwnership {
  id: string;
  reviewStatus: string;
  acquiredById: string | null;
  acquiredAt: string | null;
  acquiredBy?: {
    id: string;
    name: string;
  } | null;
}

type Decision = "APPROVED" | "REJECTED";
type StatusFilter = "ALL" | "PENDING" | "APPROVED" | "REJECTED" | "RESOLVED";

function formatDate(value: string | null | undefined) {
  if (!value) return "Not recorded";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Invalid date";

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function statusStyles(status: string) {
  switch (status) {
    case "PENDING":
      return "border-amber-500/20 bg-amber-500/10 text-amber-300";
    case "APPROVED":
      return "border-emerald-500/20 bg-emerald-500/10 text-emerald-300";
    case "REJECTED":
      return "border-red-500/20 bg-red-500/10 text-red-300";
    case "RESOLVED":
      return "border-blue-500/20 bg-blue-500/10 text-blue-300";
    default:
      return "border-white/10 bg-white/5 text-slate-300";
  }
}

function riskStyles(level: string | null) {
  switch (level?.toUpperCase()) {
    case "HIGH":
      return "text-red-300";
    case "MEDIUM":
      return "text-amber-300";
    case "LOW":
      return "text-emerald-300";
    default:
      return "text-slate-400";
  }
}

export default function EscalationManagement({
  initialEscalations,
  administratorId,
  onDecisionChanged,
}: EscalationManagementProps) {
  const [escalations, setEscalations] = useState(initialEscalations);


  const [page, setPage] = useState(1);
  function selectStatus(value: StatusFilter) { setStatusFilter(value); setSearch(''); setPage(1); setSelectedId(null); setResolution(''); requestAnimationFrame(() => { const table = document.getElementById('escalation-records'); table?.scrollIntoView({ behavior: 'smooth' }); table?.focus({ preventScroll: true }); }); }
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  useEffect(() => { setPage(1); }, [search, statusFilter]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const [decisionLoading, setDecisionLoading] = useState<Decision | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const counts = useMemo(
    () => ({
      total: escalations.length,
      pending: escalations.filter((item) => item.status === "PENDING").length,
      approved: escalations.filter((item) => item.status === "APPROVED").length,
      rejected: escalations.filter((item) => item.status === "REJECTED").length,
    }),
    [escalations],
  );

  const filteredEscalations = useMemo(() => {
    const query = search.trim().toLowerCase();

    return escalations.filter((item) => {
      const matchesStatus =
        statusFilter === "ALL" || item.status === statusFilter;

      const searchableText = [
        item.id,
        item.transactionId,
        item.transaction?.transactionRef,
        item.reason,
        item.createdBy?.name,
        item.createdBy?.email,
        item.originalRiskLevel,
        item.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return matchesStatus && (!query || searchableText.includes(query));
    });
  }, [escalations, search, statusFilter]);

  useEffect(() => { setPage(current => Math.min(current, Math.max(1, Math.ceil(filteredEscalations.length / 25)))); }, [filteredEscalations.length]);
  const selectedEscalation =
    escalations.find((item) => item.id === selectedId) ?? null;

  const selectedTransactionId =
    selectedEscalation?.transactionId ?? null;

  const [ownership, setOwnership] =
    useState<TransactionOwnership | null>(null);

  const [ownershipError, setOwnershipError] = useState("");

  const [ownershipLoading, setOwnershipLoading] =
    useState(false);

  async function fetchOwnership(
    transactionId: string,
    signal?: AbortSignal,
  ): Promise<TransactionOwnership> {
    const response = await fetch(
      `/api/transactions/${encodeURIComponent(transactionId)}`,
      {
        cache: "no-store",
        signal,
      },
    );

    if (response.status === 401) {
      window.location.replace("/");
      throw new Error("Your session has expired.");
    }

    if (!response.ok) {
      throw new Error("Unable to verify transaction ownership.");
    }

    const result = await response.json();
    const transaction = result?.transaction;

    if (
      !transaction ||
      transaction.id !== transactionId ||
      typeof transaction.reviewStatus !== "string" ||
      !(
        transaction.acquiredById === null ||
        (
          typeof transaction.acquiredById === "string" &&
          transaction.acquiredById.length > 0
        )
      )
    ) {
      throw new Error("Invalid transaction ownership response.");
    }

    return transaction as TransactionOwnership;
  }

  useEffect(() => {
    setOwnership(null);
    setOwnershipError("");

    if (!selectedTransactionId) {
      setOwnershipLoading(false);
      return;
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function refreshOwnership() {
      if (controller.signal.aborted) return;

      setOwnershipLoading(true);

      try {
        const latest = await fetchOwnership(
          selectedTransactionId!,
          controller.signal,
        );

        if (!controller.signal.aborted) {
          setOwnership(latest);
          setOwnershipError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setOwnership(null);
          setOwnershipError(
            error instanceof Error
              ? error.message
              : "Unable to verify ownership.",
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setOwnershipLoading(false);
          timer = setTimeout(refreshOwnership, 15000);
        }
      }
    }

    void refreshOwnership();

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [selectedTransactionId]);

  const verifiedOwnership =
    ownership?.id === selectedTransactionId
      ? ownership
      : null;

  const canResolve =
    Boolean(administratorId) &&
    !ownershipLoading &&
    !ownershipError &&
    selectedEscalation?.status === "PENDING" &&
    verifiedOwnership !== null &&
    verifiedOwnership.reviewStatus !== "CLOSED" &&
    (
      verifiedOwnership.acquiredById === null ||
      verifiedOwnership.acquiredById === administratorId
    );

  async function refreshEscalations() {
    if (refreshing) return;

    setRefreshing(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/escalations", {
        method: "GET",
        cache: "no-store",
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to refresh escalations.",
        );
      }

      if (!Array.isArray(result?.data)) {
        throw new Error("The escalation service returned an invalid response.");
      }

      setEscalations(result.data);
      setFeedback({
        type: "success",
        message: "Escalations refreshed successfully.",
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to refresh escalations.",
      });
    } finally {
      setRefreshing(false);
    }
  }

  async function submitDecision(decision: Decision) {
    if (!selectedEscalation || decisionLoading) return;

    if (!canResolve) {
      setFeedback({
        type: "error",
        message: "This escalation is not available for resolution by your account.",
      });
      return;
    }

    const trimmedResolution = resolution.trim();

    if (trimmedResolution.length < 5) {
      setFeedback({
        type: "error",
        message: "Enter a resolution note of at least 5 characters.",
      });
      return;
    }

    if (trimmedResolution.length > 2000) {
      setFeedback({
        type: "error",
        message: "The resolution note cannot exceed 2,000 characters.",
      });
      return;
    }

    setDecisionLoading(decision);
    setFeedback(null);

    try {
      const latest = await fetchOwnership(
        selectedEscalation.transactionId,
      );

      setOwnership(latest);

      if (
        !administratorId ||
        latest.reviewStatus === "CLOSED" ||
        (
          latest.acquiredById !== null &&
          latest.acquiredById !== administratorId
        )
      ) {
        throw new Error(
          "Transaction ownership or review status has changed. You cannot resolve this escalation.",
        );
      }

      const response = await fetch("/api/escalations", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: selectedEscalation.id,
          decision,
          resolution: trimmedResolution,
        }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to process this escalation decision.",
        );
      }

      const updatedEscalation = result?.escalation as Escalation | undefined;

      if (!updatedEscalation?.id) {
        throw new Error("The decision was submitted but the response was invalid. Refresh to verify its status.");
      }

      setEscalations((current) =>
        current.map((item) =>
          item.id === updatedEscalation.id ? updatedEscalation : item,
        ),
      );

      setResolution("");
      setFeedback({
        type: "success",
        message:
          decision === "APPROVED"
            ? "Escalation approved successfully. The decision has been recorded."
            : "Escalation rejected successfully. The decision has been recorded.",
      });

      onDecisionChanged?.();
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "Unable to process this escalation decision.",
      });
    } finally {
      setDecisionLoading(null);
    }
  }

  return (
    <section id="escalations" className="mt-8 space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-400">
            Fraud operations
          </p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight">
            Escalation management
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Review cases escalated by fraud analysts and record your
            organisation&apos;s final decision.
          </p>
        </div>

        <button
          type="button"
          onClick={refreshEscalations}
          disabled={refreshing || decisionLoading !== null}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          {refreshing ? "Refreshing..." : "Refresh escalations"}
        </button>
      </div>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`rounded-xl border px-4 py-3 text-sm ${
            feedback.type === "success"
              ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
              : "border-red-500/20 bg-red-500/10 text-red-300"
          }`}
        >
          {feedback.message}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button type="button" onClick={() => selectStatus("ALL")} className="rounded-2xl border border-white/10 bg-[#101b2e] p-5 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-400">Total escalations</p>
            <FileText className="h-5 w-5 text-blue-400" aria-hidden="true" />
          </div>
          <p className="mt-4 text-3xl font-bold tabular-nums">{counts.total}</p>
          <p className="mt-1 text-xs text-slate-500">Cases received</p>
        </button>

        <button type="button" onClick={() => selectStatus('PENDING')} className="rounded-2xl border border-amber-500/15 bg-[#101b2e] p-5 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-400">Awaiting decision</p>
            <Clock3 className="h-5 w-5 text-amber-400" aria-hidden="true" />
          </div>
          <p className="mt-4 text-3xl font-bold tabular-nums text-amber-300">
            {counts.pending}
          </p>
          <p className="mt-1 text-xs text-slate-500">Require admin review</p>
        </button>

        <button type="button" onClick={() => selectStatus("APPROVED")} className="rounded-2xl border border-emerald-500/15 bg-[#101b2e] p-5 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-400">Approved</p>
            <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          </div>
          <p className="mt-4 text-3xl font-bold tabular-nums text-emerald-300">
            {counts.approved}
          </p>
          <p className="mt-1 text-xs text-slate-500">Approved decisions</p>
        </button>

        <button type="button" onClick={() => selectStatus("REJECTED")} className="rounded-2xl border border-red-500/15 bg-[#101b2e] p-5 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-400">Rejected</p>
            <XCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
          </div>
          <p className="mt-4 text-3xl font-bold tabular-nums text-red-300">
            {counts.rejected}
          </p>
          <p className="mt-1 text-xs text-slate-500">Rejected decisions</p>
        </button>
      </div>

      <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-5 sm:p-6">
        <div className="mb-5 flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <h3 className="text-lg font-semibold">Escalation queue</h3>
            <p className="mt-1 text-sm text-slate-400">
              Search cases, filter by status and open a case to review it.
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <label className="relative block min-w-0 sm:min-w-64">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search transaction or analyst..."
                aria-label="Search escalations"
                className="w-full rounded-xl border border-white/10 bg-[#0c1424] py-2.5 pl-9 pr-3 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-blue-500/50"
              />
            </label>

            <select
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as StatusFilter)
              }
              aria-label="Filter escalations by status"
              className="rounded-xl border border-white/10 bg-[#0c1424] px-3 py-2.5 text-sm text-slate-300 outline-none focus:border-blue-500/50"
            >
              <option value="ALL">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="RESOLVED">Legacy resolved</option>
            </select>
          </div>
        </div>

        <div className="mb-4 flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing {filteredEscalations.length} of {escalations.length} cases
          </span>
          <span>Tenant-scoped records</span>
        </div>

        {filteredEscalations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 px-5 py-12 text-center">
            <ShieldCheck className="mx-auto mb-3 h-8 w-8 text-slate-600" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-300">
              {escalations.length === 0
                ? "No escalations found"
                : "No matching escalations"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {escalations.length === 0
                ? "Cases escalated by your analysts will appear here."
                : "Try changing your search or status filter."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table id="escalation-records" tabIndex={-1} className="w-full min-w-[850px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="pb-3 pr-4 font-medium">Transaction</th>
                  <th className="pb-3 pr-4 font-medium">Risk</th>
                  <th className="pb-3 pr-4 font-medium">Status</th>
                  <th className="pb-3 pr-4 font-medium">Analyst</th>
                  <th className="pb-3 pr-4 font-medium">Escalated</th>
                  <th className="pb-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredEscalations.slice((page - 1) * 25, page * 25).map((item) => (
                  <tr
                    key={item.id}
                    className={`border-b border-white/5 last:border-0 ${
                      selectedId === item.id ? "bg-blue-500/5" : ""
                    }`}
                  >
                    <td className="py-4 pr-4">
                      <p className="max-w-52 truncate font-medium text-white">
                        {item.transaction?.transactionRef ?? item.transactionId}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {item.transaction
                          ? `${item.transaction.currency} ${Number(item.transaction.amount).toLocaleString("en-GB")}`
                          : "Transaction details unavailable"}
                      </p>
                    </td>
                    <td className="py-4 pr-4">
                      <span className={`font-semibold ${riskStyles(item.originalRiskLevel)}`}>
                        {item.originalRiskLevel ?? "UNKNOWN"}
                      </span>
                      {item.riskScore !== null && (
                        <p className="mt-1 text-xs text-slate-500">
                          Score: {item.riskScore}
                        </p>
                      )}
                    </td>
                    <td className="py-4 pr-4">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusStyles(item.status)}`}
                      >
                        {item.status.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="py-4 pr-4">
                      <p className="text-slate-200">
                        {item.createdBy?.name ?? "Unknown"}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {item.createdBy?.email ?? ""}
                      </p>
                    </td>
                    <td className="py-4 pr-4 text-xs text-slate-400">
                      {formatDate(item.escalatedAt)}
                    </td>
                    <td className="py-4 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(item.id);
                          setResolution("");
                          setFeedback(null);
                        }}
                        className="rounded-lg border border-blue-500/20 px-3 py-2 text-xs font-semibold text-blue-300 transition hover:bg-blue-500/10"
                      >
                        Review case
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table><div className="flex justify-between gap-4 p-4 text-sm"><button disabled={page <= 1} onClick={() => setPage(v => v - 1)}>Previous</button><button onClick={() => { setSearch(''); selectStatus('ALL'); }}>Reset filters · Page {page}</button><button disabled={page * 25 >= filteredEscalations.length} onClick={() => setPage(v => v + 1)}>Next</button></div>
          </div>
        )}
      </div>

      {selectedEscalation && (
        <div className="rounded-2xl border border-blue-500/20 bg-[#101b2e] p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-400">
                Case review
              </p>
              <h3 className="mt-2 text-xl font-bold">
                {selectedEscalation.transaction?.transactionRef ??
                  selectedEscalation.transactionId}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Escalation ID: {selectedEscalation.id}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <span
                className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${statusStyles(selectedEscalation.status)}`}
              >
                {selectedEscalation.status.replaceAll("_", " ")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setResolution("");
                  setFeedback(null);
                }}
                className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 transition hover:bg-white/5"
              >
                Close details
              </button>
            </div>
          </div>

          <div className="mt-6 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Transaction amount</p>
              <p className="mt-2 text-lg font-semibold text-white">
                {selectedEscalation.transaction
                  ? `${selectedEscalation.transaction.currency} ${Number(selectedEscalation.transaction.amount).toLocaleString("en-GB")}`
                  : "Unavailable"}
              </p>
            </div>

            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Original risk level</p>
              <p className={`mt-2 text-lg font-semibold ${riskStyles(selectedEscalation.originalRiskLevel)}`}>
                {selectedEscalation.originalRiskLevel ?? "UNKNOWN"}
              </p>
            </div>

            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Risk score</p>
              <p className="mt-2 text-lg font-semibold text-white">
                {selectedEscalation.riskScore ?? "Unavailable"}
              </p>
            </div>

            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Escalated by</p>
              <p className="mt-2 font-medium text-white">
                {selectedEscalation.createdBy?.name ?? "Unknown"}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {selectedEscalation.createdBy?.email ?? ""}
              </p>
            </div>

            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Escalated at</p>
              <p className="mt-2 text-sm font-medium text-white">
                {formatDate(selectedEscalation.escalatedAt)}
              </p>
            </div>

            <div className="rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs text-slate-500">Transaction review status</p>
              <p className="mt-2 text-sm font-medium text-white">
                {selectedEscalation.transaction?.reviewStatus ?? "Unavailable"}
              </p>
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-white/5 bg-[#0c1424] p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Analyst&apos;s escalation reason
            </p>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-300">
              {selectedEscalation.reason || "No reason was provided."}
            </p>
          </div>

          {selectedEscalation.resolution && (
            <div className="mt-4 rounded-xl border border-white/5 bg-[#0c1424] p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recorded resolution
              </p>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-300">
                {selectedEscalation.resolution}
              </p>
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
                <span>
                  Decided by: {selectedEscalation.resolvedBy?.name ?? "Unknown"}
                </span>
                <span>
                  Decided at: {formatDate(selectedEscalation.resolvedAt)}
                </span>
              </div>
            </div>
          )}

          {selectedEscalation.status === "PENDING" ? (
            <div className="mt-6 border-t border-white/10 pt-6">
              <div className="mb-4">
                <h4 className="font-semibold text-white">
                  Administrator decision
                </h4>
                <p className="mt-1 text-sm text-slate-400">
                  Record the reason for your decision. A resolution note is
                  required for both approval and rejection.
                </p>
              </div>

              <div className="mb-4 rounded-xl border border-white/10 bg-slate-950/40 p-4 text-sm">
                <p className="font-semibold text-slate-200">
                  Transaction ownership
                </p>

                {ownershipLoading ? (
                  <p className="mt-2 text-slate-400">
                    Verifying ownership...
                  </p>
                ) : ownershipError || !verifiedOwnership ? (
                  <p role="alert" className="mt-2 text-amber-300">
                    {ownershipError || "Ownership unavailable."}
                    {" Resolution is disabled until verified."}
                  </p>
                ) : (
                  <>
                    <p className="mt-2 text-slate-300">
                      {verifiedOwnership.acquiredById === null
                        ? "Unassigned transaction"
                        : verifiedOwnership.acquiredById === administratorId
                          ? "Acquired by you"
                          : `Acquired by ${verifiedOwnership.acquiredBy?.name ?? "another administrator"}`}
                    </p>

                    {verifiedOwnership.acquiredAt && (
                      <p className="mt-1 text-xs text-slate-400">
                        Acquired at {formatDate(verifiedOwnership.acquiredAt)}
                      </p>
                    )}

                    {!canResolve && (
                      <p className="mt-2 text-amber-300">
                        This escalation is read-only for your account.
                      </p>
                    )}
                  </>
                )}
              </div>

              <label
                htmlFor="escalation-resolution"
                className="mb-2 block text-sm font-medium text-slate-300"
              >
                Resolution note <span className="text-red-400">*</span>
              </label>
              <textarea
                id="escalation-resolution"
                value={resolution}
                onChange={(event) => setResolution(event.target.value)}
                minLength={5}
                maxLength={2000}
                rows={4}
                placeholder="Explain the reason for approving or rejecting this escalation..."
                disabled={!canResolve || decisionLoading !== null}
                className="w-full resize-y rounded-xl border border-white/10 bg-[#0c1424] px-4 py-3 text-sm leading-6 text-white outline-none transition placeholder:text-slate-600 focus:border-blue-500/50 disabled:opacity-50"
              />
              <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-slate-500">
                <span>Minimum 5 characters. Maximum 2,000 characters.</span>
                <span>{resolution.length}/2000</span>
              </div>

              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => submitDecision("REJECTED")}
                  disabled={!canResolve || decisionLoading !== null || resolution.trim().length < 5}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-red-500/25 bg-red-500/10 px-5 py-3 text-sm font-semibold text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {decisionLoading === "REJECTED" ? (
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                  )}
                  {decisionLoading === "REJECTED" ? "Rejecting..." : "Reject escalation"}
                </button>

                <button
                  type="button"
                  onClick={() => submitDecision("APPROVED")}
                  disabled={!canResolve || decisionLoading !== null || resolution.trim().length < 5}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {decisionLoading === "APPROVED" ? (
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  {decisionLoading === "APPROVED" ? "Approving..." : "Approve escalation"}
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 flex items-start gap-3 rounded-xl border border-blue-500/15 bg-blue-500/5 p-4">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-blue-400" aria-hidden="true" />
              <p className="text-sm leading-6 text-slate-300">
                This case is no longer pending. Its decision is read-only and
                cannot be changed from this dashboard.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
