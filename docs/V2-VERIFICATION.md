# FraudSentinel V2 verification evidence

All commands below were run from the repository at
`C:\Users\user\Documents\TheBigFish Lab\Needed\Projects\apps2\fraudsentinel`
unless a different directory is stated. Results are from the final source after
the personal-UAT correction cycle, the 2026-11-26 report/worker/channel
enhancement cycle and the final FS-UAT-024/FS-UAT-025 navigation and
frontend-asset repairs. This file supersedes the earlier 515/134, 519/142,
521/157, `15/15` simulator, 19-migration, 0-HIGH/2-MODERATE and “simulator
disabled locally” checkpoint statements; the single consolidated report is
`docs/V2-FINAL-DELIVERY-REPORT.md`.

**Status: IMPLEMENTED / TESTING / NO-GO.** Development verification is not
owner acceptance. Authenticated five-role browser walkthrough, screenshots and
live visual confirmation after ingestion remain pending. One API-level
controlled simulation passed; it does not substitute for owner browser UAT.
Port 3001 is free at handoff.

## Automated verification summary

| Check | Command/context | Final result |
|---|---|---|
| Targeted web regressions | Three modified web test files (`dashboard-interactions.test.mjs`, `transaction-analytics.test.mjs`, `model-health.test.mjs`) | **44/44 PASS**; including `live-streaming.test.mjs` the four-file run is **57/57 PASS**. |
| Full web suite | `node --test (Get-Content web-test-files.txt)` from `apps/web` | **162 tests PASS**. |
| Active-navigation regression | `node --test src/app/dashboard-interactions.test.mjs` | **15/15 PASS**; real shell rendered under mocked Next hooks for all five roles and every authorised item, including direct URLs, fresh mounts/refresh, anchor clicks, `hashchange` and `popstate`. |
| Clean frontend build | Remove `.next`, then `pnpm build` from `apps/web` with no process on 3001 | **PASS**; Next.js 16.4.5 webpack build, 76 static pages, all 17 dedicated routes; `BUILD_ID=XUQsNEG5doZ0Gs4kfw1PU`. |
| One-frontend asset verification | Single detached `next start -p 3001` from `apps/web` with `API_INTERNAL_URL=http://localhost:3300` | API health/readiness, scorer health and web `/` HTTP 200; 7 root HTML JS/CSS assets and 5 assets per checked dashboard route HTTP 200; reported chunk `5133-860346dbed95d78b.js` HTTP 200. |
| Frontend cleanup | Stop verification PID and recheck | Port 3001 listeners=0; Next/launcher processes=0; no restart observed; API/scorer still healthy. |
| API TypeScript | `pnpm --dir apps/api exec tsc --noEmit -p tsconfig.json` | PASS, no diagnostics. |
| API full suite | `pnpm --dir apps/api test -- --runInBand --forceExit` | **53 suites / 526 tests PASS**. |
| API targeted regression | Simulation, reports and onboarding-worker suites | **31/31 PASS**. |
| API production build | `pnpm --dir apps/api build` | PASS. |
| Web TypeScript | `pnpm --dir apps/web exec tsc --noEmit` | PASS, no diagnostics. |
| Web production build | `pnpm --dir apps/web build` | PASS; all 17 dedicated routes present in the route table. |
| ML full suite | `python -B -m unittest discover -s . -p "test_*.py" -v` from `apps/ml-service` | **11 tests PASS / 5 subtests PASS**. Python progress on stderr was surfaced by PowerShell as a `NativeCommandError`; the unittest result was OK. |
| Simulator targeted suite | `apps/api/src/transactions/simulation.spec.ts` | **19 PASS**, including channel mix, validation, persistence, counters and security. |
| Targeted ingestion decoupling suite | `transaction-ingestion.service.spec.ts` from `apps/api` | **13/13 PASS**. |
| Prisma validation | `pnpm --dir apps/api exec prisma validate` | PASS. |
| Prisma migration status | `pnpm exec prisma migrate deploy` then `pnpm exec prisma migrate status` from `apps/api` | **20 migrations**; `20261126140000_simulation_channel_mix` applied; local `fraudsentinel` at `localhost:5456` up to date. |
| Dependency audit | `pnpm audit --prod --audit-level=moderate` | No known production vulnerabilities. Full `pnpm audit --json`: **0 HIGH / 4 MODERATE**, advisories `1244013`, `1244623`; 0 low/critical. |
| Frozen install | `pnpm install --frozen-lockfile` from repo root | PASS. |

