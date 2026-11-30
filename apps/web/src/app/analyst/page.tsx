"use client";
import {
  handleHorizontalTableKeyDown,
  focusHorizontalTable,
} from "../horizontal-table-navigation";

import { useCallback, useEffect, useRef, useState } from "react";
import ModelHealth from "../model-health";
import PriorityAlerts from "../priority-alerts";
import RiskExplanation from '../risk-explanation';
import ProfileDropdown from "../profile-dropdown";
import TransactionAnalytics from "../transaction-analytics";
import {
  ArrowRight,
  Clock,
  Filter,
  LogOut,
  RefreshCw,
  ShieldAlert,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  Activity,
  X,
} from "lucide-react";

interface AnalystUser {
  phoneLoginEnabled?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  orgId: string;
}

interface Transaction {
  id: string;
  orgId: string;
  merchantId: string;
  transactionRef: string;
  amount: number;
  currency: string;
  paymentChannel: string | null;
  country: string | null;
  riskScore: number | null;
  provenance?: string;
  confidence: number | null;
  riskLevel: string | null;
  decision: string;
  decisionReason: string | null;
  modelVersion: string | null;
  aiExplanation: string | null;
  reviewStatus: string;
  acquiredById: string | null;
  acquiredAt: string | null;
  acquiredBy?: {
    id: string;
    name: string;
  } | null;
  reviewedById: string | null;
  reviewedAt: string | null;
  reviewedNote: string | null;
  transactionTimestamp: string;
  createdAt: string;
  updatedAt: string;
  merchant: {
    id: string;
    name: string;
    email: string;
    riskProfile: string;
  } | null;
  fraudFeatures: Array<{
    id: string;
    signalType: string;
    signalValue: string;
    riskContribution: number;
  }>;
  escalations: Array<{
    id: string;
    originalRiskLevel: string;
    riskScore: number | null;
    status: string;
    reason: string | null;
    escalatedAt: string;
    resolvedAt: string | null;
    createdBy: {
      id: string;
      name: string;
      email: string;
    } | null;
  }>;
  investigationNotes: Array<{
    id: string;
    note: string;
    createdAt: string;
    user: {
      id: string;
      name: string;
      email: string;
    };
  }>;
}

