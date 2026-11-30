# FraudSentinel V2 feature and requirement traceability

Status values: **IMPLEMENTED / VERIFIED** means the implementation is supported
by final-source automated tests, type checks and builds at development scope;
it does not imply production acceptance. **IMPLEMENTED / TESTING** means code
and automated tests are present but manual or live acceptance remains.
**PARTIAL** means a bounded subset is verified. **BLOCKED** means explicit
external approval or evidence is missing. Operational gates are counted
separately from implementation-scoped requirements so progress is not inflated.

This matrix is requirement-level traceability for the V2 work. Historical
authentication, onboarding, streaming and XAI work remains in
`FRAUDSENTINEL-EXECUTION.md`; those behaviours were preserved, not redesigned.
It supersedes the earlier 519/142, 521/157, `15/15` simulator, 19-migration and
0-HIGH/2-MODERATE checkpoint statements; the consolidated evidence set is in
`docs/V2-FINAL-DELIVERY-REPORT.md`. Current development evidence IDs
FS-UAT-019, FS-ENH-001, FS-UAT-020, FS-UAT-021, FS-UAT-022, FS-UAT-023,
FS-UAT-024 and FS-UAT-025 are mapped below.

| ID | Requirement | Implementation | Evidence | Status |
|---|---|---|---|---|
| R01 | Preserve existing design, theme, navigation, dashboards, role system, auth/MFA, backend architecture and data | Existing dark token theme, dashboard shell, five role dashboards, MFA flows, NestJS/Prisma/Kafka/ML architecture and stored records retained. New UI uses inline SVG and existing `bg-[#...]`/`text-slate-*` tokens; no new charting dependency or visual redesign. Four required items were appended only at the end of role arrays; existing names, order, icons, groups, `Audit Logs` fourth position and `w-64` shell are unchanged. FS-UAT-024 keeps URL/hash authoritative for active state without changing visuals. | Web build route table; `dashboard-shell.tsx` role navigation; `dashboard-interactions.test.mjs`; 162 web tests; 526 API tests; FS-UAT-023 runtime restoration; FS-UAT-024 navigation regressions; final consolidated report. | IMPLEMENTED / VERIFIED (browser visual acceptance pending) |
| R02 | Least-privilege RBAC at endpoints, DB queries, frontend routes, exports, realtime, investigations, admin actions, model governance | Guards plus service-level tenant/ownership predicates; BFF allowlists; route wrappers per role; scoped analytics/telemetry/reports/realtime; simulator restricted to SUPER_ADMIN/ADMIN and non-production environments. | `analytics-telemetry.rbac.spec.ts`, `rules-reports.rbac.spec.ts`, BFF route tests, role page wrappers, `simulation.spec.ts`, `rules.service.spec.ts`, `reports.service.spec.ts`. | IMPLEMENTED / VERIFIED |
| R03 | Live monitoring KPIs, channel counts, per-channel risk counts and four-series LOW/MEDIUM/HIGH/CRITICAL graph | `TransactionAnalyticsService`, `GET /api/v1/transactions/analytics`, zero-filled CTE time series, fixed five-channel view, and inline SVG chart with actual-timestamp x-spacing, integer count ticks and separated axis/date/legend rows. | `transaction-analytics.test.mjs`, `transaction-analytics-contract.ts`, analytics BFF tests, 44/44 targeted web regressions, reconciliation assertions. | IMPLEMENTED / VERIFIED |
| R04 | Alerts/Cases and transaction records remain accurate and role-scoped | Existing priority alerts, escalations, reviews and transaction records retained; server pagination and deterministic ordering unchanged; analytics reconciles with stored decisions. | 526 API tests, dashboard interaction tests, analytics reconciliation probe. | IMPLEMENTED / VERIFIED |
| R05 | Detection rules with tenant scope and stateless test mode | Additive `FraudRule` model/enums/migration; `rules.*` permission seeding; CRUD/test API; BFF; role-aware UI. Test mode evaluates a supplied sample and writes nothing. | `rule-evaluation.spec.ts`, `rules.service.spec.ts`, `rules-route.test.mjs`, `rule-management.test.mjs`, local migration/seed applied to development DB. | IMPLEMENTED / VERIFIED |
| R06 | Rules never downgrade decisions and `BLOCK` wins over `REVIEW` | Validation restricts actions to `REVIEW`/`BLOCK`; worker escalation injects rule outcomes without lowering `ALLOW` decisions; block precedence implemented in evaluation. | `rule-evaluation.spec.ts`, worker escalation test, full API suite. | IMPLEMENTED / VERIFIED |
| R07 | Rule permissions: admin manage/test, analyst read/test, viewer read, merchant none | Permission seed and controller guards mirror `rules.read|manage|test`; UI hides editor/test controls accordingly. | `rules-reports.rbac.spec.ts`, `rule-management.test.mjs`, seed run (9 new, 61 already present). | IMPLEMENTED / VERIFIED |
| R08 | Live ML Health, telemetry, governance and scorer badge | `GET /api/v1/models/telemetry`, BFF, contract, inline SVG percentile/throughput charts, role-specific service view for simplified roles, full presets/refresh/state handling, aggregate-only governance and scorer badge. | `model-health.test.mjs`, `model-telemetry-contract.ts`, telemetry BFF tests, `analytics-telemetry.rbac.spec.ts`, web build. | IMPLEMENTED / VERIFIED |
| R09 | Reports and bounded exports with currency separation | `GET /api/v1/reports/summary` and `/export`; per-currency groups; 10,000-row cap; CSV excludes `rawPayload`/`aiExplanation`; formula-prefix escaping; administrators only. | `reports.service.spec.ts` (persisted-column `GROUP BY`/`ORDER BY` assertion), live report-summary probe FS-UAT-019, `reports-route.test.mjs`, `report-management.test.mjs`, `MODEL_CARD.md`. | IMPLEMENTED / VERIFIED |
| R10 | Admin/Audit remains accurate and least-privilege | Existing platform/tenant audit browser retained; SUPER_ADMIN selects all/tenant/platform, ADMIN forced to own tenant; metadata redacted and bounded; no audit writes exposed. | 526 API tests including audit scope/redaction regressions, `audit-browser.test.mjs`, historical execution report. | IMPLEMENTED / VERIFIED |
| R11 | XAI restrictions | Explanation access requires tenant authorisation and merchant ownership; zero-weight models excluded; unavailable history/attribution remains unavailable; platform analytics/telemetry/reports expose no XAI evidence. | `live-streaming.test.mjs`, XAI integration evidence in execution report, RBAC specs, `MODEL_CARD.md`. | IMPLEMENTED / VERIFIED |
| R12 | Africa-first Mobile Money/USSD support and multi-currency separation | Canonical `paymentChannel` persisted at ingestion; aliases for momo/mobile_money, wire and card variants; USSD preserved; newly generated synthetic traffic uses an independently configurable deterministic channel mix; analytics/reports group by currency without summing. Historical rows without authoritative channel data remain `Other / unknown`; historical simulation runs retain `NULL` mix and show `Not recorded`. | `payment-channel.ts`, `simulation-config.ts`, `simulation-generator.ts`, `simulation.service.ts`, `live-transactions.tsx`, `simulation.spec.ts`, FS-ENH-001, FS-UAT-020, FS-UAT-021, analytics currency test, report contract test. No historical backfill was performed. | IMPLEMENTED / VERIFIED |
| R13 | Accurate backend aggregation with authoritative definitions | Raw CTE aggregation reconciles flagged/unflagged against stored decisions; `flagged = decision <> ALLOW`; confirmed metrics use synthetic ground truth only and are `null` when absent; API returns definitions. | Analytics service/probe, `transaction-analytics.test.mjs`, `MODEL_CARD.md`, integer tick and no-fabrication assertions. | IMPLEMENTED / VERIFIED |
| R14 | Real-time processing and live feed behaviour | Existing Kafka ingestion/worker and five-second abortable polling retained; provenance distinguishes scenarios from predictions; rules can escalate newly scored events. | Worker tests, isolated authenticated Kafka/ML/PostgreSQL replay evidence, live-streaming tests. Sustained 10 TPS is a release gate, not an implementation-count deduction. | IMPLEMENTED / VERIFIED (development); sustained load remains a release gate |
| R15 | Tests for new and existing functionality | Full API and web suites, targeted RBAC/service/route/component/simulator suites, typechecks and clean production builds all pass. | API 526/53; web 162; targeted web 44/44 (57/57 with `live-streaming.test.mjs`); active-navigation 15/15; simulator 19 with combined targeted API 31/31; ML 11 tests plus 5 subtests; both typechecks/builds PASS; `docs/V2-VERIFICATION.md`. | IMPLEMENTED / VERIFIED |
| R16 | Documentation, tracker fields and requirement-level traceability | Root README, model card, V2 feature matrix, verification, readiness and consolidated delivery documents, updated execution/progress trackers. | This file and linked documents. | IMPLEMENTED / VERIFIED |
| R17 | Production deployment readiness | Code/build/automated verification and static asset HTTP checks PASS, but authenticated five-role browser acceptance after FS-UAT-024/025, browser live-update-after-ingestion, browser-driven controlled simulation, real-world model validation, sustained 10 TPS, production infrastructure/security and deployment smoke remain open. One API-level controlled run passed (FS-UAT-021) and does not close this gate. | `docs/V2-DEPLOYMENT-READINESS.md`, FS-UAT-019 through FS-UAT-025 and `docs/V2-FINAL-DELIVERY-REPORT.md`. | BLOCKED — NO-GO |
| R18 | No unapproved destructive, paid or live changes | Additive migrations `20261126130000_fraud_rules`, `20261125130000_merchant_owner_simplified_ml_health` and `20261126140000_simulation_channel_mix` applied only to local development and guarded isolated test databases; no live deployment, paid provisioning, destructive data operation or significant visual redesign. The last migration only adds nullable `SimulationRun.channelMix`. Targeted, compatibility-reviewed dependency overrides were applied and the frozen lockfile reinstalled; Prisma/Client remain 6.19.3. | Local `prisma migrate deploy/status` (20 migrations), `pnpm install --frozen-lockfile`, `pnpm why` and audit evidence in `docs/V2-VERIFICATION.md`; `pnpm audit --prod --audit-level=moderate` reports no known production vulnerabilities and the full audit is 0 HIGH / 4 MODERATE (`1244013`, `1244623`). | IMPLEMENTED / VERIFIED |

