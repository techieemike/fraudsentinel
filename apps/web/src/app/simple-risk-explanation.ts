import {
  describeHistoricalComparisons,
  type HistoricalComparisons,
} from "./historical-explanation";

interface ModelEvidence {
  method: string;
  units: string;
  contributions: Record<string, number>;
}

interface GraphRelation {
  priorTransactionCount: number;
  probabilityDelta: number;
}

interface SimpleEvidence {
  inputFeatures?: Record<string, number>;
  historicalComparisons?: HistoricalComparisons;
  ensembleWeights?: Record<string, number>;
  fallbackReason?: string | null;
  explanationEvidence?: {
    status: string;
    models?: Record<string, ModelEvidence>;
    graph?: {
      method: string;
      units: string;
      relations: Record<string, GraphRelation>;
    };
  };
}

interface SimpleExplanationInput {
  transactionRef: string;
  amount?: string;
  currency?: string;
  riskScore: number | null;
  riskLevel: string | null;
  modelVersion: string | null;
  provenance: string;
  evidence?: SimpleEvidence;
}

export type RiskDirection =
  | "increasing"
  | "decreasing"
  | "mixed";

export interface SimpleRiskFactor {
  id: string;
  title: string;
  direction: RiskDirection;
  observation: string;
  explanation: string;
  recommendation: string;
  supportingModels: string[];
}

export interface SimpleGraphFactor {
  id: string;
  title: string;
  direction: RiskDirection | "neutral";
  observation: string;
  explanation: string;
  recommendation: string;
}

export interface SimpleRiskExplanation {
  transactionRef: string;
  riskLevel: string;
  riskScore: number | null;
  overview: string;
  transactionAmount: string | null;
  increasingFactors: SimpleRiskFactor[];
  decreasingFactors: SimpleRiskFactor[];
  mixedFactors: SimpleRiskFactor[];
  graphFactors: SimpleGraphFactor[];
  historicalStatements: string[];
  recommendations: string[];
  limitations: string[];
  fallbackMessage: string | null;
  evidenceAvailable: boolean;
}

const RELATION_LABELS: Record<string, string> = {
  accountId: "account",
  merchantId: "merchant",
  merchant: "merchant",
  deviceId: "device",
  networkId: "network",
};

const FEATURE_LABELS: Record<string, string> = {
  log_amount: "Transaction amount",
  amount: "Transaction amount",
  utc_night: "Transaction time",
};

const RISK_DESCRIPTIONS: Record<string, string> = {
  LOW:
    "This transaction was rated low risk. Continue normal monitoring.",

  MEDIUM:
    "This transaction was rated medium risk. Additional checks may be needed.",

  HIGH:
    "This transaction was rated high risk and needs further investigation.",

  CRITICAL:
    "This transaction was rated critical risk. It needs urgent investigation.",

  UNCLASSIFIED:
    "The risk level is unavailable.",
};

