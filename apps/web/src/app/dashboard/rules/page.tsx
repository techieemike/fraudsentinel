import RuleManagement from '../../rule-management';

export default function PlatformRulesPage() {
  return (
    <main className="min-h-screen space-y-6 bg-[#080d18] p-5 text-white sm:p-8">
      <h1 className="text-3xl font-bold">Detection Rules</h1>
      <RuleManagement role="SUPER_ADMIN" />
    </main>
  );
}
