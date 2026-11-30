export interface ReportCurrencyRow {
  transactions: number;
  flagged: number;
  amount: string;
}

export interface ReportSummary {
  generatedAt: string;
  scope: { platformAggregate: boolean; orgId: string | null };
  window: { from: string; to: string };
  definitions: { flagged: string; amounts: string };
  totals: { transactions: number; flagged: number; unflagged: number };
  byCurrency: Record<string, ReportCurrencyRow>;
  groups: { currency: string; risk: string; decision: string; count: number; amount: string }[];
  channels: { channel: string; count: number; flagged: number }[];
}

/** Mirrors the API seed: only administrators may download transactional CSV. */
export function canExportReports(role: string): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN';
}

export function currencyList(summary: ReportSummary | undefined): [string, ReportCurrencyRow][] {
  return Object.entries(summary?.byCurrency ?? {}).sort(([left], [right]) => left.localeCompare(right));
}

export function percentage(part: number, total: number): string {
  if (total <= 0) return '0.00%';
  return `${((part / total) * 100).toFixed(2)}%`;
}