function formatMoney(
  amount: number,
  currency: string,
): string {
  return `${currency} ${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function validHistory(
  history?: HistoricalComparisons,
): history is HistoricalComparisons {
  return Boolean(
    history &&
    Number.isFinite(history.currentAmount) &&
    history.currentAmount > 0 &&
    typeof history.currency === "string" &&
    /^[A-Z]{3}$/.test(history.currency) &&
    history.relations &&
    typeof history.relations === "object"
  );
}

function getRelation(feature: string): string | undefined {
  return Object.keys(RELATION_LABELS).find(
    key => feature.startsWith(`${key}_`),
  );
}

function getHistoricalSample(
  history: HistoricalComparisons | undefined,
  relation: string,
) {
  if (!validHistory(history)) return undefined;

  const key = relation === "merchantId"
    ? "merchant"
    : relation;

  const sample = history.relations[key];

  if (!sample) return undefined;

  if (
    !Number.isInteger(sample.count) ||
    sample.count < 0 ||
    sample.count > 5
  ) {
    return undefined;
  }

  if (sample.count === 0) return sample;

  const ratio = sample.currentToAverageRatio;

  if (
    !Number.isFinite(sample.averageAmount) ||
    sample.averageAmount <= 0 ||
    ratio === null ||
    !Number.isFinite(ratio) ||
    ratio <= 0 ||
    Math.abs(
      ratio - history.currentAmount / sample.averageAmount
    ) > 1e-6 * Math.max(1, ratio)
  ) {
    return undefined;
  }

  return sample;
}

function historicalObservation(
  history: HistoricalComparisons | undefined,
  relation: string,
): string {
  if (!validHistory(history)) {
    return "We do not have enough information to compare past payment amounts.";
  }

  const sample = getHistoricalSample(history, relation);
  const label = RELATION_LABELS[relation] ?? "relationship";

  if (!sample) {
    return `We cannot reliably compare past payments for this ${label}.`;
  }

  if (sample.count === 0) {
    return `No similar earlier payments were found in the available records for this ${label}.`;
  }

  const current = formatMoney(
    history.currentAmount,
    history.currency,
  );

  const average = formatMoney(
    sample.averageAmount,
    history.currency,
  );

  const ratio = sample.currentToAverageRatio!;

  const comparison =
    ratio > 1
      ? `approximately ${ratio.toFixed(2)} times the historical average`
      : ratio < 1
        ? `approximately ${(ratio * 100).toFixed(1)}% of the historical average`
        : "equal to the historical average";

  const sampleWarning =
    sample.count < 3
      ? " There are too few past payments to establish a normal pattern."
      : " This small sample does not prove the amount is unusual.";

  return (
    `This payment is ${current}. ` +
    `The average of ${sample.count} earlier similar ` +
    `${label} transaction${sample.count === 1 ? "" : "s"} ` +
    `was ${average}. This payment is ${comparison}.` +
    sampleWarning
  );
}

function describeFeature(
  feature: string,
  evidence: SimpleEvidence,
): {
  title: string;
  observation: string;
  explanation: string;
  recommendation: string;
} {
  const history = evidence.historicalComparisons;

  if (feature === "log_amount" || feature === "amount") {
    return {
      title: "Transaction amount",

      observation:
        "The current payment amount was considered in the risk assessment. Historical payment comparisons are presented separately when available.",

      explanation:
        "The payment amount is one of the things the system checks. This does not mean the amount is too high or fraudulent.",

      recommendation:
        "Check whether this payment amount and its purpose are expected.",
    };
  }

  if (feature === "utc_night") {
    const value = evidence.inputFeatures?.utc_night;

    const observation =
      value === 1
        ? "The payment was made before 5:00 AM UTC (international standard time)."
        : value === 0
          ? "The payment was made at or after 5:00 AM UTC (international standard time)."
          : "The system checked the payment time, but its timing details are unavailable.";

    return {
      title: "Transaction time",
      observation,

      explanation:
        "Payment time can help identify unusual activity. However, this does not prove the payment occurred outside the customer's normal hours.",

      recommendation:
        "Check the local payment time against the customer's usual payment times.",
    };
  }

  const relation = getRelation(feature);

  if (relation) {
    const label = RELATION_LABELS[relation];

    const isAmountFeature =
      feature.includes("mean_log_amount") ||
      feature.includes("average_amount");

    const isCountFeature =
      feature.includes("count");

    if (isAmountFeature) {
      return {
        title: `Past payment amounts for this ${label}`,

        observation: historicalObservation(
          history,
          relation,
        ),

        explanation:
          `The system considered past payment amounts for this ${label}. The average shown here helps you compare payments but may differ from the information used in the original calculation.`,

        recommendation:
          `Check past payments for this ${label} and confirm the purpose of this payment.`,
      };
    }

    if (isCountFeature) {
      const value = evidence.inputFeatures?.[feature];

      const sample = getHistoricalSample(
        history,
        relation,
      );

      let observation =
        `The system checked past payments linked to this ${label}.`;

      if (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0
      ) {
        observation +=
          ` The history count used by the system was ${value}.`;

        if (feature.includes("capped_5")) {
          observation +=
            " This count stops at five, even if more payments exist.";
        }
      }

      if (sample) {
        observation +=
          ` The available comparison includes ${sample.count} earlier similar payment${sample.count === 1 ? "" : "s"}.`;
      }

      return {
        title: `Past payments for this ${label}`,
        observation,

        explanation:
          `The system considers how much past activity is available. A short payment history does not mean this ${label} is new or fraudulent.`,

        recommendation:
          `Check past payments for this ${label} and look for missing records.`,
      };
    }
  }

  return {
    title:
      FEATURE_LABELS[feature] ??
      "Other payment information",

    observation:
      "The system considered another piece of payment information that we cannot reliably explain here.",

    explanation:
      "There is not enough information to explain what this finding means in practice.",

    recommendation:
      "Ask a fraud analyst to review this finding.",
  };
}

function modelDisplayName(name: string): string {
  const names: Record<string, string> = {
    xgboost: "XGBoost",
    lightgbm: "LightGBM",
    graphsage: "GraphSAGE",
  };

  return names[name.toLowerCase()] ?? name;
}

function buildRiskFactors(
  evidence: SimpleEvidence,
): SimpleRiskFactor[] {
  const details = evidence.explanationEvidence;

  if (details?.status !== "AVAILABLE") {
    return [];
  }

  const weights = evidence.ensembleWeights ?? {};

  const grouped = new Map<
    string,
    {
      positive: Set<string>;
      negative: Set<string>;
    }
  >();

  for (const [modelName, model] of Object.entries(
    details.models ?? {},
  )) {
    const weight = weights[modelName] ?? 0;

    if (
      !Number.isFinite(weight) ||
      weight <= 0 ||
      model.method !== "native TreeSHAP" ||
      model.units !== "uncalibrated log-odds"
    ) {
      continue;
    }

    for (const [feature, value] of Object.entries(
      model.contributions ?? {},
    )) {
      if (!Number.isFinite(value) || value === 0) {
        continue;
      }

      const group = grouped.get(feature) ?? {
        positive: new Set<string>(),
        negative: new Set<string>(),
      };

      if (value > 0) {
        group.positive.add(modelDisplayName(modelName));
      } else {
        group.negative.add(modelDisplayName(modelName));
      }

      grouped.set(feature, group);
    }
  }

  const factors: SimpleRiskFactor[] = [];

  for (const [feature, group] of grouped) {
    const positive = Array.from(group.positive);
    const negative = Array.from(group.negative);

    const direction: RiskDirection =
      positive.length > 0 && negative.length > 0
        ? "mixed"
        : positive.length > 0
          ? "increasing"
          : "decreasing";

    const description = describeFeature(
      feature,
      evidence,
    );

    const modelExplanation =
      direction === "mixed"
        ? `The system's checks disagreed about whether this information raised or reduced concerns.`
        : direction === "increasing"
          ? "This information raised concerns in at least one of the system's checks."
          : "This information reduced concerns in at least one of the system's checks.";

    factors.push({
      id: feature,
      title: description.title,
      direction,
      observation: description.observation,
      explanation:
        `${modelExplanation} ${description.explanation}`,
      recommendation: description.recommendation,
      supportingModels: Array.from(
        new Set([...positive, ...negative]),
      ),
    });
  }

  return factors;
}

