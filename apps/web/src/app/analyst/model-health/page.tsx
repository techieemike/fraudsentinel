"use client";

import Link from "next/link";
import ModelHealth from "../../model-health";

export default function AnalystModelHealthPage() {
  return (
    <main className="min-h-screen bg-[#080d18] px-6 py-9 text-white sm:px-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <div>
          <Link
            href="/analyst"
            className="text-sm text-blue-400 hover:text-blue-300"
          >
            ← Back to analyst workspace
          </Link>
          <h1 className="mt-3 text-2xl font-semibold">ML health detail</h1>
          <p className="mt-2 text-sm text-slate-400">
            Read-only tenant telemetry and governance monitoring. Simulation
            control remains in the existing streaming operations view.
          </p>
        </div>
        <ModelHealth readOnly />
      </div>
    </main>
  );
}
