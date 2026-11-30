import { evaluateCondition, evaluateRule, isValidRuleDefinition } from './rule-evaluation';

describe('rule evaluation', () => {
  const sample = {
    amount: '125.50',
    currency: 'ngn',
    paymentChannel: 'Mobile Money',
    country: 'NG',
    merchantId: 'merchant-a',
    riskScore: 72,
    riskLevel: 'HIGH',
    rawPayload: { secret: 'must-not-be-read' },
    aiExplanation: 'must-not-be-read',
  };

  it('compares whitelisted fields case-insensitively and numerically', () => {
    expect(evaluateCondition({ field: 'currency', operator: 'eq', value: 'NGN' }, sample)).toBe(true);
    expect(evaluateCondition({ field: 'paymentChannel', operator: 'in', value: ['momo', 'Mobile Money'] }, sample)).toBe(true);
    expect(evaluateCondition({ field: 'amount', operator: 'gte', value: 100 }, sample)).toBe(true);
    expect(evaluateCondition({ field: 'riskScore', operator: 'lte', value: 71 }, sample)).toBe(false);
    expect(evaluateCondition({ field: 'country', operator: 'contains', value: 'G' }, sample)).toBe(true);
  });

  it('does not read unknown fields or raw case content', () => {
    expect(evaluateCondition({ field: 'rawPayload' as never, operator: 'eq', value: '{}' }, sample)).toBe(false);
    const result = evaluateRule({
      match: 'ALL',
      conditions: [{ field: 'currency', operator: 'eq', value: 'NGN' }],
    }, sample);
    expect(JSON.stringify(result)).not.toMatch(/must-not-be-read|rawPayload|aiExplanation/);
    expect(Object.keys(result.observations)).toEqual(['currency']);
  });

  it('applies ALL and ANY matching without fabricating a decision', () => {
    const conditions = [
      { field: 'currency' as const, operator: 'eq' as const, value: 'NGN' },
      { field: 'amount' as const, operator: 'gte' as const, value: 200 },
    ];
    expect(evaluateRule({ match: 'ALL', conditions }, sample, 'BLOCK')).toMatchObject({ matched: false, action: null });
    expect(evaluateRule({ match: 'ANY', conditions }, sample, 'BLOCK')).toMatchObject({ matched: true, action: 'BLOCK' });
    expect(evaluateRule({ match: 'ANY', conditions: [] }, sample)).toMatchObject({ matched: false, action: null });
  });

  it('rejects malformed stored and submitted definitions', () => {
    expect(isValidRuleDefinition({ match: 'ALL', conditions: [{ field: 'currency', operator: 'eq', value: 'NGN' }] })).toBe(true);
    expect(isValidRuleDefinition({ match: 'ALL', conditions: [] })).toBe(false);
    expect(isValidRuleDefinition({ match: 'ALL', conditions: [{ field: 'rawPayload', operator: 'eq', value: 'x' }] })).toBe(false);
    expect(isValidRuleDefinition({ match: 'ALL', conditions: [{ field: 'amount', operator: 'gte', value: {} }] })).toBe(false);
  });
});
