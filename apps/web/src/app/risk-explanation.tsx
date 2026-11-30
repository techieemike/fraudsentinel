"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  getAuthorizedLevels,
  isRecord,
  type ExplanationResponse,
  type FullExplanationResponse,
  type ExplanationLevel,
} from "./risk-explanation-contract";

interface ModelEvidence {
  method: string;
  units: string;
  baseValue: number;
  contributions: Record<string, number>;
}

interface GraphRelation {
  priorTransactionCount: number;
  probabilityDelta: number;
}

interface HistoricalComparison {
  count: number;
  averageAmount: number;
  currentToAverageRatio: number | null;
}

interface HistoricalComparisons {
  source?: string;
  asOf?: string;
  currentAmount: number;
  currency: string;
  historyLimitPerRelation: number;
  relations: Record<string, HistoricalComparison>;
}

interface Evidence {
  inputFeatures?: Record<string, number>;
  historicalComparisons?: HistoricalComparisons;
  modelProbabilities?: Record<string, number | null>;
  ensembleWeights?: Record<string, number>;
  fallbackReason?: string | null;
  explanationEvidence?: {
    status: string;
    version?: string;
    models?: Record<string, ModelEvidence>;
    graph?: {
      method: string;
      units: string;
      relations: Record<string, GraphRelation>;
    };
  };
}

type Explanation = FullExplanationResponse<Evidence>;
type ResponseData = ExplanationResponse<Evidence>;
type Level = ExplanationLevel;

function hasSimpleExplanation(response: unknown): boolean {
  if (!isRecord(response)) return false;

  const simple = response.simpleExplanation;

  if (!isRecord(simple)) return false;

  const validScore =
    simple.riskScore === null ||
    (
      typeof simple.riskScore === "number" &&
      Number.isFinite(simple.riskScore) &&
      simple.riskScore >= 0 &&
      simple.riskScore <= 100
    );

  const validRiskLevel =
    typeof simple.riskLevel === "string" &&
    [
      "LOW",
      "MEDIUM",
      "HIGH",
      "CRITICAL",
      "UNCLASSIFIED",
    ].includes(simple.riskLevel);

  const validFactors = (value: unknown): boolean =>
    Array.isArray(value) &&
    value.every(
      factor =>
        isRecord(factor) &&
        typeof factor.id === "string" &&
        typeof factor.title === "string" &&
        typeof factor.observation === "string" &&
        typeof factor.explanation === "string" &&
        typeof factor.direction === "string" &&
        [
          "increasing",
          "decreasing",
          "mixed",
          "neutral",
        ].includes(factor.direction),
    );

  const validStrings = (value: unknown): boolean =>
    Array.isArray(value) &&
    value.every(item => typeof item === "string");

  return (
    typeof simple.transactionRef === "string" &&
    simple.transactionRef === response.transactionRef &&
    validScore &&
    validRiskLevel &&
    (
      simple.transactionAmount === null ||
      typeof simple.transactionAmount === "string"
    ) &&
    typeof simple.evidenceAvailable === "boolean" &&
    validFactors(simple.increasingFactors) &&
    validFactors(simple.decreasingFactors) &&
    validFactors(simple.mixedFactors) &&
    validFactors(simple.graphFactors) &&
    validStrings(simple.historicalStatements) &&
    validStrings(simple.recommendations) &&
    validStrings(simple.limitations) &&
    (
      simple.fallbackMessage === null ||
      typeof simple.fallbackMessage === "string"
    )
  );
}

const FEATURE_NAMES: Record<string, string> = {
  log_amount: "Transaction amount",
  amount: "Transaction amount",
  accountId_mean_log_amount: "Account's historical transaction amounts",
  accountId_count: "Account transaction history",
  merchantId_count: "Merchant transaction history",
  deviceId_count: "Device transaction history",
  networkId_count: "Network transaction history",
};

const RELATION_NAMES: Record<string, string> = {
  merchant: "Merchant",
  accountId: "Account",
  merchantId: "Merchant",
  deviceId: "Device",
  networkId: "Network",
};

