"use client";
import { useState, type FormEvent } from "react";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const result = await response.json();
      setMessage(result.message || "Recovery is temporarily unavailable.");
    } catch { setMessage("Unable to reach the authentication service."); }
    finally { setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-[#080d18] p-5 text-white">
    <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101b2e] p-7">
      <p className="font-semibold text-blue-300">FraudSentinel</p>
      <h1 className="mt-4 text-2xl font-bold">Forgot password</h1>
      <p className="mt-2 text-sm text-slate-300">Enter your account email to request a recovery link.</p>
      <form onSubmit={submit} className="mt-5 space-y-4">
        <label className="block text-sm">Email address
          <input required type="email" maxLength={254} autoComplete="email" value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-2 w-full rounded-lg border border-white/20 bg-slate-950 p-3" />
        </label>
        <button disabled={busy} className="w-full rounded-lg bg-blue-600 p-3 disabled:opacity-50">
          {busy ? "Requesting…" : "Send recovery instructions"}
        </button>
      </form>
      {message && <p role="status" className="mt-4 text-sm text-slate-200">{message}</p>}
      <a href="/" className="mt-5 block text-sm text-blue-300">Back to sign in</a>
    </section>
  </main>;
}