### Current evidence ID mapping (2026-11-26)

| ID | Requirement linkage | Development result | Owner status |
|---|---|---|---|
| FS-UAT-019 | R09 reports | Persisted-column SQL fix; live summary probe passed with 408 transactions and separated NGN/USD totals. | PENDING |
| FS-ENH-001 | R12 simulator/channel support | Independent configurable channel distribution, presets/custom/single-channel, deterministic hash selection, persisted mix and live per-channel counters. | PENDING |
| FS-UAT-020 | R12/R15 validation | UI/API reject missing, non-finite, negative, out-of-range and non-100 totals; 100/0 works; historical `NULL` shows `Not recorded`. | PENDING |
| FS-UAT-021 | R14/R15 controlled run | API run `cmwxio997008luq78q5vxd1jv`: invalid total 400, Bank Transfer 100/0, 2 accepted/published/scored, RUNNING→PAUSED→STOPPED. | PENDING in browser |
| FS-UAT-022 | R16 operational logging | Onboarding warning redacted, bounded and throttled; timeout cause retained without endpoint or bearer-token detail. | PENDING |
| FS-UAT-023 | R01/R18 runtime | Docker/migration/runtime restoration; 20 migrations applied; API, web and scorer healthy from fresh builds. | PENDING |
| FS-UAT-024 | R01 navigation | URL/hash/history authoritative active selection for all five roles; regressions cover direct URLs, refresh, anchor clicks and history; no visual redesign. | Browser navigation PENDING / NOT PERFORMED |
| FS-UAT-025 | R18 runtime/assets | Clean rebuild with no 3001 listener; one correctly configured Next server served all referenced JS/CSS assets HTTP 200; server stopped and port free. | Authenticated dashboard render PENDING / NOT PERFORMED |