function readableFeature(name: string): string {
  const friendlyNames: Record<string, string> = {
    deviceId_mean_log_amount: "Amounts associated with this device",
    networkId_mean_log_amount: "Amounts associated with this network",
    merchant_mean_log_amount: "Amounts associated with this merchant",
    accountId_history_count_capped_5: "Recent account transaction history",
    deviceId_history_count_capped_5: "Recent device transaction history",
    merchant_history_count_capped_5: "Recent merchant transaction history",
    networkId_history_count_capped_5: "Recent network transaction history",
    utc_night: "Transaction time",
  };

  return FEATURE_NAMES[name] ?? friendlyNames[name] ?? "Another transaction characteristic";
}

function readableRelation(name: string): string {
  return RELATION_NAMES[name] ?? name.replaceAll("_", " ");
}

function getContributions(data: Explanation) {
  if(data.evidence?.explanationEvidence?.status!=='AVAILABLE') return [];
  const models = data.evidence?.explanationEvidence?.models ?? {};
  const weights = data.evidence?.ensembleWeights ?? {};

  return Object.entries(models)
    .filter(([name,model]) => (weights[name] ?? 0) > 0 && model.method==='native TreeSHAP' && model.units==='uncalibrated log-odds')
    .flatMap(([modelName, model]) =>
      Object.entries(model.contributions ?? {})
        .filter(([, value]) => Number.isFinite(value) && value !== 0)
        .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
        .map(([feature, value]) => ({
          modelName,
          feature,
          value,
          units: model.units,
          weight: weights[modelName],
        }))
    );
}

function activeGraph(data: Explanation) {
  const graph=data.evidence?.explanationEvidence?.graph;
  return data.evidence?.explanationEvidence?.status==='AVAILABLE' && (data.evidence?.ensembleWeights?.graphsage ?? 0)>0 && graph?.method==='relation removal ablation' ? graph : undefined;
}