## Final correction-specific evidence

### Current evidence register (2026-11-26)

| ID | Current-state result | Scope note |
|---|---|---|
| FS-UAT-019 | Report-summary SQL probe passed: 408 transactions, 8 groups, 4 channels, NGN 403 / USD 5, no `42703`. | `GROUP BY`/`ORDER BY` use `t."riskLevel"::text`; currencies remain separate. |
| FS-ENH-001 | Simulator channel distribution implemented: illustrative presets, editable percentages, independent deterministic selection, persisted `channelMix`, accepted-ingestion-derived counters. | Enhancement evidence; not owner acceptance. |
| FS-UAT-020 | Invalid, negative, non-finite, out-of-range, missing and non-100 channel mixes rejected at UI/API; 100/0 works; historical `NULL` displays `Not recorded`. | 19 simulator tests; 31/31 combined targeted API regression. |
| FS-UAT-021 | Controlled API run `cmwxio997008luq78q5vxd1jv`: invalid total 400; Bank Transfer 100/0 at 0.1 TPS; 2 records accepted/published/scored; RUNNING→PAUSED→STOPPED. | API-level only; browser live-update UAT pending. |
| FS-UAT-022 | Onboarding worker log contained only a redacted, bounded, 30-second-throttled reason. | Underlying transaction timeout is an operational caveat, not a secret leak. |
| FS-UAT-023 | Docker healthy after PC restart; 20 migrations applied; API/web/scorer restarted from fresh builds; all health probes 200. | Local development restoration; no deployment. |
| FS-UAT-024 | URL/hash-authoritative active navigation retained; no scroll listener; `hashchange`/`popstate` handled. Three regression tests cover all five roles, every item, direct URLs, refresh, anchor clicks and history. | Development-level correction PASS. Authenticated browser confirmation NOT PERFORMED; no browser automation or five-role MFA session available. |
| FS-UAT-025 | Stale build/server race and detached 3001 occupant removed. Clean rebuild with no server on 3001; exactly one Next server served all referenced JS/CSS assets with HTTP 200; server stopped and port 3001 free. | Static HTTP evidence only. Dashboard render in an authenticated browser NOT PERFORMED. |

### Sidebar and navigation preservation

- `dashboard-shell.tsx` retains all existing item names, order, icons, groups,
  colours, spacing, `Audit Logs` fourth position, `w-64` shell, active/hover
  states, focus ring, branding, mobile drawer and responsive/collapse
  behaviour.
- The four new items are appended only where absent. No duplicate item and no
  new group was introduced.
- Exact role matrix verified: SUPER_ADMIN/ADMIN get all four items; ANALYST,
  MERCHANT_OWNER and VIEWER get ML Health, Transaction Channel Count and Live
  Risk Distribution only. Simulator routes exist only under `/dashboard` and
  `/tenant`.
- FS-UAT-024: `dashboard-shell.tsx` uses `usePathname()` plus hash state as the
  sole active-navigation source; there is no scroll-based active listener.
  `hashchange` and `popstate` update hash/path state for direct URLs, refresh
  and browser history. Anchor clicks use `history.pushState`, smooth scroll,
  focus and `aria-current` while preserving the unchanged visual states.
- Evidence: `dashboard-interactions.test.mjs`, source inspection, web build
  route table, 44/44 targeted web regressions and 162-test full web suite.
  Authenticated visual and keyboard checks remain owner UAT and were not
  performed.

### Dedicated routes and fail-closed behaviour

Seventeen dedicated routes are present in the final web build and reuse one
`dedicated-feature-pages.tsx` wrapper:

- Platform: `/dashboard/transaction-simulator`, `/dashboard/ml-health`,
  `/dashboard/transaction-channel-count`, `/dashboard/live-risk-distribution`.
- Tenant: `/tenant/transaction-simulator`, `/tenant/ml-health`,
  `/tenant/transaction-channel-count`, `/tenant/live-risk-distribution`.
- Analyst: `/analyst/ml-health`, `/analyst/transaction-channel-count`,
  `/analyst/live-risk-distribution`.
- Merchant: `/merchant/ml-health`, `/merchant/transaction-channel-count`,
  `/merchant/live-risk-distribution`.
- Viewer: `/viewer/ml-health`, `/viewer/transaction-channel-count`,
  `/viewer/live-risk-distribution`.

