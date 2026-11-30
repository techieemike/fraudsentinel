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
export const RULE_MATCHES = ['ALL', 'ANY'] as const;

export type RuleField = (typeof RULE_FIELDS)[number];
export type RuleOperator = (typeof RULE_OPERATORS)[number];
export type RuleAction = (typeof RULE_ACTIONS)[number];
export type RuleMatch = (typeof RULE_MATCHES)[number];
export type RuleConditionValue = string | number | Array<string | number>;

export interface RuleCondition {
  field: RuleField;
  operator: RuleOperator;
  value: RuleConditionValue;
}

export interface RuleDefinition {
  match: RuleMatch;
  conditions: RuleCondition[];
}

export interface RuleSample {
  amount?: string | number;
  currency?: string;
  paymentChannel?: string;
  country?: string;
  merchantId?: string;
  riskScore?: string | number;
  riskLevel?: string;
}

export interface FraudRuleRecord {
  id: string;
  orgId: string;
  name: string;
  description: string | null;
  priority: number;
  conditions: RuleDefinition;
  action: RuleAction;
  enabled: boolean;
  version: number;
  createdById: string;
  updatedById: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RuleEvaluation {
  matched: boolean;
  action: RuleAction | null;
  matchedConditionFields: RuleField[];
  observations: Record<string, string | number | null>;
}
