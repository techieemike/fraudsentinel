import type {
  buildSimpleRiskExplanation,
  buildRestrictedRiskExplanation,
} from "@fraudsentinel/xai";

export type ExplanationLevel =
  | "simple"
  | "analyst"
  | "technical";

export type FullSimpleExplanation =
  ReturnType<typeof buildSimpleRiskExplanation>;

export type RestrictedSimpleExplanation =
  ReturnType<typeof buildRestrictedRiskExplanation>;

export type SimpleExplanationResult =
  | FullSimpleExplanation
  | RestrictedSimpleExplanation;

interface BaseExplanationResponse {
  transactionRef: string;
  amount?: string;
  currency?: string;
  riskScore: number | null;
  riskLevel: string | null;
  provenance: string;
}

export interface FullExplanationResponse<TEvidence>
  extends BaseExplanationResponse {
  accessLevel: "FULL";
  allowedLevels: ["simple", "analyst", "technical"];
  modelVersion: string | null;
  summary: string | null;
  evidence: TEvidence;
  simpleExplanation: FullSimpleExplanation;
}

export interface RestrictedExplanationResponse
  extends BaseExplanationResponse {
  accessLevel: "RESTRICTED";
  allowedLevels: ["simple"];
  simpleExplanation: RestrictedSimpleExplanation;
}

export type ExplanationResponse<TEvidence> =
  | FullExplanationResponse<TEvidence>
  | RestrictedExplanationResponse;

export function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export function getAuthorizedLevels(
  response: unknown,
): ExplanationLevel[] {
  if (!isRecord(response)) {
    return [];
  }

  const levels = response.allowedLevels;

  if (!Array.isArray(levels)) {
    return [];
  }

  if (
    response.accessLevel === "RESTRICTED" &&
    levels.length === 1 &&
    levels[0] === "simple"
  ) {
    return ["simple"];
  }

  if (
    response.accessLevel === "FULL" &&
    levels.length === 3 &&
    levels.includes("simple") &&
    levels.includes("analyst") &&
    levels.includes("technical")
  ) {
    return ["simple", "analyst", "technical"];
  }

  return [];
}

export function isExplanationLevelAuthorized(
  response: unknown,
  level: ExplanationLevel,
): boolean {
  return getAuthorizedLevels(response).includes(level);
}
