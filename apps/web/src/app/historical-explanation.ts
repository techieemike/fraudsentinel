export interface HistoricalComparison {
  count: number;
  averageAmount: number;
  currentToAverageRatio: number | null;
}

export interface HistoricalComparisons {
  currentAmount: number;
  currency: string;
  historyLimitPerRelation: number;
  source?: string;
  asOf?: string;
  relations: Record<string, HistoricalComparison>;
}

const LABELS: Record<string, string> = {
  accountId: "account",
  merchant: "merchant",
  deviceId: "device",
  networkId: "network",
};

export function describeHistoricalComparisons(
  evidence?: HistoricalComparisons,
): string[] {
  if (!evidence || !Number.isFinite(evidence.currentAmount) || evidence.currentAmount<=0 ||
      typeof evidence.currency!=='string' || !/^[A-Z]{3}$/.test(evidence.currency) ||
      !evidence.relations || typeof evidence.relations!=='object') {
    return ["A supported historical transaction comparison is unavailable."];
  }

  const statements: string[] = [];
  if (evidence.source === 'RECONSTRUCTED') statements.push('Reconstructed from currently retained records with earlier transaction and creation times. This is historical context, not a recovered snapshot of the original model inputs; late-arriving or missing records can make it incomplete.');

  for (const [relation, comparison] of Object.entries(evidence.relations)) {
    const label = LABELS[relation];
    if (!label) continue;

    const { count, averageAmount, currentToAverageRatio: ratio } = comparison;

    if (!Number.isInteger(count) || count < 0 || count > 5) continue;

    if (count === 0) {
      statements.push(`No earlier comparable transactions were found for this ${label}.`);
      continue;
    }

    if (!Number.isFinite(averageAmount) || averageAmount <= 0 ||
        ratio === null || !Number.isFinite(ratio) || ratio <= 0 ||
        Math.abs(ratio-evidence.currentAmount/averageAmount)>1e-6*Math.max(1,ratio)) {
      continue;
    }

    if (count < 3) {
      statements.push(
        `Only ${count} earlier comparable transaction${count === 1 ? "" : "s"} were found for this ${label}; this is insufficient to describe the current amount as unusual.`,
      );
    }
    const money = (value: number) => `${evidence.currency} ${value.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}`;
    statements.push(`For this ${label}, this transaction (${money(evidence.currentAmount)}) is approximately ${ratio.toFixed(2)} times the average amount (${money(averageAmount)}) of its ${count} most recent earlier comparable transaction${count===1?'':'s'}. This limited sample alone does not establish that the amount is abnormal or fraudulent.`);
  }

  return statements.length
    ? statements
    : ["A supported historical transaction comparison is unavailable."];
}
