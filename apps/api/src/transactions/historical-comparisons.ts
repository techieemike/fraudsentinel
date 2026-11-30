export type HistoricalComparison = {
  count: number;
  averageAmount: number;
  currentToAverageRatio: number | null;
};

export type HistoricalComparisons = {
  currentAmount: number;
  currency: string;
  historyLimitPerRelation: 5;
  source?: 'SCORING_SNAPSHOT' | 'RECONSTRUCTED';
  asOf?: string;
  relations: Record<string, HistoricalComparison>;
};

const RELATIONS = ['merchant', 'accountId', 'deviceId', 'networkId'] as const;

export function buildHistoricalComparisons(
  currentAmount: number,
  currency: string,
  graph: Record<string, string[]>,
): HistoricalComparisons {
  if (!Number.isFinite(currentAmount) || currentAmount <= 0) {
    throw new Error('Current transaction amount must be positive and finite.');
  }

  const relations: Record<string, HistoricalComparison> = {};

  for (const relation of RELATIONS) {
    const values = graph[relation];
    if (!values) continue;

    if (!Array.isArray(values) || values.length > 5) {
      throw new Error('Invalid historical transaction sample.');
    }

    const amounts = values.map(Number);
    if (amounts.some(amount => !Number.isFinite(amount) || amount <= 0)) {
      throw new Error('Invalid historical transaction amount.');
    }

    const averageAmount = amounts.length
      ? amounts.reduce((sum, amount) => sum + amount, 0) / amounts.length
      : 0;

    relations[relation] = {
      count: amounts.length,
      averageAmount,
      currentToAverageRatio: amounts.length
        ? currentAmount / averageAmount
        : null,
    };
  }

  return {
    currentAmount,
    currency,
    historyLimitPerRelation: 5,
    source: 'SCORING_SNAPSHOT',
    relations,
  };
}