function buildGraphFactors(
  evidence: SimpleEvidence,
): SimpleGraphFactor[] {
  const details = evidence.explanationEvidence;
  const graph = details?.graph;
  const weight = evidence.ensembleWeights?.graphsage ?? 0;

  if (
    details?.status !== "AVAILABLE" ||
    !Number.isFinite(weight) ||
    weight <= 0 ||
    graph?.method !== "relation removal ablation"
  ) {
    return [];
  }

  const factors: SimpleGraphFactor[] = [];

  for (const [name, relation] of Object.entries(
    graph.relations ?? {},
  )) {
    const label = RELATION_LABELS[name];

    if (
      !label ||
      !Number.isInteger(relation.priorTransactionCount) ||
      relation.priorTransactionCount < 0 ||
      !Number.isFinite(relation.probabilityDelta) ||
      Math.abs(relation.probabilityDelta) > 1
    ) {
      continue;
    }

    const count = relation.priorTransactionCount;
    const delta = relation.probabilityDelta;

    const direction =
      delta > 0
        ? "increasing"
        : delta < 0
          ? "decreasing"
          : "neutral";

    const effect =
      delta > 0
        ? "Considering this connection raised concerns in the system's check of linked activity."
        : delta < 0
          ? "Considering this connection reduced concerns in the system's check of linked activity."
          : "Considering this connection made no difference to the linked-activity check.";

    factors.push({
      id: name,

      title:
        `Payments linked to this ${label}`,

      direction,

      observation:
        `The system found ${count} earlier payment${count === 1 ? "" : "s"} linked through this ${label}.`,

      explanation:
        `${effect} Legitimate payments can also share these connections. A connection alone does not prove fraud.`,

      recommendation:
        `If authorised, check the payments linked to this ${label}.`,
    });
  }

  return factors;
}

