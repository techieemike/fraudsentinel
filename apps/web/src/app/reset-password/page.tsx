"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";

export default function ResetPassword() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const value = window.location.hash.slice(1);
    if (/^[A-Za-z0-9_-]{43}$/.test(value)) setToken(value);
    else setMessage("This recovery link is invalid. Request a new link.");
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmation) { setMessage("Passwords must match."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const result = await response.json();
      setMessage(result.message || "Password recovery failed.");
      if (response.ok) { setDone(true); setToken(""); setPassword(""); setConfirmation(""); }
    } catch { setMessage("Unable to reach the authentication service."); }
    finally { setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-[#080d18] p-5 text-white">
    <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#101b2e] p-7">
      <p className="font-semibold text-blue-300">FraudSentinel</p>
      <h1 className="mt-4 text-2xl font-bold">Set a new password</h1>
      {!done && token && <form onSubmit={submit} className="mt-5 space-y-4">
        <p id="password-requirements" className="text-sm text-slate-300">Use a unique password of 16–128 characters.</p>
        <label className="block text-sm">New password
          <input required type={visible ? "text" : "password"} minLength={16} maxLength={128}
            aria-describedby="password-requirements" autoComplete="new-password" value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-2 w-full rounded-lg border border-white/20 bg-slate-950 p-3" />
        </label>
        <label className="block text-sm">Confirm password
          <input required type={visible ? "text" : "password"} minLength={16} maxLength={128}
            autoComplete="new-password" value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            className="mt-2 w-full rounded-lg border border-white/20 bg-slate-950 p-3" />
        </label>
        <button type="button" onClick={() => setVisible(!visible)} className="text-sm text-blue-300">
          {visible ? "Hide passwords" : "Show passwords"}
        </button>
        <button disabled={busy} className="w-full rounded-lg bg-blue-600 p-3 disabled:opacity-50">
          {busy ? "Updating…" : "Reset password"}
        </button>
      </form>}
      {message && <p role="status" className="mt-4 text-sm">{message}</p>}
      <a href={done ? "/" : "/forgot-password"} className="mt-5 block text-sm text-blue-300">
        {done ? "Sign in" : "Request a new recovery link"}
      </a>
    </section>
  </main>;
}
