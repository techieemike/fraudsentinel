# FraudSentinel streaming, models and demonstration

All seven phases remain IMPLEMENTED / TESTING until consolidated user acceptance.
This runbook does not authorise production deployment, destructive operations,
real external notifications or high-volume benchmarks.

## Existing development services

| Service | Address / identity |
|---|---|
| Frontend | http://localhost:3001 |
| API | http://127.0.0.1:3300/api/v1 |
| Health | http://127.0.0.1:3300/api/v1/health |
| Unified PostgreSQL | fraudsentinel-postgres, localhost5456, databasefraudsentinel |
| Redis | fraudsentinel-redis, localhost6381 |
| Existing Kafka | fs-kafka, localhost9092, internal kafka29092 |
| Three-model scorer | http://127.0.0.1:8001/health |
| Preserved legacy scorer | localhost8000, synthetic-relational-v2 |

Reuse existing containers. Do not launch the older standalone Kafka Compose file
alongside fs-kafka. Versioned transaction/DLQ topics have three partitions,
replication factor1 and seven-day retention in development. Legacy raw/DLQ topics
are preserved. This single-broker setup is not highly available.

## Startup in Windows PowerShell

From the repository root, after dependencies are available:

```powershell
pnpm --dir apps/api exec prisma validate
pnpm --dir apps/api exec tsc --noEmit
pnpm --dir apps/api build
pnpm --dir apps/web exec tsc --noEmit
pnpm --dir apps/web build
.\scripts\start-streaming-development.ps1 -RestartApi -EnableSimulator
```

The startup script checks ownership/health before restarting only the compiled
FraudSentinel API. It preserves a running frontend and the legacy scorer, starts
the trained scorer if absent, and starts the built frontend on3001 if absent.
Runtime flags are inherited only by the new process; private environment files
are not rewritten. API configuration continues loading the existing development
database/cache credentials and private authentication/MFA/onboarding keys.
Logs are under `$env:TEMP\FraudSentinel-streaming`. No migration or seed is run.
The helper requires existing Kafka topics and healthy existing infrastructure;
it does not start a competing database or broker.

For a separate worker deployment, `node dist/worker.main` runs the existing Nest
application context with `KAFKA_WORKER_ENABLED=true`. An HTTP API instance can use
false and publish durable acceptance records to the same topic. Publication and
notification claims are database guarded. The simulator's leases prevent two
replicas from generating the same run cursor concurrently. Human MFA is never
bypassed to create background transactions: a run stores its real initiator.

## Transaction contract and reliability

`POST /api/v1/transactions` requires an authorised active tenant administrator,
an active own-tenant merchant and a valid event UUID/ref/amount/currency/timestamp.
Acceptance first persists TransactionIngestion plus audit atomically. The202
response means accepted, not necessarily scored. Equivalent canonical payloads
are idempotent; conflicting event IDs or references return409.

`GET /api/v1/transactions/processing/:eventId` exposes scoped safe status.
`POST .../:eventId/retry` retries FAILED only, with fresh tenant authorization and
audit. The publication worker uses leases/backoff to recover broker outages.
Consumer crashes restart; offsets are acknowledged only after committed scoring
or durable terminal failure plus successful DLQ publication. Database transport
loss remains replayable instead of being labelled a model failure. Three bounded
scorer attempts precede FAILED/DLQ. Recovery is at-least-once with database
idempotency, not a claim of Kafka end-to-end exactly-once delivery.

LOW closes normally with payment ALLOW. MEDIUM/HIGH/CRITICAL enter OPEN review.
HIGH alerts Analysts; CRITICAL also notifies active Tenant ADMINs immediately.
Analysts investigate/add notes/escalate; only authorised Tenant ADMINs decide.
Escalation decisions atomically close linked reviews and preserve audit, without
equating APPROVED/REJECTED with payment ALLOW/BLOCK. Historical escalations remain
unchanged. Existing pending-escalation uniqueness and review locks stay active.

## Simulator and provenance

`GET/POST /api/v1/simulations` and `POST /:id/pause|resume|stop` share one backend
between Tenant ADMIN Live Transactions and SUPER_ADMIN Streaming Operations.
Tenant ADMIN is bound to its own organisation; SUPER_ADMIN must select one for
controls. Analyst/Merchant Owner/Viewer cannot control it. Production disables it
even if a flag is incorrectly enabled. Start requires an active merchant; only
one RUNNING/PAUSED run per organisation is permitted by a partial unique index.

Default1TPS is intentionally conservative;0.1–10 is configurable. A separate
bounded observation measures target10TPS before any sustainability claim. The
generator stores its cursor/state/counters and uses leases. A100-event pending
backlog invokes backpressure; inactive initiators or missing merchants pause it.
Pausing/stopping does not discard already accepted work.

