export const RULE_FIELDS = [
  'amount',
  'currency',
  'paymentChannel',
  'country',
  'merchantId',
  'riskScore',
  'riskLevel',
] as const;

export const RULE_OPERATORS = ['eq', 'in', 'gte', 'lte', 'contains'] as const;
export const RULE_ACTIONS = ['REVIEW', 'BLOCK'] as const;

export type RuleField = (typeof RULE_FIELDS)[number];
export type RuleOperator = (typeof RULE_OPERATORS)[number];
export type RuleAction = (typeof RULE_ACTIONS)[number];

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  value: string | number | Array<string | number>;
}

export interface RuleRecord {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  priority: number;
  match: 'ALL' | 'ANY';
  conditions: RuleCondition[];
  action: RuleAction;
  enabled: boolean;
  version: number;
  updatedAt: string;
}

export interface RuleOverview {
  generatedAt: string;
  scope: { platformAggregate: boolean; orgId: string | null };
  rules: RuleRecord[];
}

/** Mirrors the seeded permissions; the API remains the enforcing boundary. */
export function canManageRules(role: string): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN';
}

export function canTestRules(role: string): boolean {
  return role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'ANALYST';
}

export function describeCondition(condition: RuleCondition): string {
  const value = Array.isArray(condition.value) ? condition.value.join(', ') : String(condition.value);
  return `${condition.field} ${condition.operator} ${value}`;
}

export function parseConditionValue(field: RuleField, operator: RuleOperator, raw: string): string | number | string[] {
  if (operator === 'in') {
    return raw.split(',').map((item) => item.trim()).filter(Boolean);
  }
  const numeric = field === 'amount' || field === 'riskScore';
  return numeric && raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
}

/** Dry-run samples are parsed locally; the API validates and caps every field. */
export function parseSample(raw: string): { sample?: Record<string, unknown>; error?: string } {
  if (!raw.trim()) return { error: 'Enter a JSON sample.' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: 'Sample must be valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'Sample must be a JSON object.' };
  }
  return { sample: parsed as Record<string, unknown> };
}
