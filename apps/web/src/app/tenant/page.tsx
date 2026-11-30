
"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import EscalationManagement from "./escalation-management";
import AdminAuditLink from "../admin-audit-link";
import TransactionRecords from "../transaction-records";
import MerchantRecords from "./merchant-records";
import ModelHealth from "../model-health";
import ProfileDropdown from "../profile-dropdown";
import PriorityAlerts from "../priority-alerts";
import TransactionAnalytics from "../transaction-analytics";
import RiskThresholds from "./risk-thresholds";
import {
  Activity,
  ArrowRight,
  Building2,
  CircleCheck,
  Clock3,
  LayoutDashboard,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Users,
  UserCheck,
  UserX,
} from "lucide-react";

interface TenantUser {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: "ADMIN" | "ANALYST" | "MERCHANT_OWNER" | "VIEWER";
  phone: string | null;
  avatar: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface TenantAdmin {
  phoneLoginEnabled?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  orgId: string;
}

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
}

interface UsersResponse {
  users: TenantUser[];
}

export default function TenantDashboardPage() {
  const [recordsVersion, setRecordsVersion] = useState(0);
  const [user, setUser] = useState<TenantAdmin | null>(null);
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [escalations, setEscalations] = useState<Escalation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");

  const loadDashboard = useCallback(async () => {
    setError("");

    try {
      const [sessionResponse, usersResponse, escalationsResponse] = await Promise.all([
        fetch("/api/tenant/me", { cache: "no-store" }),
        fetch("/api/users", { cache: "no-store" }),
        fetch("/api/escalations", { cache: "no-store" }),
      ]);

      if (
        sessionResponse.status === 401 ||
        usersResponse.status === 401 ||
        escalationsResponse.status === 401
      ) {
        window.location.replace("/");
        return;
      }

      if (
        sessionResponse.status === 403 ||
        usersResponse.status === 403
      ) {
        setError(
          "You do not have permission to access tenant administration.",
        );
        return;
      }

      if (!sessionResponse.ok || !usersResponse.ok) {
        throw new Error("Unable to load tenant dashboard information.");
      }

      const escalationsData = escalationsResponse.ok
        ? await escalationsResponse.json()
        : { data: [] };

      const sessionData = await sessionResponse.json();
      const usersData = (await usersResponse.json()) as UsersResponse;

      const currentUser = sessionData.user as TenantAdmin;

      if (
        currentUser.role !== "ADMIN" ||
        typeof currentUser.orgId !== "string"
      ) {
        window.location.replace("/");
        return;
      }

      if (!Array.isArray(usersData.users)) {
        throw new Error("Invalid user service response.");
      }

      setUser(currentUser);
      setUsers(usersData.users);
      setEscalations(Array.isArray(escalationsData.data) ? escalationsData.data : []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while loading the dashboard.",
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function startLoading() {
      await Promise.resolve();

      if (!cancelled) {
        await loadDashboard();
        if (!cancelled) setLoading(false);
      }
    }

    void startLoading();

    return () => {
      cancelled = true;
    };
  }, [loadDashboard]);

  async function handleRefresh() {
    if (refreshing) return;

    setRefreshing(true);
    setRecordsVersion(value => value + 1);

    try {
      await loadDashboard();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;

    setLoggingOut(true);
    setError("");

    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });

      if (!response.ok) {
        const result = await response.json().catch(() => null);

        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to sign out. Please try again.",
        );
      }

      window.location.replace("/");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to sign out. Please try again.",
      );
      setLoggingOut(false);
    }
  }

  const activeUsers = users.filter((item) => item.isActive).length;
  const inactiveUsers = users.length - activeUsers;

  const roleCounts = {
    ANALYST: users.filter((item) => item.role === "ANALYST").length,
    MERCHANT_OWNER: users.filter(
      (item) => item.role === "MERCHANT_OWNER",
    ).length,
    VIEWER: users.filter((item) => item.role === "VIEWER").length,
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080d18] text-white">
        <div className="text-center">
          <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-blue-500/30 border-t-blue-500" />
          <p className="text-sm text-slate-400">
            Loading tenant administration...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#080d18] text-white">
      <div className="flex min-h-screen">


        <section className="min-w-0 flex-1">
          <header className="flex min-h-20 flex-wrap items-center justify-between gap-4 border-b border-white/10 bg-[#0c1424] px-6 py-4 sm:px-9">
            <div>
              <p className="text-xs text-slate-500">
                FraudSentinel / Organisation
              </p>
              <h1 className="mt-1 text-lg font-semibold">
                Tenant Control Centre
              </h1>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                aria-label="Refresh dashboard"
                className="rounded-lg border border-white/10 p-2.5 text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
              </button>
              <div className="lg:hidden"><AdminAuditLink tenant /></div>
              <ProfileDropdown
                phoneLoginEnabled={user?.phoneLoginEnabled}
                name={user?.name}
                email={user?.email}
                role="Organisation Admin"
                loggingOut={loggingOut}
                onLogout={handleLogout}
              />
            </div>
          </header>

          <div className="mx-auto max-w-7xl px-6 py-9 sm:px-9">
            <div className="mb-9 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
              <div>
                <p className="text-sm font-medium text-blue-400">
                  ORGANISATION OVERVIEW
                </p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight">
                  Welcome back, {user?.name?.split(" ")[0]}.
                </h2>
                <p className="mt-2 text-sm text-slate-400">
                  Manage your organisation&apos;s users and access to
                  FraudSentinel.
                </p>
              </div>

              <Link
                href="/tenant/users"
                className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500"
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                Manage users
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>

            <div className="mb-8 space-y-6">
              <TransactionAnalytics />
              <ModelHealth detailHref="/tenant/model-health" />
            </div>

            {error && (
              <div
                role="alert"
                className="mb-6 rounded-xl border border-red-500/20 bg-red-500/10 px-5 py-4 text-sm text-red-300"
              >
                {error}
              </div>
            )}

            <div className="mb-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
              <button type="button" onClick={() => window.location.assign("/tenant/users?status=ALL")} className="rounded-2xl border border-white/10 bg-[#101b2e] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Total users</p>
                  <Users className="h-5 w-5 text-blue-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold tabular-nums">
                  {users.length}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Accounts in your organisation
                </p>
              </button>

              <button type="button" onClick={() => window.location.assign("/tenant/users?status=ACTIVE")} className="rounded-2xl border border-white/10 bg-[#101b2e] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Active users</p>
                  <UserCheck className="h-5 w-5 text-emerald-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold tabular-nums">
                  {activeUsers}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Accounts with platform access
                </p>
              </button>

              <button type="button" onClick={() => window.location.assign("/tenant/users?status=INACTIVE")} className="rounded-2xl border border-white/10 bg-[#101b2e] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Inactive users</p>
                  <UserX className="h-5 w-5 text-amber-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold tabular-nums">
                  {inactiveUsers}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Deactivated accounts
                </p>
              </button>

              <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-6">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Tenant role</p>
                  <ShieldCheck className="h-5 w-5 text-purple-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-2xl font-bold">ADMIN</p>
                <p className="mt-2 text-xs text-slate-500">
                  Organisation administrator
                </p>
              </div>
            </div>

            <div className="grid gap-6 xl:grid-cols-3">
              <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-6 xl:col-span-2">
                <div className="mb-6 flex items-center justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">
                      User composition
                    </h3>
                    <p className="mt-1 text-sm text-slate-400">
                      Accounts grouped by assigned role.
                    </p>
                  </div>
                  <Users className="h-5 w-5 text-slate-500" aria-hidden="true" />
                </div>

                <div className="space-y-5">
                  {(
                    [
                      ["Analysts", roleCounts.ANALYST],
                      ["Merchant owners", roleCounts.MERCHANT_OWNER],
                      ["Viewers", roleCounts.VIEWER],
                    ] as const
                  ).map(([label, count]) => (
                    <button type="button" className="block w-full text-left focus-visible:outline-2 focus-visible:outline-blue-400" key={label} onClick={() => window.location.assign('/tenant/users?role=' + ({ Analysts: 'ANALYST', 'Merchant owners': 'MERCHANT_OWNER', Viewers: 'VIEWER' }[label]))}>
                      <div className="mb-2 flex justify-between text-sm">
                        <span className="text-slate-300">{label}</span>
                        <span className="font-medium tabular-nums text-white">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-white/5">
                        <div
                          className="h-full rounded-full bg-blue-500 transition-all"
                          style={{
                            width: `${
                              users.length
                                ? (count / users.length) * 100
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </button>
                  ))}
                </div>

                <Link
                  href="/tenant/users"
                  className="mt-7 inline-flex items-center gap-2 text-sm font-medium text-blue-400 transition hover:text-blue-300"
                >
                  View all users
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-6">
                <div className="mb-6 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10">
                    <ShieldCheck className="h-5 w-5 text-blue-400" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="font-semibold">Access control</h3>
                    <p className="text-xs text-slate-500">
                      Organisation security
                    </p>
                  </div>
                </div>

                <div className="space-y-4 text-sm">
                  <div className="flex items-center gap-3">
                    <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    <span className="text-slate-300">
                      Tenant-scoped user access
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    <span className="text-slate-300">
                      Role-based permissions
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <CircleCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    <span className="text-slate-300">
                      Protected administrator account
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Clock3 className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
                    <span className="text-slate-300">
                      Session-based authentication
                    </span>
                  </div>
                </div>

                <div className="mt-7 rounded-xl border border-blue-500/15 bg-blue-500/5 p-4">
                  <p className="text-xs leading-5 text-slate-400">
                    Your organisation administrator can manage analysts,
                    merchant owners and viewers. Platform administrator
                    privileges remain separate.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-[#101b2e] p-6">
              <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                <div>
                  <h3 className="text-lg font-semibold">
                    Recent organisation accounts
                  </h3>
                  <p className="mt-1 text-sm text-slate-400">
                    The latest five accounts created in your organisation.
                  </p>
                </div>

                <Link
                  href="/tenant/users"
                  className="inline-flex items-center gap-2 text-sm font-medium text-blue-400 hover:text-blue-300"
                >
                  Manage all
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>

              {users.length === 0 ? (
                <div className="mt-6 rounded-xl border border-dashed border-white/10 py-10 text-center">
                  <Users className="mx-auto mb-3 h-8 w-8 text-slate-600" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-300">
                    No organisation users found
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Create your first analyst, merchant owner or viewer.
                  </p>
                </div>
              ) : (
                <div className="mt-6 overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-500">
                        <th className="pb-3 pr-4 font-medium">User</th>
                        <th className="pb-3 pr-4 font-medium">Role</th>
                        <th className="pb-3 pr-4 font-medium">Status</th>
                        <th className="pb-3 font-medium">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...users]
                        .sort(
                          (a, b) =>
                            new Date(b.createdAt).getTime() -
                            new Date(a.createdAt).getTime(),
                        )
                        .slice(0, 5)
                        .map((item) => (
                          <tr
                            key={item.id}
                            className="border-b border-white/5 last:border-0"
                          >
                            <td className="py-4 pr-4">
                              <p className="font-medium text-white">
                                {item.name}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                {item.email}
                              </p>
                            </td>
                            <td className="py-4 pr-4 text-slate-300">
                              {item.role.replaceAll("_", " ")}
                            </td>
                            <td className="py-4 pr-4">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                                  item.isActive
                                    ? "bg-emerald-500/10 text-emerald-400"
                                    : "bg-amber-500/10 text-amber-400"
                                }`}
                              >
                                {item.isActive ? "Active" : "Inactive"}
                              </span>
                            </td>
                            <td className="py-4 text-slate-400">
                              {new Intl.DateTimeFormat("en-GB", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              }).format(new Date(item.createdAt))}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <TransactionRecords
              refreshKey={recordsVersion}
              administratorId={user?.role === "ADMIN" ? user.id : undefined}
              onReviewChanged={() => {
                setRecordsVersion((value) => value + 1);
                void loadDashboard();
              }}
            />
            <MerchantRecords refreshKey={recordsVersion} />
            <PriorityAlerts />
            <RiskThresholds />
            <EscalationManagement
              key={JSON.stringify(escalations)}
              initialEscalations={escalations}
              administratorId={user?.role === "ADMIN" ? user.id : undefined}
              onDecisionChanged={() => {
                setRecordsVersion(value => value + 1);
                void loadDashboard();
              }}
            />
          </div>
        </section>
      </div>
    </main>
  );
}
