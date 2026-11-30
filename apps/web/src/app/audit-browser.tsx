"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";

interface AuditActor {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface AuditOrganisation {
  id: string;
  name: string;
  slug: string;
}

interface AuditRecord {
  id: string;
  orgId: string | null;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  user: AuditActor | null;
  org: AuditOrganisation | null;
}

interface AuditPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

interface AuditResponse {
  data: AuditRecord[];
  pagination: AuditPagination;
  message?: string;
}

interface AuditFilters {
  orgId: string;
  actorId: string;
  search: string;
  action: string;
  entity: string;
  from: string;
  to: string;
}

const emptyFilters: AuditFilters = {
  orgId: "",
  actorId: "",
  search: "",
  action: "",
  entity: "",
  from: "",
  to: "",
};

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Invalid date";
  }

  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatJson(value: unknown): string {
  if (value === null || value === undefined) {
    return "No additional metadata was recorded.";
  }

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "Metadata could not be displayed.";
  }
}

function formatLabel(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

type AuditCategory = "ALL" | "USER" | "TRANSACTION" | "SYSTEM";

const auditCategories: {
  value: AuditCategory;
  label: string;
  description: string;
}[] = [
  { value: "ALL", label: "All activity", description: "All recorded audit events" },
  {
    value: "USER",
    label: "User Activity",
    description: "User accounts and tenant administration",
  },
  {
    value: "TRANSACTION",
    label: "Transaction Audit",
    description: "Scoring, reviews, investigations and escalations",
  },
  {
    value: "SYSTEM",
    label: "System Audit",
    description: "Platform settings and fraud threshold changes",
  },
];
export default function AuditBrowser({ tenant = false }: { tenant?: boolean }) {
  const requestVersion = useRef(0);
  const [organisations, setOrganisations] = useState<AuditOrganisation[]>([]);
  const [category, setCategory] = useState<AuditCategory>("ALL");
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [pagination, setPagination] = useState<AuditPagination>({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  });

  const [filters, setFilters] = useState<AuditFilters>(emptyFilters);
  const [appliedFilters, setAppliedFilters] =
    useState<AuditFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(
    null,
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadAuditLogs = useCallback(async () => {
    const request = ++requestVersion.current;
    setLoading(true);
    setError("");

    try {
      const sessionResponse = await fetch("/api/auth/me", {
        cache: "no-store",
      });
      if (request !== requestVersion.current) return;

      if (
        sessionResponse.status === 401 ||
        sessionResponse.status === 403
      ) {
        window.location.replace("/");
        return;
      }

      if (!sessionResponse.ok) {
        throw new Error("Unable to verify your administrator session.");
      }

      const sessionData = await sessionResponse.json();
      const currentUser = sessionData.user;

      if (
        tenant ? (currentUser?.role !== "ADMIN" || typeof currentUser?.orgId !== "string") : (currentUser?.role !== "SUPER_ADMIN" || currentUser?.orgId !== null)
      ) {
        window.location.replace("/");
        return;
      }

      if (!tenant) {
        const response = await fetch("/api/tenants", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to load organisation filters.");
        const body = await response.json(); setOrganisations(body.tenants ?? []);
      }
      const query = new URLSearchParams({
        page: String(page),
        pageSize: "25",
      });

      if (category !== "ALL") query.set("category", category);
      for (const [key, value] of Object.entries(appliedFilters)) {
        if (value.trim()) {
          if (key === "orgId" && value === "PLATFORM") query.set("scope", "PLATFORM");
          else if (!(tenant && key === "orgId")) query.set(key, value.trim());
        }
      }

      const response = await fetch(`/api/audit-logs?${query.toString()}`, {
        cache: "no-store",
      });
      if (request !== requestVersion.current) return;

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      const result: AuditResponse = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result.message === "string"
            ? result.message
            : "Unable to retrieve audit records.",
        );
      }

      if (
        !Array.isArray(result.data) ||
        !result.pagination ||
        typeof result.pagination.total !== "number"
      ) {
        throw new Error("The audit logs service returned an invalid response.");
      }

      if (request !== requestVersion.current) return;
      setRecords(result.data);
      setPagination(result.pagination);

      setSelectedRecordId((current) =>
        current && result.data.some((record) => record.id === current)
          ? current
          : null,
      );
    } catch (err) {
      if (request !== requestVersion.current) return;
      setRecords([]);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while loading audit records.",
      );
    } finally {
      if (request === requestVersion.current) setLoading(false);
    }
  }, [appliedFilters, category, page, tenant]);

  useEffect(() => {
    let cancelled = false;

    const startLoading = async () => {
      await Promise.resolve();

      if (!cancelled) {
        await loadAuditLogs();
      }
    };

    void startLoading();

    return () => {
      cancelled = true;
      requestVersion.current++;
    };
  }, [loadAuditLogs, refreshKey]);

  function updateFilter(key: keyof AuditFilters, value: string) {
    setFilters((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function applyFilters(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSelectedRecordId(null);
    setAppliedFilters({ ...filters });
  }

  function changeCategory(nextCategory: AuditCategory) {
    if (nextCategory === category) return;

    setCategory(nextCategory);
    setFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setPage(1);
    setSelectedRecordId(null);
    setRecords([]);
    setPagination({
      page: 1,
      pageSize: 25,
      total: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  }
  function clearFilters() {
    setFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setPage(1);
    setSelectedRecordId(null);
  }

  const selectedRecord =
    records.find((record) => record.id === selectedRecordId) ?? null;

  if (loading && records.length === 0 && !error) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#070d18] text-slate-300">
        <div className="flex items-center gap-3">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
          Loading audit activity...
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#070d18] px-4 py-8 text-slate-100 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-7xl space-y-8">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href={tenant ? "/tenant" : "/dashboard"}
              className="mb-5 inline-flex items-center gap-2 text-sm text-slate-400 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to dashboard
            </Link>

            <div className="flex items-center gap-3">
              <div className="rounded-xl border border-blue-400/20 bg-blue-400/10 p-3">
                <Activity
                  className="h-6 w-6 text-blue-400"
                  aria-hidden="true"
                />
              </div>

              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Audit Logs
                </h1>
                <p className="mt-1 text-sm text-slate-400">
                  {tenant ? "Review your organisation’s recorded activity." : "Review platform-wide administrative and system activity."}
                </p>
              </div>
            </div>
          </div>

          <span className="flex w-fit items-center gap-2 rounded-full border border-blue-400/20 bg-blue-400/10 px-3 py-1.5 text-xs font-medium text-blue-300">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {tenant ? "Tenant administrator" : "Super administrator"}
          </span>
        </header>

        <nav
          aria-label="Audit categories"
          className="grid gap-3 md:grid-cols-3"
        >
          {auditCategories.map((item) => {
            const active = category === item.value;

            return (
              <button
                key={item.value}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => changeCategory(item.value)}
                className={`rounded-2xl border p-5 text-left transition-colors ${
                  active
                    ? "border-blue-400/40 bg-blue-500/10 ring-1 ring-blue-400/20"
                    : "border-white/10 bg-[#0c1424] hover:border-white/20 hover:bg-[#101b2e]"
                }`}
              >
                <div
                  className={`text-sm font-semibold ${
                    active ? "text-blue-300" : "text-slate-200"
                  }`}
                >
                  {item.label}
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-400">
                  {item.description}
                </p>
              </button>
            );
          })}
        </nav>
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        <section className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-5">
            <div className="flex items-center gap-2 text-sm text-slate-400">
              <Activity className="h-4 w-4" aria-hidden="true" />
              Matching audit records
            </div>
            <p className="mt-3 text-3xl font-semibold tabular-nums">
              {pagination.total.toLocaleString("en-GB")}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Records matching the current filters
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-5">
            <div className="flex items-center gap-2 text-sm text-slate-400">
              <Clock3 className="h-4 w-4" aria-hidden="true" />
              Current page
            </div>
            <p className="mt-3 text-3xl font-semibold tabular-nums">
              {pagination.totalPages > 0 ? pagination.page : 0}
              <span className="ml-2 text-lg font-normal text-slate-500">
                / {pagination.totalPages}
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Up to {pagination.pageSize} records per page
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-white/10 bg-[#0c1424]">
          <div className="flex flex-col gap-3 border-b border-white/10 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold">Find audit events</h2>
              <p className="mt-1 text-sm text-slate-400">
                {tenant ? 'Search and filter your organisation’s audit history.' : 'Search and filter the platform audit history.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setRefreshKey((current) => current + 1)}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition-colors hover:bg-white/5 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          </div>

          <form onSubmit={applyFilters} className="space-y-5 p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              {!tenant && <label className="block text-sm text-slate-300">Organisation
                <select aria-label="Organisation filter" value={filters.orgId} onChange={event => updateFilter("orgId", event.target.value)} className="mt-2 w-full rounded-lg border border-white/10 bg-slate-950 p-3">
                  <option value="">All organisations</option><option value="PLATFORM">Platform-level events</option>
                  {organisations.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
                </select></label>}
              <label className="block text-sm text-slate-300">User ID
                <input value={filters.actorId} onChange={event => updateFilter("actorId", event.target.value)} placeholder="All users, or an exact user ID" className="mt-2 w-full rounded-lg border border-white/10 bg-slate-950 p-3" />
              </label>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="md:col-span-2">
                <label
                  htmlFor="audit-search"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Search activity
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                    aria-hidden="true"
                  />
                  <input
                    id="audit-search"
                    type="search"
                    value={filters.search}
                    onChange={(event) =>
                      updateFilter("search", event.target.value)
                    }
                    placeholder="Search actions, entities, actors or organisations..."
                    maxLength={200}
                    className="w-full rounded-xl border border-white/10 bg-[#070d18] py-3 pl-10 pr-4 text-sm text-white outline-none transition-colors placeholder:text-slate-600 focus:border-blue-400/50"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="audit-action"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Action
                </label>
                <input
                  id="audit-action"
                  type="text"
                  value={filters.action}
                  onChange={(event) =>
                    updateFilter("action", event.target.value)
                  }
                  placeholder="e.g. PLATFORM_SETTING_UPDATED"
                  maxLength={100}
                  className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors placeholder:text-slate-600 focus:border-blue-400/50"
                />
              </div>

              <div>
                <label
                  htmlFor="audit-entity"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Resource / entity
                </label>
                <input
                  id="audit-entity"
                  type="text"
                  value={filters.entity}
                  onChange={(event) =>
                    updateFilter("entity", event.target.value)
                  }
                  placeholder="e.g. PlatformSetting"
                  maxLength={100}
                  className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors placeholder:text-slate-600 focus:border-blue-400/50"
                />
              </div>

              <div>
                <label
                  htmlFor="audit-from"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  From date
                </label>
                <input
                  id="audit-from"
                  type="date"
                  value={filters.from}
                  onChange={(event) =>
                    updateFilter("from", event.target.value)
                  }
                  className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors focus:border-blue-400/50"
                />
              </div>

              <div>
                <label
                  htmlFor="audit-to"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  To date
                </label>
                <input
                  id="audit-to"
                  type="date"
                  value={filters.to}
                  onChange={(event) =>
                    updateFilter("to", event.target.value)
                  }
                  min={filters.from || undefined}
                  className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors focus:border-blue-400/50"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 pt-5">
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-lg border border-white/10 px-4 py-2.5 text-sm text-slate-300 transition-colors hover:bg-white/5"
              >
                Clear filters
              </button>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Filter className="h-4 w-4" aria-hidden="true" />
                Apply filters
              </button>
            </div>
          </form>
        </section>

        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1424]">
          <div className="flex flex-col gap-2 border-b border-white/10 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold">Audit history</h2>
              <p className="mt-1 text-sm text-slate-400">
                Select an event to inspect its recorded metadata.
              </p>
            </div>
            <span className="text-xs text-slate-500">
              Read-only audit records
            </span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-3 px-6 py-16 text-sm text-slate-400">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
              Loading records...
            </div>
          ) : records.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <Activity className="mx-auto h-8 w-8 text-slate-600" />
              <p className="mt-3 text-sm font-medium text-slate-300">
                No audit records found
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Try changing your search terms or filters.
              </p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="bg-white/[0.025] text-xs uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-6 py-4 font-medium">Timestamp</th>
                      <th className="px-6 py-4 font-medium">Action</th>
                      <th className="px-6 py-4 font-medium">Resource</th>
                      <th className="px-6 py-4 font-medium">Actor</th>
                      <th className="px-6 py-4 font-medium">Organisation</th>
                      <th className="px-6 py-4 font-medium">IP address</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-white/5">
                    {records.map((record) => {
                      const selected = selectedRecordId === record.id;

                      return (
                        <tr
                          key={record.id}
                          onClick={() =>
                            setSelectedRecordId(selected ? null : record.id)
                          }
                          onKeyDown={(event) => {
                            if (
                              event.key === "Enter" ||
                              event.key === " "
                            ) {
                              event.preventDefault();
                              setSelectedRecordId(
                                selected ? null : record.id,
                              );
                            }
                          }}
                          tabIndex={0}
                          aria-expanded={selected}
                          className={`cursor-pointer transition-colors hover:bg-white/[0.035] focus:bg-white/[0.035] focus:outline-none ${
                            selected ? "bg-blue-500/[0.07]" : ""
                          }`}
                        >
                          <td className="whitespace-nowrap px-6 py-4 text-slate-400">
                            {formatDate(record.createdAt)}
                          </td>
                          <td className="px-6 py-4">
                            <span className="inline-flex rounded-md border border-blue-400/20 bg-blue-400/10 px-2.5 py-1 text-xs font-medium text-blue-300">
                              {formatLabel(record.action)}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <p className="font-medium text-slate-200">
                              {record.entity}
                            </p>
                            <p className="mt-1 max-w-[180px] truncate text-xs text-slate-500">
                              {record.entityId ?? "No entity ID"}
                            </p>
                          </td>
                          <td className="px-6 py-4">
                            <p className="text-slate-200">
                              {record.user?.name ?? "System / unavailable"}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {record.user?.email ?? "No actor email"}
                            </p>
                          </td>
                          <td className="px-6 py-4 text-slate-300">
                            {record.org?.name ?? "Platform"}
                          </td>
                          <td className="px-6 py-4 text-slate-400">
                            {record.ipAddress ?? "Unavailable"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {selectedRecord && (
                <div className="border-t border-blue-400/20 bg-blue-500/[0.035] p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wider text-blue-300">
                        Selected audit event
                      </p>
                      <h3 className="mt-2 text-lg font-semibold text-white">
                        {formatLabel(selectedRecord.action)}
                      </h3>
                      <p className="mt-1 text-sm text-slate-400">
                        {selectedRecord.entity}
                        {selectedRecord.entityId
                          ? ` · ${selectedRecord.entityId}`
                          : ""}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedRecordId(null)}
                      className="w-fit rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300 hover:bg-white/5"
                    >
                      Close details
                    </button>
                  </div>

                  <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <p className="text-xs text-slate-500">Actor</p>
                      <p className="mt-1 text-sm text-slate-200">
                        {selectedRecord.user?.name ?? "System / unavailable"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {selectedRecord.user?.email ?? "No actor email"}
                      </p>
                      {selectedRecord.userId && <button type="button" className="mt-2 text-xs text-blue-300" onClick={() => {
                        const next = { ...appliedFilters, actorId: selectedRecord.userId! };
                        setFilters(next); setAppliedFilters(next); setPage(1); setSelectedRecordId(null);
                      }}>Filter this actor ({selectedRecord.userId})</button>}
                      {selectedRecord.user?.role && (
                        <p className="mt-1 text-xs text-slate-500">
                          {formatLabel(selectedRecord.user.role)}
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Organisation</p>
                      <p className="mt-1 text-sm text-slate-200">
                        {selectedRecord.org?.name ?? "Platform-level event"}
                      </p>
                      {selectedRecord.org?.slug && (
                        <p className="text-xs text-slate-500">
                          {selectedRecord.org.slug}
                        </p>
                      )}
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Recorded at</p>
                      <p className="mt-1 text-sm text-slate-200">
                        {formatDate(selectedRecord.createdAt)}
                      </p>
                      <p className="text-xs text-slate-500">
                        IP: {selectedRecord.ipAddress ?? "Unavailable"}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6">
                    <h4 className="text-sm font-semibold text-slate-200">
                      Event metadata
                    </h4>
                    <pre className="mt-3 max-h-96 overflow-auto rounded-xl border border-white/10 bg-[#070d18] p-4 text-xs leading-6 text-slate-300">
                      {formatJson(selectedRecord.metadata)}
                    </pre>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-3 border-t border-white/10 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-500">
                  Showing {records.length} of{" "}
                  {pagination.total.toLocaleString("en-GB")} matching records
                </p>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setPage((current) => Math.max(1, current - 1));
                      setSelectedRecordId(null);
                    }}
                    disabled={!pagination.hasPreviousPage || loading}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    Previous
                  </button>

                  <span className="text-xs tabular-nums text-slate-400">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() => {
                      setPage((current) => current + 1);
                      setSelectedRecordId(null);
                    }}
                    disabled={!pagination.hasNextPage || loading}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        <p className="pb-4 text-center text-xs text-slate-600">
          FraudSentinel {tenant ? 'tenant' : 'platform'} administration · Audit records are read-only
        </p>
      </div>
    </main>
  );
}


