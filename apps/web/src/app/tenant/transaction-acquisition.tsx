"use client";

import { useEffect, useRef, useState } from "react";

interface Transaction {
  id: string;
  transactionRef: string;
  riskLevel: string | null;
  reviewStatus: string;
  acquiredById: string | null;
  acquiredAt: string | null;
  acquiredBy?: { id: string; name: string } | null;
  aiExplanation?: string | null;
  reviewedNote?: string | null;
  decision?: string | null;
  reviewedById?: string | null;
  reviewedAt?: string | null;
  investigationNotes?: Array<{
    id: string;
    note: string;
    createdAt: string;
    user?: { name: string } | null;
  }>;
  escalations?: Array<{
    id: string;
    status: string;
    reason: string | null;
  }>;
}

type Action = "acquire" | "release" | "save" | "close" | "reopen";

const buttonClass =
  "rounded-lg border border-white/10 px-3 py-2 text-xs font-medium transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40";

function isClassified(transaction: Transaction) {
  return ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(
    transaction.riskLevel ?? "",
  );
}

function hasPendingEscalation(transaction: Transaction) {
  return (
    transaction.reviewStatus === "ESCALATED" ||
    transaction.escalations?.some(
      (item) => item.status === "PENDING",
    ) === true
  );
}

function isActive(transaction: Transaction) {
  return ["OPEN", "IN_PROGRESS", "INVESTIGATED", "ESCALATED"].includes(
    transaction.reviewStatus,
  );
}

