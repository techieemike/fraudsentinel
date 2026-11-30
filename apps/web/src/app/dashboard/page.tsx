
"use client";
import { RequiredOrganisationField, validateOrganisationFields } from "./organisation-form-field";

import Link from "next/link";
import AdminAuditLink from "../admin-audit-link";
import ModelHealth from "../model-health";
import ProfileDropdown from "../profile-dropdown";
import TransactionAnalytics from "../transaction-analytics";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  Activity,
  Building2,
  Eye,
  LayoutDashboard,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  X,
  CheckCircle2,
  Ban,
  RotateCcw,
} from "lucide-react";

interface AdminUser {
  phoneLoginEnabled?: boolean;
  id: string;
  name: string;
  email: string;
  role: string;
  orgId: string | null;
}

interface Tenant {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count?: {
    users: number;
    merchants: number;
    transactions: number;
  };
}

export default function DashboardPage() {
  const [organisationFilter, setOrganisationFilter] = useState("ALL");
  const [organisationPage, setOrganisationPage] = useState(1);
  function selectOrganisations(value: string) { setOrganisationFilter(value); setOrganisationPage(1); requestAnimationFrame(() => { const section = document.getElementById("organisations"); section?.scrollIntoView({ behavior: "smooth" }); section?.focus({ preventScroll: true }); }); }
  const [user, setUser] = useState<AdminUser | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  useEffect(() => { setOrganisationPage(current => Math.min(current, Math.max(1, Math.ceil(tenants.filter(t => organisationFilter === 'ALL' || (organisationFilter === 'ACTIVE' ? t.isActive : !t.isActive)).length / 10)))); }, [tenants, organisationFilter]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [selectedTenant, setSelectedTenant] = useState<Tenant | null>(null);
  const [editingTenant, setEditingTenant] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [organizationEmail, setOrganizationEmail] = useState("");
  const [organizationPhone, setOrganizationPhone] = useState("");
  const [adminPhone, setAdminPhone] = useState("");
  const [createValidationVisible, setCreateValidationVisible] = useState(false);
  const createErrors = validateOrganisationFields({ name, slug, organizationEmail, organizationPhone, adminName, adminEmail, adminPhone });
  const [editName, setEditName] = useState("");
  const [editSlug, setEditSlug] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadTenants = useCallback(async () => {
    const response = await fetch("/api/tenants", {
      cache: "no-store",
    });

    if (response.status === 401 || response.status === 403) {
      window.location.replace("/");
      return;
    }

    if (!response.ok) {
      throw new Error("Unable to load organisations.");
    }

    const data = await response.json();

    if (!Array.isArray(data.tenants)) {
      throw new Error("Invalid organisation service response.");
    }

    setTenants(data.tenants);
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      setError("");

      const sessionResponse = await fetch("/api/auth/me", {
        cache: "no-store",
      });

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
      const currentUser = sessionData.user as AdminUser;

      if (
        currentUser.role !== "SUPER_ADMIN" ||
        currentUser.orgId !== null
      ) {
        window.location.replace("/");
        return;
      }

      setUser(currentUser);
      await loadTenants();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while loading the dashboard.",
      );
    } finally {
      setLoading(false);
    }
  }, [loadTenants]);

  useEffect(() => {
    let cancelled = false;

    const startLoading = async () => {
      await Promise.resolve();

      if (!cancelled) {
        await loadDashboard();
      }
    };

    void startLoading();

    return () => {
      cancelled = true;
    };
  }, [loadDashboard]);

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

  function handleNameChange(value: string) {
    setName(value);

    const generatedSlug = value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    setSlug(generatedSlug);
  }

  async function handleCreateTenant(
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setError("");
    setSuccess("");

    const cleanName = name.trim();
    const cleanSlug = slug.trim().toLowerCase();

    const cleanAdminName = adminName.trim();
    const cleanAdminEmail = adminEmail.trim().toLowerCase();
    const invalidField = Object.keys(createErrors)[0];
    setCreateValidationVisible(true);
    if (invalidField) {
      document.getElementById(invalidField)?.focus();
      return;
    }

    setCreating(true);

    try {
      const response = await fetch("/api/tenants", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: cleanName,
          slug: cleanSlug,
          adminName: cleanAdminName,
          adminEmail: cleanAdminEmail,
          organizationEmail: organizationEmail.trim(),
          organizationPhone: organizationPhone.trim(),
          adminPhone: adminPhone.trim(),
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          window.location.replace("/");
          return;
        }

        setError(
          typeof result.message === "string"
            ? result.message
            : "Unable to create organisation.",
        );
        return;
      }

      setTenants((current) => [result.tenant, ...current]);
      setName("");
      setSlug("");
      setAdminName("");
      setAdminEmail("");
      setOrganizationEmail("");
      setOrganizationPhone("");
      setAdminPhone("");
      setCreateValidationVisible(false);
      setShowCreateForm(false);
      setSuccess(`${cleanName} was created. The administrator is pending activation.`);
    } catch {
      setError(
        "Unable to connect to the tenant service. Please try again.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleViewTenant(id: string) {
    setError("");
    setSuccess("");
    setDetailLoading(true);
    setSelectedTenant(null);
    setEditingTenant(false);

    try {
      const response = await fetch(`/api/tenants/${encodeURIComponent(id)}`, {
        cache: "no-store",
      });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.message || "Unable to retrieve organisation.");
      }

      setSelectedTenant(result.tenant);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to retrieve organisation details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  function startEditing() {
    if (!selectedTenant) return;

    setEditName(selectedTenant.name);
    setEditSlug(selectedTenant.slug);
    setEditingTenant(true);
    setError("");
    setSuccess("");
  }

  async function handleUpdateTenant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedTenant) return;

    const cleanName = editName.trim();
    const cleanSlug = editSlug.trim().toLowerCase();

    if (cleanName.length < 2 || cleanName.length > 100) {
      setError("Organisation name must contain 2 to 100 characters.");
      return;
    }

    if (
      cleanSlug.length < 2 ||
      cleanSlug.length > 50 ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)
    ) {
      setError("Enter a valid organisation slug.");
      return;
    }

    setSavingEdit(true);
    setError("");

    try {
      const response = await fetch(
        `/api/tenants/${encodeURIComponent(selectedTenant.id)}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: cleanName,
            slug: cleanSlug,
          }),
        },
      );

      const result = await response.json();

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error(result.message || "Unable to update organisation.");
      }

      setSelectedTenant((current) =>
        current ? { ...current, ...result.tenant } : current,
      );

      setTenants((current) =>
        current.map((tenant) =>
          tenant.id === selectedTenant.id
            ? { ...tenant, ...result.tenant }
            : tenant,
        ),
      );

      setEditingTenant(false);
      setSuccess(`${cleanName} was updated successfully.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to update organisation.",
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleStatusChange(tenant: Tenant) {
    const action = tenant.isActive ? "suspend" : "reactivate";
    const actionLabel = tenant.isActive ? "suspend" : "reactivate";

    if (
      tenant.isActive &&
      !window.confirm(
        `Suspend ${tenant.name}? Users belonging to this organisation will lose access.`,
      )
    ) {
      return;
    }

    setActionId(tenant.id);
    setError("");
    setSuccess("");

    try {
      const response = await fetch(
        `/api/tenants/${encodeURIComponent(tenant.id)}/${action}`,
        {
          method: "PATCH",
        },
      );

      const result = await response.json();

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error(
          result.message || `Unable to ${actionLabel} organisation.`,
        );
      }

      const updatedTenant = result.tenant as Tenant;

      setTenants((current) =>
        current.map((item) =>
          item.id === tenant.id ? { ...item, ...updatedTenant } : item,
        ),
      );

      setSelectedTenant((current) =>
        current?.id === tenant.id
          ? { ...current, ...updatedTenant }
          : current,
      );

      setSuccess(
        `${tenant.name} was ${tenant.isActive ? "suspended" : "reactivated"} successfully.`,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Unable to ${actionLabel} organisation.`,
      );
    } finally {
      setActionId(null);
    }
  }

  function formatDate(value: string) {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(value));
  }

  const activeCount = tenants.filter((tenant) => tenant.isActive).length;
  const suspendedCount = tenants.length - activeCount;

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080d18] text-white">
        <div className="text-center">
          <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-blue-500/30 border-t-blue-500" />
          <p className="text-sm text-slate-400">
            Loading FraudSentinel control centre...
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
                FraudSentinel / Platform
              </p>
              <h1 className="mt-1 text-lg font-semibold">Control Centre</h1>
            </div>

            <div className="flex items-center gap-4">
              <div className="lg:hidden"><AdminAuditLink /></div>
              <ProfileDropdown
                phoneLoginEnabled={user?.phoneLoginEnabled}
                name={user?.name}
                email={user?.email}
                role="Platform Admin"
                loggingOut={loggingOut}
                onLogout={handleLogout}
              />
            </div>
          </header>

          <div className="mx-auto max-w-7xl px-6 py-9 sm:px-9">
            <div className="mb-9 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
              <div>
                <p className="text-sm font-medium text-blue-400">
                  PLATFORM OVERVIEW
                </p>
                <h2 className="mt-2 text-3xl font-bold tracking-tight">
                  Welcome back, {user?.name?.split(" ")[0]}.
                </h2>
                <p className="mt-2 text-sm text-slate-400">
                  Manage your FraudSentinel organisations from one place.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowCreateForm(!showCreateForm);
                  setError("");
                  setSuccess("");
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Create organisation
              </button>
            </div>

            <div className="mb-8 space-y-6">
              <TransactionAnalytics />
              <ModelHealth />
            </div>

            {error && (
              <div
                role="alert"
                className="mb-6 rounded-xl border border-red-500/20 bg-red-500/10 px-5 py-4 text-sm text-red-300"
              >
                {error}
              </div>
            )}

            {success && (
              <div
                role="status"
                className="mb-6 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-5 py-4 text-sm text-emerald-300"
              >
                {success}
              </div>
            )}

            {showCreateForm && (
              <form
                noValidate
                onSubmit={handleCreateTenant}
                className="mb-8 rounded-2xl border border-blue-500/20 bg-[#101b2e] p-6"
              >
                <div className="mb-6 flex items-center justify-between">
                  <div>
                    <h3 className="text-lg font-semibold">
                      Create organisation
                    </h3>
                    <p className="mt-1 text-sm text-slate-400">
                      Register a new tenant on the platform.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowCreateForm(false)}
                    aria-label="Close form"
                    className="rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                <p className="mb-4 text-sm text-slate-300"><span className="text-red-400">*</span> Indicates a required field.</p>
                <div className="grid gap-5 sm:grid-cols-2">
                  <RequiredOrganisationField id="tenant-name" label="Organisation name" minLength={2} maxLength={100} placeholder="e.g. Acme Payments"
                    value={name} onValueChange={handleNameChange} error={createValidationVisible ? createErrors["tenant-name"] : undefined} />
                  <RequiredOrganisationField id="tenant-slug" label="Organisation slug" minLength={2} maxLength={50} placeholder="e.g. acme-payments" hint="Lowercase letters, numbers and single hyphens."
                    value={slug} onValueChange={(value) => setSlug(value.toLowerCase())} error={createValidationVisible ? createErrors["tenant-slug"] : undefined} />
                  <RequiredOrganisationField id="tenant-email" label="Organisation email" type="email" maxLength={254}
                    value={organizationEmail} onValueChange={setOrganizationEmail} error={createValidationVisible ? createErrors["tenant-email"] : undefined} />
                  <RequiredOrganisationField id="tenant-phone" label="Organisation phone (E.164)" type="tel" maxLength={16} placeholder="+2348012345678"
                    value={organizationPhone} onValueChange={setOrganizationPhone} error={createValidationVisible ? createErrors["tenant-phone"] : undefined} />
                </div>

                <div className="mt-8 border-t border-white/10 pt-6">
                  <h4 className="text-base font-semibold text-white">
                    Initial Tenant Administrator
                  </h4>
                  <p className="mt-1 text-sm text-slate-400">
                    This user can manage the organisation and its users.
                  </p>

                  <div className="mt-5 grid gap-5 sm:grid-cols-2">
                    <RequiredOrganisationField id="admin-name" label="Administrator full name" minLength={2} maxLength={100} placeholder="e.g. Jane Smith"
                      value={adminName} onValueChange={setAdminName} error={createValidationVisible ? createErrors["admin-name"] : undefined} />
                    <RequiredOrganisationField id="admin-email" label="Administrator email" type="email" maxLength={254} placeholder="admin@company.com"
                      value={adminEmail} onValueChange={setAdminEmail} error={createValidationVisible ? createErrors["admin-email"] : undefined} />
                    <RequiredOrganisationField id="admin-phone" label="Administrator phone (E.164)" type="tel" maxLength={16} placeholder="+2348012345678"
                      value={adminPhone} onValueChange={setAdminPhone} error={createValidationVisible ? createErrors["admin-phone"] : undefined} />

                    <div>
                      <label className="mb-2 block text-sm font-medium text-slate-300">
                        Administrator role
                      </label>
                      <div className="rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-slate-300">
                        Tenant Administrator (ADMIN)
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        Automatically assigned during creation.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="submit"
                    disabled={creating}
                    className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {creating ? "Creating..." : "Create organisation"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowCreateForm(false)}
                    className="rounded-xl border border-white/10 px-5 py-3 text-sm text-slate-300 transition hover:bg-white/5"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="mb-8 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              <button type="button" onClick={() => selectOrganisations("ALL")} className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">
                    Total organisations
                  </p>
                  <Building2 className="h-6 w-6 text-blue-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold tabular-nums">
                  {tenants.length}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Registered platform tenants
                </p>
              </button>

              <button type="button" onClick={() => selectOrganisations("ACTIVE")} className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Active organisations</p>
                  <CheckCircle2 className="h-6 w-6 text-emerald-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold text-emerald-400">
                  {activeCount}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Currently permitted platform tenants
                </p>
              </button>

              <button type="button" onClick={() => selectOrganisations("SUSPENDED")} className="rounded-2xl border border-white/10 bg-[#0c1424] p-6 text-left focus-visible:outline-2 focus-visible:outline-blue-400 sm:col-span-2 xl:col-span-1">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">
                    Suspended organisations
                  </p>
                  <Ban className="h-6 w-6 text-red-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-3xl font-bold text-red-400">
                  {suspendedCount}
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Access currently restricted
                </p>
              </button>
            </div>

            <div className="mb-8 grid gap-5 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-6">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">Platform status</p>
                  <Activity className="h-6 w-6 text-emerald-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-2xl font-bold text-emerald-400">
                  Operational
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Dashboard connected to API
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0c1424] p-6">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-slate-400">
                    Administrator access
                  </p>
                  <ShieldCheck className="h-6 w-6 text-purple-400" aria-hidden="true" />
                </div>
                <p className="mt-4 text-2xl font-bold">SUPER_ADMIN</p>
                <p className="mt-2 text-xs text-slate-500">
                  Platform-level privileges
                </p>
              </div>
            </div>

            <div tabIndex={-1} id="organisations" className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1424]">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-6 py-5">
                <div>
                  <h3 className="font-semibold">Organisations — {organisationFilter}</h3>
                  <button onClick={() => selectOrganisations("ALL")} className="mt-2 text-sm text-blue-300">Reset filters</button>
                  <div className="mt-2 flex gap-4 text-sm"><button disabled={organisationPage <= 1} onClick={() => setOrganisationPage(v => v - 1)}>Previous</button><span>Page {organisationPage}</span><button disabled={organisationPage * 10 >= tenants.filter(t => organisationFilter === "ALL" || (organisationFilter === "ACTIVE" ? t.isActive : !t.isActive)).length} onClick={() => setOrganisationPage(v => v + 1)}>Next</button></div>
                  {tenants.filter(t => organisationFilter === "ALL" || (organisationFilter === "ACTIVE" ? t.isActive : !t.isActive)).length === 0 && <p role="status">No organisations match this filter.</p>}
                  <p className="mt-1 text-xs text-slate-500">
                    View and manage registered platform organisations.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setSuccess("");
                    void loadTenants().catch((err: unknown) =>
                      setError(
                        err instanceof Error
                          ? err.message
                          : "Unable to refresh organisations.",
                      ),
                    );
                  }}
                  className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-white/5"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Refresh data
                </button>
              </div>

              {tenants.length === 0 ? (
                <div className="px-6 py-16 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-400">
                    <Building2 className="h-7 w-7" aria-hidden="true" />
                  </div>
                  <h4 className="font-semibold">No organisations found</h4>
                  <p className="mt-2 text-sm text-slate-500">
                    Create your first organisation to get started.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(true)}
                    className="mt-5 text-sm font-semibold text-blue-400 hover:text-blue-300"
                  >
                    Create your first organisation
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[850px] text-left text-sm">
                    <thead className="bg-white/[0.02] text-xs uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-6 py-4 font-medium">Organisation</th>
                        <th className="px-6 py-4 font-medium">Slug</th>
                        <th className="px-6 py-4 font-medium">Created</th>
                        <th className="px-6 py-4 font-medium">Status</th>
                        <th className="px-6 py-4 text-right font-medium">Actions</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-white/5">
                      {tenants.filter(tenant => organisationFilter === "ALL" || (organisationFilter === "ACTIVE" ? tenant.isActive : !tenant.isActive)).slice((organisationPage - 1) * 10, organisationPage * 10).map((tenant) => (
                        <tr
                          key={tenant.id}
                          className="transition hover:bg-white/[0.02]"
                        >
                          <td className="px-6 py-5">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/10 font-semibold text-blue-300">
                                {tenant.name.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="font-medium text-white">
                                  {tenant.name}
                                </p>
                                <p className="mt-1 text-xs text-slate-500">
                                  {tenant.id}
                                </p>
                              </div>
                            </div>
                          </td>

                          <td className="px-6 py-5 font-mono text-xs text-slate-400">
                            {tenant.slug}
                          </td>

                          <td className="px-6 py-5 text-slate-400">
                            {formatDate(tenant.createdAt)}
                          </td>

                          <td className="px-6 py-5">
                            <span
                              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs ${
                                tenant.isActive
                                  ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                                  : "border-red-500/20 bg-red-500/10 text-red-400"
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  tenant.isActive
                                    ? "bg-emerald-400"
                                    : "bg-red-400"
                                }`}
                              />
                              {tenant.isActive ? "Active" : "Suspended"}
                            </span>
                          </td>

                          <td className="px-6 py-5">
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => void handleViewTenant(tenant.id)}
                                title="View organisation"
                                aria-label={`View ${tenant.name}`}
                                className="rounded-lg border border-white/10 p-2 text-slate-300 transition hover:border-blue-500/30 hover:bg-blue-500/10 hover:text-blue-300"
                              >
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  void handleViewTenant(tenant.id).then(() => {
                                    setEditingTenant(true);
                                  });
                                }}
                                title="Edit organisation"
                                aria-label={`Edit ${tenant.name}`}
                                className="rounded-lg border border-white/10 p-2 text-slate-300 transition hover:border-purple-500/30 hover:bg-purple-500/10 hover:text-purple-300"
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleStatusChange(tenant)}
                                disabled={actionId === tenant.id}
                                title={tenant.isActive ? "Suspend organisation" : "Reactivate organisation"}
                                aria-label={`${tenant.isActive ? "Suspend" : "Reactivate"} ${tenant.name}`}
                                className={`rounded-lg border border-white/10 p-2 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                  tenant.isActive
                                    ? "text-red-300 hover:border-red-500/30 hover:bg-red-500/10"
                                    : "text-emerald-300 hover:border-emerald-500/30 hover:bg-emerald-500/10"
                                }`}
                              >
                                {tenant.isActive ? (
                                  <Ban className="h-4 w-4" aria-hidden="true" />
                                ) : (
                                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {detailLoading && (
              <div className="mt-6 rounded-2xl border border-white/10 bg-[#0c1424] p-6 text-sm text-slate-400">
                Loading organisation details...
              </div>
            )}

            {selectedTenant && (
              <div className="mt-8 rounded-2xl border border-blue-500/20 bg-[#101b2e] p-6">
                <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
                      Organisation management
                    </p>
                    <h3 className="mt-2 text-xl font-semibold">
                      {editingTenant ? "Edit organisation" : selectedTenant.name}
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      {selectedTenant.id}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTenant(null);
                      setEditingTenant(false);
                      setError("");
                    }}
                    aria-label="Close organisation details"
                    className="rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                {editingTenant ? (
                  <form onSubmit={handleUpdateTenant}>
                    <div className="grid gap-5 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="edit-tenant-name"
                          className="mb-2 block text-sm font-medium text-slate-300"
                        >
                          Organisation name
                        </label>
                        <input
                          id="edit-tenant-name"
                          required
                          minLength={2}
                          maxLength={100}
                          value={editName}
                          onChange={(event) => setEditName(event.target.value)}
                          className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm outline-none focus:border-blue-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="edit-tenant-slug"
                          className="mb-2 block text-sm font-medium text-slate-300"
                        >
                          Organisation slug
                        </label>
                        <input
                          id="edit-tenant-slug"
                          required
                          minLength={2}
                          maxLength={50}
                          pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                          value={editSlug}
                          onChange={(event) =>
                            setEditSlug(event.target.value.toLowerCase())
                          }
                          className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div className="mt-6 flex flex-wrap gap-3">
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold transition hover:bg-blue-500 disabled:opacity-60"
                      >
                        {savingEdit ? "Saving..." : "Save changes"}
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditingTenant(false)}
                        className="rounded-xl border border-white/10 px-5 py-3 text-sm text-slate-300 transition hover:bg-white/5"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Organisation name</p>
                        <p className="mt-2 font-medium">{selectedTenant.name}</p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Slug</p>
                        <p className="mt-2 font-mono text-sm">{selectedTenant.slug}</p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Users</p>
                        <p className="mt-2 text-2xl font-semibold tabular-nums">
                          {selectedTenant._count?.users ?? 0}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Merchants</p>
                        <p className="mt-2 text-2xl font-semibold tabular-nums">
                          {selectedTenant._count?.merchants ?? 0}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Transactions</p>
                        <p className="mt-2 text-2xl font-semibold tabular-nums">
                          {selectedTenant._count?.transactions ?? 0}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Status</p>
                        <p
                          className={`mt-2 font-semibold ${
                            selectedTenant.isActive
                              ? "text-emerald-400"
                              : "text-red-400"
                          }`}
                        >
                          {selectedTenant.isActive ? "Active" : "Suspended"}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Created</p>
                        <p className="mt-2 text-sm">
                          {formatDate(selectedTenant.createdAt)}
                        </p>
                      </div>

                      <div className="rounded-xl border border-white/10 bg-[#080d18]/60 p-4">
                        <p className="text-xs text-slate-500">Last updated</p>
                        <p className="mt-2 text-sm">
                          {formatDate(selectedTenant.updatedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-6 flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={startEditing}
                        className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold transition hover:bg-blue-500"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                        Edit organisation
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleStatusChange(selectedTenant)}
                        disabled={actionId === selectedTenant.id}
                        className={`flex items-center gap-2 rounded-xl border px-5 py-3 text-sm font-semibold transition disabled:opacity-50 ${
                          selectedTenant.isActive
                            ? "border-red-500/20 text-red-300 hover:bg-red-500/10"
                            : "border-emerald-500/20 text-emerald-300 hover:bg-emerald-500/10"
                        }`}
                      >
                        {selectedTenant.isActive ? (
                          <Ban className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        )}
                        {selectedTenant.isActive
                          ? "Suspend organisation"
                          : "Reactivate organisation"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            <footer className="mt-9 flex flex-wrap justify-between gap-3 text-xs text-slate-600">
              <p>FraudSentinel v2.0 | Platform Administration</p>
              <p>Intelligent Fraud Detection</p>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