Unauthenticated direct probes of all 17 routes returned HTTP 200 with the Next
app shell and `NEXT_REDIRECT;replace;/;307`; no 500 response was observed.
FS-UAT-024 adds development-level URL/hash/history active-nav coverage for all
five roles and every authorised item. Authenticated refresh, direct URL,
back/forward and active-nav checks in a real browser remain owner UAT.

### Analytics, channel and risk graph

- Four actual-count lines use LOW `#34d399`, MEDIUM `#fbbf24`, HIGH `#f97316`
  and CRITICAL `#f87171`; x is the bucket timestamp and y is an integer count.
- Padded SVG geometry, separate axis/date/legend rows and integer ticks fix
  Count/Time/date collisions and clipping. Hover titles carry exact counts and
  aria text carries the raw peak.
- Channel display is fixed to Mobile Money, Card, Bank Transfer, USSD and
  Other / unknown. Every non-core persisted value folds into the residual
  bucket; no historical row was backfilled, deleted or fabricated.
- `generateSynthetic()` now emits core channels deterministically. Confirmed
  fraud remains `null` without synthetic ground truth; amounts are grouped by
  currency and never summed across currencies.
- Combined date, interval, channel, merchant, currency, provenance and risk
  filters feed one backend response so chart and table totals reconcile.
- 24h/7d/30d/90d/custom ranges, reset, manual refresh, 30-second auto refresh,
  stale/empty/loading/error/disconnected states and administrator-only export
  are covered by `transaction-analytics.test.mjs` and the full web suite.

### ML Health

- Detailed roles see measured P50/P95/P99 for processing, inference and
  explanation with distinct colours, a phase legend, integer axes and exact
  `x.xx ms` hover titles. Missing values remain `Not recorded`/`—`.
- Throughput series have distinct colours, dash patterns and markers; legend
  toggles, exact hover counts, integer axes and window-derived TPS are tested.
- Presets cover Last hour, Last 24 hours, Last 7 days, Last 30 days, Last 90
  days and custom. UTC bucket labels and browser-local datetime inputs are
  documented together; reset restores interval, range, series visibility and
  auto refresh.
- MERCHANT_OWNER and VIEWER receive only the backend `serviceView` projection.
  Alerts are bounded and exposed only to the merchant owner; neither role
  receives latency, throughput, governance, model internals, drift,
  missing-feature counts or XAI evidence.
- Evidence: `model-health.test.mjs`, `model-telemetry-contract.ts`, telemetry
  BFF tests and `analytics-telemetry.rbac.spec.ts`.

### Simulator and channel distribution

- The existing simulator retains start/pause/resume/stop lifecycle checks,
  0.1–10 TPS rate validation, scenario-mix validation, 100-pending
  backpressure, durable generated/accepted/published/scored/pending/failed
  counters, synthetic provenance, separate ground truth, audit logging and
  active-initiator enforcement.
- Environment gates remain `NODE_ENV !== 'production'`,
  `SIMULATOR_ENABLED === 'true'` and `SIMULATOR_WORKER_ENABLED !== 'false'`.
  Both flags are enabled in the current local development environment; no
  production gate was relaxed.
- `published` and an explicit `disabledReason` remain in the status projection.
  The channel mix adds presets (`Balanced`, `Mobile Money Operator`,
  `Commercial Bank`, `Card Processor`, `Custom`) and four editable integer
  percentages. The UI blocks totals other than 100%; the API independently
  rejects missing, non-object, extra-key, negative, non-integer, non-finite,
  out-of-range and non-100 values. A 100/0 single-channel run is supported.
- `SimulationRun.channelMix` is nullable JSONB added by additive migration
  `20261126140000_simulation_channel_mix`. Historical runs keep `NULL` and the
  UI displays `Not recorded`. The selected mix is written to audit metadata.
  Channel selection uses an independent deterministic hash so scenario labels,
  ground truth and ML predictions remain separate.
- Per-channel counters come only from accepted simulation ingestion via
  `payload.path['paymentChannel']`; configured percentages are displayed as
  configuration, never as observed results.
- `simulation.spec.ts`: **19 PASS**. Combined targeted API regression:
  **31/31 PASS**. One API-level controlled run passed (FS-UAT-021);
  authenticated browser-driven simulation and visual live updates remain UAT.

### Fresh local health and protected-route probes

Fresh API and web builds were restarted from `dist`/production output on ports
3300 and 3001:

| Probe | Result |
|---|---|
| API `GET /api/v1/health` | HTTP 200; `status=ok`, `database=connected`, `redis=connected`. |
| API `GET /api/v1/health/ready` | HTTP 200; readiness is distinct from liveness. |
| Web `GET /` | HTTP 200. |
| BFF `/api/transactions/analytics`, `/api/models/telemetry`, `/api/reports/summary`, `/api/reports/export`, `/api/rules` without session | HTTP 401 for every route; fail closed before forwarding. |
| API `/api/v1/transactions/analytics`, `/api/v1/models/telemetry`, `/api/v1/reports/summary`, `/api/v1/reports/export`, `/api/v1/rules`, `/api/v1/simulations` without token | HTTP 401 for every route; backend guards apply before data access. |
| All 17 dedicated feature routes without session | HTTP 200 app shell with unauthenticated redirect marker; no 500. |

For FS-UAT-025 the occupying Next process was stopped, no scheduled task or
persistent restart loop was found, `.next` was deleted, and the production build
was rerun with no process listening on 3001. Exactly one Next server was then
started from `apps/web` with `API_INTERNAL_URL=http://localhost:3300`. The root
HTML referenced 7 JS/CSS assets and all returned HTTP 200; each checked
dashboard route referenced 5 assets and all returned HTTP 200. The previously
reported `5133-860346dbed95d78b.js` exists in the new build (14,551 bytes) and
returned HTTP 200. The verification server was then stopped; port 3001 listeners
and Next/launcher processes were both zero, while API and scorer health remained
HTTP 200.

### Report-summary SQL repair (FS-UAT-019)

- Root cause: `GROUP BY`/`ORDER BY` used the selected alias `t."risk"` while the
  expression was `t."riskLevel"::text`, producing Prisma code `42703`.
- `reports.service.spec.ts` asserts the persisted expression is used and the
  alias is absent. The direct live-service probe returned 408 transactions,
  8 groups and 4 channels with NGN 403 / USD 5; no currency conversion or
  cross-currency sum was performed.

### Onboarding worker warning (FS-UAT-022)

- `safeDetail(error)` strips PostgreSQL/Redis/HTTP endpoints and bearer tokens
  and truncates the message; repeated failures are logged at most once per
  30 seconds.
- The fresh API log contained only
  `Onboarding delivery processing unavailable: Transaction API error: Unable to start a transaction in the given time.`
  The transaction-timeout cause remains an operational caveat; no secret or raw
  payload was exposed.

### Docker, migration and runtime restoration (FS-UAT-023)

- Docker Desktop was restarted after the local engine pipe failure; the project
  Postgres/Redis/Kafka containers are healthy again.
- `pnpm exec prisma migrate deploy` applied
  `20261126140000_simulation_channel_mix`; `migrate status` reports 20
  migrations and an up-to-date schema.
- API and web were rebuilt and restarted from production output; the API
  health/readiness endpoints, web `/` and scorer `/health` all returned 200.
  The scorer was started with system `python -B enterprise_server.py` because
  the local `uv`-managed Python is blocked by Windows Application Control; this
  is a local runtime workaround, not a source or deployment change.

### Navigation highlighting and frontend assets (FS-UAT-024/025)

- FS-UAT-024 root cause: a scroll-position listener competed with the URL and
  let the viewport override the hash, so `/tenant#escalations` highlighted
  Transactions. The existing manual correction was reviewed against the local
  Next.js 16 `usePathname` and linking/navigation docs and retained unchanged.
- Three targeted regressions in `dashboard-interactions.test.mjs` now verify
  exactly one active item per URL/hash for all five roles and every authorised
  item, fresh-mount/direct-URL state, anchor clicks with `pushState`/scroll/focus,
  `hashchange` and `popstate`, and specifically ADMIN Escalations versus
  Transactions. All pass; no sidebar markup, styling or ordering changed.
- FS-UAT-025 root cause: Next was started while the production build was
  replacing `.next`, so the live server used a stale manifest/chunk map; a
  detached frontend under the OpenCode service tree then reoccupied 3001 and
  caused manual `EADDRINUSE`. No scheduled task or persistent restart loop was
  found at final cleanup.
- Clean rebuild and single-server verification passed as recorded above. The
  exact manual startup command is in section 18 of
  `docs/V2-FINAL-DELIVERY-REPORT.md`; do not use it during a build or start a
  second frontend.
- **Browser verification: NOT PERFORMED.** Playwright, playwright-core and
  Puppeteer are absent and no stable five-role credentials/TOTP session was
  supplied. Mandatory auth/MFA was not bypassed, and no authenticated dashboard
  rendering or navigation PASS is claimed.