function SimpleExplanation({ data }: { data: ResponseData }) {
  const explanation = data.simpleExplanation;

  const riskStyles: Record<string, string> = {
    LOW: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    MEDIUM: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    HIGH: "border-orange-500/30 bg-orange-500/10 text-orange-300",
    CRITICAL: "border-red-500/40 bg-red-500/20 text-red-300",
    UNCLASSIFIED: "border-white/10 bg-slate-800 text-slate-300",
  };

  const scoreStyles: Record<string, string> = {
    LOW: "bg-emerald-500",
    MEDIUM: "bg-amber-500",
    HIGH: "bg-orange-500",
    CRITICAL: "bg-red-600",
    UNCLASSIFIED: "bg-slate-400",
  };

  const riskMessages: Record<string, string> = {
    LOW: "This payment was rated low risk. Continue normal monitoring.",
    MEDIUM: "This payment was rated medium risk. Additional checks may be needed.",
    HIGH: "This payment was rated high risk and needs further investigation.",
    CRITICAL: "This payment was rated critical risk. It needs urgent investigation.",
    UNCLASSIFIED: "The risk level is unavailable.",
  };

  const riskLabel =
    explanation.riskLevel === "UNCLASSIFIED"
      ? "Risk unavailable"
      : `${explanation.riskLevel} RISK`;

  const factorGroups = [
    {
      title: "What raised concerns?",
      empty: "No specific findings that raised concerns are available.",
      style: "border-amber-500/20 bg-amber-500/5",
      heading: "text-amber-300",
      factors: [
        ...explanation.increasingFactors,
        ...explanation.graphFactors.filter(
          factor => factor.direction === "increasing",
        ),
      ],
    },
    {
      title: "What reduced concerns?",
      empty: "No specific findings that reduced concerns are available.",
      style: "border-emerald-500/20 bg-emerald-500/5",
      heading: "text-emerald-300",
      factors: [
        ...explanation.decreasingFactors,
        ...explanation.graphFactors.filter(
          factor => factor.direction === "decreasing",
        ),
      ],
    },
    {
      title: "Where did the checks disagree?",
      empty: "",
      style: "border-blue-500/20 bg-blue-500/5",
      heading: "text-blue-300",
      factors: explanation.mixedFactors,
    },
  ];

  const neutralFactors = explanation.graphFactors.filter(
    factor => factor.direction === "neutral",
  );

  return (
    <div className="min-w-0 space-y-4 text-sm text-slate-200 [overflow-wrap:anywhere]">

      {/* 1. What happened? */}

      <section className="rounded-xl border border-white/10 bg-[#111827] p-4">

        <h4 className="text-base font-semibold text-slate-100">
          1. What happened?
        </h4>

        <p className="mt-2 break-all text-xs text-slate-400">
          Transaction: {explanation.transactionRef}
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">

          <div>
            <p className="text-xs text-slate-400">
              Fraud risk score
            </p>

            <p className="mt-1 text-3xl font-bold text-slate-100">
              {explanation.riskScore === null
                ? "Unavailable"
                : explanation.riskScore.toFixed(2)}

              {explanation.riskScore !== null && (
                <span className="ml-1 text-base font-normal text-slate-400">
                  / 100
                </span>
              )}
            </p>
          </div>

          <span
            className={
              "rounded-full border px-3 py-1.5 text-xs font-semibold " +
              riskStyles[explanation.riskLevel]
            }
          >
            {riskLabel}
          </span>

        </div>

        {explanation.riskScore !== null && (
          <div
            role="meter"
            aria-label="Fraud risk score"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={explanation.riskScore}
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-700"
          >
            <div
              className={
                "h-full rounded-full " +
                scoreStyles[explanation.riskLevel]
              }
              style={{
                width: `${explanation.riskScore}%`,
              }}
            />
          </div>
        )}

        <div className="mt-4 rounded-lg bg-slate-800/70 p-3">
          <p className="text-xs text-slate-400">
            Transaction amount
          </p>

          <p className="mt-1 text-lg font-semibold text-slate-100">
            {explanation.transactionAmount ?? "Unavailable"}
          </p>
        </div>

        <p className="mt-3 leading-relaxed">
          {riskMessages[explanation.riskLevel]}
        </p>

      </section>

      {/* 2. Why did this payment receive this score? */}

      <section className="space-y-3 rounded-xl border border-white/10 bg-[#111827] p-4">

        <h4 className="text-base font-semibold text-slate-100">
          2. Why did this payment receive this score?
        </h4>

        {!explanation.evidenceAvailable ? (
          <p className="rounded-lg bg-slate-800/70 p-3 leading-relaxed">
            We do not have enough information to reliably explain
            why this payment received its risk rating.
          </p>
        ) : (
          factorGroups.map(group => {

            if (group.factors.length === 0 && !group.empty) {
              return null;
            }

            return (
              <div
                key={group.title}
                className={
                  "rounded-lg border p-3 " + group.style
                }
              >

                <h5 className={"font-semibold " + group.heading}>
                  {group.title}
                </h5>

                {group.factors.length === 0 ? (
                  <p className="mt-2 text-slate-400">
                    {group.empty}
                  </p>
                ) : (
                  <div className="mt-2 divide-y divide-white/10">

                    {group.factors.map((factor, index) => (
                      <article
                        key={`${factor.id}-${index}`}
                        className="space-y-1 py-3 first:pt-0 last:pb-0"
                      >

                        <h6 className="font-semibold text-slate-100">
                          {factor.title}
                        </h6>

                        <p className="leading-relaxed">
                          {factor.observation}
                        </p>

                        <p className="leading-relaxed text-slate-400">
                          {factor.explanation}
                        </p>

                      </article>
                    ))}

                  </div>
                )}

              </div>
            );
          })
        )}

        {neutralFactors.length > 0 && (
          <details className="rounded-lg border border-white/10 p-3">

            <summary className="cursor-pointer font-medium text-slate-300">
              Other linked payments checked
            </summary>

            <div className="mt-3 space-y-3">

              {neutralFactors.map(factor => (
                <div key={factor.id}>
                  <p className="font-medium text-slate-100">
                    {factor.title}
                  </p>

                  <p className="mt-1 leading-relaxed">
                    {factor.observation}
                  </p>

                  <p className="mt-1 text-slate-400">
                    {factor.explanation}
                  </p>
                </div>
              ))}

            </div>

          </details>
        )}

        <details className="rounded-lg border border-white/10 p-3">

          <summary className="cursor-pointer font-medium text-slate-300">
            Compare with past payments
          </summary>

          <p className="mt-3 text-xs leading-relaxed text-slate-400">
            These comparisons provide additional information.
            They do not necessarily explain the risk score.
          </p>

          <ul className="mt-3 list-disc space-y-3 pl-5">

            {explanation.historicalStatements.map(
              (statement, index) => (
                <li key={index} className="leading-relaxed">
                  {statement}
                </li>
              ),
            )}

          </ul>

        </details>

        {explanation.fallbackMessage && (
          <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 leading-relaxed text-amber-200">
            {explanation.fallbackMessage}
          </p>
        )}

      </section>

      {/* 3. Does this mean fraud occurred? */}

      <section className="rounded-xl border border-white/10 bg-[#111827] p-4">

        <h4 className="text-base font-semibold text-slate-100">
          3. Does this mean fraud occurred?
        </h4>

        <p className="mt-2 leading-relaxed">
          <strong className="text-amber-300">
            Not necessarily.
          </strong>{" "}
          The risk score alone does not confirm fraud.
          A payment can raise concerns and still be legitimate.
        </p>

        <p className="mt-3 text-xs leading-relaxed text-slate-400">
          FraudSentinel's current models were trained and tested
          using simulated payments. Their scores have not yet
          been validated using real-world fraud data.
        </p>

        <details className="mt-3">

          <summary className="cursor-pointer text-xs font-medium text-slate-300">
            What else should I know?
          </summary>

          <ul className="mt-2 list-disc space-y-2 pl-5 text-xs leading-relaxed text-slate-400">

            {explanation.limitations.map(
              (limitation, index) => (
                <li key={index}>{limitation}</li>
              ),
            )}

          </ul>

        </details>

      </section>

      {/* 4. What should you do? */}

      <section className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4">

        <h4 className="text-base font-semibold text-blue-100">
          4. What should you do?
        </h4>

        <ol className="mt-3 space-y-3">

          {explanation.recommendations.map(
            (recommendation, index) => (
              <li key={index} className="flex items-start gap-3">

                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-500/20 text-xs font-semibold text-blue-300">
                  {index + 1}
                </span>

                <span className="leading-relaxed">
                  {recommendation}
                </span>

              </li>
            ),
          )}

        </ol>

        <p className="mt-4 border-t border-white/10 pt-3 text-xs leading-relaxed text-slate-400">
          {data.accessLevel === "FULL"
            ? "Need more detail? Open the Analyst or Technical tab."
            : "Contact an authorised analyst if you require further information."}
        </p>

      </section>

    </div>
  );
}

