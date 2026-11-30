# FraudSentinel model card

## Model identity and purpose

FraudSentinel V2 uses a hybrid scoring service in `apps/ml-service` to assign a
fraud probability and risk tier to payment events. The system is intended for
**decision support and investigation triage** in multi-tenant, multi-currency
payment operations, including Mobile Money and USSD channels. It is not a
representative real-world fraud model and must not be represented as validated
for production detection quality.

The worker persists the tabular probability, graph probability, effective blend
weights, decision/risk tier, model provenance and explanation metadata. Rules may
only preserve or escalate a model decision; no rule can downgrade to `ALLOW`.
`BLOCK` wins over `REVIEW`.

## Components

| Component | Role |
|---|---|
| Logistic regression | Tabular baseline/fallback when graph context is unavailable. |
| Random forest | Held-out baseline comparison; not the deployed tabular model. |
| Mean-aggregation GNN | Relation-aware model over account/device/network ego graphs. |
| Hybrid scorer | Calibrates both deployed models and blends them. Measured validation selected 100% graph weight when context exists; tabular supplies fallback. |

Recorded artifact version in development handover:
`synthetic-trees-graphsage-v3.1` with weights `60/0/40` for the live historical
checkpoint. The calibration/evaluation artifact is `apps/ml-service/hybrid-evaluation.json`.
Model version, weights and provenance are returned by telemetry and transaction
APIs rather than inferred by the UI.

## Training and evaluation data

- 12,000 synthetic training rows, 4,000 validation rows, 6,000 test rows.
- 120 positives in the held-out test set.
- Disjoint synthetic ego graphs; generator conditions neighbourhood features on
  the label. Ego-graph lookups exclude events at or after the focal timestamp,
  which reduces direct future leakage but does not establish real-world temporal
  generalisation.
- Confirmed fraud/false-positive reporting uses only
  `TransactionIngestion.syntheticGroundTruthFraud`. Where real-world labels are
  unavailable, confirmed metrics are `null`.

## Measured synthetic results

| Model | PR-AUC / average precision | ROC-AUC | Recall at threshold 40 | Genuine routed MEDIUM/HIGH |
|---|---:|---:|---:|---:|
| Logistic regression | 0.1447 | 0.8243 | 0.0167 | 1 |
| Random forest baseline | 0.1158 | 0.7581 | 0.0000 | 0 |
| GNN | 0.5907 | 0.9752 | 0.4417 | 38 |
| Hybrid (graph context) | 0.5907 | 0.9752 | 0.4417 | 38 |

At the demonstration defaults (LOW below 40, MEDIUM 40–69, HIGH 70+), the hybrid
routed 5,909 test events LOW, 56 MEDIUM and 35 HIGH; 67 positives remained LOW
and 38 genuine events were routed to review or escalation.

Additional recorded observations:

- Single-row inference with both models: p50 **0.228 ms**, p95 **0.506 ms**
  in-process. These are model-call measurements, not end-to-end API latency.
- Cold-start recall: **0.36036**. Cold-start GraphSAGE outputs and latencies are
  reported as unavailable where evidence is absent; no confidence is invented.
- Final bounded end-to-end pipeline observation: **4.91 acceptance TPS** and
  **4.50 completed TPS** (31/31 synthetic events scored, 0 failed, processing
  p95 525.51 ms, mean inference HTTP 38.55 ms). Sustained **10 TPS is not
  validated**; the simulator default remains 1 TPS.

## Fairness, scope and known limitations

- No representative real-world chronological account/device/network data has
  been evaluated. Do not choose production thresholds from these synthetic
  results alone.
- The demonstration thresholds 40/70 and CRITICAL 90 are unchanged. Tenant
  administrators can configure audited thresholds; the worker records the
  effective thresholds used for each score.
- Channel counts are only representative for newly ingested canonical
  `paymentChannel` values. Legacy unclassified channels remain until data is
  migrated or re-ingested; no silent backfill was performed.
- Amount aggregation is separated by currency. Cross-currency totals are not a
  meaningful single number and are not produced.
- XAI access is restricted: Simple/Analyst/Technical views require tenant
  transaction authorisation and merchant ownership; `SUPER_ADMIN` analytics,
  telemetry and reports contain aggregates only, never tenant case content or
  XAI evidence. Zero-effective-weight models are excluded from interpretation.
  Unavailable attributions or histories remain explicit.
- ML telemetry is in-process and short-window in the current API implementation.
  Multi-replica aggregation and durable telemetry across restarts remain open.

## Governance and monitoring

`GET /api/v1/models/telemetry` reports latency percentiles, throughput,
provenance, effective weights, fallback availability and governance metadata as
aggregates. The platform ML Health view uses inline SVG and existing dark theme
tokens; it does not display case detail, raw payloads or XAI evidence. Scorer
status is visible as a badge and unavailable values are not fabricated.

Model changes, threshold changes, evaluation runs and production promotion must
be reviewed and approved separately. No model artifact, dependency version,
threshold or risk default was changed by the V2 dashboard/reporting work.