## Historical targeted suites still included in the final suites

- `rule-evaluation.spec.ts`: 4/4 PASS, including field/operator compatibility,
  `REVIEW`/`BLOCK` precedence and no downgrade to `ALLOW`.
- Rules/reports targeted API suites: 21/21 PASS
  (`rules.service.spec.ts`, `reports.service.spec.ts`,
  `rules-reports.rbac.spec.ts`).
- Worker targeted suite: 20/20 PASS, including rule escalation and null-payload
  guard.
- BFF route tests: 7/7 PASS
  (`api/rules/rules-route.test.mjs`, `api/reports/reports-route.test.mjs`).
- New UI component/contract tests: 8/8 PASS
  (`rule-management.test.mjs`, `report-management.test.mjs`).
- Test file paths are recorded in `web-test-files.txt`.

## Database verification

- `pnpm --dir apps/api exec prisma validate`: PASS.
- `pnpm --dir apps/api exec prisma migrate status`: **20 migrations**; local
  `fraudsentinel` at `localhost:5456` is up to date. No production or paid
  database was touched.
- Additive migration `20261126130000_fraud_rules` adds `RuleAction`,
  `RuleField`, `RuleOperator`, the `FraudRule` model and the
  `Organization.fraudRules` back-relation.
- Additive local migration
  `20261125130000_merchant_owner_simplified_ml_health` grants only
  `models.read` to MERCHANT_OWNER for the service-status view; it returns no
  technical telemetry.
- Additive migration `20261126140000_simulation_channel_mix` adds only nullable
  `SimulationRun.channelMix`; historical simulation runs retain `NULL` and are
  displayed as `Not recorded`.
- The additive rules migration was also applied to the guarded isolated
  database `fraudsentinel_stream_test_91d58f0b1882` for the opt-in integration
  test. No destructive migration was run.
- Idempotent seed results: 9 rules permissions created / 61 already present;
  later merchant-owner permission seed reported 0 created / 71 existing.
- Prisma and Client remain 6.19.3. The earlier Windows query-engine
  `EPERM ... query_engine-windows.dll.node.tmp` generation failure passed after
  the holding API process was stopped; no generated file was hand-edited.
- Rules and reports services intentionally use parameterized `$queryRaw` and do
  not depend on newly generated delegates or enums.

## Build route coverage

Final build coverage includes:

- All 17 dedicated routes listed above.
- `/dashboard/rules`, `/tenant/rules`, `/analyst/rules`, `/viewer/rules`.
- `/dashboard/reports`, `/tenant/reports`, `/analyst/reports`,
  `/viewer/reports`, `/merchant/reports`.
- `/api/rules`, `/api/rules/[id]`, `/api/rules/test`.
- `/api/reports/summary`, `/api/reports/export`.
- `/api/transactions/analytics`, `/api/models/telemetry`.

All new BFF routes are dynamic (`ƒ`) and forward only allowlisted fields with
`Cache-Control: no-store`. The earlier TypeScript failure caused by a state
setter shadowing global `setInterval` was fixed by renaming it to
`intervalPreset`/`setIntervalPreset`; typecheck, full web suite and build pass.

## Security, lint and dependency verification

- `pnpm audit --prod --audit-level=moderate` reports no known production
  vulnerabilities. `pnpm audit --json` severity counts: **0 HIGH / 4 MODERATE**,
  0 low/critical. The four moderate findings are under advisories `1244013`
  and `1244623` and require release acceptance or remediation.
  Earlier `glob@13.0.7` / `minimatch@10.2.6` statements were superseded by the
  final audit; the former HIGH Prisma-toolchain advisories
  `GHSA-ggr8-5vv4-36mx` and `GHSA-7589-6fvf-x4pw` remain resolved.
- Targeted compatibility overrides were used instead of `pnpm audit --fix` or
  a Prisma major upgrade: `deepmerge-ts@8.0.2`, `effect@3.22.1`,
  `undici@6.29.1`, `tmp@0.2.7`.
- `pnpm --filter @fraudsentinel/api why deepmerge-ts effect undici tmp @prisma/config prisma`
  found one version of each; Prisma and Client remain 6.19.3.
- `pnpm install --lockfile-only` and `pnpm install --frozen-lockfile` passed.
  This is a compatibility-reviewed remediation, not blanket dependency churn.
