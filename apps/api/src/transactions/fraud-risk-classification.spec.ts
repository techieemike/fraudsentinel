import { classifyFraudRisk } from './fraud-risk-classification';

describe('classifyFraudRisk', () => {
  it('preserves legacy three-level classification when high is 95', () => {
    const legacyThresholds = {
      medium: 40,
      high: 95,
    };

    expect(classifyFraudRisk(20, legacyThresholds)).toBe('LOW');
    expect(classifyFraudRisk(50, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(92, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(97, legacyThresholds)).toBe('HIGH');
  });
  it.each([
    [0, 'LOW'],
    [39.99, 'LOW'],
    [40, 'MEDIUM'],
    [69.99, 'MEDIUM'],
    [70, 'HIGH'],
    [89.99, 'HIGH'],
    [90, 'CRITICAL'],
    [100, 'CRITICAL'],
  ])('classifies %s as %s at the demonstration thresholds', (score, tier) => {
    expect(classifyFraudRisk(score)).toBe(tier);
  });

  it('preserves legacy three-level classification when high is 95', () => {
    const legacyThresholds = {
      medium: 40,
      high: 95,
    };

    expect(classifyFraudRisk(20, legacyThresholds)).toBe('LOW');
    expect(classifyFraudRisk(50, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(92, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(97, legacyThresholds)).toBe('HIGH');
  });
  it.each([-1, 101, NaN, Infinity])('rejects invalid score %s', (score) => {
    expect(() => classifyFraudRisk(score)).toThrow(RangeError);
  });

  it('applies supplied thresholds', () => {
    expect(
      classifyFraudRisk(65, {
        medium: 30,
        high: 65,
        critical: 85,
      }),
    ).toBe('HIGH');

    expect(
      classifyFraudRisk(85, {
        medium: 30,
        high: 65,
        critical: 85,
      }),
    ).toBe('CRITICAL');
  });

  it('supports legacy tenant thresholds without critical', () => {
    expect(
      classifyFraudRisk(95, {
        medium: 40,
        high: 70,
      }),
    ).toBe('CRITICAL');
  });

  it('preserves legacy three-level classification when high is 95', () => {
    const legacyThresholds = {
      medium: 40,
      high: 95,
    };

    expect(classifyFraudRisk(20, legacyThresholds)).toBe('LOW');
    expect(classifyFraudRisk(50, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(92, legacyThresholds)).toBe('MEDIUM');
    expect(classifyFraudRisk(97, legacyThresholds)).toBe('HIGH');
  });
  it.each([
    { medium: 0, high: 70, critical: 90 },
    { medium: 70, high: 70, critical: 90 },
    { medium: 80, high: 60, critical: 90 },
    { medium: 40, high: 101, critical: 110 },
    { medium: NaN, high: 70, critical: 90 },
    { medium: 40, high: 90, critical: 90 },
    { medium: 40, high: 95, critical: 90 },
    { medium: 40, high: 70, critical: 101 },
  ])('rejects invalid thresholds %j', (thresholds) => {
    expect(() => classifyFraudRisk(50, thresholds)).toThrow(RangeError);
  });
});