"use client";

import { FormEvent, useEffect, useState } from "react";

const endpoint = "/api/transactions/risk-thresholds";

export default function RiskThresholds() {
  const [thresholds, setThresholds] = useState<{ medium: string; high: string }>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const value = await response.json();
        setThresholds({ medium: String(value.medium), high: String(value.high) });
      } catch {
        if (!controller.signal.aborted) setMessage("Could not load fraud thresholds.");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!thresholds || saving) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ medium: Number(thresholds.medium), high: Number(thresholds.high) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.message === "string" ? result.message : "Could not save thresholds.");
      setMessage("Fraud thresholds saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save thresholds.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl border border-white/10 bg-slate-950 p-5">
      <h2 className="font-semibold text-slate-200">Fraud risk thresholds</h2>
      {thresholds && (
        <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3">
          {(["medium", "high"] as const).map((tier) => (
            <label key={tier} className="text-sm text-slate-300">
              Minimum {tier} score
              <input required type="number" min="0.01" max="100" step="0.01"
                disabled={saving} value={thresholds[tier]}
                onChange={(event) => setThresholds({ ...thresholds, [tier]: event.target.value })}
                className="mt-1 block w-36 rounded border border-white/20 bg-slate-900 px-2 py-1" />
            </label>
          ))}
          <button type="submit" disabled={saving} className="rounded bg-blue-700 px-3 py-2 text-sm text-white disabled:opacity-50">
            {saving ? "Saving…" : "Save thresholds"}
          </button>
        </form>
      )}
      {message && <p role="status" className="mt-2 text-sm text-slate-300">{message}</p>}
    </section>
  );
}