The85/10/4/1 LOW/MEDIUM/HIGH/CRITICAL mix describes **synthetic scenarios**, not
predicted risk or fraud prevalence. Ground truth is a separately sampled
synthetic outcome; neither it nor scenario labels enters scoring features or
Kafka scoring payloads. Raw provenance is persisted after scoring. Unmarked
legacy records are not relabelled as genuine. Synthetic and explicitly
non-synthetic graph histories do not mix. Graph queries are tenant/currency scoped
and strictly earlier than each root transaction, capped at five neighbours per
relationship. Simulator data are not representative real-world fraud data.

## Models and explanations

See `apps/ml-service/ENTERPRISE-SCORING.md` and
`artifacts-v3-1/evaluation.json` for full measured results, split hashes and
limitations. Genuine LightGBM/XGBoost/GraphSAGE are trained; no rules-only or
hardcoded-score substitute is used. Validation selects60/0/40; independent cold
fallback calibration selects25/75/0. All requested ensemble comparisons remain.
Synthetic selected test recall0.88288; cold-start recall0.36036 is a substantial
limitation. No real-world effectiveness or statistical superiority is claimed.

Effective probabilities, weights, fallback, version, safe feature values and
latencies are persisted. Missing graph context returns unavailable GraphSAGE
probability/latency with zero graph weight. Each tree model exposes its own
native TreeSHAP log-odds contributions; graph evidence uses actual relation
removal ablations and observed prior-neighbour counts. These scales are not
combined mathematically into a fictional hybrid attribution. Explanation failure
is explicit UNAVAILABLE and does not discard a valid score. Explanations are
associations, not proof of fraud. Merchant ownership and tenant scopes also guard
the explanation endpoint. Raw payloads and arbitrary feature metadata are not
returned through the safe explanation API.

## Persistent notifications and monitoring

Committed scoring/escalation/decision events use the existing AlertOutbox.
InAppNotification is unique by organisation/recipient/event key. CRITICAL
prediction and later Analyst escalation are distinct events. Active same-tenant
ADMINs receive URGENT critical prediction/escalation and HIGH high escalation;
HIGH prediction goes to Analysts. Decisions notify the original active Analyst
with NORMAL priority. Inactive recipients and foreign tenants are excluded.
Outbox failures retry with bounded backoff and remain inspectable as FAILED.

`GET /api/v1/notifications`, `PATCH /:id/read`, and `PATCH /read-all` enforce
recipient and tenant scope, pagination and filters. Read changes are audited.
Dashboard notifications persist across logout/restart; browser storage is not
the persistence mechanism. No email/Slack/WhatsApp provider is contacted by this
in-app workflow. Existing sandbox external alert capture remains opt-in and must
not be presented as real delivery.

Live metrics use persisted trailing60-second acceptance/publication/scoring and
latency observations, not API-local counters. Rates include zero when no samples
arrive; missing latency/health remains unavailable. Model component latency,
processing attempts/errors, pending/failed records, risk counts, investigations,
escalations and outbox status are scoped appropriately. SUPER_ADMIN additionally
observes actual Kafka offsets/group membership/retained DLQ count and scorer
health/active weights. Kafka lag is platform-wide, not falsely tenant-specific.
The UI uses bounded five-second non-overlapping polling and pauses hidden pages.

## Isolated verification and modest benchmark

The retained manifest `database-backups/streaming-91d58f0b1882.json` guards
databasefraudsentinel_stream_test_91d58f0b1882 and its isolated Kafka topic/group.
Tests clone only tenant/merchant identity context from TTT and another existing
organisation; all authentication fixtures and transactions are synthetic and
isolated. Existing human credentials/MFA are never changed.

From `apps/api` in PowerShell:

```powershell
$env:STREAM_STACK_TEST='1'
$env:STREAM_SCORER_URL='http://127.0.0.1:8001/score'
$securityFile=Join-Path $env:LOCALAPPDATA 'FraudSentinel/security.env'
node --env-file=$securityFile --env-file=.env -r ts-node/register/transpile-only test/transaction-streaming.integration.ts '../../database-backups/streaming-91d58f0b1882.json'
```

For the opt-in **30-event** target10TPS observation, also set
`STREAM_BOUNDED_BENCHMARK=1`. It verifies every event was published/scored, records
acceptance interval TPS, observed completion rate and latency, then stops its own
isolated run. It is not a sustained/capacity/production benchmark. Do not run
high-volume tests without approval. Avoid concurrent heavy image builds during
measurements. The shared Docker engine has approximately3.825GiB and unrelated
workloads; its measurements cannot establish scalable production targets.

Evidence files beside the manifest cover phases1–6, recovery and benchmark.
Original-row preservation uses the validated archive's digest baseline across
all original tables, including password/role/MFA/migration-history rows.

