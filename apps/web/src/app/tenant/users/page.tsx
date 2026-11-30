
"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Edit3,
  Filter,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from "lucide-react";

type TenantRole = "ANALYST" | "MERCHANT_OWNER" | "VIEWER";

interface TenantUser {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: "ADMIN" | TenantRole;
  phone: string | null;
  avatar: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UsersResponse {
  users: TenantUser[];
}

interface UserForm {
  name: string;
  email: string;
  role: TenantRole;
  phone: string;
}

type StatusFilter = "ALL" | "ACTIVE" | "INACTIVE";
type RoleFilter = "ALL" | "ANALYST" | "MERCHANT_OWNER" | "VIEWER" | "ADMIN";

const ROLE_OPTIONS: { value: TenantRole; label: string }[] = [
  { value: "ANALYST", label: "Analyst" },
  { value: "MERCHANT_OWNER", label: "Merchant Owner" },
  { value: "VIEWER", label: "Viewer" },
];

const INITIAL_FORM: UserForm = {
  name: "",
  email: "",
  role: "ANALYST",
  phone: "",
};

function getErrorMessage(result: unknown, fallback: string) {
  if (
    typeof result === "object" &&
    result !== null &&
    "message" in result
  ) {
    const message = result.message;

    if (typeof message === "string") return message;

    if (
      Array.isArray(message) &&
      message.every((item) => typeof item === "string")
    ) {
      return message.join("; ");
    }
  }

  return fallback;
}

function formatDate(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Unknown";

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatRole(role: string) {
  return role.replaceAll("_", " ");
}

export default function TenantUsersPage() {
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [saving, setSaving] = useState(false);
  const [processingId, setProcessingId] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [page, setPage] = useState(1);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const status = query.get('status'); const role = query.get('role');
    if (status && ['ALL','ACTIVE','INACTIVE'].includes(status)) setStatusFilter(status as StatusFilter);
    if (role && ['ALL','ADMIN','ANALYST','MERCHANT_OWNER','VIEWER'].includes(role)) setRoleFilter(role as RoleFilter);
  }, []);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  useEffect(() => { setPage(1); }, [search, roleFilter, statusFilter]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<TenantUser | null>(null);
  const [form, setForm] = useState<UserForm>(INITIAL_FORM);
  const [formError, setFormError] = useState("");

  const loadUsers = useCallback(async () => {
    setError("");

    try {
      const [sessionResponse, usersResponse] = await Promise.all([
        fetch("/api/tenant/me", { cache: "no-store" }),
        fetch("/api/users", { cache: "no-store" }),
      ]);

      if (
        sessionResponse.status === 401 ||
        usersResponse.status === 401
      ) {
        window.location.replace("/");
        return;
      }

      if (
        sessionResponse.status === 403 ||
        usersResponse.status === 403
      ) {
        window.location.replace("/");
        return;
      }

      if (!sessionResponse.ok || !usersResponse.ok) {
        throw new Error("Unable to load organisation users.");
      }

      const sessionData = await sessionResponse.json();
      const usersData = (await usersResponse.json()) as UsersResponse;

      if (
        !sessionData.user ||
        sessionData.user.role !== "ADMIN" ||
        typeof sessionData.user.orgId !== "string"
      ) {
        window.location.replace("/");
        return;
      }

      if (!Array.isArray(usersData.users)) {
        throw new Error("Invalid user service response.");
      }

      setCurrentUserId(sessionData.user.id);
      setUsers(usersData.users);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to retrieve organisation users.",
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function initialize() {
      await Promise.resolve();

      if (!cancelled) {
        await loadUsers();

        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void initialize();

    return () => {
      cancelled = true;
    };
  }, [loadUsers]);

  const filteredUsers = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    return users
      .filter((user) => {
        const matchesSearch =
          !normalizedSearch ||
          user.name.toLowerCase().includes(normalizedSearch) ||
          user.email.toLowerCase().includes(normalizedSearch) ||
          (user.phone ?? "").toLowerCase().includes(normalizedSearch);

        const matchesRole =
          roleFilter === "ALL" || user.role === roleFilter;

        const matchesStatus =
          statusFilter === "ALL" ||
          (statusFilter === "ACTIVE" && user.isActive) ||
          (statusFilter === "INACTIVE" && !user.isActive);

        return matchesSearch && matchesRole && matchesStatus;
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() -
          new Date(a.createdAt).getTime(),
      );
  }, [users, search, roleFilter, statusFilter]);

  useEffect(() => { setPage(current => Math.min(current, Math.max(1, Math.ceil(filteredUsers.length / 25)))); }, [filteredUsers.length]);
  const activeCount = users.filter((user) => user.isActive).length;
  const inactiveCount = users.length - activeCount;

  function openCreateModal() {
    setEditingUser(null);
    setForm(INITIAL_FORM);
    setFormError("");
    setError("");
    setSuccess("");
    setModalOpen(true);
  }

  function openEditModal(user: TenantUser) {
    setEditingUser(user);
    setForm({
      name: user.name,
      email: user.email,
      role: user.role === "ADMIN" ? "ANALYST" : user.role,
      phone: user.phone ?? "",
    });
    setFormError("");
    setError("");
    setSuccess("");
    setModalOpen(true);
  }

  function closeModal() {
    if (saving) return;

    setModalOpen(false);
    setEditingUser(null);
    setForm(INITIAL_FORM);
    setFormError("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (saving) return;

    setFormError("");
    setError("");
    setSuccess("");

    const name = form.name.trim();
    const email = form.email.trim().toLowerCase();
    const phone = form.phone.trim();

    if (!editingUser && (name.length < 2 || name.length > 100)) {
      setFormError("Name must contain between 2 and 100 characters.");
      return;
    }

    if (!editingUser && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      setFormError("Please enter a valid email address.");
      return;
    }

    if (!editingUser && !/^\+[1-9]\d{1,14}$/.test(phone)) {
      setFormError("Enter an international E.164 phone number, such as +2348012345678.");
      return;
    }

    if (!ROLE_OPTIONS.some((option) => option.value === form.role)) {
      setFormError("Select an Analyst, Merchant Owner or Viewer role.");
      return;
    }

    setSaving(true);

    try {
      const url = editingUser
        ? `/api/users/${encodeURIComponent(editingUser.id)}`
        : "/api/users";

      const body = editingUser
        ? {
            role: form.role,
          }
        : {
            name,
            email,
            phone,
            role: form.role,
          };

      const response = await fetch(url, {
        method: editingUser ? "PATCH" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const result: unknown = await response.json().catch(() => null);

      if (response.status === 401) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(
            result,
            editingUser
              ? "Unable to update this user."
              : "Unable to queue the invitation.",
          ),
        );
      }

      let successMessage = "User role updated successfully.";
      if (!editingUser) {
        if (
          typeof result !== "object" || result === null || !("invitation" in result) ||
          typeof result.invitation !== "object" || result.invitation === null ||
          !("deliveryStatus" in result.invitation) || result.invitation.deliveryStatus !== "QUEUED" ||
          !("expiresAt" in result.invitation) || typeof result.invitation.expiresAt !== "string" ||
          !Number.isFinite(Date.parse(result.invitation.expiresAt))
        ) {
          throw new Error("The service returned an invalid invitation response.");
        }
        const expiresAt = new Date(result.invitation.expiresAt).toLocaleString("en-GB", { timeZoneName: "short" });
        successMessage = `Invitation queued for ${email}. Expires ${expiresAt}. The recipient sets their own password and completes verification, MFA and administrator approval before access.`;
      }
      setModalOpen(false);
      setEditingUser(null);
      setForm(INITIAL_FORM);

      setSuccess(successMessage);

      await loadUsers();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Unable to save user details.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(user: TenantUser) {
    if (processingId) return;

    if (user.id === currentUserId) {
      setError("You cannot deactivate your own administrator account.");
      return;
    }

    const action = user.isActive ? "deactivate" : "activate";

    const confirmed = window.confirm(
      `Are you sure you want to ${action} ${user.name}'s account?`,
    );

    if (!confirmed) return;

    setError("");
    setSuccess("");
    setProcessingId(user.id);

    try {
      const response = await fetch(
        `/api/users/${encodeURIComponent(user.id)}/${action}`,
        {
          method: "PATCH",
        },
      );

      const result: unknown = await response.json().catch(() => null);

      if (response.status === 401) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        throw new Error(
          getErrorMessage(
            result,
            `Unable to ${action} this account.`,
          ),
        );
      }

      setSuccess(
        `${user.name}'s account was ${action}d successfully.`,
      );

      await loadUsers();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Unable to ${action} this account.`,
      );
    } finally {
      setProcessingId("");
    }
  }

  async function handleRefresh() {
    if (refreshing) return;

    setRefreshing(true);

    try {
      await loadUsers();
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
          getErrorMessage(result, "Unable to sign out. Please try again."),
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

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080d18] text-white">
        <div className="text-center">
          <Loader2 className="mx-auto mb-4 h-9 w-9 animate-spin text-blue-500" />
          <p className="text-sm text-slate-400">
            Loading organisation users...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#080d18] text-white">
      <div className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10">
        <header className="mb-9 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href="/tenant"
              className="mb-4 inline-flex items-center gap-2 text-sm text-slate-400 transition hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to overview
            </Link>

            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-lg font-bold">
                F
              </div>
              <div>
                <p className="text-lg font-bold">FraudSentinel</p>
                <p className="text-[10px] uppercase tracking-widest text-slate-500">
                  Tenant administration
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Refresh users"
              className="rounded-lg border border-white/10 p-2.5 text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-sm text-slate-300 transition hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" />
              {loggingOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </header>

        <div className="mb-8 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm font-medium text-blue-400">
              ORGANISATION / USER MANAGEMENT
            </p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">
              Organisation users
            </h1>
            <p className="mt-2 text-sm text-slate-400">
              Invite users, manage roles and control organisation access.
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500"
          >
            <UserPlus className="h-4 w-4" />
            Invite user
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-red-500/20 bg-red-500/10 px-5 py-4 text-sm text-red-300"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError("")}
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {success && (
          <div
            role="status"
            className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-5 py-4 text-sm text-emerald-300"
          >
            <span>{success}</span>
            <button
              type="button"
              onClick={() => setSuccess("")}
              aria-label="Dismiss success message"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="mb-7 grid gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-400">Total accounts</p>
              <Users className="h-5 w-5 text-blue-400" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">
              {users.length}
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-400">Active accounts</p>
              <UserCheck className="h-5 w-5 text-emerald-400" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">
              {activeCount}
            </p>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#101b2e] p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-400">Inactive accounts</p>
              <UserX className="h-5 w-5 text-amber-400" />
            </div>
            <p className="mt-3 text-3xl font-bold tabular-nums">
              {inactiveCount}
            </p>
          </div>
        </div>

        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#101b2e]">
          <div className="border-b border-white/10 p-5 sm:p-6">
            <div className="mb-5 flex items-center gap-3">
              <ShieldCheck className="h-5 w-5 text-blue-400" />
              <div>
                <h2 className="font-semibold">Account directory</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Only accounts belonging to your organisation are displayed.
                </p>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-[1fr_190px_170px]">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search name, email or phone..."
                  className="w-full rounded-xl border border-white/10 bg-[#080d18] py-3 pl-10 pr-4 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-blue-500/50"
                />
              </div>

              <div className="relative">
                <Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <select
                  value={roleFilter}
                  onChange={(event) =>
                    setRoleFilter(event.target.value as RoleFilter)
                  }
                  className="w-full appearance-none rounded-xl border border-white/10 bg-[#080d18] py-3 pl-10 pr-4 text-sm text-slate-300 outline-none focus:border-blue-500/50"
                >
                  <option value="ALL">All roles</option>
                  <option value="ADMIN">Admin</option>
                  <option value="ANALYST">Analyst</option>
                  <option value="MERCHANT_OWNER">Merchant Owner</option>
                  <option value="VIEWER">Viewer</option>
                </select>
              </div>

              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as StatusFilter)
                }
                className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-slate-300 outline-none focus:border-blue-500/50"
              >
                <option value="ALL">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs uppercase tracking-wider text-slate-500">
                  <th className="px-6 py-4 font-medium">User</th>
                  <th className="px-4 py-4 font-medium">Role</th>
                  <th className="px-4 py-4 font-medium">Status</th>
                  <th className="px-4 py-4 font-medium">Created</th>
                  <th className="px-6 py-4 text-right font-medium">Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredUsers.slice((page - 1) * 25, page * 25).map((user) => {
                  const isSelf = user.id === currentUserId;
                  const isProcessing = processingId === user.id;

                  return (
                    <tr
                      key={user.id}
                      className="border-b border-white/5 last:border-0 transition hover:bg-white/[0.02]"
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-500/10 font-semibold text-blue-300">
                            {user.name.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-white">
                              {user.name}
                              {isSelf && (
                                <span className="ml-2 text-[10px] font-medium text-blue-400">
                                  YOU
                                </span>
                              )}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {user.email}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300">
                          {formatRole(user.role)}
                        </span>
                      </td>

                      <td className="px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                            user.isActive
                              ? "bg-emerald-500/10 text-emerald-400"
                              : "bg-amber-500/10 text-amber-400"
                          }`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {user.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>

                      <td className="px-4 py-4 text-xs text-slate-400">
                        {formatDate(user.createdAt)}
                      </td>

                      <td className="px-6 py-4">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            disabled={user.role === "ADMIN"}
                            title={
                              user.role === "ADMIN"
                                ? "Administrator accounts are protected"
                                : "Edit user"
                            }
                            className="rounded-lg border border-white/10 p-2 text-slate-300 transition hover:border-blue-500/30 hover:bg-blue-500/10 hover:text-blue-300 disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleStatusChange(user)}
                            disabled={user.role === "ADMIN" || isSelf || isProcessing}
                            title={
                              user.role === "ADMIN" || isSelf
                                ? "Administrator account is protected"
                                : user.isActive
                                  ? "Deactivate account"
                                  : "Activate account"
                            }
                            className={`rounded-lg border border-white/10 p-2 transition disabled:cursor-not-allowed disabled:opacity-30 ${
                              user.isActive
                                ? "text-amber-400 hover:border-amber-500/30 hover:bg-amber-500/10"
                                : "text-emerald-400 hover:border-emerald-500/30 hover:bg-emerald-500/10"
                            }`}
                          >
                            {isProcessing ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : user.isActive ? (
                              <UserX className="h-4 w-4" />
                            ) : (
                              <UserCheck className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {filteredUsers.length === 0 && (
              <div className="px-6 py-16 text-center">
                <Users className="mx-auto mb-3 h-9 w-9 text-slate-600" />
                <p className="font-medium text-slate-300">
                  No matching users found
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Try changing your search or filters.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
            <p className="text-xs text-slate-500">
              {filteredUsers.length} matching of {users.length} accounts · Page {page}
              <div className="mt-3 flex gap-4"><button disabled={page <= 1} onClick={() => setPage(v => v - 1)}>Previous</button><button onClick={() => { setSearch(''); setRoleFilter('ALL'); setStatusFilter('ALL'); setPage(1); window.history.replaceState(null, '', window.location.pathname); }}>Reset filters</button><button disabled={page * 25 >= filteredUsers.length} onClick={() => setPage(v => v + 1)}>Next</button></div>
            </p>

            <Link
              href="/tenant"
              className="inline-flex items-center gap-2 text-xs font-medium text-blue-400 hover:text-blue-300"
            >
              Return to overview
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>

        <div className="mt-6 flex items-start gap-3 rounded-xl border border-blue-500/15 bg-blue-500/5 p-4">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-400" />
          <p className="text-xs leading-5 text-slate-400">
            Tenant administrators can manage analyst, merchant owner and
            viewer accounts. Platform administrators and tenant administrator
            accounts are protected from modification through this interface.
            Every successful account operation is recorded by the API audit
            service.
          </p>
        </div>
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-modal-title"
            className="my-auto w-full max-w-lg rounded-2xl border border-white/10 bg-[#101b2e] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-5">
              <div>
                <h2 id="user-modal-title" className="text-lg font-semibold">
                  {editingUser ? "Edit user account" : "Invite organisation user"}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {editingUser
                    ? "Manage the user’s organisation role. Personal details are read-only."
                    : "The recipient sets their own password and completes onboarding before access."}
                </p>
              </div>

              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                aria-label="Close form"
                className="rounded-lg p-2 text-slate-400 transition hover:bg-white/5 hover:text-white disabled:opacity-50"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5 p-6">
              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
                >
                  {formError}
                </div>
              )}

              <div>
                <label
                  htmlFor="user-name"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Full name
                </label>
                <input
                  id="user-name"
                  readOnly={!!editingUser}
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  autoComplete="name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      name: event.target.value,
                    }))
                  }
                  placeholder="Enter full name"
                  className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-blue-500/50"
                />
              </div>

              <div>
                <label
                  htmlFor="user-email"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Email address
                </label>
                <input
                  id="user-email"
                  readOnly={!!editingUser}
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  value={form.email}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      email: event.target.value,
                    }))
                  }
                  placeholder="user@example.com"
                  className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-blue-500/50"
                />
              </div>

              <div>
                <label
                  htmlFor="user-phone"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Phone number {!editingUser && <span className="text-red-400" aria-hidden="true">*</span>}
                </label>
                <input
                  id="user-phone"
                  readOnly={!!editingUser}
                  type="tel"
                  required={!editingUser}
                  maxLength={editingUser ? 30 : 16}
                  pattern={editingUser ? undefined : "\\+[1-9][0-9]{1,14}"}
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      phone: event.target.value,
                    }))
                  }
                  placeholder="+2348012345678"
                  className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-white outline-none placeholder:text-slate-600 focus:border-blue-500/50"
                />
              </div>

              <div>
                <label
                  htmlFor="user-role"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Organisation role
                </label>
                <select
                  id="user-role"
                  required
                  value={form.role}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      role: event.target.value as TenantRole,
                    }))
                  }
                  className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm text-white outline-none focus:border-blue-500/50"
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col-reverse gap-3 border-t border-white/10 pt-5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-slate-300 transition hover:bg-white/5 disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      {editingUser ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      {editingUser ? "Save changes" : "Queue invitation"}
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
