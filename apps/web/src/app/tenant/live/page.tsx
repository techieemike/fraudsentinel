import LiveTransactions from '../../live-transactions';
import TransactionAnalytics from '../../transaction-analytics';
import ModelHealth from '../../model-health';

export default function TenantLivePage() {
  return (
    <main className="min-h-screen space-y-6 bg-[#080d18] p-5 text-white sm:p-8">
      <h1 className="text-3xl font-bold">Live Transactions</h1>
      <p>Monitor and simulate transactions for your organisation.</p>
      <LiveTransactions />
      <TransactionAnalytics />
      <ModelHealth />
    </main>
  );
}
