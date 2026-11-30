
"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import AuthenticatorLogin from './authenticator-login';

export default function Home() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [mfaMode, setMfaMode] = useState<'ENROLL' | 'LOGIN' | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ identifier: email, password }),
      });

      const result = await response.json();

      if (!response.ok) {
        setError(
          typeof result.message === "string"
            ? result.message
            : "Login failed. Please try again.",
        );
        return;
      }

      if (result.mfaRequired === true && (result.mode === 'ENROLL' || result.mode === 'LOGIN')) {
        setPassword(''); setMfaMode(result.mode); return;
      }
      const allowedDestinations = [
        "/dashboard",
        "/tenant",
        "/analyst",
        "/merchant",
        "/viewer",
      ];

      if (
        typeof result.destination !== "string" ||
        !allowedDestinations.includes(result.destination)
      ) {
        setError("Invalid login destination. Please contact support.");
        return;
      }

      router.replace(result.destination);
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#080d18] text-white">
      <div className="grid min-h-screen lg:grid-cols-2">
        <section className="relative hidden overflow-hidden border-r border-white/10 bg-[#0c1424] p-12 lg:flex lg:flex-col lg:justify-between xl:p-16">
          <div className="absolute -left-40 top-40 h-96 w-96 rounded-full bg-blue-600/20 blur-[120px]" />
          <div className="absolute -bottom-40 right-0 h-96 w-96 rounded-full bg-cyan-500/10 blur-[120px]" />

          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-500 text-xl font-bold shadow-lg shadow-blue-500/20">
                F
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight">
                  FraudSentinel
                </h1>
                <p className="text-xs text-slate-400">
                  Intelligent Fraud Detection
                </p>
              </div>
            </div>
          </div>

          <div className="relative z-10 max-w-xl">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-blue-400/20 bg-blue-400/10 px-4 py-2 text-xs font-medium text-blue-300">
              <span className="h-2 w-2 rounded-full bg-blue-400" />
              Enterprise Fraud Intelligence
            </div>

            <h2 className="text-5xl font-bold leading-tight tracking-tight xl:text-6xl">
              Stay ahead of
              <span className="block text-blue-400">
                financial fraud.
              </span>
            </h2>

            <p className="mt-6 max-w-lg text-base leading-8 text-slate-400">
              Monitor organisations, investigate suspicious transactions,
              and manage your fraud prevention ecosystem from one intelligent
              platform.
            </p>

            <div className="mt-12 grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <p className="text-sm text-slate-400">Platform control</p>
                <p className="mt-2 text-lg font-semibold">Multi-tenant</p>
              </div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <p className="text-sm text-slate-400">Intelligence</p>
                <p className="mt-2 text-lg font-semibold">AI-powered</p>
              </div>
            </div>
          </div>

          <p className="relative z-10 text-xs text-slate-500">
            FraudSentinel v2.0 - Enterprise Security Platform
          </p>
        </section>

        <section className="flex items-center justify-center px-6 py-12 sm:px-10">
          <div className="w-full max-w-md">
            <div className="mb-10 flex items-center gap-3 lg:hidden">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-500 text-xl font-bold">
                F
              </div>
              <div>
                <h1 className="text-xl font-bold">FraudSentinel</h1>
                <p className="text-xs text-slate-400">
                  Intelligent Fraud Detection
                </p>
              </div>
            </div>

            <div className="mb-9">
              <p className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-blue-400">
                Secure Platform Access
              </p>

              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                Welcome back
              </h2>

              <p className="mt-3 text-sm leading-6 text-slate-400">
                Sign in with your authorised FraudSentinel account to access
                your organisation&apos;s fraud prevention workspace.
              </p>
            </div>

            {mfaMode ? <AuthenticatorLogin mode={mfaMode} onRestart={() => { setMfaMode(null); setPassword(''); setError(''); }} /> : <form onSubmit={handleSubmit} className="space-y-6">
              <div>
                <label
                  htmlFor="email"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Email address or phone number
                </label>

                <input
                  id="email"
                  name="email"
                  type="text"
                  autoComplete="username"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="admin@example.com or +2348012345678"
                  className="w-full rounded-xl border border-white/10 bg-[#111b2d] px-4 py-3.5 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="mb-2 block text-sm font-medium text-slate-300"
                >
                  Password
                </label>

                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    maxLength={128}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-xl border border-white/10 bg-[#111b2d] px-4 py-3.5 pr-20 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400 transition hover:text-white"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center rounded-xl bg-blue-600 px-4 py-3.5 text-sm font-semibold text-white shadow-lg shadow-blue-600/20 transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? "Authenticating..." : "Sign in to FraudSentinel"}
              </button>
              <a href="/forgot-password" className="block text-center text-sm text-blue-400 hover:text-blue-300">
                Forgot password?
              </a>
            </form>}

            <div className="mt-10 border-t border-white/10 pt-6">
              <p className="text-center text-xs leading-6 text-slate-500">
                Restricted access. Only authorised FraudSentinel users can
                sign in.
              </p>

              <p className="mt-4 text-center text-xs text-slate-600">
                Copyright 2026 FraudSentinel. All rights reserved.
              </p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
