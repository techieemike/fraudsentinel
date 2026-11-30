import { RiskLevel } from '@prisma/client';

export interface RiskThresholds {
  medium: number;
  high: number;
  critical?: number;
}

export const DEFAULT_RISK_THRESHOLDS = {
  medium: 40,
  high: 70,
  critical: 90,
};

export function classifyFraudRisk(
  score: number,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
): RiskLevel {
  if (!Number.isFinite(score) || score < 0 || score > 100) {
    throw new RangeError(
      'Fraud risk score must be between 0 and 100.',
    );
  }

  const { medium, high } = thresholds;

  if (
    !Number.isFinite(medium) ||
    !Number.isFinite(high) ||
    medium <= 0 ||
    high <= medium ||
    high > 100
  ) {
    throw new RangeError(
      'Fraud risk thresholds must satisfy 0 < medium < high <= 100.',
    );
  }

  // Preserve historical three-level policies for tenants
  // whose HIGH threshold is 90 or above.
  if (thresholds.critical === undefined && high >= 90) {
    if (score >= high) {
      return RiskLevel.HIGH;
    }

    if (score >= medium) {
      return RiskLevel.MEDIUM;
    }

    return RiskLevel.LOW;
  }

  const critical =
    thresholds.critical ?? DEFAULT_RISK_THRESHOLDS.critical;

  if (
    !Number.isFinite(critical) ||
    critical <= high ||
    critical > 100
  ) {
    throw new RangeError(
      'Fraud risk thresholds must satisfy 0 < medium < high < critical <= 100.',
    );
  }

  if (score >= critical) {
    return RiskLevel.CRITICAL;
  }

  if (score >= high) {
    return RiskLevel.HIGH;
  }

  if (score >= medium) {
    return RiskLevel.MEDIUM;
  }

  return RiskLevel.LOW;
}