"use client";

import { useCallback, useEffect, useState } from "react";
import ModelHealth from "../model-health";
import TransactionAnalytics from "../transaction-analytics";
import TransactionRecords from "../transaction-records";
import ProfileDropdown from "../profile-dropdown";
import {
  Activity,
  ArrowUpRight,
  Building2,
  CreditCard,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";

interface MerchantUser {
  phoneLoginEnabled?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  orgId: string;
}

interface MerchantTransaction {
  id: string;
  transactionRef: string;
  merchantId: string;
  merchant?: {
    id: string;
    name: string;
  } | null;
  amount: string | number;
  currency: string;
  riskLevel: string | null;
  riskScore: number | null;
  decision: string | null;
  reviewStatus: string;
  transactionTimestamp: string;
}

interface TransactionResponse {
  data: MerchantTransaction[];
  pagination: {
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  };
}

interface MerchantStats {
  totalTransactions: number;
  risk: {
    low: number;
    medium: number;
    high: number;
    critical: number;
    unclassified: number;
  };
}

function formatAmount(amount: string | number, currency: string) {
  const value = Number(amount);

  if (!Number.isFinite(value)) {
    return `${amount} ${currency}`;
  }

  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).format(value);
  } catch {
    return `${value.toLocaleString()} ${currency}`;
  }
}

function riskStyle(risk: string | null) {
  switch (risk) {
    case "CRITICAL":
      return "bg-red-500/10 text-red-300 border-red-500/20";
    case "HIGH":
      return "bg-orange-500/10 text-orange-300 border-orange-500/20";
    case "MEDIUM":
      return "bg-amber-500/10 text-amber-300 border-amber-500/20";
    case "LOW":
      return "bg-emerald-500/10 text-emerald-300 border-emerald-500/20";
    default:
      return "bg-slate-500/10 text-slate-300 border-slate-500/20";
  }
}

export default function MerchantDashboard() {
  const [recordsVersion, setRecordsVersion] = useState(0);
  const [user, setUser] = useState<MerchantUser | null>(null);
  
  
  
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    const response = await fetch("/api/auth/me", { cache: "no-store" });

    if (response.status === 401 || response.status === 403) {
      window.location.replace("/");
      return;
    }

    if (!response.ok) {
      throw new Error("Unable to verify your session.");
    }

    const result = await response.json();
    const authenticatedUser = result.user as MerchantUser;

    if (
      authenticatedUser?.role !== "MERCHANT_OWNER" ||
      typeof authenticatedUser.orgId !== "string"
    ) {
      window.location.replace("/");
      return;
    }

    setUser(authenticatedUser);
  }, []);

  

  

  const loadDashboard = useCallback(async () => {
    setError(null);

    try {
      await loadSession();
      
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load dashboard.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadSession]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setRecordsVersion(value => value + 1);
    await loadDashboard();
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });

      if (!response.ok) {
        throw new Error("Unable to sign out. Please try again.");
      }

      window.location.replace("/");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to sign out.",
      );
      setLoggingOut(false);
    }
  };

  

  

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-300">
        <RefreshCw className="mr-3 h-5 w-5 animate-spin" />
        Loading merchant dashboard...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="border-b border-white/10 bg-slate-900/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5 sm:px-9">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-blue-500/10 p-3">
              <Building2 className="h-6 w-6 text-blue-400" />
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
                FraudSentinel
              </p>
              <h1 className="text-xl font-semibold">
                Merchant Owner Dashboard
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </button>

            <ProfileDropdown
                phoneLoginEnabled={user?.phoneLoginEnabled}
              name={user?.name}
              email={user?.email}
              role="Merchant Owner"
              loggingOut={loggingOut}
              onLogout={handleLogout}
            />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-9 sm:px-9">
        <div className="mb-8">
          <p className="text-sm text-slate-400">
            Monitor transactions belonging to your assigned merchants.
          </p>
          <h2 className="mt-2 text-2xl font-semibold">
            Welcome{user?.name ? `, ${user.name}` : ""}
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Your account has read-only access to merchant transaction data.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-500/20 bg-red-500/10 px-5 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        <div className="mb-8 space-y-6">
          <TransactionAnalytics merchantFilterLocked />
          <ModelHealth />
        </div>

        <TransactionRecords refreshKey={recordsVersion} title="Merchant transactions" />
      </main>
    </div>
  );
}