These IDs strengthen development evidence only; they do not change the R17 NO-GO decision.

## Five-role main-dashboard component matrix

The three mandated components are mounted directly in each role's main dashboard
and are visible immediately after login. No dashboard was replaced or rebuilt;
the same `TransactionAnalytics` and `ModelHealth` components and authoritative
backend services are reused.

| Role | Main dashboard | Transaction Risk Distribution Over Time | Transaction Count by Channel | ML Health |
|---|---|---|---|---|
| SUPER_ADMIN | `/dashboard` | Four actual-count series (LOW `#34d399`, MEDIUM `#fbbf24`, HIGH `#f97316`, CRITICAL `#f87171`) over platform-scoped time buckets; toggles, exact hover counts and 24h/7d/30d/90d/custom ranges. | Fixed five rows (Mobile Money, Card, Bank Transfer, USSD, Other / unknown) with per-channel total/risk/flagged/unflagged/confirmed-fraud/share/value by currency; reconciles to the platform total. | Comprehensive platform-wide telemetry, operational metrics, governance lists, scorer badge and explicit "Not recorded" values where the ledger has no measurement. |
| ADMIN | `/tenant` | Same chart, forced to the authenticated tenant `orgId`. | Same fixed channel view and reconciliation, tenant-scoped with the same filters and admin-only export. | Detailed tenant telemetry plus the existing `/tenant/model-health` detail link. |
| ANALYST | `/analyst` | Same chart, tenant-scoped and read-only. | Same fixed channel view, tenant-scoped; no export control. | Detailed read-only telemetry plus `/analyst/model-health`; `readOnly` prop states that simulation remains in the existing streaming operations view. |
| MERCHANT_OWNER | `/merchant` | Same chart with `merchantFilterLocked`, limited to owned merchants. | Same fixed channel view, limited to owned merchants; no export control. | Backend `serviceView` projection: merchant-scoped service status and alerts only. No latency, throughput, governance, XAI or other merchants' data. |
| VIEWER | `/viewer` | Same chart, tenant-scoped and read-only. | Same fixed channel view and reconciliation, read-only; no export control. | Backend `serviceView` projection: read-only service status only; alerts are suppressed for this role. |