function AnalystExplanation({ data }: { data: Explanation }) {
  const contributions = getContributions(data);
  const graph = activeGraph(data);

  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-semibold text-white">
          Model-supported risk indicators
        </h4>

        <p className="mt-1 text-xs text-slate-400">
          Contributions describe individual model associations.
          Values from different models or attribution units must not
          be added together.
        </p>

        {contributions.length === 0 ? (
          <p className="mt-2">
            No supported feature contributions are available.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {contributions.map((item, index) => (
              <li
                key={`${item.modelName}-${item.feature}-${index}`}
                className="rounded-lg border border-white/10 p-3"
              >
                <p className="font-medium">
                  {readableFeature(item.feature)}
                </p>

                <p className="text-xs text-slate-400">
                  {item.modelName} | {item.feature}
                  {" | "}Effective weight {(item.weight*100).toFixed(1)}%
                </p>

                <p className={
                  item.value > 0 ? "text-amber-300" : "text-emerald-300"
                }>
                  {item.value > 0 ? "Increased" : "Decreased"} model margin
                  {" "}({item.value > 0 ? "+" : ""}
                  {item.value.toFixed(3)} {item.units})
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {graph && (
        <div>
          <h4 className="font-semibold text-white">
            Graph relationship evidence
          </h4>

          <p className="mt-1 text-xs text-slate-400">
            Relation-removal measurements describe changes in the
            graph model's output, not the full ensemble score.
          </p>

          <ul className="mt-3 space-y-2">
            {Object.entries(graph.relations ?? {}).map(([name, relation]) => (
              <li key={name} className="rounded-lg border border-white/10 p-3">
                <strong>{readableRelation(name)}</strong>

                <p>
                  Earlier connected transactions:{" "}
                  {relation.priorTransactionCount}
                </p>

                <p>
                  Measured graph probability change:{" "}
                  {(relation.probabilityDelta * 100).toFixed(2)}
                  {" "}percentage points
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-xs text-slate-400">
        These indicators are model associations, not established
        causes or confirmation of fraudulent behaviour.
      </p>
    </div>
  );
}

function TechnicalExplanation({ data }: { data: Explanation }) {
  const evidence = data.evidence ?? {};
  const details = evidence.explanationEvidence;

  return (
    <div className="space-y-5">
      <div>
        <h4 className="font-semibold text-white">
          Model metadata
        </h4>

        <p>Model version: {data.modelVersion ?? "Not recorded"}</p>
        <p>Provenance: {data.provenance}</p>
        <p>Explanation status: {details?.status ?? "UNAVAILABLE"}</p>
        <p>Explanation version: {details?.version ?? "Not recorded"}</p>

        {evidence.fallbackReason && (
          <p className="mt-2 text-amber-300">
            Graph fallback: {evidence.fallbackReason.replaceAll("_", " ")}
          </p>
        )}
      </div>

      {evidence.modelProbabilities && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-2 text-left font-semibold">
              Model predictions and effective ensemble weights
            </caption>

            <thead>
              <tr>
                <th className="p-2">Model</th>
                <th className="p-2">Prediction</th>
                <th className="p-2">Weight</th>
              </tr>
            </thead>

            <tbody>
              {Object.entries(evidence.modelProbabilities).map(
                ([name, probability]) => (
                  <tr key={name} className="border-t border-white/10">
                    <td className="p-2">{name}</td>
                    <td className="p-2">
                      {probability === null
                        ? "Unavailable"
                        : `${(probability * 100).toFixed(2)}%`}
                    </td>
                    <td className="p-2">
                      {((evidence.ensembleWeights?.[name] ?? 0) * 100).toFixed(1)}%
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}

      {details?.models &&
        Object.entries(details.models).filter(([name])=>(evidence.ensembleWeights?.[name]??0)>0).map(([name, model]) => (
          <div key={name}>
            <h4 className="font-semibold text-white">
              {name}: {model.method}
            </h4>

            <p className="text-xs text-slate-400">
              Attribution units: {model.units}.
              Base value: {model.baseValue.toFixed(3)}.
              These attributions are not additive to the hybrid probability.
            </p>

            <ul className="mt-2 space-y-1">
              {Object.entries(model.contributions)
                .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                .map(([feature, value]) => (
                  <li key={feature}>
                    {feature}: {value >= 0 ? "+" : ""}
                    {value.toFixed(3)}
                  </li>
                ))}
            </ul>
          </div>
        ))}

      {details?.graph && activeGraph(data) && (
        <div>
          <h4 className="font-semibold text-white">
            GraphSAGE: {details.graph.method}
          </h4>

          <p className="text-xs text-slate-400">
            Units: {details.graph.units}
          </p>

          {Object.entries(details.graph.relations ?? {}).map(
            ([name, relation]) => (
              <p key={name} className="mt-2">
                {name}: {relation.priorTransactionCount} prior transactions;
                probability delta{" "}
                {(relation.probabilityDelta * 100).toFixed(2)}
                {" "}percentage points.
              </p>
            )
          )}
        </div>
      )}

      <p className="text-xs text-slate-400">
        Model associations do not prove fraud.
        Current model validation uses synthetic data only.
      </p>
    </div>
  );
}

export default function RiskExplanation({
  id,
  initiallyOpen = false,
}: {
  id: string;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [level, setLevel] = useState<Level>("simple");
  const [data, setData] = useState<ResponseData>();
  const [error, setError] = useState("");

  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  function openModal() {
    setLevel("simple");
    setData(undefined);
    setError("");
    setOpen(true);
  }

  function closeModal() {
    setOpen(false);
  }

  useEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 });
  }, [level]);

  useEffect(() => {
    if (!open) return;

    const abort = new AbortController();

    setError("");
    setData(undefined);

    void fetch(
      "/api/stream/explanation/" + encodeURIComponent(id),
      {
        cache: "no-store",
        signal: abort.signal,
      }
    )
      .then(async response => {
        if (!response.ok) {
          throw new Error(
            "Explanation unavailable for this record."
          );
        }

        return response.json();
      })
      .then(result => {
        if (!abort.signal.aborted) {
          if (
            !isRecord(result) ||
            getAuthorizedLevels(result).length === 0 ||
            !hasSimpleExplanation(result) ||
            (
              result.accessLevel === "FULL" &&
              !isRecord(result.evidence)
            )
          ) {
            throw new Error(
              "Explanation response is invalid or unauthorized."
            );
          }

          setLevel("simple");
          setData(result as unknown as ResponseData);
        }
      })
      .catch(error => {
        if (!abort.signal.aborted) {
          setError(error.message);
        }
      });

    return () => abort.abort();
  }, [open, id]);

  const authorizedLevels = getAuthorizedLevels(data);

  const levels: { value: Level; label: string }[] = [
    { value: "simple", label: "Simple" },
    { value: "analyst", label: "Analyst" },
    { value: "technical", label: "Technical" },
  ];

  const visibleLevels = levels.filter(
    option => authorizedLevels.includes(option.value),
  );

  const activeLevel: Level = authorizedLevels.includes(level)
    ? level
    : "simple";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={openModal}
        className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-md text-left text-xs font-medium text-blue-400 transition-colors hover:text-blue-300 focus-visible:outline-2 focus-visible:outline-blue-400"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-4 w-4 shrink-0"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 7.5v.5" />
        </svg>

        Why this risk score?
      </button>

      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onCancel={event => {
          event.preventDefault();
          closeModal();
        }}
        onClose={() => {
          setOpen(false);
          triggerRef.current?.focus();
        }}
        onClick={event => {
          if (event.target === event.currentTarget) {
            closeModal();
          }
        }}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-[760px] overflow-hidden rounded-2xl border border-slate-700 bg-[#0b1120] p-0 text-left text-sm text-slate-200 shadow-2xl backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        {open && (
          <div className="flex max-h-[90dvh] min-w-0 flex-col">

            <header className="shrink-0 border-b border-white/10 bg-[#111827] px-4 py-4 sm:px-6">

              <div className="flex min-w-0 items-start justify-between gap-3">

                <div className="min-w-0">

                  <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
                    FraudSentinel | Explainable AI
                  </p>

                  <h2
                    id={titleId}
                    className="mt-1 text-lg font-semibold text-white sm:text-xl"
                  >
                    Risk Score Explanation
                  </h2>

                  <p className="mt-1 text-xs leading-relaxed text-slate-400 sm:text-sm">
                    Understand the recorded evidence behind this assessment.
                  </p>

                </div>

                <button
                  ref={closeRef}
                  type="button"
                  aria-label="Close risk explanation"
                  onClick={closeModal}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-xl text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-blue-400"
                >
                  <span aria-hidden="true">&times;</span>
                </button>

              </div>

              <div
                role="group"
                aria-label="Explanation detail level"
                className="mt-4 grid min-w-0 gap-1 rounded-xl border border-white/10 bg-[#080d18] p-1"
                hidden={visibleLevels.length === 0}
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, visibleLevels.length)}, minmax(0, 1fr))`,
                }}
              >
                {visibleLevels.map(option => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={activeLevel === option.value}
                    onClick={() => {
                      if (authorizedLevels.includes(option.value)) {
                        setLevel(option.value);
                      }
                    }}
                    className={
                      "min-w-0 rounded-lg border px-1 py-2.5 text-center text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-blue-400 sm:px-3 sm:text-sm " +
                      (
                        activeLevel === option.value
                          ? "border-blue-500 bg-blue-600 text-white"
                          : "border-transparent text-slate-400 hover:bg-white/5 hover:text-white"
                      )
                    }
                  >
                    {option.label}
                  </button>
                ))}
              </div>

            </header>

            <div
              ref={contentRef}
              className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain [color-scheme:dark] [scrollbar-width:thin] [scrollbar-color:#475569_#0b1120] px-4 py-4 whitespace-normal [overflow-wrap:anywhere] sm:px-6"
            >
              {error ? (
                <p
                  role="alert"
                  className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-200"
                >
                  {error}
                </p>
              ) : !data ? (
                <div
                  role="status"
                  className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-4"
                >
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-blue-400 border-r-transparent"
                  />

                  <span>
                    Loading transaction risk evidence...
                  </span>
                </div>
              ) : (
                <>
                  {data.accessLevel === "FULL" && activeLevel !== "simple" && authorizedLevels.includes(activeLevel) && (
                    <section className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">

                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                        Transaction risk assessment
                      </p>

                      <h3 className="mt-2 break-all font-semibold text-white">
                        {data.transactionRef}
                      </h3>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">

                        <div>
                          <p className="text-xs text-slate-400">
                            Recorded risk score
                          </p>

                          <p className="mt-1 text-2xl font-bold text-white">
                            {data.riskScore?.toFixed(2) ?? "Unscored"}

                            {data.riskScore !== null && (
                              <span className="ml-1 text-sm font-normal text-slate-400">
                                / 100
                              </span>
                            )}
                          </p>
                        </div>

                        <span className={
                          "rounded-full border px-3 py-1 text-xs font-semibold " +
                          (
                            data.riskLevel === "CRITICAL"
                              ? "border-red-500/40 bg-red-500/20 text-red-300"
                              : data.riskLevel === "HIGH"
                                ? "border-orange-500/30 bg-orange-500/10 text-orange-300"
                              : data.riskLevel === "MEDIUM"
                                ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                : data.riskLevel === "LOW"
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-slate-600 bg-slate-800 text-slate-300"
                          )
                        }>
                          {data.riskLevel ?? "Unclassified"}
                        </span>
                      </div>

                      <div className="mt-4 rounded-lg bg-slate-800/60 p-3">
                        <p className="text-xs text-slate-400">
                          Transaction amount
                        </p>
                        <p className="mt-1 text-lg font-semibold text-white">
                          {data.simpleExplanation.transactionAmount ?? "Unavailable"}
                        </p>
                      </div>

                    </section>
                  )}

                  {activeLevel === "simple" && authorizedLevels.includes("simple") && (
                    <SimpleExplanation data={data} />
                  )}

                  {data.accessLevel === "FULL" && activeLevel === "analyst" && authorizedLevels.includes("analyst") && (
                    <AnalystExplanation data={data} />
                  )}

                  {data.accessLevel === "FULL" && activeLevel === "technical" && authorizedLevels.includes("technical") && (
                    <TechnicalExplanation data={data} />
                  )}
                </>
              )}
            </div>

            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#111827] px-4 py-3 sm:px-6">

              <p className="min-w-0 flex-1 text-xs leading-relaxed text-slate-400">
                A risk score is not proof of fraud.
              </p>

              <button
                type="button"
                onClick={closeModal}
                className="shrink-0 rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-blue-400"
              >
                Close
              </button>

            </footer>

          </div>
        )}
      </dialog>
    </>
  );
}