interface AnalystStats {
  totalTransactions: number;
  risk: {
    low: number;
    medium: number;
    high: number;
    critical: number;
    unclassified: number;
  };
  investigations: {
    pendingReviews: number;
    investigated: number;
    notYetEscalated: number;
  };
  escalations: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    resolved: number;
    completed: number;
  };
}
interface TransactionsResponse {
  data: Transaction[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

interface NoteForm {
  transactionId: string;
  escalationId: string;
  note: string;
}

type RiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
type ReviewStatus = "OPEN" | "IN_PROGRESS" | "INVESTIGATED" | "ESCALATED" | "CLOSED";

function effectiveReviewStatus(transaction: Transaction) {
  return transaction.escalations.some((escalation) => escalation.status === "PENDING")
    ? "ESCALATED" : transaction.reviewStatus;
}

function canReopen(transaction: Transaction) {
  return (
    transaction.riskLevel === "LOW" &&
    transaction.decision === "ALLOW" &&
    transaction.reviewStatus === "CLOSED" &&
    transaction.acquiredById === null &&
    transaction.acquiredAt === null &&
    transaction.reviewedById === null &&
    transaction.reviewedAt === null &&
    transaction.reviewedNote === null &&
    Array.isArray(transaction.investigationNotes) &&
    transaction.investigationNotes.length === 0 &&
    Array.isArray(transaction.escalations) &&
    transaction.escalations.length === 0
  );
}

function canInvestigate(transaction: Transaction) {
  if (transaction.acquiredById !== null) {
    return false;
  }

  const status = effectiveReviewStatus(transaction);

  return ["OPEN", "IN_PROGRESS", "INVESTIGATED"].includes(status) &&
    ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(transaction.riskLevel ?? "");
}

function canCloseReview(transaction: Transaction) {
  return canInvestigate(transaction) &&
    ["LOW", "MEDIUM"].includes(transaction.riskLevel ?? "");
}

function reviewActionLabel(transaction: Transaction) {
  const status = effectiveReviewStatus(transaction);

  if (status !== "CLOSED" && transaction.acquiredById) {
    return "Admin acquired";
  }

  if (transaction.acquiredById === undefined) {
    return "Ownership unavailable";
  }

  switch (status) {
    case "OPEN":
      return "Review";
    case "IN_PROGRESS":
    case "INVESTIGATED":
      return "Continue review";
    case "ESCALATED":
      return "Escalated";
    case "CLOSED":
      return "Closed";
    default:
      return "Unavailable";
  }
}
type Tab = "overview" | "queue" | "investigation";

const RISK_LEVELS: RiskLevel[] = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const REVIEW_STATUSES: ReviewStatus[] = ["OPEN", "IN_PROGRESS", "INVESTIGATED", "ESCALATED", "CLOSED"];

function formatCurrency(value: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(value);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function riskColor(level: string | null) {
  switch (level) {
    case "LOW":
      return "text-emerald-400 bg-emerald-500/10 border-emerald-500/20";
    case "MEDIUM":
      return "text-amber-400 bg-amber-500/10 border-amber-500/20";
    case "HIGH":
    case "CRITICAL":
      return "text-red-400 bg-red-500/10 border-red-500/20";
    default:
      return "text-slate-400 bg-slate-500/10 border-slate-500/20";
  }
}

function statusColor(status: string) {
  switch (status) {
    case "OPEN":
      return "text-amber-400 bg-amber-500/10 border-amber-500/20";
    case "IN_PROGRESS":
    case "INVESTIGATED":
      return "text-blue-400 bg-blue-500/10 border-blue-500/20";
    case "ESCALATED":
      return "text-red-400 bg-red-500/10 border-red-500/20";
    case "CLOSED":
      return "text-emerald-400 bg-emerald-500/10 border-emerald-500/20";
    default:
      return "text-slate-400 bg-slate-500/10 border-slate-500/20";
  }
}

type PendingEscalation = {
  id: string;
  status: string;
  reason: string | null;
  escalatedAt: string;
  transaction: {
    id: string;
    transactionRef: string;
    amount: string | number;
    currency: string;
    riskLevel: string | null;
    riskScore: number | null;
    reviewStatus: string;
  };
};

type PendingEscalationsResponse = {
  data: PendingEscalation[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
};
export default function AnalystPage() {
  const [user, setUser] = useState<AnalystUser | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [pendingEscalations, setPendingEscalations] =
    useState<PendingEscalation[]>([]);
  const [escalationPagination, setEscalationPagination] =
    useState<PendingEscalationsResponse["pagination"] | null>(null);
  const [escalationPage, setEscalationPage] = useState(1);
  const [escalationsLoading, setEscalationsLoading] = useState(false);
  const [escalationsError, setEscalationsError] = useState("");
  const [pagination, setPagination] = useState<TransactionsResponse["pagination"] | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [investigationOpen, setInvestigationOpen] = useState(false);
  const [investigatingTransaction, setInvestigatingTransaction] = useState<Transaction | null>(null);
  const [reviewBusy, setReviewBusy] = useState<
    "save" | "close" | "escalate" | "reopen" | null
  >(null);

  // Filters
  const [riskFilter, setRiskFilter] = useState<RiskLevel | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<ReviewStatus | "ALL">("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [selectedDashboardCard, setSelectedDashboardCard] =
    useState<string | null>(null);
  const [dashboardView, setDashboardView] = useState<
    | "PENDING_REVIEWS"
    | "INVESTIGATED"
    | "NOT_YET_ESCALATED"
    | "PENDING_ESCALATIONS"
    | null
  >(null);

  const [reviewError, setReviewError] = useState("");
  const reviewLock = useRef(false);

  // Note form
  const [noteForm, setNoteForm] = useState<NoteForm>({
    transactionId: "",
    escalationId: "",
    note: "",
  });

  const [stats, setStats] = useState<AnalystStats | null>(null);
  const [statsError, setStatsError] = useState("");

  const loadStats = useCallback(async () => {
    try {
      const response = await fetch("/api/transactions/stats", {
        cache: "no-store",
      });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to load dashboard statistics.");
      }

      const data: AnalystStats = await response.json();

      setStats(data);
      setStatsError("");
    } catch (err) {
      setStatsError(
        err instanceof Error ? err.message : "Failed to load statistics.",
      );
    }
  }, []);
  const loadSession = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store" });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to verify your analyst session.");
      }

      const data = await response.json();
      setUser(data.user as AnalystUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load session.");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleDashboardCardClick = (
    label: string,
    risk: RiskLevel | null,
    view:
      | "PENDING_REVIEWS"
      | "INVESTIGATED"
      | "NOT_YET_ESCALATED"
      | "PENDING_ESCALATIONS"
      | null,
  ) => {
    setSelectedDashboardCard(label);
    if (label === "Pending escalations") {
      setEscalationPage(1);
    }
    setRiskFilter(risk ?? "ALL");
    setDashboardView(view);
    setStatusFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setPage(1);
    setActiveTab("queue");

    window.setTimeout(() => {
      document.getElementById("analyst-review-queue")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 100);
  };
  const loadPendingEscalations = useCallback(async () => {
    setEscalationsLoading(true);
    setEscalationsError("");

    try {
      const params = new URLSearchParams({
        status: "PENDING",
        page: String(escalationPage),
        pageSize: "25",
      });

      const response = await fetch(
        `/api/escalations?${params.toString()}`,
        { cache: "no-store" },
      );

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to load pending escalations.");
      }

      const result: PendingEscalationsResponse = await response.json();

      setPendingEscalations(result.data);
      setEscalationPagination(result.pagination);
    } catch (error) {
      setEscalationsError(
        error instanceof Error
          ? error.message
          : "Unable to load pending escalations.",
      );
    } finally {
      setEscalationsLoading(false);
    }
  }, [escalationPage]);
  useEffect(() => {
    if (
      activeTab === "queue" &&
      selectedDashboardCard === "Pending escalations"
    ) {
      void loadPendingEscalations();
    }
  }, [activeTab, selectedDashboardCard, loadPendingEscalations]);
  const loadTransactions = useCallback(async () => {
    setError("");
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "50",
    });
    if (riskFilter !== "ALL") params.set("riskLevel", riskFilter);
    if (dashboardView) params.set("dashboardView", dashboardView);
    if (statusFilter !== "ALL") params.set("reviewStatus", statusFilter);
    if (dateFrom) params.set("from", dateFrom);
    if (dateTo) params.set("to", dateTo);

    try {
      const response = await fetch(`/api/transactions?${params.toString()}`, {
        cache: "no-store",
      });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error("Unable to load transaction queue.");
      }

      const data: TransactionsResponse = await response.json();
      if (page > Math.max(1, data.pagination.totalPages)) {
        setPage(Math.max(1, data.pagination.totalPages));
        return;
      }
      setTransactions(data.data);
      setPagination(data.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transactions.");
    } finally {
      setRefreshing(false);
    }
  }, [page, riskFilter, statusFilter, dateFrom, dateTo, dashboardView]);

