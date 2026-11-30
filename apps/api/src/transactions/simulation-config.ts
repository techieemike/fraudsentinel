export const SCENARIO_KEYS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type ScenarioMix = Record<(typeof SCENARIO_KEYS)[number], number>;

export const CORE_CHANNEL_KEYS = [
  'Mobile Money',
  'Card',
  'Bank Transfer',
  'USSD',
] as const;
export type ChannelMix = Record<(typeof CORE_CHANNEL_KEYS)[number], number>;

/** Illustrative synthetic-testing defaults; they are not market statistics. */
export const DEFAULT_SCENARIO_MIX: ScenarioMix = {
  LOW: 85,
  MEDIUM: 10,
  HIGH: 4,
  CRITICAL: 1,
};

/** Illustrative synthetic-testing defaults; they are not market statistics. */
export const DEFAULT_CHANNEL_MIX: ChannelMix = {
  'Mobile Money': 45,
  Card: 25,
  'Bank Transfer': 20,
  USSD: 10,
};

export function isPercentageMix<T extends string>(
  value: unknown,
  keys: readonly T[],
): value is Record<T, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  let total = 0;
  for (const key of keys) {
    const percentage = record[key];
    if (typeof percentage !== 'number' || !Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
      return false;
    }
    total += percentage;
  }
  return Object.keys(record).length === keys.length && total === 100;
}

export function resolveChannelMix(value: unknown): ChannelMix {
  if (value === undefined || value === null) return { ...DEFAULT_CHANNEL_MIX };
  if (!isPercentageMix(value, CORE_CHANNEL_KEYS)) {
    throw new TypeError(
      'Channel percentages must be integers from 0 to 100 that independently total 100.',
    );
  }
  return Object.fromEntries(
    CORE_CHANNEL_KEYS.map((key) => [key, value[key]]),
  ) as ChannelMix;
}

export function resolveScenarioMix(value: unknown): ScenarioMix {
  if (value === undefined || value === null) return { ...DEFAULT_SCENARIO_MIX };
  if (!isPercentageMix(value, SCENARIO_KEYS)) {
    throw new TypeError(
      'Scenario percentages must be integers from 0 to 100 that independently total 100.',
    );
  }
  return Object.fromEntries(
    SCENARIO_KEYS.map((key) => [key, value[key]]),
  ) as ScenarioMix;
}