Shared implementation evidence: `transaction-analytics.tsx`,
`transaction-analytics-contract.ts`, `model-health.tsx`,
`model-telemetry-contract.ts`, `transaction-analytics.service.ts`,
`model-telemetry.service.ts`, `dashboard-interactions.test.mjs`,
`transaction-analytics.test.mjs`, `model-health.test.mjs`,
`analytics-telemetry.rbac.spec.ts`, both TypeScript checks, both production
builds and the fresh-build health/fail-closed probes recorded in
`PROJECT_PROGRESS.md`. Definitions are preserved: `flagged = decision <> ALLOW`,
confirmed fraud is `null` without verified synthetic ground truth, and amounts
are never added across currencies. Authenticated five-role visual/screenshot
and live-ingestion UAT for all five roles is still a user acceptance gate.

## Final personal-UAT correction evidence

### Navigation and dedicated routes

- `dashboard-shell.tsx` keeps every existing item, order, icon, group, colour,
  spacing, `Audit Logs` fourth position, `w-64` shell, active/hover/focus
  states, mobile drawer and responsive/collapse behaviour. The four new items
  are appended only where missing; duplicates and new groups are absent.
- Exact role matrix: SUPER_ADMIN and ADMIN receive all four new items;
  ANALYST, MERCHANT_OWNER and VIEWER receive ML Health, Transaction Channel
  Count and Live Risk Distribution only, with no simulator.