function describeFallback(
  reason?: string | null,
): string | null {
  if (!reason) return null;

  return (
    "The system used an alternative checking method. " +
    "Some information about linked payments may be unavailable. " +
    "Ask an analyst to review the Technical explanation."
  );
}

export function buildSimpleRiskExplanation(
  input: SimpleExplanationInput,
): SimpleRiskExplanation {
  const evidence = input.evidence ?? {};
  const history = evidence.historicalComparisons;

  const risk = input.riskLevel?.toUpperCase() ??
    "UNCLASSIFIED";

  const riskLevel =
    Object.prototype.hasOwnProperty.call(
      RISK_DESCRIPTIONS,
      risk,
    )
      ? risk
      : "UNCLASSIFIED";

  const riskScore =
    typeof input.riskScore === "number" &&
    Number.isFinite(input.riskScore) &&
    input.riskScore >= 0 &&
    input.riskScore <= 100
      ? input.riskScore
      : null;

  const factors = buildRiskFactors(evidence);
  const graphFactors = buildGraphFactors(evidence);

  const increasingFactors = factors.filter(
    factor => factor.direction === "increasing",
  );

  const decreasingFactors = factors.filter(
    factor => factor.direction === "decreasing",
  );

  const mixedFactors = factors.filter(
    factor => factor.direction === "mixed",
  );

  const recommendations = new Set<string>();

  if (riskLevel === "CRITICAL") {
    recommendations.add(
      "Review this payment urgently using your organisation's approved procedures.",
    );
  } else if (riskLevel === "HIGH") {
    recommendations.add(
      "Check the payment details before making a decision.",
    );
  } else {
    recommendations.add(
      "Follow your organisation's normal payment review policy.",
    );
  }

  for (const factor of [
    ...increasingFactors,
    ...mixedFactors,
  ]) {
    recommendations.add(factor.recommendation);
  }

  for (const factor of graphFactors) {
    if (factor.direction === "increasing") {
      recommendations.add(factor.recommendation);
    }
  }

  const limitations = [
    "A high risk score does not prove fraud.",

    "Each finding is part of the assessment. You cannot add them together to calculate the final score.",

    "FraudSentinel was trained and tested using simulated payments. Its scores have not yet been validated using real-world fraud data.",
  ];

  if (history?.source === "RECONSTRUCTED") {
    limitations.push(
      "Some past payment comparisons were reconstructed after scoring using earlier records. They may differ from what the system originally saw.",
    );
  }

  const evidenceAvailable =
    factors.length > 0 || graphFactors.length > 0;

  if (!evidenceAvailable) {
    limitations.push(
      "The risk level is available, but we cannot reliably explain why this payment received that rating.",
    );
  }

  const overview =
    riskScore === null
      ? `The risk score is unavailable. ${RISK_DESCRIPTIONS[riskLevel]}`
      : `Fraud risk score: ${riskScore.toFixed(2)} out of 100. ${RISK_DESCRIPTIONS[riskLevel]}`;

  return {
    transactionRef: input.transactionRef,
    riskLevel,
    riskScore,
    overview,

    transactionAmount:
      typeof input.amount === "string" &&
      /^\d+(?:\.\d+)?$/.test(input.amount) &&
      Number.isFinite(Number(input.amount)) &&
      Number(input.amount) > 0 &&
      typeof input.currency === "string" &&
      /^[A-Z]{3}$/.test(input.currency)
        ? formatMoney(Number(input.amount), input.currency)
        : validHistory(history)
          ? formatMoney(history.currentAmount, history.currency)
          : null,

    increasingFactors,
    decreasingFactors,
    mixedFactors,
    graphFactors,

    historicalStatements:
      describeHistoricalComparisons(history),

    recommendations: Array.from(recommendations),
    limitations,

    fallbackMessage:
      evidence.fallbackReason === "NO_PRIOR_RELATIONSHIPS"
        ? "No earlier linked payments were available to the system when it assessed this transaction. The system used an alternative checking method. Fraud detection is less reliable without transaction history, and a low score does not guarantee that this payment is safe."
        : describeFallback(evidence.fallbackReason),

    evidenceAvailable,
  };
}