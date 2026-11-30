import type { ReactNode } from 'react';
import LiveTransactions from './live-transactions';
import ModelHealth from './model-health';
import TransactionAnalytics from './transaction-analytics';

function PageFrame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="min-h-screen space-y-6 bg-[#080d18] p-5 text-white sm:p-8">
      <header>
        <h1 className="text-3xl font-bold">{title}</h1>
        <p className="mt-2 text-sm text-slate-400">{description}</p>
      </header>
      {children}
    </main>
  );
}

export function TransactionSimulatorPage({ platform = false }: { platform?: boolean }) {
  return (
    <PageFrame
      title="Transaction Simulator"
      description="Authorised administrators only. Synthetic traffic is locally generated, explicitly labelled and never presented as real-world fraud outcomes."
    >
      <LiveTransactions platform={platform} view="simulator" />
    </PageFrame>
  );
}

export function MlHealthPage({ readOnly = false }: { readOnly?: boolean }) {
  return (
    <PageFrame
      title="ML Health"
      description={
        readOnly
          ? 'Read-only model service monitoring for this role; technical telemetry is not exposed.'
          : 'Measured model, ingestion and explanation telemetry scoped to your authorised records.'
      }
    >
      <ModelHealth readOnly={readOnly} />
    </PageFrame>
  );
}

export function TransactionChannelCountPage({
  merchantFilterLocked = false,
}: {
  merchantFilterLocked?: boolean;
}) {
  return (
    <PageFrame
      title="Transaction Channel Count"
      description="Backend-aggregated channel counts, risk breakdown, flagged decisions and currency-separated values with full reconciliation."
    >
      <TransactionAnalytics merchantFilterLocked={merchantFilterLocked} view="channels" />
    </PageFrame>
  );
}

export function LiveRiskDistributionPage({
  merchantFilterLocked = false,
}: {
  merchantFilterLocked?: boolean;
}) {
  return (
    <PageFrame
      title="Live Risk Distribution"
      description="Actual per-bucket transaction counts by risk level, using the fixed green, yellow, orange and red palette."
    >
      <TransactionAnalytics merchantFilterLocked={merchantFilterLocked} view="risk" />
    </PageFrame>
  );
}