- Lint is **not** a clean release gate:
  - `pnpm --dir apps/web lint` reports **45 errors / 41 warnings**, including
    test-harness `module` assignments and existing effect-state patterns.
  - `pnpm --dir apps/api exec oxlint src/ test/` passes with warnings.
  - `pnpm --dir apps/api lint` crashes locally with
    `spawnSync ... tsgolint.exe UNKNOWN`.
  These caveats are carried into the deployment readiness decision.

## Infrastructure asset validation

The following locally safe checks passed; none deployed or provisioned anything:

- `docker compose -f infrastructure/docker/docker-compose.yml config --quiet`
  and the same check for `docker-compose.proxy.yml` and
  `docker-compose.application.yml`: exit 0.
- Python `yaml.safe_load_all` parsed all changed YAML files.
- PowerShell `[System.Management.Automation.Language.Parser]::ParseFile`
  parsed all changed `.ps1` scripts.
- `kubectl kustomize infrastructure/kubernetes | kubectl apply --dry-run=client -f -`
  created all resources in client dry run only.
- Assets prepared: `.dockerignore`, `infrastructure/proxy/Caddyfile`, three
  Compose files, `application.env.example`, `.github/workflows/ci.yml`,
  `infrastructure/kubernetes/*`, and `deploy-production.ps1`,
  `smoke-production.ps1`, `rollback-production.ps1`. Production secrets,
  domain/certificates, registry runner, backup storage and monitoring retention
  remain external inputs.

## Streaming integration and bounded load evidence

The opt-in real-service integration used the guarded isolated database and
topic/group. Assertions were reconciled with V2 governance: `SUPER_ADMIN`
receives 403 for tenant case XAI; `VIEWER`/`MERCHANT_OWNER` receive
`accessLevel='RESTRICTED'`, `allowedLevels=['simple']` and no `evidence`.

Final bounded run with `STREAM_BOUNDED_BENCHMARK=1`,
`STREAM_DIRECT_BENCHMARK=1` and
`STREAM_SCORER_URL=http://127.0.0.1:8001/score` reported `FUNCTIONAL_PASS`:
31 accepted, 31 scored, 0 failed, `acceptanceIntervalTps=4.910787362907186`,
`completedOverObservedSeconds=4.499927420525475`,
`processingP50Ms=267.056399999994`,
`processingP95Ms=525.5104000000065`,
`meanInferenceHttpMs=38.551267741935234`,
`targetMetInShortObservation=false` and `sustainedTargetValidated=false`.
Evidence is in
`database-backups/streaming-91d58f0b1882.json.benchmark.json`; the previous run
is retained as `.benchmark.pre-decoupling.json`. These values are short,
isolated, synthetic observations, not sustained 10 TPS certification.

## Explicitly not verified

- Authenticated five-role browser walkthrough and screenshots at desktop,
  tablet and mobile widths, including active nav, refresh/direct URL,
  back/forward, console, keyboard navigation and logout. For FS-UAT-024/025,
  browser rendering and navigation after the clean rebuild are **NOT
  PERFORMED**, not PASS; no browser automation package is installed.
- Live visual update after ingestion and browser-driven controlled simulation
  with approved accounts, MFA and simulator flags. No stable five-role
  credentials/TOTP or approved synthetic fixture accounts were supplied. The
  API-level controlled run `cmwxio997008luq78q5vxd1jv` passed and is recorded
  as FS-UAT-021, but it is not a browser or owner UAT result.
- Authenticated live CSV download, rule writes and simulator lifecycle controls
  in the browser using real user credentials. API lifecycle controls were
  exercised with a locally minted token for an existing test administrator.
- Representative real-world model validation. Confirmed metrics remain
  synthetic-only and return `null` when labels are absent. Cold-start recall is
  0.36036.
- Sustained 10 TPS. The final bounded observation was 4.91 acceptance TPS and
  4.50 completed TPS; `sustainedTargetValidated=false`.
- Isolated `scripts/verify-stream-replay.mjs` execution; the script remains a
  scaffold, not executed evidence.
- Production TLS/SASL, HTTPS domain/certificates, registry/CI runner, external
  delivery, multi-replica telemetry aggregation, production deployment smoke
  and rollback rehearsal.
- Clean lint and release clearance of the four MODERATE advisory findings.
- Owner personal UAT. No PASS is claimed on the owner's behalf.

Current development evidence IDs carried across the trackers: FS-UAT-019,
FS-ENH-001, FS-UAT-020, FS-UAT-021, FS-UAT-022, FS-UAT-023, FS-UAT-024 and
FS-UAT-025.