## Container deployment preparation

`infrastructure/docker/docker-compose.application.yml` defines only API, worker,
web and scorer. It reuses the existing database/Redis and Kafka networks; it does
not create/replace databases/brokers, mount their volumes, or run migrations.
Dockerfile-specific ignores exclude environment files, archives, logs and
backups. Images use unprivileged runtime users. API build/runtime install OpenSSL
for Prisma. Linux scoring uses the official CPU-only XGBoost package. Installer
and Node build memory/concurrency are bounded for development packaging.

Populate a private runtime environment from `application.env.example`, preserving
existing JWT/MFA/onboarding keys and database credentials. Container database
URLs must use the existing postgres:5432 network address, not host localhost5456.
Scorer service authentication requires a separate secret of at least32characters
shared by worker and scorer. Never commit populated secrets. Configure official
HTTPS origins and TLS termination, broker TLS/SASL/ACLs, database/cache access
controls, secret rotation and backup/restore operations before production.

Compose configuration validation and local image/container smoke tests do not
constitute production deployment approval. Production deployment remains gated.
The current broker is single-node/RF1; representative data validation, long soak
tests, resource sizing, HA, retention/capacity planning and image vulnerability
review remain production concerns. No performance target is inferred from source
code or a short synthetic observation.

## Consolidated browser acceptance checklist

Use existing accounts and their mandatory authenticator. Do not disable MFA.
Repeat every applicable step at desktop, tablet and mobile widths; the final
report contains the per-role matrix. Record the browser, viewport and date for
each sign-off.

1. All roles: email and verified-phone login, correct dashboard, phone-enabled
   profile status, MFA challenge, logout and expired-session handling. Legacy
   users without verified phones retain email login; pending users are denied.
2. SUPER_ADMIN: existing Organisations/Create Organisation and secure initial
   ADMIN onboarding remain intact. Existing Platform Invitations/Approval Queue/
   MFA Recovery and independent privileged approval remain available. Do not send
   real external invitations during a sandbox check without approval.
3. SUPER_ADMIN Streaming Operations: inspect All Organisations; controls require
   a selected tenant. Select TTT; inspect scoped feed, real lag/group/DLQ/scorer
   measurements, model weights, missing-sample states and provenance filters.
4. Tenant ADMIN: open Live Transactions. Confirm no tenant selector and no
   ability to monitor/control another organisation by changing URL/request data.
   Confirm Audit Logs remains fourth in navigation and existing user management,
   invitations, merchant assignments and threshold screens still work.
5. TTT simulator: start at1TPS, inspect generated/accepted/scored/pending/failed
   counters and synthetic labels. Pause, verify generation stops while accepted
   work drains, resume, then stop. Try duplicate Start and invalid percentages;
   expect conflicts/validation. Use10TPS only as a local demonstration with the
   documented measurement limitations. Always stop the run after testing.
6. Monitoring: filter risk, merchant, review state, time and provenance; paginate.
   Scenario proportions need not equal model risk counts. Legacy/unmarked records
   must not be called genuine. No fabricated zero latency or healthy status when
   services/observations are unavailable.
7. Explanations: inspect a scored transaction. Compare final score, model version,
   actual probabilities/weights, per-model TreeSHAP, graph relation evidence,
   fallback/status and latency. Cold starts show unavailable graph support. Verify
   explanations do not claim proof of fraud or expose raw sensitive identifiers.
8. ANALYST: investigate MEDIUM/HIGH/CRITICAL, add a note and escalate a HIGH or
   CRITICAL review. Duplicate pending escalation returns409. Analyst cannot close,
   reopen or change payment decisions around a pending escalation. No simulator
   controls. Existing review queues and priority alerts remain functional.
9. Tenant ADMIN notifications: a real CRITICAL prediction produces URGENT without
   waiting for escalation. Subsequent Analyst escalation produces a separate
   HIGH/URGENT event. HIGH predictions do not individually notify all ADMINs.
   Exercise history, priority/type filters, unread/read/read-all and detail links.
10. Tenant ADMIN decides an escalation: resolution required, only own tenant,
    transaction review closes atomically, audit records persist. APPROVED/REJECTED
    must not silently change payment ALLOW/BLOCK. Creator Analyst receives NORMAL
    decision notification. Repeat decision conflicts rather than duplicating it.
11. MERCHANT_OWNER: assigned merchant records/explanations only; unassigned or
    foreign IDs denied. No simulation or privileged notification controls.
12. VIEWER: authorised read-only records and safe explanations; no mutation,
    escalation-decision or simulator controls. Correct loading message persists.
13. Notification persistence: read/unread state survives logout/login and a safe
    application restart. A second recipient cannot read or acknowledge another
    recipient's notification. Different tenants remain isolated.
