import {
  RULE_FIELDS,
  RULE_MATCHES,
  RULE_OPERATORS,
  RuleAction,
  RuleCondition,
  RuleDefinition,
  RuleEvaluation,
  RuleField,
  RuleMatch,
  RuleSample,
} from './rule-contract';

const NUMERIC_FIELDS = new Set<RuleField>(['amount', 'riskScore']);

function readField(sample: RuleSample, field: RuleField): string | number | null {
  const values = sample as unknown as Record<string, unknown>;
  if (!values || !Object.prototype.hasOwnProperty.call(values, field)) return null;
  const value = values[field];
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function normalise(value: string | number, field: RuleField): string | number | null {
  if (NUMERIC_FIELDS.has(field)) {
    const numeric = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }
  return typeof value === 'string' ? value.toUpperCase() : String(value).toUpperCase();
}

function equals(observed: string | number, expected: unknown, field: RuleField): boolean {
  if (typeof expected !== 'string' && typeof expected !== 'number') return false;
  const left = normalise(observed, field);
  const right = normalise(expected, field);
  return left !== null && right !== null && left === right;
}

export function evaluateCondition(condition: RuleCondition, sample: RuleSample): boolean {
  if (!condition || !RULE_FIELDS.includes(condition.field) || !RULE_OPERATORS.includes(condition.operator)) {
    return false;
  }
  const observed = readField(sample, condition.field);
  if (observed === null) return false;

  switch (condition.operator) {
    case 'eq':
      return equals(observed, condition.value, condition.field);
    case 'in':
      return Array.isArray(condition.value) && condition.value.some((item) => equals(observed, item, condition.field));
    case 'gte':
    case 'lte': {
      if (!NUMERIC_FIELDS.has(condition.field)) return false;
      const left = normalise(observed, condition.field);
      const right = typeof condition.value === 'number' ? condition.value : Number(condition.value);
      if (typeof left !== 'number' || !Number.isFinite(right)) return false;
      return condition.operator === 'gte' ? left >= right : left <= right;
    }
    case 'contains': {
      if (NUMERIC_FIELDS.has(condition.field) || typeof condition.value !== 'string') return false;
      return typeof observed === 'string' && observed.toUpperCase().includes(condition.value.toUpperCase());
    }
    default:
      return false;
  }
}

export function evaluateRule(
  definition: RuleDefinition,
  sample: RuleSample,
  action: RuleAction = 'REVIEW',
): RuleEvaluation {
  const conditions = Array.isArray(definition?.conditions) ? definition.conditions.slice(0, 20) : [];
  const observations: Record<string, string | number | null> = {};
  const matchedConditionFields: RuleField[] = [];

  const matches = conditions.map((condition) => {
    const observed = readField(sample, condition.field);
    observations[condition.field] = observed;
    const matched = evaluateCondition(condition, sample);
    if (matched) matchedConditionFields.push(condition.field);
    return matched;
  });

  const matched = conditions.length > 0 && (
    definition.match === 'ANY' ? matches.some(Boolean) : matches.every(Boolean)
  );
  return {
    matched,
    action: matched ? action : null,
    matchedConditionFields: matched ? [...new Set(matchedConditionFields)] : [],
    observations,
  };
}

function isNumericValue(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Number(value));
}

function isTextValue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidCondition(condition: Partial<RuleCondition>): boolean {
  if (!condition) return false;
  const { field, operator, value } = condition;
  if (!field || !operator || !RULE_FIELDS.includes(field) || !RULE_OPERATORS.includes(operator)) {
    return false;
  }
  const numeric = NUMERIC_FIELDS.has(field);
  if (operator === 'gte' || operator === 'lte') {
    return numeric && isNumericValue(value);
  }
  if (operator === 'contains') {
    return !numeric && isTextValue(value);
  }
  if (operator === 'eq') {
    return numeric ? isNumericValue(value) : isTextValue(value);
  }
  return Array.isArray(value) && value.length > 0 && value.length <= 20 &&
    value.every((item) => numeric ? isNumericValue(item) : isTextValue(item));
}

export function isValidRuleDefinition(value: unknown): value is RuleDefinition {
  if (!value || typeof value !== 'object') return false;
  const definition = value as Partial<RuleDefinition>;
  if (!RULE_MATCHES.includes(definition.match as RuleMatch)) return false;
  if (!Array.isArray(definition.conditions) || definition.conditions.length === 0 || definition.conditions.length > 20) return false;
  return definition.conditions.every((condition) => isValidCondition(condition));
}
