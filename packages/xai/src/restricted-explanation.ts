import {
  buildSimpleRiskExplanation,
  type SimpleRiskFactor,
  type SimpleGraphFactor,
} from "./simple-risk-explanation";

type ExplanationInput =
  Parameters<typeof buildSimpleRiskExplanation>[0];

export type RestrictedExplanationRole =
  "MERCHANT_OWNER" | "VIEWER";

function sanitizeFactor(
  factor: SimpleRiskFactor,
  id: string,
) {
  return {
    id,
    title: factor.title,
    direction: factor.direction,
    observation: factor.observation,
    explanation: factor.explanation,
    recommendation: factor.recommendation,
  };
}

function sanitizeGraphFactor(
  factor: SimpleGraphFactor,
  id: string,
) {
  return {
    id,
    title: factor.title,
    direction: factor.direction,
    observation: factor.observation,
    explanation: factor.explanation,
    recommendation: factor.recommendation,
  };
}

export function buildRestrictedRiskExplanation(
  input: ExplanationInput,
  role: RestrictedExplanationRole,
) {
  if (role !== "MERCHANT_OWNER" && role !== "VIEWER") {
    throw new Error("Unsupported restricted explanation role.");
  }

  const merchant = role === "MERCHANT_OWNER";

  const evidence = input.evidence;
  const details = evidence?.explanationEvidence;

  const permittedFeatures = new Set([
    "log_amount",
    "amount",
    "utc_night",
  ]);

  const merchantEvidence = {
    ensembleWeights: evidence?.ensembleWeights,

    inputFeatures: Object.fromEntries(
      Object.entries(evidence?.inputFeatures ?? {})
        .filter(([key]) => permittedFeatures.has(key)),
    ),

    explanationEvidence: details
      ? {
          status: details.status,

          models: Object.fromEntries(
            Object.entries(details.models ?? {}).map(
              ([name, model]) => [
                name,
                {
                  method: model.method,
                  units: model.units,
                  contributions: Object.fromEntries(
                    Object.entries(model.contributions ?? {})
                      .filter(([key]) =>
                        permittedFeatures.has(key),
                      ),
                  ),
                },
              ],
            ),
          ),
        }
      : undefined,
  };

  const result = buildSimpleRiskExplanation({
    ...input,
    evidence: merchant ? merchantEvidence : evidence,
  });

  const limitations = result.limitations.filter(
    item =>
      !merchant ||
      item !==
        "The risk level is available, but we cannot reliably explain why this payment received that rating.",
  );

  if (merchant) {
    limitations.push(
      "Some explanation details are restricted to protect confidential transaction information.",
    );

    if (!result.evidenceAvailable) {
      limitations.push(
        "No permitted risk factors are available for this explanation. Additional information may be available to an authorised analyst.",
      );
    }
  }

  return {
    transactionRef: result.transactionRef,
    riskLevel: result.riskLevel,
    riskScore: result.riskScore,
    overview: result.overview,
    transactionAmount: result.transactionAmount,

    increasingFactors: result.increasingFactors.map(
      (factor, index) =>
        sanitizeFactor(factor, `increasing-${index + 1}`),
    ),

    decreasingFactors: result.decreasingFactors.map(
      (factor, index) =>
        sanitizeFactor(factor, `decreasing-${index + 1}`),
    ),

    mixedFactors: result.mixedFactors.map(
      (factor, index) =>
        sanitizeFactor(factor, `mixed-${index + 1}`),
    ),

    graphFactors: merchant
      ? []
      : result.graphFactors.map(
          (factor, index) =>
            sanitizeGraphFactor(factor, `graph-${index + 1}`),
        ),

    historicalStatements: merchant
      ? [
          "Detailed historical comparisons are restricted for this account.",
        ]
      : result.historicalStatements,

    recommendations: result.recommendations,
    limitations,

    fallbackMessage: merchant
      ? evidence?.fallbackReason
        ? "The system used an alternative assessment method because some information was unavailable. The assessment may be less reliable. A low risk score does not guarantee that a payment is safe."
        : null
      : result.fallbackMessage
        ? result.fallbackMessage.replace(
            "Ask an analyst to review the Technical explanation.",
            "Ask an authorised analyst for further information.",
          )
        : null,

    evidenceAvailable: result.evidenceAvailable,
  };
}