- Seventeen dedicated routes reuse one `dedicated-feature-pages.tsx` wrapper:
  four under `/dashboard`, four under `/tenant`, three each under `/analyst`,
  `/merchant` and `/viewer`. No second chart, table or simulator exists.
- `dashboard-interactions.test.mjs` verifies append-only navigation, the role
  matrix, no duplicates, correct wrapper props, active nav state and the
  absence of simulator routes outside administrator prefixes. Unauthenticated
  direct probes of all 17 routes returned the Next app shell with a redirect
  marker and no 500 responses. Authenticated refresh/direct URL, back/forward
  and desktop/tablet/mobile checks remain owner UAT.

### Simulator preservation

- The existing simulator remains administrator-only and environment-gated by
  `NODE_ENV !== 'production'`, `SIMULATOR_ENABLED === 'true'` and
  `SIMULATOR_WORKER_ENABLED !== 'false'`. Both flags are enabled locally for
  development; no production gate was relaxed.
- Start/pause/resume/stop lifecycle, 0.1–10 TPS rate validation, scenario-mix
  validation, 100-pending backpressure, durable counters, synthetic
  provenance, separate ground truth, audit logging and active-initiator checks
  are preserved.
- `simulation.service.ts` adds `published` and an explicit `disabledReason` to
  the status snapshot without changing scoring or decision semantics. The
  channel distribution adds presets/custom editing, strict 100% validation,
  deterministic independent selection, nullable persisted `channelMix`, audit
  metadata and accepted-ingestion-derived per-channel counters. Historical
  runs show `Not recorded` rather than an assumed default.
- `simulation.spec.ts`: **19 PASS**; combined targeted API regression: **31/31
  PASS**. One API-level controlled run passed (FS-UAT-021); browser-driven
  controlled simulation and visual live updates remain an owner gate.

### Channel investigation and panel

- Root cause was data generation, not aggregation: `generateSynthetic()` never
  emitted `paymentChannel`. New synthetic traffic cycles Mobile Money, Card,
  Bank Transfer and USSD deterministically; historical rows without
  authoritative channel data remain `Other / unknown`.
- No random backfill, deletion or fabricated channel attribution was performed.
- The display has exactly five rows; every non-core persisted value and
  explicit unknown/unclassified value folds into the residual bucket.
- Risk, flagged/unflagged, synthetic-only confirmed fraud, percentage,
  contribution and per-currency values come from the same backend aggregation
  and reconcile to the dashboard total. Currency values are never summed.

### Risk graph and combined filtering

- Four actual-count lines use LOW `#34d399`, MEDIUM `#fbbf24`, HIGH `#f97316`
  and CRITICAL `#f87171`; x is the actual bucket timestamp and y is the
  integer transaction count.
- Padded SVG geometry, separated axis/date/legend rows and integer ticks fix
  Count/Time/date collisions and clipping. Series toggles, exact hover counts,
  aria raw peaks and totals are present.
- Ranges: 24h, 7d, 30d, 90d and custom local-time from/to values converted to
  UTC. Channel, merchant, currency, provenance, risk and interval filters feed
  one response, so combined filters cannot produce divergent chart/table totals.
- Loading, empty, error, stale and disconnected states, manual/auto refresh,
  reset and administrator-only CSV export are covered by final-source tests.

### ML Health corrections

- Detailed roles see measured P50/P95/P99 for processing, inference and
  explanation with distinct colours, a phase legend, integer axes and exact
  `x.xx ms` hover values; missing measurements remain `Not recorded`/`—`.
- Throughput series use distinct colours, dash patterns and markers, with
  legend toggles, exact hover counts, integer axes and explicit TPS derived
  from the selected window.
- Presets are Last hour, Last 24 hours, Last 7 days, Last 30 days, Last 90
  days and custom; reset restores interval, range, series visibility and
  auto-refresh. UTC bucket labels and browser-local datetime inputs are
  documented together.