  useEffect(() => {
    let cancelled = false;

    async function init() {
      if (cancelled) return;
      await loadSession();
      if (cancelled) return;
      await Promise.all([loadTransactions(), loadStats()]);
    }

    init();

    return () => {
      cancelled = true;
    };
  }, [loadSession, loadTransactions, loadStats]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadTransactions(), loadStats()]);
  }, [loadTransactions, loadStats]);

  const handleLogout = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        setError("Unable to sign out. Please try again.");
        return;
      }
      window.location.replace("/");
    } catch {
      setError("Unable to sign out. Please try again.");
    }
  }, []);

  const openInvestigation = (transaction: Transaction) => {
    if (reviewLock.current) return;

    setError("");
    setSuccess("");
    setReviewError("");
    setInvestigatingTransaction(transaction);
    setNoteForm({
      transactionId: transaction.id,
      escalationId: "",
      note: "",
    });
    setInvestigationOpen(true);
  };

  const closeInvestigation = () => {
    if (reviewLock.current) return;

    setInvestigationOpen(false);
    setInvestigatingTransaction(null);
    setReviewError("");
    setNoteForm({
      transactionId: "",
      escalationId: "",
      note: "",
    });
  };

  const submitUnifiedReview = async (
    action: "save" | "close" | "escalate" | "reopen",
  ) => {
    const transaction = investigatingTransaction;
    const note = noteForm.note.trim();

    if (!transaction || reviewLock.current) return;

    setReviewError("");
    setError("");
    setSuccess("");

    if (
      action === "reopen"
        ? !canReopen(transaction)
        : !canInvestigate(transaction)
    ) {
      setReviewError(
        action === "reopen"
          ? "This transaction is not eligible for reopening."
          : "This transaction is no longer available for review.",
      );
      return;
    }

    if (action === "close" && !canCloseReview(transaction)) {
      setReviewError(
        "High and critical risk transactions require administrator resolution.",
      );
      return;
    }

    if (!note) {
      setReviewError(
        action === "reopen"
          ? "Please enter a reason for reopening."
          : "Please enter a review note.",
      );
      return;
    }

    if (note.length > 1000) {
      setReviewError("Review notes must not exceed 1000 characters.");
      return;
    }

    reviewLock.current = true;
    setReviewBusy(action);

    try {
      const ownershipResponse = await fetch(
        `/api/transactions/${encodeURIComponent(transaction.id)}`,
        { cache: "no-store" },
      );

      if (ownershipResponse.status === 401) {
        window.location.replace("/");
        return;
      }

      if (!ownershipResponse.ok) {
        throw new Error(
          "Unable to verify current transaction ownership. Refresh and try again.",
        );
      }

      const ownershipResult = await ownershipResponse.json();
      const latest = ownershipResult?.transaction as Transaction | undefined;

      if (
        !latest ||
        latest.id !== transaction.id ||
        !Array.isArray(latest.escalations) ||
        latest.acquiredById === undefined
      ) {
        throw new Error("Invalid transaction ownership response.");
      }

      setInvestigatingTransaction(latest);

      setTransactions((previous) =>
        previous.map((item) =>
          item.id === latest.id ? latest : item,
        ),
      );

      if (
        action === "reopen"
          ? !canReopen(latest)
          : !canInvestigate(latest)
      ) {
        throw new Error(
          latest.acquiredById
            ? "This transaction has been acquired by an administrator. Investigation is now read-only."
            : "This transaction is no longer available for review.",
        );
      }

      if (action === "close" && !canCloseReview(latest)) {
        throw new Error(
          "High and critical risk transactions require administrator resolution.",
        );
      }

      const endpoint =
        action === "reopen"
          ? `/api/transactions/${encodeURIComponent(transaction.id)}/reopen`
          : action === "save"
            ? "/api/investigation-notes"
            : action === "escalate"
              ? "/api/escalations"
              : `/api/transactions/${encodeURIComponent(transaction.id)}`;

      const body =
        action === "reopen"
          ? { reason: note }
          : action === "save"
            ? { transactionId: transaction.id, note }
            : action === "escalate"
              ? { transactionId: transaction.id, reason: note }
              : { reviewStatus: "CLOSED", reviewedNote: note };

      const response = await fetch(endpoint, {
        method: action === "close" || action === "reopen" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (response.status === 401) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        if (response.status === 403 || response.status === 409) {
          try {
            const refreshed = await fetch(
              `/api/transactions/${encodeURIComponent(transaction.id)}`,
              { cache: "no-store" },
            );

            if (refreshed.ok) {
              const data = await refreshed.json();
              const updated = data?.transaction as Transaction | undefined;

              if (updated?.id === transaction.id) {
                setInvestigatingTransaction(updated);

                setTransactions((previous) =>
                  previous.map((item) =>
                    item.id === updated.id ? updated : item,
                  ),
                );

                if (updated.acquiredById) {
                  throw new Error(
                    "An administrator now owns this transaction. Investigation is read-only.",
                  );
                }
              }
            }
          } catch (refreshError) {
            if (
              refreshError instanceof Error &&
              refreshError.message ===
                "An administrator now owns this transaction. Investigation is read-only."
            ) {
              throw refreshError;
            }
          }

          throw new Error(
            "Transaction ownership or review status has changed. Refresh and try again.",
          );
        }

        const result = await response.json().catch(() => null);

        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to submit review. Refresh and try again.",
        );
      }

      const result = await response.json();

      if (action === "reopen") {
        const updated = result?.transaction as Transaction | undefined;

        if (
          !updated ||
          updated.id !== transaction.id ||
          updated.reviewStatus !== "IN_PROGRESS" ||
          updated.riskLevel !== "LOW" ||
          updated.decision !== "ALLOW" ||
          !Array.isArray(updated.investigationNotes) ||
          !Array.isArray(updated.escalations) ||
          updated.acquiredById === undefined
        ) {
          throw new Error(
            "Reopening response could not be verified. Refresh before retrying.",
          );
        }

        setInvestigatingTransaction(updated);

        setTransactions((previous) =>
          previous.map((item) =>
            item.id === updated.id ? updated : item,
          ),
        );

        setNoteForm({
          transactionId: updated.id,
          escalationId: "",
          note: "",
        });

        setSuccess("Transaction reopened successfully.");
      } else if (action === "save") {
        setInvestigatingTransaction((previous) =>
          previous
            ? {
                ...previous,
                reviewStatus:
                  previous.reviewStatus === "OPEN"
                    ? "IN_PROGRESS"
                    : previous.reviewStatus,
                investigationNotes: result.note
                  ? [
                      result.note,
                      ...previous.investigationNotes.filter(
                        (item) => item.id !== result.note.id,
                      ),
                    ]
                  : previous.investigationNotes,
              }
            : previous,
        );

        setNoteForm({
          transactionId: transaction.id,
          escalationId: "",
          note: "",
        });

        setSuccess("Review note saved.");
      } else {
        const nextStatus =
          action === "close" ? "CLOSED" : "ESCALATED";

        setTransactions((previous) =>
          previous.map((item) =>
            item.id === transaction.id
              ? { ...item, reviewStatus: nextStatus }
              : item,
          ),
        );

        setSuccess(
          action === "close"
            ? `Transaction ${transaction.transactionRef} closed.`
            : `Transaction ${transaction.transactionRef} escalated to Tenant Administrator.`,
        );

        setInvestigationOpen(false);
        setInvestigatingTransaction(null);
        setNoteForm({
          transactionId: "",
          escalationId: "",
          note: "",
        });
      }

      await Promise.all([
        loadTransactions(),
        loadStats(),
        loadPendingEscalations(),
      ]);
    } catch (err) {
      setReviewError(
        err instanceof Error
          ? err.message
          : "Unable to submit review.",
      );
    } finally {
      reviewLock.current = false;
      setReviewBusy(null);
    }
  };

  const riskBadge = (level: string | null) => (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border ${riskColor(level)}`}
    >
      {level ?? "UNKNOWN"}
    </span>
  );

  const statusBadge = (status: string) => (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border ${statusColor(status)}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );

  if (loading) {
    return (
      <main className="min-h-screen bg-[#080d18] text-white flex items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-blue-500/30 border-t-blue-500" />
          <p className="text-sm text-slate-400">Loading analyst workspace...</p>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="min-h-screen bg-[#080d18] text-white flex items-center justify-center p-6">
        <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-6 py-4 text-sm text-red-300 max-w-md">
          Unable to load analyst session.
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#080d18] text-white p-6">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <ShieldAlert className="h-5 w-5 text-blue-400" aria-hidden="true" />
                <h1 className="text-xl font-bold tracking-tight">Analyst Workspace</h1>
              </div>
              <p className="text-sm text-slate-400">
                Fraud investigation queue for organisation {user.orgId}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-sm text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
              >
                {refreshing ? (
                  <Clock className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                )}
                Refresh
              </button>
              <ProfileDropdown
                phoneLoginEnabled={user.phoneLoginEnabled}
                name={user.name}
                email={user.email}
                role="Fraud Analyst"
                loggingOut={false}
                onLogout={handleLogout}
              />
            </div>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-red-500/20 bg-red-500/10 px-5 py-3 text-sm text-red-300">
              {error}
            </div>
          )}
          {success && (
            <div className="mb-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-5 py-3 text-sm text-emerald-300">
              {success}
            </div>
          )}

          {/* Tenant-wide statistics */}
          {statsError && (
            <p className="mb-4 text-sm text-red-400">{statsError}</p>
          )}

          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {[
              {
                label: "Total transactions",
                risk: null,
                view: null,
                value: stats?.totalTransactions,
                description: "All transactions in this organization",
                color: "text-blue-400",
              },
              {
                label: "Low risk",
                risk: "LOW",
                view: null,
                value: stats?.risk.low,
                description: "LOW risk transactions",
                color: "text-emerald-400",
              },
              {
                label: "Medium risk",
                risk: "MEDIUM",
                view: null,
                value: stats?.risk.medium,
                description: "MEDIUM risk transactions",
                color: "text-amber-400",
              },
              {
                label: "High risk",
                risk: "HIGH",
                view: null,
                value: stats?.risk.high,
                description: "HIGH risk transactions",
                color: "text-orange-400",
              },
              {
                label: "Critical risk",
                risk: "CRITICAL",
                view: null,
                value: stats?.risk.critical,
                description: "CRITICAL risk transactions",
                color: "text-red-400",
              },
              {
                label: "Pending reviews",
                risk: null,
                view: "PENDING_REVIEWS",
                value: stats?.investigations.pendingReviews,
                description: "Active reviews without pending escalation, including administrator-owned cases",
                color: "text-amber-400",
              },
              {
                label: "Investigated",
                risk: null,
                view: "INVESTIGATED",
                value: stats?.investigations.investigated,
                description: "Transactions with investigation notes or legacy investigated status",
                color: "text-emerald-400",
              },
              {
                label: "Not yet escalated",
                risk: null,
                view: "NOT_YET_ESCALATED",
                value: stats?.investigations.notYetEscalated,
                description: "Active high and critical risk cases without pending escalation",
                color: "text-cyan-400",
              },
              {
                label: "Pending escalations",
                risk: null,
                view: "PENDING_ESCALATIONS",
                value: stats?.escalations.pending,
                description: "Escalations awaiting Tenant Administrator decision",
                color: "text-purple-400",
              },
            ].map((metric) => (
              <button
                key={metric.label}
                type="button"

                onClick={() => handleDashboardCardClick(
                  metric.label,
                  metric.risk as RiskLevel | null,
                  metric.view as typeof dashboardView,
                )}
                className={`rounded-xl border p-6 text-left transition ${
                  (selectedDashboardCard === metric.label &&
                       activeTab === "queue" &&
                       statusFilter === "ALL" &&
                       !dateFrom &&
                       !dateTo)
                      ? "cursor-pointer border-blue-500 bg-blue-500/15 ring-2 ring-blue-500/30 focus-visible:outline-2 focus-visible:outline-blue-400"
                      : "cursor-pointer border-white/10 bg-[#101b2e] hover:border-blue-500/50 hover:bg-blue-500/5 focus-visible:outline-2 focus-visible:outline-blue-400"
                }`}
              >
                <p className="text-sm text-slate-400">{metric.label}</p>
                <p className={`mt-4 text-3xl font-bold tabular-nums ${metric.color}`}>
                  {metric.value ?? "N/A"}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  {metric.description}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-6 space-y-6">
          <TransactionAnalytics />
          <ModelHealth detailHref="/analyst/model-health" readOnly />
        </div>

        <span id="analyst-review-queue" className="block scroll-mt-6" />
        {/* Tabs */}
        <div className="flex gap-2 mb-6 border-b border-white/10 pb-2">
          <button
            onClick={() => setActiveTab("overview")}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition ${
              activeTab === "overview"
                ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            Overview
          </button>
          <button
            onClick={() => setActiveTab("queue")}
            className={`px-4 py-2 text-sm font-medium rounded-lg transition ${
              activeTab === "queue"
                ? "bg-blue-600 text-white shadow-lg shadow-blue-600/20"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            Review Queue
          </button>
        </div>

        {activeTab === "overview" && <PriorityAlerts />}
        {activeTab === "overview" && (
          <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 mb-6">
            <h3 className="text-sm font-semibold text-slate-300 mb-4">
              Recent Transactions
            </h3>
            <div
                  className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400"
                  tabIndex={0}
                  role="region"
                  aria-label="Recent transactions table"
                  aria-description="Use the left and right arrow keys to scroll horizontally."
                  onKeyDown={handleHorizontalTableKeyDown}
                  onMouseDown={focusHorizontalTable}
                >
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/5">
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Reference</th>
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Amount</th>
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Merchant</th>
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Risk</th>
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Status</th>
                    <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {[...transactions]
                    .sort(
                      (a, b) =>
                        new Date(b.transactionTimestamp).getTime() -
                        new Date(a.transactionTimestamp).getTime(),
                    )
                    .slice(0, 10)
                    .map((t) => (
                      <tr
                        key={t.id}
                        className="border-b border-white/5 last:border-0 hover:bg-white/3 transition"
                      >
                        <td className="py-4 pr-4">
                          <p className="font-medium text-white truncate">
                            {t.transactionRef}
                          </p>
                        </td>
                        <td className="py-4 pr-4 text-slate-300">
                          {formatCurrency(t.amount, t.currency)}
                        </td>
                        <td className="py-4 pr-4">
                          <p className="text-sm text-slate-300 truncate">
                            {t.merchant?.name ?? "Unknown merchant"}
                          </p>
                        </td>
                        <td className="py-4 pr-4">{riskBadge(t.riskLevel)}</td>
                        <td className="py-4 pr-4">{statusBadge(effectiveReviewStatus(t))}</td>
                        <td className="py-4 pr-4 text-slate-400">
                          {formatDate(t.transactionTimestamp)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "queue" && (
          <>
            {/* Filters */}
            <div className="rounded-xl border border-white/10 bg-[#0c1424] p-6 mb-6">
              <div className="flex flex-wrap items-center gap-4 mb-4">
                <div className="flex items-center gap-2">
                  <Filter className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span className="text-sm font-medium text-slate-300">Filters</span>
                </div>

                <select
                  value={riskFilter}
                  onChange={(e) => {
                    setRiskFilter(e.target.value as RiskLevel | "ALL");
                    setSelectedDashboardCard(null);
                    setDashboardView(null);
                    setPage(1);
                  }}
                  className="rounded-xl border border-white/10 bg-[#101b2e] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
                >
                  <option value="ALL">All risk levels</option>
                  {RISK_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {level}
                    </option>
                  ))}
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as ReviewStatus | "ALL");
                    setSelectedDashboardCard(null);
                    setDashboardView(null);
                    setPage(1);
                  }}
                  className="rounded-xl border border-white/10 bg-[#101b2e] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
                >
                  <option value="ALL">All review statuses</option>
                  {REVIEW_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>

                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500">From</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                    setSelectedDashboardCard(null);
                    setDashboardView(null);
                      setPage(1);
                    }}
                    className="rounded-xl border border-white/10 bg-[#101b2e] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs text-slate-500">To</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                    setSelectedDashboardCard(null);
                    setDashboardView(null);
                      setPage(1);
                    }}
                    className="rounded-xl border border-white/10 bg-[#101b2e] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
                  />
                </div>
              </div>
            </div>

            {(dashboardView !== null ||
              riskFilter !== "ALL" ||
              statusFilter !== "ALL" ||
              dateFrom !== "" ||
              dateTo !== "") && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-500/20 bg-blue-500/5 px-4 py-3">
                <p className="text-sm text-slate-300">
                  Showing filtered transaction records
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDashboardCard(null);
                    setDashboardView(null);
                    setRiskFilter("ALL");
                    setStatusFilter("ALL");
                    setDateFrom("");
                    setDateTo("");
                    setPage(1);
                  }}
                  className="rounded-lg border border-blue-500/40 px-4 py-2 text-sm font-medium text-blue-300 transition hover:bg-blue-500/10 focus-visible:outline-2 focus-visible:outline-blue-400"
                >
                  Show all transactions
                </button>
              </div>
            )}
            {selectedDashboardCard === "Pending escalations" && (
              <div className="mb-6 rounded-2xl border border-purple-500/20 bg-[#0c1424] p-6">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Pending Escalation Records ({escalationPagination?.total ?? pendingEscalations.length})
                    </h3>
                    <p className="mt-1 text-xs text-slate-400">
                      Escalations awaiting Tenant Administrator decisions
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadPendingEscalations()}
                    disabled={escalationsLoading}
                    className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                  >
                    Refresh
                  </button>
                </div>

                {escalationsLoading ? (
                  <p className="py-8 text-center text-sm text-slate-400">
                    Loading pending escalations...
                  </p>
                ) : escalationsError ? (
                  <p role="alert" className="py-8 text-center text-sm text-red-400">
                    {escalationsError}
                  </p>
                ) : pendingEscalations.length === 0 ? (
                  <p className="py-8 text-center text-sm text-slate-400">
                    No pending escalation records found.
                  </p>
                ) : (
                  <div
                  className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400"
                  tabIndex={0}
                  role="region"
                  aria-label="Pending escalations table"
                  aria-description="Use the left and right arrow keys to scroll horizontally."
                  onKeyDown={handleHorizontalTableKeyDown}
                  onMouseDown={focusHorizontalTable}
                >
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-400">
                          <th className="px-3 py-3">Transaction</th>
                          <th className="px-3 py-3">Amount</th>
                          <th className="px-3 py-3">Risk</th>
                          <th className="px-3 py-3">Reason</th>
                          <th className="px-3 py-3">Escalated</th>
                          <th className="px-3 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pendingEscalations.map((escalation) => (
                          <tr
                            key={escalation.id}
                            className="border-b border-white/5 text-sm text-slate-300"
                          >
                            <td className="px-3 py-4 font-medium text-white">
                              {escalation.transaction.transactionRef}
                            </td>
                            <td className="px-3 py-4">
                              {escalation.transaction.currency}{" "}
                              {Number(escalation.transaction.amount).toLocaleString()}
                            </td>
                            <td className="px-3 py-4">
                              {escalation.transaction.riskLevel ?? "N/A"}
                            </td>
                            <td className="max-w-xs px-3 py-4">
                              {escalation.reason || "No reason provided"}
                            </td>
                            <td className="px-3 py-4">
                              {new Date(escalation.escalatedAt).toLocaleString()}
                            </td>
                            <td className="px-3 py-4">
                              <span className="rounded-full bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-400">
                                {escalation.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {escalationPagination && escalationPagination.totalPages > 1 && (
                  <div className="mt-5 flex items-center justify-between">
                    <p className="text-xs text-slate-400">
                      Page {escalationPagination.page} of {escalationPagination.totalPages}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!escalationPagination.hasPreviousPage || escalationsLoading}
                        onClick={() => setEscalationPage(escalationPage - 1)}
                        className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={!escalationPagination.hasNextPage || escalationsLoading}
                        onClick={() => setEscalationPage(escalationPage + 1)}
                        className="rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {/* Queue table */}
            {selectedDashboardCard !== "Pending escalations" && (
            <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 mb-6">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-300">
                  Review Queue ({pagination?.total ?? transactions.length} transactions)
                </h3>
              </div>

              {transactions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 py-12 text-center">
                  <AlertCircle className="mx-auto mb-3 h-8 w-8 text-slate-600" aria-hidden="true" />
                  <p className="text-sm text-slate-400">
                    No transactions match the current filters.
                  </p>
                </div>
              ) : (
                <div
                  className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-400"
                  tabIndex={0}
                  role="region"
                  aria-label="Investigation review queue table"
                  aria-description="Use the left and right arrow keys to scroll horizontally."
                  onKeyDown={handleHorizontalTableKeyDown}
                  onMouseDown={focusHorizontalTable}
                >
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/5">
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Reference</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Amount</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Merchant</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Risk</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Score</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Status</th>
                        <th className="pb-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">Timestamp</th>
                        <th className="pb-3 text-right text-xs font-semibold text-slate-400 uppercase tracking-wider">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.map((t) => (
                        <tr
                          key={t.id}
                          className="border-b border-white/5 last:border-0 hover:bg-white/3 transition group"
                        >
                          <td className="py-4 pr-4">
                            <p className="font-medium text-white truncate">
                              {t.transactionRef}
                            </p>
                          </td>
                          <td className="py-4 pr-4 text-slate-300">
                            {formatCurrency(t.amount, t.currency)}
                          </td>
                          <td className="py-4 pr-4">
                            <p className="text-sm text-slate-300 truncate">
                              {t.merchant?.name ?? "Unknown merchant"}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {t.country ?? "N/A"} &middot; {t.paymentChannel ?? "N/A"}
                            </p>
                          </td>
                          <td className="py-4 pr-4">{riskBadge(t.riskLevel)}</td>
                          <td className="py-4 pr-4 text-slate-300">
                          {t.riskScore?.toFixed(2) ?? "N/A"}<span className="block text-xs text-slate-400">{t.provenance??"UNMARKED"}</span><RiskExplanation id={t.id}/>
                          </td>
                          <td className="py-4 pr-4">{statusBadge(effectiveReviewStatus(t))}</td>
                          <td className="py-4 pr-4 text-slate-400">
                            {formatDate(t.transactionTimestamp)}
                          </td>
                          <td className="py-4 pr-4 text-right">
                            <div className="flex flex-wrap justify-end items-center gap-2">
  <button
    type="button"
    onClick={() => openInvestigation(t)}
    disabled={(!canInvestigate(t) && !canReopen(t)) || reviewBusy !== null}
    className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-300 transition hover:bg-blue-500/20 disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-500 disabled:cursor-not-allowed"
  >
    {canReopen(t) ? "Reopen" : reviewActionLabel(t)}
  </button>

  {t.acquiredById && (
    <div className="space-y-1 text-xs text-amber-300">
      <p>
        Acquired by {t.acquiredBy?.name ?? "administrator"}
      </p>
      {t.acquiredAt && (
        <p className="text-slate-500">
          {formatDate(t.acquiredAt)}
        </p>
      )}
    </div>
  )}

  {!canInvestigate(t) && (
    <button
      type="button"
      onClick={() => openInvestigation(t)}
      disabled={reviewBusy !== null}
      className="rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-400 hover:bg-white/5"
    >
      View history
    </button>
  )}
</div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {pagination && pagination.totalPages > 1 && (
                <div className="mt-6 flex items-center justify-between">
                  <p className="text-xs text-slate-500">
                    Page {pagination.page} of {pagination.totalPages}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setPage(pagination.page - 1)}
                      disabled={!pagination.hasPreviousPage}
                      className="rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-400 disabled:opacity-50"
                    >
                      Prev
                    </button>
                    <button
                      onClick={() => setPage(pagination.page + 1)}
                      disabled={!pagination.hasNextPage}
                      className="rounded-xl border border-white/10 px-3 py-1.5 text-xs text-slate-400 disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
                      )}
</>
        )}

        {/* Unified review modal */}
        {investigationOpen && investigatingTransaction && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
              onClick={closeInvestigation}
              aria-hidden="true"
            />
            <div className="relative bg-[#0c1424] border border-white/10 rounded-2xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-lg font-bold text-white">Review: {investigatingTransaction.transactionRef}</h2>
                  <p className="text-sm text-slate-400">
                    {formatCurrency(investigatingTransaction.amount, investigatingTransaction.currency)} &middot;
                    {investigatingTransaction.merchant?.name ?? "Unknown merchant"} &middot;
                    {formatDate(investigatingTransaction.transactionTimestamp)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeInvestigation}
                  aria-label="Close review dialog"
                  className="rounded-lg border border-white/10 p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white"
                >
                  <span className="sr-only">Close investigation</span>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <div className="space-y-4">
                  <div className="rounded-xl border border-white/10 bg-[#101b2e] p-4">
                    <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Risk Assessment</h3>
                    <div className="space-y-3">
                      <div className="flex justify-between">
                        <span className="text-sm text-slate-400">Risk Level</span>
                        {riskBadge(investigatingTransaction.riskLevel)}
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm text-slate-400">Risk Score</span>
                        <span className="text-sm font-medium text-white">
                          {investigatingTransaction.riskScore?.toFixed(2) ?? "N/A"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm text-slate-400">Confidence</span>
                        <span className="text-sm font-medium text-white">
                          {investigatingTransaction.confidence?.toFixed(2) ?? "N/A"}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm text-slate-400">Decision</span>
                        <span className="text-sm font-medium text-white">
                          {investigatingTransaction.decision}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-sm text-slate-400">Review Status</span>
                        {statusBadge(effectiveReviewStatus(investigatingTransaction))}
                      </div>
                    </div>
                  </div>

                  {investigatingTransaction.aiExplanation && (
                    <div className="rounded-xl border border-white/10 bg-[#101b2e] p-4">
                      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">AI Explanation</h3>
                      <p className="text-sm text-slate-300 italic">
                        {investigatingTransaction.aiExplanation}
                      </p>
                    </div>
                  )}

                  {investigatingTransaction.decisionReason && (
                    <div className="rounded-xl border border-white/10 bg-[#101b2e] p-4">
                      <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Decision Reason</h3>
                      <p className="text-sm text-slate-300">
                        {investigatingTransaction.decisionReason}
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <div className="rounded-xl border border-white/10 bg-[#101b2e] p-4">
                    <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Fraud Features</h3>
                    {investigatingTransaction.fraudFeatures.length > 0 ? (
                      <ul className="space-y-2">
                        {investigatingTransaction.fraudFeatures.map((f) => (
                          <li key={f.id} className="flex justify-between items-center py-2 border-b border-white/5 last:border-0">
                            <span className="text-sm text-slate-300">{f.signalType}</span>
                            <span className="text-sm text-slate-500">{f.signalValue}</span>
                            <span className="text-xs font-mono text-slate-400">
                              {f.riskContribution.toFixed(2)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-slate-500">No fraud features recorded.</p>
                    )}
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#101b2e] p-4">
                    <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-3">Investigation Notes</h3>
                    {investigatingTransaction.investigationNotes.length > 0 ? (
                      <ul className="space-y-3">
                        {investigatingTransaction.investigationNotes.map((n) => (
                          <li key={n.id} className="rounded-lg border border-white/5 p-3 bg-[#101b2e]/50">
                            <div className="flex justify-between mb-1">
                              <p className="text-xs font-semibold text-slate-300">{n.user.name}</p>
                              <p className="text-xs text-slate-500">{formatDate(n.createdAt)}</p>
                            </div>
                            <p className="text-sm text-slate-300">{n.note}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-slate-500">No investigation notes yet.</p>
                    )}

                    {reviewError && (
  <div
    role="alert"
    className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300"
  >
    {reviewError}
  </div>
)}

{investigatingTransaction.reviewedNote && (
  <div className="mt-4 rounded-lg border border-white/10 p-3">
    <p className="mb-2 text-xs font-semibold text-slate-400">
      Latest review note
    </p>
    <p className="text-sm text-slate-300">
      {investigatingTransaction.reviewedNote}
    </p>
  </div>
)}

{investigatingTransaction.acquiredById && (
  <div className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-300">
    <p className="font-semibold">
      Acquired by {investigatingTransaction.acquiredBy?.name ?? "administrator"}
    </p>

    {investigatingTransaction.acquiredAt && (
      <p className="mt-1 text-xs">
        Acquired at {formatDate(investigatingTransaction.acquiredAt)}
      </p>
    )}

    <p className="mt-2 text-xs">
      Investigation history is read-only while administrator ownership remains in effect.
    </p>
  </div>
)}

{canReopen(investigatingTransaction) ? (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      void submitUnifiedReview("reopen");
    }}
    className="mt-4 space-y-3"
  >
    <div className="rounded-lg border border-blue-500/20 bg-blue-500/10 p-3">
      <p className="text-sm font-semibold text-blue-300">
        Reopen LOW transaction
      </p>

      <p className="mt-1 text-xs text-slate-400">
        Start an investigation without changing the risk
        classification or fraud decision.
      </p>
    </div>

    <label
      htmlFor="reopening-reason"
      className="block text-xs font-semibold uppercase tracking-wider text-slate-400"
    >
      Reason for reopening
    </label>

    <textarea
      id="reopening-reason"
      value={noteForm.note}
      onChange={(e) =>
        setNoteForm({ ...noteForm, note: e.target.value })
      }
      rows={4}
      maxLength={1000}
      disabled={reviewBusy !== null}
      placeholder="Explain why this transaction requires investigation..."
      className="w-full rounded-lg border border-white/10 bg-[#080d18] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
    />

    <p className="text-right text-xs text-slate-500">
      {noteForm.note.length}/1000
    </p>

    <button
      type="submit"
      disabled={reviewBusy !== null || !noteForm.note.trim()}
      className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
    >
      {reviewBusy === "reopen"
        ? "Reopening..."
        : "Reopen and investigate"}
    </button>

    <button
      type="button"
      onClick={closeInvestigation}
      disabled={reviewBusy !== null}
      className="w-full rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-300 hover:bg-white/5 disabled:opacity-50"
    >
      Cancel
    </button>
  </form>
) : canInvestigate(investigatingTransaction) ? (
  <form
    onSubmit={(e) => {
      e.preventDefault();
      void submitUnifiedReview("save");
    }}
    className="mt-4 space-y-3"
  >
    <label
      htmlFor="unified-review-note"
      className="block text-xs font-semibold text-slate-400 uppercase tracking-wider"
    >
      Review note
    </label>

    <textarea
      id="unified-review-note"
      value={noteForm.note}
      onChange={(e) =>
        setNoteForm({ ...noteForm, note: e.target.value })
      }
      rows={4}
      maxLength={1000}
      disabled={reviewBusy !== null}
      placeholder="Record your findings and recommended action..."
      className="w-full rounded-lg border border-white/10 bg-[#080d18] px-3 py-2 text-sm text-white outline-none focus:border-blue-500/50"
    />

    <p className="text-right text-xs text-slate-500">
      {noteForm.note.length}/1000
    </p>

    {!canCloseReview(investigatingTransaction) && (
      <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-300">
        High and critical risk transactions require Tenant Administrator resolution.
      </p>
    )}

    <button
      type="submit"
      disabled={reviewBusy !== null || !noteForm.note.trim()}
      className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
    >
      {reviewBusy === "save" ? "Saving..." : "Save note"}
    </button>

    <button
      type="button"
      onClick={() => void submitUnifiedReview("close")}
      disabled={
        reviewBusy !== null ||
        !noteForm.note.trim() ||
        !canCloseReview(investigatingTransaction)
      }
      className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed"
    >
      {reviewBusy === "close" ? "Closing..." : "Close review"}
    </button>

    <button
      type="button"
      onClick={() => void submitUnifiedReview("escalate")}
      disabled={reviewBusy !== null || !noteForm.note.trim()}
      className="w-full rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-50"
    >
      {reviewBusy === "escalate"
        ? "Escalating..."
        : "Escalate to administrator"}
    </button>

    <button
      type="button"
      onClick={closeInvestigation}
      disabled={reviewBusy !== null}
      className="w-full rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-300 hover:bg-white/5 disabled:opacity-50"
    >
      Cancel
    </button>
  </form>
) : (
  <p className="mt-4 rounded-lg border border-white/10 p-3 text-xs text-slate-400">
    This transaction is available for read-only inspection.
  </p>
)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </main>
  );
}

