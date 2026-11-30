"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ListChecks,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import TransactionRecords from "../../transaction-records";

interface AdministratorSession {
  id: string;
  name: string;
  role: "ADMIN";
  orgId: string;
}

export default function TenantInvestigationsPage() {
  const [administrator, setAdministrator] =
    useState<AdministratorSession | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [sessionVersion, setSessionVersion] = useState(0);
  const [recordsVersion, setRecordsVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadSession() {
      setLoading(true);
      setError("");
      setAdministrator(null);

      try {
        const response = await fetch("/api/tenant/me", {
          cache: "no-store",
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        if (response.status === 401) {
          window.location.replace("/api/auth/session-expired");
          return;
        }

        if (response.status === 403) {
          throw new Error(
            "You do not have permission to access investigations."
          );
        }

        if (!response.ok) {
          throw new Error(
            "Unable to verify your administrator session."
          );
        }

        const result = await response.json();

        if (controller.signal.aborted) return;

        const user = result?.user;

        if (
          !user ||
          user.role !== "ADMIN" ||
          typeof user.id !== "string" ||
          !user.id.trim() ||
          typeof user.orgId !== "string" ||
          !user.orgId.trim()
        ) {
          throw new Error(
            "A valid tenant administrator session is required."
          );
        }

        setAdministrator({
          id: user.id,
          name:
            typeof user.name === "string"
              ? user.name
              : "Administrator",
          role: "ADMIN",
          orgId: user.orgId,
        });
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load investigations."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadSession();

    return () => controller.abort();
  }, [sessionVersion]);

  return (
    <main className="min-w-0 space-y-6 p-4 text-slate-100 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/tenant"
            className="mb-4 inline-flex items-center gap-2 text-sm text-slate-400 transition hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to overview
          </Link>

          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 p-3">
              <ListChecks
                className="h-6 w-6 text-blue-400"
                aria-hidden="true"
              />
            </div>

            <div>
              <h1 className="text-2xl font-semibold sm:text-3xl">
                Investigations
              </h1>

              <p className="mt-1 text-sm text-slate-400">
                Manage acquired transactions and monitor tenant
                investigation activity.
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={loading || !administrator}
          onClick={() => setRecordsVersion(value => value + 1)}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-slate-900 px-4 py-2.5 text-sm transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Refresh records
        </button>
      </div>

      {loading && (
        <div
          role="status"
          className="rounded-xl border border-white/10 bg-slate-900 p-6 text-sm text-slate-400"
        >
          Verifying administrator session...
        </div>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/20 bg-red-500/5 p-6"
        >
          <p className="text-sm text-red-300">{error}</p>

          <button
            type="button"
            onClick={() => setSessionVersion(value => value + 1)}
            className="mt-4 rounded-lg border border-white/10 px-4 py-2 text-sm hover:bg-white/5"
          >
            Retry
          </button>
        </div>
      )}

      {!loading && !error && administrator && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-900 p-4">
            <div className="flex items-center gap-3">
              <ShieldCheck
                className="h-5 w-5 text-emerald-400"
                aria-hidden="true"
              />

              <div>
                <p className="text-sm font-medium">
                  Tenant investigation workspace
                </p>

                <p className="mt-1 text-xs text-slate-400">
                  Signed in as {administrator.name}.
                  Records are restricted to your organisation.
                </p>
              </div>
            </div>

            <Link
              href="/tenant#escalations"
              className="text-sm text-blue-400 transition hover:text-blue-300"
            >
              Open Escalations
            </Link>
          </div>

          <TransactionRecords
            title="Investigations"
            investigationMode={true}
            administratorId={administrator.id}
            refreshKey={recordsVersion}
          />
        </>
      )}
    </main>
  );
}