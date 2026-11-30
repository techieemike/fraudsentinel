# Isolated streaming verification

The development database and the isolated test database use different ports and
volumes. Obtain explicit approval before applying any migration, including when
initializing the isolated database. No production or development connection URL
belongs in this procedure.

1. Set a new `FS_ISOLATED_POSTGRES_PASSWORD` in the local shell. Start the dedicated
   services with `docker compose -f infrastructure/docker/docker-compose.integration.yml up -d`.
2. Point the isolated API at PostgreSQL on 55456, Redis on 16381, and Kafka on
   19092. Set `PORT=3300`. After approval, apply the repository migrations to the
   isolated database and provision synthetic tenant, merchant, and user fixtures
   with `transactions.ingest` and `transactions.read`.
3. Create `fraudsentinel.transactions.v1` and
   `fraudsentinel.transactions.v1.dead-letter` in the isolated broker. Start the
   Python scorer using the [scoring setup](apps/ml-service/HYBRID-SCORING.md).
4. Set `FRAUD_SCORER_URL=http://127.0.0.1:8000/score` and
   `KAFKA_WORKER_ENABLED=true` in the isolated API process. Enable
   `SANDBOX_ALERTS_ENABLED=true` for local capture.
5. Set `FRAUDSENTINEL_TEST_TOKEN` and `FRAUDSENTINEL_TEST_MERCHANT_ID` with
   isolated fixture credentials. Run `node scripts/verify-stream-replay.mjs`.
   It submits the same synthetic event twice concurrently and once after
   persistence, and checks that the stored record and routing remain consistent.
6. In the isolated database, confirm the scoring audit records share the
   tenant and transaction. For a HIGH result, confirm one escalation, one
   outbox entry, and three sandbox notification rows when capture is enabled.
7. To test recovery, stop the isolated scorer, submit one new event, and confirm
   the consumer does not commit it as a successful score. Restart the scorer
   and verify that the event is processed once. Repeat with an isolated worker
   restart. These manual recovery checks still require execution.

The replay script checks whichever risk tier the actual model assigns. A complete
three-tier test requires additional fixture selection or isolated tenant threshold
overrides. Keep the 40/70 defaults in development.

## Consolidated browser acceptance scenarios

- **Platform Administrator:** Open the platform dashboard and Streaming
  operations. Verify partition lag appears with a running broker and reports
  unavailable when the broker cannot be reached. Publish a small isolated
  synthetic batch and compare acknowledged and completed counts with API and
  database observations.
- **Tenant Administrator:** Open Fraud risk thresholds, verify the 40/70
  defaults, save a valid isolated override, and confirm that a second tenant
  retains its own thresholds. Restore the isolated defaults after exercising
  all routing branches. Reject invalid threshold ordering.
- **Analyst:** Find a MEDIUM transaction, verify its explanation, add a note,
  and move the review to IN_PROGRESS. Escalate it, then verify direct closure
  is denied and another tenant cannot access the case.
- **Tenant Administrator:** Verify a HIGH transaction opens one pending
  escalation and appears in the priority inbox. Approve one case and reject
  another, and confirm the linked reviews and audit history.
- **Alert verification:** For one HIGH event, verify one outbox completion and
  one local capture for each channel. Replay the event and confirm the counts
  remain unchanged.

These cases are a draft for the consolidated session after live integration.
The simulator still runs through the CLI, and provider sandbox receipts and
tenant recipient configuration remain outstanding.

## Model findings

The synthetic held-out set has 120 positives in 6,000 transactions. At 40/70,
logistic regression produced no HIGH transactions and missed 118 positives.
The GNN routed 56 MEDIUM and 35 HIGH, missed 67 positives, and sent 38 genuine
transactions to review or escalation. The selected blend used the GNN whenever
graph context was available. Calibration bins and measured latency are in
`apps/ml-service/hybrid-evaluation.json`.

Training splits use separately generated ego graphs. Worker lookups exclude
transactions timestamped at or after the focal event. This reduces direct
future leakage, but the synthetic generator conditions neighborhood features on
the label and cannot establish real-world temporal generalization. Validate on
representative chronological account/device networks before choosing operating
thresholds. Use the demonstration defaults unchanged in the meantime.

## Observability and load testing

The platform administrator can open `/dashboard/streaming`. Rates and mean
latencies use a short rolling window in the current API process. Database
workflow totals and broker partition lag are separate measurements. Multi-replica
aggregation, separate model timings, percentiles, and durability of telemetry
across restarts remain open. No end-to-end throughput figure has been measured.

Use a dedicated load environment for benchmarks. Record offered, acknowledged,
and durably completed rates separately, along with lag, errors, retry count,
hardware, and model version. The bounded simulator is appropriate for a smoke
test. Obtain approval for resource-intensive rates or sustained tests.
