# FraudSentinel V2

FraudSentinel is a multi-tenant fraud detection and investigation platform with an
Africa-first focus on Mobile Money, USSD, card and bank-transfer channels. This
repository contains the V2 application: a Next.js App Router frontend and
backend-for-frontend (BFF), a NestJS API, Prisma/PostgreSQL persistence, Redis,
KafkaJS ingestion/worker components, a Python hybrid scoring service, and the
workspace XAI package.

**Status:** V2 features are implemented and covered by automated verification.
**Production readiness: NO-GO.** See `docs/V2-DEPLOYMENT-READINESS.md` for the
remaining acceptance, security, model-validation, load and infrastructure gates.
No live production deployment, paid infrastructure or destructive migration was
performed as part of this work.

## Architecture

| Layer | Location | Responsibility |
|---|---|---|
| Web/BFF | `apps/web` (Next.js 16, port 3001) | Role dashboards, server-held session cookies, allowlisted proxy routes, telemetry/analytics/rules/reports UI. |
| API | `apps/api` (NestJS 12, prefix `/api/v1`, port 3300) | Authentication, MFA, RBAC guards, tenant scope, transactions, investigations, rules, reports, audit, analytics and telemetry. |
| Data | `apps/api/prisma` | PostgreSQL schema, additive migrations and idempotent permission seeding. |
| Streaming | `apps/api/src/transactions`, `infrastructure/docker` | Versioned ingestion, Kafka producer/consumer, durable scoring and routing side effects. |
| Models | `apps/ml-service` | Hybrid tabular/GNN scoring, calibration and explanation artifacts. See `MODEL_CARD.md`. |
| Explanations | `packages/xai` | Restricted, provenance-aware explanation rendering. |

## Roles and least privilege

| Role | Scope |
|---|---|
| `SUPER_ADMIN` | Platform administration, platform aggregates, selected-tenant analytics/telemetry/reports without tenant case content or XAI evidence, audit across organisations/platform, rules management for a targeted tenant. |
| `ADMIN` | One tenant: users, merchants, transactions, investigations, audit, rules management/test, reports and bounded CSV export. |
| `ANALYST` | One tenant: investigation queue, read-only rules and stateless rule dry-run test, report summary; no CSV export or rule writes. |
| `MERCHANT_OWNER` | Owned merchants only: transaction records and report summary; no rules, no export. |
| `VIEWER` | One tenant: read-only transaction/rules/report summary; no writes or export. |

Backend guards and service predicates are authoritative. The frontend hides
unauthorised controls but does not grant access. Tenant users cannot override
`orgId`; platform users forcing tenant scope receive no confidential case detail.

## V2 APIs

| Endpoint | Purpose | Permission summary |
|---|---|---|
| `GET /api/v1/transactions/analytics` | KPIs, channel/risk counts, four-series time series, merchant/currency/decision groups and synthetic outcomes. | `dashboard.read`, server-enforced scope. |
| `GET /api/v1/models/telemetry` | Aggregate model health, latency percentiles, throughput, provenance and governance metadata. | `dashboard.read`; aggregate only. |
| `GET/POST/PATCH /api/v1/rules`, `POST /api/v1/rules/test` | Tenant-scoped detection rules and stateless dry-run test. | `rules.read`, `rules.manage`, `rules.test` by role. |
| `GET /api/v1/reports/summary`, `GET /api/v1/reports/export` | Database-scoped summaries and bounded CSV export. | Summary: `dashboard.read`; CSV: `transactions.export`, administrators only. |

Matching BFF routes live under `apps/web/src/app/api/`. Every route forwards only
an explicit allowlist, uses the server-held session, sends `Cache-Control:
no-store`, preserves upstream RBAC status codes, and clears the session cookie
only on authentication failure.

## Definitions

- **Flagged:** a persisted transaction whose `decision` is not `ALLOW`.
- **Unflagged:** a persisted transaction whose `decision` is `ALLOW`.
- **Confirmed fraud / false positive:** only available when
  `TransactionIngestion.syntheticGroundTruthFraud` exists. Real-world labels are
  unavailable, so confirmed metrics are `null` rather than inferred.
- **Amounts:** aggregated per currency. Currency amounts are never added together.
- **Payment channels:** canonicalised once at ingestion; aliases such as `momo`,
  `mobile_money`, `wire` and card variants map to `Mobile Money`, `Bank Transfer`
  and `Card`. `USSD` is preserved.

## Local development

Node.js 22+ and pnpm 10.32.1 are expected.

```powershell
pnpm install
cd apps/api
npx prisma validate
npx prisma generate
# Migration deployment is a separate, approval-gated operation.
npx prisma migrate status
cd ..\web
npm run dev
```

The API dev script is `npm run start:dev` from `apps/api`. Do not run the Kafka
worker against the development database unless the scorer, broker and isolated
fixtures are configured.

## Verification

From `apps/api`:

```powershell
npx tsc -p tsconfig.json --noEmit
npm test -- --runInBand
npm run build
```

From the repository root (PowerShell):

```powershell
node --test --test-reporter=spec (Get-Content web-test-files.txt)
```

From `apps/web`:

```powershell
npx tsc --noEmit
npm run build
```

Latest recorded final-source results: API TypeScript PASS; **526 tests across 53
suites PASS** (simulator/channel/onboarding-worker regressions included in the
full suite); API build PASS; web TypeScript PASS; **162 web tests PASS** with
**44/44 targeted web regressions** (57/57 with `live-streaming.test.mjs`); web
production build PASS after a clean rebuild with all 17 dedicated routes; ML 11
tests PASS with 5 pytest subtests PASS; Prisma validate PASS and local migrate
status PASS with **20 migrations applied**, including
`20261126140000_simulation_channel_mix`. `pnpm audit --prod
--audit-level=moderate` reports no known production vulnerabilities; the full
audit is 0 HIGH / 4 MODERATE (`1244013`, `1244623`) and lint is not
release-clean. Docker/Postgres/Redis were restored after a PC restart; health
probes, a report-summary SQL probe and one bounded single-channel simulation
passed. FS-UAT-024 adds URL/hash/history active-navigation regressions for all
five roles. FS-UAT-025 was resolved by a clean rebuild and a single correctly
configured frontend: all referenced JS/CSS assets returned HTTP 200; the
verification server was then stopped and port 3001 is free. Authenticated
five-role browser rendering/navigation after these repairs was NOT PERFORMED;
owner UAT remains PENDING and the supported decision remains NO-GO. Current
development evidence IDs are FS-UAT-019, FS-ENH-001, FS-UAT-020, FS-UAT-021,
FS-UAT-022, FS-UAT-023, FS-UAT-024 and FS-UAT-025. See
`docs/V2-VERIFICATION.md` for commands, targeted suites, local live probes and
explicit limitations.

## Documentation

- `docs/V2-FEATURE-MATRIX.md` — requirement-to-implementation traceability.
- `docs/V2-VERIFICATION.md` — reproducible verification evidence.
- `docs/V2-DEPLOYMENT-READINESS.md` — NO-GO decision and release gates.
- `docs/V2-FINAL-DELIVERY-REPORT.md` — consolidated verification, owner UAT register, exact acceptance steps and supported NO-GO decision.
- `MODEL_CARD.md` — model scope, metrics and limitations.
- `FRAUDSENTINEL-EXECUTION.md` — phase tracker and historical checkpoints.
- `PROJECT_PROGRESS.md` — condensed progress record.
- `infrastructure/STREAMING-RUNBOOK.md` — isolated streaming operations.

Approval is required before live deployment, paid services, destructive or
irreversible data operations, dependency/lockfile changes, or significant visual
redesign.