- MERCHANT_OWNER and VIEWER receive only the backend `serviceView` projection;
  alerts are bounded and exposed only to the merchant owner. Neither role
  receives latency, throughput, governance, model internals, drift,
  missing-feature counts or XAI evidence.

## Reconciliation methodology and counts

1. **VERIFIED (development)** requires source-linked implementation plus
   final-source automated tests, TypeScript checks and production builds. It
   does **not** claim browser, real-world, sustained-load or deployment
   acceptance.
2. Operational acceptance is tracked separately: five-role visual browser
   sign-off, browser live-update-after-ingestion, browser-driven controlled
   simulation, representative real-world model validation, sustained 10 TPS,
   production secrets/TLS/SASL, deployment smoke and rollback rehearsal. The
   API-level controlled run (FS-UAT-021) is development evidence, not an
   operational PASS. These gates keep production readiness at **NO-GO**.
3. A bounded synthetic benchmark is functional/reliability evidence only. It
   does not certify a sustained rate. Cold-start and synthetic-only model
   results are never presented as real-world performance.
4. Security remediation used targeted compatible overrides, not
   `pnpm audit --fix` or a Prisma major upgrade. The final audit has **0 HIGH**
   and **4 MODERATE** findings under advisories `1244013` and `1244623`;
   Prisma/Client remain 6.19.3. Lint is not release-clean and is recorded in
   `docs/V2-VERIFICATION.md`.

Using that method:

- **Phases 1–7:** 7/7 IMPLEMENTED; **6/7 VERIFIED at development scope**.
  Phase 7 (integration/deployment) remains **IMPLEMENTED / TESTING** because
  production smoke, rollback rehearsal and external infrastructure sign-off
  are open.
- **R01–R18:** R01–R16 and R18 are VERIFIED at development scope
  (**17/17 implementation-scoped requirements**). Including the release gate,
  the count is **17/18**; **R17 is BLOCKED — NO-GO**.
- Historical numbered roadmap rows in `FRAUDSENTINEL-EXECUTION.md` are retained
  as context and are not used to inflate the seven-phase count.

## Seven development phase tracker

| Phase | V2 mapping | Development status | Release gate |
|---|---|---|---|
| 1. Kafka/ML runtime | Existing authenticated Kafka producer/consumer, scorer and isolated PostgreSQL replay | VERIFIED | Production broker/TLS/SASL not certified |
| 2. Reliability | Durable ingestion ledger, publication leases, bounded retries, DLQ, recovery and duplicate/idempotency checks | VERIFIED | Production outage drill not performed |
| 3. Models/XAI | Pinned LightGBM/XGBoost/GraphSAGE artifacts, calibrated fallback, restricted explanations | VERIFIED | Representative real-world validation outstanding |
| 4. Notifications/review | Recipient-isolated notifications, durable review/escalation/decision flow | VERIFIED | External delivery not configured |
| 5. Continuous simulation | Provenance-separated lifecycle, scoped SUPER_ADMIN initiator, restart cursor, backpressure, configurable channel mix and API-level controlled run FS-UAT-021 | VERIFIED | Sustained 10 TPS and browser-driven live E2E simulation not validated |
| 6. Live interfaces | Live Monitoring, alerts/cases, rules, reports, telemetry, four appended navigation items, 17 dedicated routes, role-aware UI, configured-versus-observed channel counters and FS-UAT-024 URL/hash/history active-nav regressions | VERIFIED | Five-role desktop/tablet/mobile visual and functional browser acceptance outstanding; active nav in browser NOT PERFORMED |
| 7. Integration/deployment | Compose, proxy, Kubernetes and CI/smoke/rollback assets; automated evidence; FS-UAT-025 clean rebuild, single correctly configured frontend, HTTP 200 for all referenced assets and port 3001 free | IMPLEMENTED / TESTING | Secrets, HTTPS domain/certs, registry/runner, deployment smoke, rollback rehearsal and authenticated dashboard render after rebuild outstanding |

No phase is marked COMPLETED before consolidated owner acceptance.