14. Review durable evidence for Kafka replay, scorer retry/DLQ, database transport
    recovery and worker restart tests. Do not stop shared databases/brokers or run
    destructive tests manually. Existing organisations/users/transactions/audit
    history must remain intact.
15. Analytics/risk graph: confirm KPI/reconciliation definitions, per-currency
    grouping and canonical channel counts. The four series are LOW green
    `#34d399`, MEDIUM yellow `#fbbf24`, HIGH orange `#f97316` and CRITICAL red
    `#f87171`; empty buckets remain zero-filled and legends match values.
16. Rules/Reports/Telemetry: tenant ADMIN manages/tests rules; ANALYST reads and
    tests but cannot edit; VIEWER reads; MERCHANT_OWNER has no rules access.
    Confirm stateless dry-run, 10,000-row export cap, administrator-only export,
    telemetry charts/scorer badge and explicit loading/empty/error states.
17. XAI: ADMIN and ANALYST see authorised evidence; SUPER_ADMIN receives only
    platform/selected-tenant aggregates and no case detail/XAI; VIEWER and
    MERCHANT_OWNER receive the restricted simple view and no evidence;
    foreign/unowned transactions return 404/403 as appropriate.
18. Repeat logout, expired-session handling and back/forward navigation after the
    restricted views. Confirm no browser console errors or leaked raw payload.

Record defects before accepting any phase as COMPLETED. This is one consolidated
acceptance session after automated verification, not per-phase browser approval.

### Kafka transport on Windows and for secure deployment

Kafka clients scope IPv4 to the advertised localhost hostname because the Docker
Desktop IPv6 endpoint was observed accepting then resetting coordinator traffic.
Broker addresses/ports remain unchanged; remote host DNS, TLS certificate checks,
SNI and keepalive are preserved. The ingestion publisher, consumer and monitoring
share this factory. Administrative one-off Node commands can use
`--dns-result-order=ipv4first` when diagnosing the same local forwarding issue.

Optional broker TLS is enabled with KAFKA_TLS_ENABLED=true. System CAs are used
by default; KAFKA_TLS_CA_FILE supports a private CA. KAFKA_TLS_CERT_FILE and
KAFKA_TLS_KEY_FILE must be supplied together for mutual TLS. Mount certificate
files through the deployment's secret mechanism; do not include them in images.
SASL plain/scram-sha-256/scram-sha-512 use KAFKA_SASL_MECHANISM,
KAFKA_SASL_USERNAME and KAFKA_SASL_PASSWORD and require TLS. Incomplete or unreadable
configuration fails closed without printing credentials. The current development
broker remains plaintext; no broker configuration was altered. Secure production
broker provisioning/certificates/ACLs still require deployment approval.

### Changed source areas in this implementation

- API schema and the three versioned migrations: processing ledger, recipient
  notifications and continuous simulator. Existing schema fields/data retained.
- API transaction ingestion/service/tests, publication worker, scoring worker/
  tests, payload canonicalisation, stream configuration/tests, shared Kafka
  connection/tests, stream operations, live transactions/tests, simulator
  generator/service/controller/tests and processing-actor authorisation.
- API notification events/worker/service/controller/module/tests; escalation
  service/tests; AppModule/TransactionsModule/controller wiring; worker.main.ts.
- API scripts: stream-runtime.cjs, apply-processing-ledger.cjs,
  apply-in-app-notifications.cjs, apply-continuous-simulator.cjs,
  container-smoke.cjs. Prepared migration scripts refuse other pending migrations.
- API test/transaction-streaming.integration.ts and public .env.example; original
  authentication/provisioning modules are exercised, not redesigned.
- ML enterprise_model.py, enterprise_server.py, requirements.txt,
  test_enterprise_model.py, evaluate_operating_points.py, two retained versioned
  artifact directories and ENTERPRISE-SCORING.md. Original hybrid-v2 files remain.
- Frontend live-transactions.tsx, risk-explanation.tsx, notification-centre.tsx,
  notification-detail.tsx; tenant/live and tenant/analyst transaction/case pages;
  api/stream catch-all proxy and contract tests; live-streaming.test.mjs.
- Existing dashboard-shell.tsx, transaction-records.tsx, analyst/page.tsx,
  dashboard/streaming/page.tsx and the directly affected component test loader.
- scripts/simulate-transactions.mjs default API port correction;
  scripts/start-streaming-development.ps1; new application Dockerfiles and their
  specific ignore files, application Compose/env example, this runbook and the
  continuously appended FRAUDSENTINEL-EXECUTION.md.

No authentication rewrite, real notification provider purchase, production
release, destructive Git operation, reset or seed was performed. Source backups
and fresh validated database archives are retained. Pin reviewed image digests
and perform a production dependency/image security review before release.