function canAcquire(transaction: Transaction) {
  return (
    isActive(transaction) &&
    isClassified(transaction) &&
    transaction.acquiredById === null
  );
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

export default function TransactionAcquisition({
  transaction,
  administratorId,
  onChanged,
}: {
  transaction: Transaction;
  administratorId: string;
  onChanged: () => void;
}) {
  const [details, setDetails] = useState<Transaction | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const lock = useRef(false);

  useEffect(() => {
    if (lock.current) return;

    setDetails(previous => {
      if (!previous) return previous;

      return {
        ...previous,
        reviewStatus: transaction.reviewStatus,
        riskLevel: transaction.riskLevel,
        acquiredById: transaction.acquiredById,
        acquiredAt: transaction.acquiredAt,
        acquiredBy: transaction.acquiredBy,
      };
    });
  }, [
    transaction.reviewStatus,
    transaction.riskLevel,
    transaction.acquiredById,
    transaction.acquiredAt,
    transaction.acquiredBy,
  ]);

  const current = details ?? transaction;
  const owned = current.acquiredById === administratorId;
  const otherOwner = Boolean(current.acquiredById) && !owned;
  const pending = hasPendingEscalation(current);

  const canReview =
    owned &&
    isActive(current) &&
    isClassified(current) &&
    !pending;

  async function request(
    endpoint: string,
    options?: RequestInit,
  ) {
    const response = await fetch(endpoint, {
      ...options,
      cache: "no-store",
    });

    if (response.status === 401) {
      window.location.replace("/");
      throw new Error("Your session has expired.");
    }

    const result = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        typeof result?.message === "string"
          ? result.message
          : "Unable to complete the request. Refresh and try again.",
      );
    }

    return result;
  }

  async function readDetails() {
    const result = await request(
      `/api/transactions/${encodeURIComponent(transaction.id)}`,
    );

    if (
      !result?.transaction ||
      result.transaction.id !== transaction.id
    ) {
      throw new Error("Invalid transaction response.");
    }

    const updated = result.transaction as Transaction;
    setDetails(updated);
    return updated;
  }

  async function openHistory() {
    if (lock.current) return;

    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setNote("");
    setOpen(true);

    try {
      await readDetails();
    } catch (err) {
      setDetails(null);
      setError(
        err instanceof Error ? err.message : "Unable to load history.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function perform(action: Action) {
    if (lock.current) return;

    const cleanNote = note.trim();

    if (
      action === "reopen" &&
      (!cleanNote || cleanNote.length > 1000)
    ) {
      setError("Enter a reopening reason of 1 to 1000 characters.");
      return;
    }

    if (
      (action === "save" || action === "close") &&
      (!cleanNote || cleanNote.length > 1000)
    ) {
      setError("Enter an investigation note of 1 to 1000 characters.");
      return;
    }

    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");

    let committed = false;

    try {
      const latest = await readDetails();
      const mine = latest.acquiredById === administratorId;

      if (action === "reopen" && !canReopen(latest)) {
        throw new Error("This transaction is no longer eligible for reopening.");
      }

      if (action === "acquire" && !canAcquire(latest)) {
        throw new Error("This transaction is no longer available for acquisition.");
      }

      if (
        action === "release" &&
        (!mine || !isActive(latest))
      ) {
        throw new Error("Only the current owner can release an active transaction.");
      }

      if (
        (action === "save" || action === "close") &&
        (!mine ||
          !isActive(latest) ||
          !isClassified(latest) ||
          hasPendingEscalation(latest))
      ) {
        throw new Error("This transaction is no longer available for investigation.");
      }

      const base = `/api/transactions/${encodeURIComponent(latest.id)}`;

      if (action === "reopen") {
        await request(`${base}/reopen`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reason: cleanNote,
          }),
        });
      } else if (action === "acquire" || action === "release") {
        await request(`${base}/${action}`, {
          method: "PATCH",
        });
      } else if (action === "save") {
        await request("/api/investigation-notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId: latest.id,
            note: cleanNote,
          }),
        });
      } else {
        await request(base, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewStatus: "CLOSED",
            reviewedNote: cleanNote,
          }),
        });
      }

      committed = true;
      setNote("");

      const messages: Record<Action, string> = {
        acquire: "Transaction acquired successfully.",
        release: "Transaction released successfully.",
        save: "Investigation note saved.",
        close: "Transaction review closed.",
        reopen: "Transaction reopened and assigned to you.",
      };

      setMessage(messages[action]);

      if (action === "acquire" || action === "reopen") {
        setOpen(true);
      }

      await readDetails();
    } catch (err) {
      setError(
        committed
          ? "Action completed, but details could not refresh. Refresh before continuing."
          : err instanceof Error
            ? err.message
            : "Unable to complete the transaction action.",
      );

      if (committed) {
        setDetails(null);
        setOpen(false);
      } else {
        try {
          await readDetails();
        } catch {
          setDetails(null);
          setOpen(false);
        }
      }
    } finally {
      lock.current = false;
      setBusy(false);
      onChanged();
    }
  }

  return (
    <div className="min-w-[190px] space-y-2">
      <p className="text-xs text-slate-300">
        {current.reviewStatus?.replaceAll("_", " ") ?? "Unavailable"}
      </p>

      <p className="text-xs text-slate-400">
        {owned
          ? "Acquired by you"
          : otherOwner
            ? `Acquired by ${current.acquiredBy?.name ?? "administrator"}`
            : current.acquiredById === null
              ? "Unassigned"
              : "Ownership unavailable"}
      </p>

      {current.acquiredAt && (
        <time className="block text-xs text-slate-500" dateTime={current.acquiredAt}>
          {new Date(current.acquiredAt).toLocaleString()}
        </time>
      )}

      <div className="flex flex-wrap gap-2">
        {canAcquire(current) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void perform("acquire")}
            className={`${buttonClass} ${
              current.riskLevel === "CRITICAL"
                ? "border-red-500/50 bg-red-600 text-white hover:bg-red-500"
                : "border-blue-500/30 bg-blue-600 text-white hover:bg-blue-500"
            }`}
          >
            {current.riskLevel === "CRITICAL"
              ? "Acquire critical"
              : "Acquire"}
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => void openHistory()}
          className={buttonClass}
        >
          {canReview ? "Continue review" : "View history"}
        </button>

        {owned && isActive(current) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void perform("release")}
            className={buttonClass}
          >
            Release
          </button>
        )}
      </div>

      {pending && (
        <p className="text-xs text-amber-300">
          Resolve through Escalation Management.
        </p>
      )}

      {!open && error && (
        <p role="alert" className="text-xs text-red-300">{error}</p>
      )}

      {!open && message && (
        <p role="status" className="text-xs text-emerald-300">{message}</p>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Investigation ${current.transactionRef}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#0c1424] p-6 text-white shadow-xl">
            <div className="mb-5 flex items-center justify-between gap-3">
              <h3 className="text-lg font-semibold">
                Investigation: {current.transactionRef}
              </h3>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  setNote("");
                  setError("");
                }}
                className={buttonClass}
              >
                Close
              </button>
            </div>

            <p className="mb-3 text-sm text-slate-300">
              {current.riskLevel ?? "Unclassified"} / {current.reviewStatus}
            </p>

            {busy && (
              <p role="status" className="mb-3 text-sm text-blue-300">
                Processing...
              </p>
            )}

            {error && (
              <p role="alert" className="mb-3 rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
                {error}
              </p>
            )}

            {message && (
              <p role="status" className="mb-3 text-sm text-emerald-300">
                {message}
              </p>
            )}

            {details && (
              <>
                <div className="mb-4 rounded-xl border border-white/10 p-4">
                  <h4 className="mb-2 text-sm font-semibold">Risk explanation</h4>
                  <p className="whitespace-pre-wrap text-sm text-slate-300">
                    {current.aiExplanation ?? "No explanation available."}
                  </p>
                </div>

                <div className="mb-4 space-y-3">
                  <h4 className="text-sm font-semibold">Investigation history</h4>

                  {(current.investigationNotes ?? []).map((item) => (
                    <div key={item.id} className="rounded-xl border border-white/10 p-3">
                      <p className="text-xs text-slate-400">
                        {item.user?.name ?? "Reviewer"} / {new Date(item.createdAt).toLocaleString()}
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-200">
                        {item.note}
                      </p>
                    </div>
                  ))}

                  {!current.investigationNotes?.length && (
                    <p className="text-sm text-slate-400">No investigation notes.</p>
                  )}

                  {current.reviewedNote && (
                    <p className="whitespace-pre-wrap text-sm text-slate-300">
                      Latest review note: {current.reviewedNote}
                    </p>
                  )}
                </div>

                {!!current.escalations?.length && (
                  <div className="mb-4 space-y-2">
                    <h4 className="text-sm font-semibold">Escalation history</h4>
                    {current.escalations.map((item) => (
                      <div key={item.id} className="rounded-lg border border-white/10 p-3 text-sm text-slate-300">
                        <p>{item.status}</p>
                        <p className="whitespace-pre-wrap">{item.reason}</p>
                      </div>
                    ))}
                  </div>
                )}

                {details && canReopen(current) ? (
                  <div className="space-y-3 rounded-xl border border-blue-500/30 p-4">
                    <h4 className="text-sm font-semibold">
                      Reopen LOW transaction
                    </h4>

                    <p className="text-xs text-slate-400">
                      Reopening starts an investigation and assigns this
                      transaction to you without changing its risk classification.
                    </p>

                    <label className="block text-sm font-medium">
                      Reason for reopening
                      <textarea
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        maxLength={1000}
                        disabled={busy}
                        rows={4}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 p-3 text-sm"
                      />
                    </label>

                    <p className="text-right text-xs text-slate-400">
                      {note.length}/1000
                    </p>

                    <button
                      type="button"
                      disabled={busy || !note.trim()}
                      onClick={() => void perform("reopen")}
                      className={`${buttonClass} bg-blue-600 text-white`}
                    >
                      Reopen and investigate
                    </button>
                  </div>
                ) : canReview ? (
                  <div className="space-y-3">
                    <label className="block text-sm font-medium">
                      Investigation note
                      <textarea
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        maxLength={1000}
                        disabled={busy}
                        rows={4}
                        className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 p-3 text-sm"
                      />
                    </label>

                    <p className="text-right text-xs text-slate-400">
                      {note.length}/1000
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy || !note.trim()}
                        onClick={() => void perform("save")}
                        className={`${buttonClass} bg-blue-600 text-white`}
                      >
                        Save note
                      </button>

                      <button
                        type="button"
                        disabled={busy || !note.trim()}
                        onClick={() => void perform("close")}
                        className={`${buttonClass} bg-emerald-600 text-white`}
                      >
                        Close review
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void perform("release")}
                        className={buttonClass}
                      >
                        Release
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="rounded-lg border border-white/10 p-3 text-sm text-slate-400">
                    {pending
                      ? "Use Escalation Management to resolve this transaction."
                      : otherOwner
                        ? "This transaction belongs to another administrator."
                        : "This transaction is currently available for read-only inspection."}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
