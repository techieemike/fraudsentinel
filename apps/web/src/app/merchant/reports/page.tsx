import ReportManagement from '../../report-management';

export default function MerchantReportsPage() {
  return (
    <main className="min-h-screen space-y-6 bg-[#080d18] p-5 text-white sm:p-8">
      <h1 className="text-3xl font-bold">Reports</h1>
      <ReportManagement role="MERCHANT_OWNER" />
    </main>
  );
}
