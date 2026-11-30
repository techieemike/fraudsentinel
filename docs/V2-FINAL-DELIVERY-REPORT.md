# FraudSentinel V2 — consolidated verification and owner UAT handoff

Date: 2026-11-26. Repository:
`C:\Users\user\Documents\TheBigFish Lab\Needed\Projects\apps2\fraudsentinel`.

This is the single consolidated verification report for the V2 personal-UAT correction cycle, the subsequent 2026-11-26 report/worker/channel-enhancement cycle and the final FS-UAT-024/FS-UAT-025 navigation and frontend-asset repairs. It supersedes the earlier 515/134, 519/142, 521/157, `15/15` simulator, 19-migration, 0-HIGH/2-MODERATE and “simulator disabled locally” checkpoint statements in the trackers and V2 documents. Those values remain only as dated history.

**Status: IMPLEMENTED / TESTING / NO-GO.** “VERIFIED” below means development-scope verification from final-source code, automated tests, type checks, builds, Prisma checks, local health/route/static-asset probes and one API-level controlled simulation. It does **not** mean the project owner has completed personal UAT. Authenticated five-role browser acceptance, screenshots and live visual confirmation after ingestion remain pending for the owner. Production deployment remains explicitly unauthorized and was not performed. Port 3001 is intentionally free for the owner's manual startup.

## 1. Executive summary

All requested V2 personal-UAT corrections were implemented without redesigning the existing application:

- The existing dark theme, dashboard layout, left navigation, branding, typography, icons, colours, groups, four-item `Audit Logs` position, `w-64` sidebar, active/hover states and responsive/collapse behaviour were preserved.
- Four navigation items were appended where missing: **Transaction Simulator**, **ML Health**, **Transaction Channel Count** and **Live Risk Distribution**. No existing item was renamed, reordered, duplicated or placed in a new group.
- Seventeen dedicated role routes were added, all reusing the existing `TransactionAnalytics`, `ModelHealth` and `LiveTransactions` implementations through a shared wrapper. No duplicate chart or table implementation was introduced.
- The risk graph now plots four actual-count series from backend time buckets on x=time/y=count with the mandated colours, fixed label/axis geometry, integer count ticks, exact hover counts, toggles and reconciliation totals.
- The channel panel uses the fixed five-row canonical view, backend-only aggregation, currency-separated values and explicit `Other / unknown` handling. The investigation found a data-generation defect, not an aggregation defect: the synthetic generator never emitted `paymentChannel`. New synthetic traffic cycles all four core channels; historical rows were not backfilled.
- ML Health now has role-specific projections, corrected latency precision/legends, distinguishable throughput series, series toggles, exact hover values, integer axes, unit labels, time presets, reset/manual/auto refresh, timezone guidance and stale/disconnected/unavailable states.
- Transaction Simulator remains the existing restricted implementation, now reachable from the two administrator navigation entries and dedicated routes. Its start/pause/resume/stop lifecycle, rate/scenario controls, counters, backlog handling, synthetic provenance, audit logging, queue decoupling and environment/RBAC gates were retained. `published` and a clear `disabledReason` were added to the status projection.
- RBAC was preserved at frontend, BFF and API layers; simplified roles receive service status only and no technical ML internals.
- The report-summary SQL root cause was fixed: grouping/ordering now use the persisted `t."riskLevel"::text` instead of the output alias `t."risk"`, eliminating `42703 column t.risk does not exist`. Currency totals remain separated.
- The simulator gained an independent, configurable channel distribution with illustrative presets, editable percentages, explicit 100% validation, deterministic channel selection, persisted `channelMix`, and live per-channel counters. Historical runs retain `NULL` and report `Not recorded`; no channel values were backfilled.
- FS-UAT-024 and FS-UAT-025 were repaired without changing the sidebar design or application architecture. Active navigation is URL/hash-authoritative across all five roles, and a clean production build now serves every referenced JS/CSS asset; port 3001 is free at handoff.
- Full final-source verification passes: **API 526 tests / 53 suites**, **web 162 tests**, **ML 11 tests plus 5 pytest subtests**, **targeted web regression suite 44/44**, **targeted API regression suite 31/31**, both TypeScript checks, both production builds, `prisma validate`, and local `migrate status` (**20 migrations**, up to date).
- `pnpm audit --prod --audit-level=moderate` reports no known production vulnerabilities. The full audit is **0 HIGH / 4 MODERATE** (advisories `1244013`, `1244623`). Lint is not release-clean and is reported honestly below. One bounded authenticated API simulation passed invalid-input rejection, a 100/0 single-channel run and the full lifecycle; owner browser UAT is still pending.
- Recommended decision remains **NO-GO for production** until the owner signs off all five roles and the remaining operational gates are satisfied.

## 2. Root causes corrected

| Defect | Root cause | Correction |
|---|---|---|
| Four required navigation items absent from role menus | Role navigation arrays did not contain the four new destinations. | Appended each item to the existing role arrays only where absent. Existing item order and all visual/responsive behaviour were left intact. |
| No dedicated destinations for the new items | No route files or shared page wrapper existed for the four views. | Added one shared `dedicated-feature-pages.tsx` wrapper and 17 thin route files that reuse the existing components with explicit role props. |
| Risk graph Count/Time/date collisions and clipping | SVG geometry used index-based spacing and unbounded/floating tick values; axis titles and date labels competed for the same area. | Rebuilt pure SVG geometry with actual timestamp x-positions, padded viewBox, separate axis label rows, integer count ticks and explicit legend/title text. |
| Channel panel did not show authoritative five-row view | The display layer lacked a fixed canonical mapping for every persisted/non-core value and did not reconcile all rows to the dashboard total. | Added fixed five-row display mapping, backend-derived rows, residual `Other / unknown`, contribution/flagged/percentage fields and currency-separated totals. |
| Channel data appeared under `Other / unknown` | `generateSynthetic()` produced synthetic transactions without `paymentChannel`; no historical authoritative channel value existed for those rows. | Generator now emits `CORE_PAYMENT_CHANNELS` deterministically. No random backfill, no deletion and no fabricated channel was applied. Historical rows remain `Other / unknown`. |
| ML latency ticks imprecise and legends ambiguous | Contract geometry and UI did not distinguish P50/P95/P99 by phase or provide stable integer axes and series controls. | Added percentile colours, processing/inference/explanation legend, measured series geometry, integer scale, throughput dash/marker variants, toggles and hover titles. |
| ML range/timezone/refresh states incomplete | Telemetry lacked the full preset set and explicit disconnected/stale/unavailable messaging. | Added Last hour/24h/7d/30d/90d/custom ranges, reset/manual/auto refresh, UTC bucket labels with browser-local input conversion and service-status fallback for simplified roles. |
| Simulator status did not explain disabled state | Snapshot returned `enabled` but no operator-facing reason; `published` was not separately counted. | Added `disabledReason` and `published` to the snapshot and rendered an explicit amber status message while leaving existing traffic read-only. |
| Three web assertions failed during final verification | The hash assertion incorrectly included pre-existing hash links; the ML test harness lacked `walk`; ML state indices were mapped to the wrong hook cells. | Corrected the test-only harness: hash check applies to appended items, `walk` helper added, and state cells mapped to the actual hook order. Product behaviour was unchanged. |
| Reports summary failed with `42703 column t.risk does not exist` | `GROUP BY`/`ORDER BY` referenced the output alias `t."risk"` while the selected expression was `t."riskLevel"::text`. | Both clauses now use the persisted expression `t."riskLevel"::text`; a direct live-service probe succeeded without changing currency separation. |
| Simulator channel distribution was implicit | Generated channels followed a fixed cycle and the UI offered only TPS/scenario controls, with no configured-versus-observed channel view. | Added an independent persisted mix, presets/custom/single-channel editing, total validation, deterministic hash selection and accepted-ingestion-derived counters. |
| Onboarding worker warning exposed an unstructured error and repeated rapidly | A background delivery failure logged the whole error object on every retry. | The warning now logs only a redacted, bounded reason and is throttled to once per 30 seconds; the underlying transaction-timeout condition remains an operational caveat. |
| FS-UAT-024 — Transactions highlighted while `/tenant#escalations` was selected | A competing scroll-based active-navigation listener allowed viewport position to override the URL, so the visible Transactions section won over the hash-selected Escalations item. | Retained the manual correction in `dashboard-shell.tsx`: removed the scroll listener, made `usePathname()` plus hash state authoritative, and handled `hashchange`/`popstate` for direct URLs, refresh and history. Smooth scrolling, focus, accessibility and the mobile drawer were unchanged. |
| FS-UAT-025 — JS chunk 404, page load failure and recurring port conflict | The frontend was started while a production build was replacing `.next`, leaving the running server with a stale manifest/chunk map. A detached frontend under the OpenCode service tree then reoccupied port 3001, producing manual `EADDRINUSE`. | Stopped the occupying Next process, confirmed no listener or persistent restart task, removed `.next`, rebuilt with no server on 3001, started exactly one Next server from `apps/web` with `API_INTERNAL_URL=http://localhost:3300`, verified all referenced assets, then stopped it and left 3001 free. |

## 3. Files changed in this correction cycle

Primary implementation and verification files:

- `apps/web/src/app/dashboard-shell.tsx` — preserved shell plus appended role navigation entries; final FS-UAT-024 correction makes URL pathname/hash authoritative and handles `hashchange`/`popstate` without a scroll listener. No visual markup, ordering, icon, colour or responsive change.
- `apps/web/src/app/dedicated-feature-pages.tsx` — shared wrappers for the four dedicated views.
- `apps/web/src/app/dashboard/{transaction-simulator,ml-health,transaction-channel-count,live-risk-distribution}/page.tsx`
- `apps/web/src/app/tenant/{transaction-simulator,ml-health,transaction-channel-count,live-risk-distribution}/page.tsx`
- `apps/web/src/app/analyst/{ml-health,transaction-channel-count,live-risk-distribution}/page.tsx`
- `apps/web/src/app/merchant/{ml-health,transaction-channel-count,live-risk-distribution}/page.tsx`
- `apps/web/src/app/viewer/{ml-health,transaction-channel-count,live-risk-distribution}/page.tsx`
- `apps/web/src/app/transaction-analytics.tsx` — `view='full'|'channels'|'risk'`, filters, states, export and reconciliation.
- `apps/web/src/app/transaction-analytics-contract.ts` — time spacing, integer ticks, fixed channel rows and axis geometry.
- `apps/web/src/app/model-health.tsx` — role-specific ML Health, presets, legends, toggles and state handling.
- `apps/web/src/app/model-telemetry-contract.ts` — telemetry geometry, presets, TPS helper and simplified-role detection.
- `apps/web/src/app/live-transactions.tsx` — reused simulator with `view='simulator'`, `published`, `disabledReason`, channel presets/editable percentages, total validation and configured-versus-observed counters.
- `apps/web/src/app/live-streaming.test.mjs` — simulator channel-distribution and invalid-total UI regressions.
- `apps/web/src/app/dashboard-interactions.test.mjs` — sidebar preservation, role matrix, routes and shared wrapper regression; three new FS-UAT-024 regressions render the real shell for every role/item and cover direct URLs, refresh, anchor clicks, smooth scroll/focus and `hashchange`/`popstate` history.
- `apps/web/src/app/transaction-analytics.test.mjs` — channel/risk geometry, combined filters, state and reconciliation regression.
- `apps/web/src/app/model-health.test.mjs` — telemetry geometry, presets, state and RBAC regression.
- `apps/api/src/transactions/simulation-config.ts` — illustrative defaults, channel/scenario presets and strict mix validation.
- `apps/api/src/transactions/simulation-generator.ts` — authoritative, deterministically selected `paymentChannel` on every synthetic row.
- `apps/api/src/transactions/simulation.service.ts` — `published`, `disabledReason`, persisted/validated `channelMix`, audit metadata and channel counters.
- `apps/api/src/transactions/simulation.controller.ts` — backend DTO validation for the channel mix.
- `apps/api/src/transactions/simulation.spec.ts` — 19 simulator/channel/security tests; 31/31 PASS in the combined targeted API regression run.
- `apps/api/src/reports/reports.service.ts` and `reports.service.spec.ts` — persisted-column `GROUP BY`/`ORDER BY` fix and regression assertion.
- `apps/api/src/onboarding/onboarding-email.worker.ts` — redacted, throttled delivery warning.
- `apps/api/prisma/migrations/20261125130000_merchant_owner_simplified_ml_health/migration.sql` — additive local-only `models.read` permission for MERCHANT_OWNER.
- `apps/api/prisma/migrations/20261126140000_simulation_channel_mix/migration.sql` — additive nullable `SimulationRun.channelMix`; historical rows remain `NULL`.
- Documentation: `README.md`, `PROJECT_PROGRESS.md`, `FRAUDSENTINEL-EXECUTION.md`, `docs/V2-FEATURE-MATRIX.md`, `docs/V2-VERIFICATION.md`, `docs/V2-DEPLOYMENT-READINESS.md` and this report.

## 4. Reuse and non-redesign evidence

- `TransactionAnalytics` was extended with a `view` prop; channel and risk pages render different sections of the same component and call the same `/api/transactions/analytics` BFF contract.
- `ModelHealth` was extended for read-only and role-specific presentation; it still consumes `/api/models/telemetry`.
- `LiveTransactions` was extended with `view='simulator'`; it still uses the existing `/api/stream/*` simulator and live-feed contracts.
- Dedicated route files are thin wrappers only; no second chart, second table, second simulator or parallel data source was created.
- `dashboard-shell.tsx` still owns all navigation rendering, active state, mobile drawer and branding.
- Definitions remain authoritative: `flagged = decision <> 'ALLOW'`; `unflagged = ALLOW`; confirmed fraud is `null` unless sourced from `TransactionIngestion.syntheticGroundTruthFraud`; amounts are never summed across currencies.

## 5. Sidebar preservation evidence

Regression tests and source inspection confirm:

- Existing item names and order are unchanged for all five roles.
- `Audit Logs` remains the fourth item in both administrator menus.
- Four new items are appended only at the end of the applicable arrays.
- No duplicates and no new navigation groups were introduced.
- Existing `Activity` icon, label and CSS classes for `Audit Logs` remain intact.
- Desktop sidebar remains `fixed`, `inset-y-0`, `left-0`, `w-64`, `bg-[#0c1424]` with independent `overflow-y-auto`.
- Branding block, role label, active `bg-blue-500/15 text-blue-300` state, hover `hover:bg-white/5`, focus ring, mobile drawer, Escape/focus trap and `lg:block`/`lg:hidden` behaviour remain unchanged.
- Role matrix is exact:

| Role | Transaction Simulator | ML Health | Transaction Channel Count | Live Risk Distribution |
|---|---|---|---|---|
| SUPER_ADMIN | Yes, platform with selected organisation | Yes, platform | Yes, platform | Yes, platform |
| ADMIN | Yes, own tenant | Yes, own tenant | Yes, own tenant | Yes, own tenant |
| ANALYST | No | Yes, read-only | Yes, read-only | Yes, read-only |
| MERCHANT_OWNER | No | Yes, scoped service status only | Yes, owned merchants only | Yes, owned merchants only |
| VIEWER | No | Yes, read-only service status only | Yes, read-only | Yes, read-only |

### SUPER_ADMIN dashboard audit matrix

Development evidence is automated/code-level; every owner cell remains PENDING until the platform owner signs the corresponding browser check.

| # | Area | Required SUPER_ADMIN behaviour | Development evidence | Owner result |
|---|---|---|---|---|
| 1 | Auth/MFA | Platform identity with mandatory MFA; no bypass or invented session. | Auth/MFA guards and JWT strategy tests; 526 API tests. | PENDING |
| 2 | Sidebar shell | Exact names/order/icons/groups, `Audit Logs` fourth, `w-64`, active/hover/focus, mobile drawer unchanged. | `dashboard-interactions.test.mjs`; FS-UAT-024 URL/hash/history regressions; source inspection; production build. | PENDING |
| 3 | Main dashboard | `/dashboard` mounts the three mandated components immediately on the existing dark shell. | Route/wrapper tests; 162 web tests. | PENDING |
| 4 | Four appended items | All four appear at the array end; no duplicate item or new group. | Role-array regression; build route table. | PENDING |
| 5 | Dedicated routes | Four `/dashboard/*` routes load via the shared wrapper, including refresh/direct URL. | 17-route probe; no 500 response. | PENDING |
| 6 | Risk graph | Platform aggregates; four mandated colours, actual-time x-axis, integer counts, toggles, exact hover, combined filters. | `transaction-analytics.test.mjs`; contract tests. | PENDING |
| 7 | Channel panel | Fixed five rows, backend-only aggregation, per-currency values, no historical backfill or fabricated attribution. | Analytics tests; source inspection. | PENDING |
| 8 | Channel distribution | Presets/custom/100% validation; configured % clearly distinct from observed ingestion counters; historical `NULL` shows `Not recorded`. | `simulation.spec.ts`; `live-streaming.test.mjs`; FS-UAT-020. | PENDING |
| 9 | Simulator | Non-production gate; explicit organisation selection; start/pause/resume/stop, rate/scenario/channel validation and durable counters. | Full API suite; API controlled run FS-UAT-021. | PENDING |
| 10 | ML Health | Full platform telemetry, measured percentiles, distinct throughput series, presets, refresh and explicit unavailable/stale states. | `model-health.test.mjs`; telemetry RBAC specs. | PENDING |
| 11 | Reports | Platform aggregate summary; `42703` fixed; NGN and USD totals remain separate; bounded CSV export where authorised. | `reports.service.spec.ts`; live summary probe FS-UAT-019. | PENDING |
| 12 | Rules/admin actions | Guards apply before data access; no unauthorised tenant mutation; BFF allowlists remain in force. | 401 probes; rules/RBAC suites. | PENDING |
| 13 | Audit | Platform, tenant or platform-only selection retained; metadata sanitised; no audit writes exposed. | `audit-browser.test.mjs`; audit scope specs. | PENDING |
| 14 | Investigations/XAI | Tenant case content requires explicit authorisation; restricted XAI and no platform aggregate evidence leak. | XAI/RBAC integration evidence. | PENDING |
| 15 | Live monitoring | Abortable polling, provenance separated from predictions, tenant-scoped records and ledger counters retained. | Live-streaming tests and API probes. | PENDING |
| 16 | Visual/accessibility | Desktop/tablet/mobile layout, keyboard navigation, console, logout and exact screenshots. | Not substitutable by component tests. | PENDING |

### ADMIN dashboard audit matrix

Development evidence is automated/code-level; every owner cell remains PENDING until the platform owner signs the corresponding browser check.

| # | Area | Required ADMIN behaviour | Development evidence | Owner result |
|---|---|---|---|---|
| 1 | Auth/MFA | Tenant-scoped identity with mandatory MFA; session role is authoritative. | Auth/MFA guards and JWT strategy tests. | PENDING |
| 2 | Sidebar shell | Same preserved shell and `Audit Logs` fourth position; no visual redesign. | `dashboard-interactions.test.mjs`; FS-UAT-024 confirms `/tenant#escalations` selects Escalations, not Transactions; source inspection. | PENDING |
| 3 | Main dashboard | `/tenant` mounts the three mandated components immediately for the authenticated tenant only. | Route/wrapper tests; 162 web tests. | PENDING |
| 4 | Four appended items | All four appear at the array end; no simulator item for lower roles. | Role-array regression; build route table. | PENDING |
| 5 | Dedicated routes | Four `/tenant/*` routes load via the shared wrapper; cross-tenant identifiers cannot be selected. | 17-route probe; service predicates. | PENDING |
| 6 | Risk graph | Tenant-forced analytics; same colours, actual-time spacing, integer axes, toggles, hover and combined filters. | Analytics contract/component tests. | PENDING |
| 7 | Channel panel | Tenant-scoped fixed five rows and per-currency reconciliation; no cross-tenant channel data. | Analytics tests and RBAC probes. | PENDING |
| 8 | Channel distribution | Same presets/custom/100% validation and configured-versus-observed counters, scoped to the authenticated tenant. | `simulation.spec.ts`; `live-streaming.test.mjs`; FS-UAT-020. | PENDING |
| 9 | Simulator | Organisation selection absent or forced to own tenant; lifecycle/audit/backpressure and non-production gates retained. | Full API suite; cross-tenant denial test. | PENDING |
| 10 | ML Health | Detailed tenant telemetry with role-correct projections, presets, refresh and state handling. | `model-health.test.mjs`; telemetry RBAC specs. | PENDING |
| 11 | Reports/export | Tenant-forced summary; currency separation preserved; administrator-only bounded CSV export. | `reports.service.spec.ts`; BFF route tests. | PENDING |
| 12 | Rules | Tenant-scoped create/update/test controls; test mode writes nothing; no other tenant's rules. | Rule service/evaluation/RBAC suites. | PENDING |
| 13 | Audit | Forced to own tenant; platform scope unavailable; metadata sanitised. | `audit-browser.test.mjs`; audit scope specs. | PENDING |
| 14 | Investigations | Tenant records and existing escalation/review semantics unchanged; no cross-tenant access. | Investigation and transaction specs. | PENDING |
| 15 | Live monitoring | Tenant-scoped live feed and provenance separation; no cross-tenant records or counters. | Live-streaming tests and API probes. | PENDING |
| 16 | Visual/accessibility | Desktop/tablet/mobile layout, keyboard navigation, console, logout and exact screenshots. | Not substitutable by component tests. | PENDING |

## 6. Dedicated routes and navigation behaviour

Seventeen dedicated routes exist and appear in the final web build table:

- Platform: `/dashboard/transaction-simulator`, `/dashboard/ml-health`, `/dashboard/transaction-channel-count`, `/dashboard/live-risk-distribution`.
- Tenant: `/tenant/transaction-simulator`, `/tenant/ml-health`, `/tenant/transaction-channel-count`, `/tenant/live-risk-distribution`.
- Analyst: `/analyst/ml-health`, `/analyst/transaction-channel-count`, `/analyst/live-risk-distribution`.
- Merchant: `/merchant/ml-health`, `/merchant/transaction-channel-count`, `/merchant/live-risk-distribution`.
- Viewer: `/viewer/ml-health`, `/viewer/transaction-channel-count`, `/viewer/live-risk-distribution`.

Automated evidence covers route file existence, role-correct wrapper props, active navigation state, wrapper reuse and the absence of simulator routes outside administrator prefixes. FS-UAT-024 regressions render the real shell for all five roles and every authorised item: each URL/hash combination selects exactly one item with `aria-current="page"` and the unchanged active classes; fresh mounts simulate refresh/direct URLs; `hashchange` and `popstate` simulate browser history; and the ADMIN Escalations click uses `pushState`, smooth scroll and focus without selecting Transactions. Local unauthenticated probes returned HTTP 200 with the Next app shell and `NEXT_REDIRECT;replace;/;307` for all 17 routes, with no 500 responses. Authenticated refresh, direct-URL, back/forward and desktop/tablet/mobile **browser** checks remain owner UAT and were not performed here.

## 7. Transaction Simulator

The existing simulator was not replaced:

- SUPER_ADMIN requires an explicitly selected organisation; ADMIN is forced to its own organisation; lower roles are denied.
- Start, pause, resume and stop use the persisted lifecycle and reject invalid transitions with HTTP 409.
- Rate validation remains 0.1–10 TPS; scenario mix and the new independent channel mix must each total 100.
- The UI offers Balanced, Mobile Money Operator, Commercial Bank, Card Processor and Custom profiles plus four editable percentages. Defaults are illustrative synthetic-testing values (45/25/20/10), not market statistics. A single-channel 100/0 configuration is supported.
- Channel selection uses an independent deterministic hash of `run.id`, `sequence` and `':channel'`; it does not reuse the risk scenario roll or alter labels, ground truth, ML predictions or decisions.
- `SimulationRun.channelMix` is a nullable JSONB value added by the additive migration `20261126140000_simulation_channel_mix`; historical runs keep `NULL` and the UI reports `Not recorded`. The configured value is also recorded in `SIMULATION_STARTED` audit metadata.
- Generated rows retain deterministic synthetic identities, relationships, scenario labels and separately stored ground truth; scenario/ground truth never enter the scoring payload. Channel-specific device/network attributes are canonical.
- Queue publication remains decoupled through the leased publication worker and 100-pending backpressure.
- Durable counters report generated, accepted, published, scored, pending and failed records in a repeatable-read snapshot. Live per-channel counters are derived only from accepted simulation ingestion via `payload.path['paymentChannel']`; configured percentages are presented separately and are never reported as observed values.
- Audit logging, active-initiator validation and production disabling remain enforced.
- Environment gates are unchanged: `NODE_ENV !== 'production'`, `SIMULATOR_ENABLED === 'true'` and no `SIMULATOR_WORKER_ENABLED === 'false'`. The local development environment now has the simulator flags enabled; no production gate was relaxed.
- Targeted `simulation.spec.ts`: **19 PASS**; combined targeted API regression suite: **31/31 PASS**, including channel distribution validation, persistence/audit metadata, disabled reasons, RBAC denial, production denial, cross-tenant denial, lifecycle transitions, initiator identity, backpressure, durable counters and the report SQL fix.
- One bounded API-level controlled run (`cmwxio997008luq78q5vxd1jv`) passed: invalid total rejected 400, Bank Transfer 100/0 generated/accepted/published/scored two records, and the lifecycle ended STOPPED with no active run left. Authenticated browser-driven simulation and visual live updates remain owner UAT.

## 8. Channel investigation and panel

- Investigation result: canonicalisation logic already existed at ingestion, but the synthetic generator omitted `paymentChannel`; therefore generated rows had no authoritative channel and correctly fell into the residual bucket. Aggregation was not randomly attributing channels.
- No historical rows were backfilled, deleted or relabelled. Only newly generated synthetic traffic uses the configured deterministic mix of `Mobile Money`, `Card`, `Bank Transfer` and `USSD`; legacy rows retain no inferred channel.
- Simulator UI counters show generated/accepted/published/scored/pending/failed per channel from ingestion, next to the configured percentage. A run without recorded configuration shows `Not recorded` rather than assuming the current UI default.
- The analytics display view contains exactly five rows: Mobile Money, Card, Bank Transfer, USSD, Other / unknown.
- Every backend channel not in the four canonical labels, including legacy aliases already normalised server-side and explicit unknown/unclassified values, is folded into `Other / unknown`.
- Each row shows risk counts, flagged/unflagged, confirmed fraud where verified labels exist, percentage of total, flagged percentage, contribution and value by currency.
- Values are never converted or summed across currencies; the total row uses currency-separated summaries.
- Chart and table both come from the same backend aggregation and reconcile to the dashboard total.
- Export remains administrator-only and uses the existing bounded CSV contract.

## 9. Risk graph and analytics corrections

- Four lines plot actual counts by risk level: LOW `#34d399`, MEDIUM `#fbbf24`, HIGH `#f97316`, CRITICAL `#f87171`.
- x is the actual bucket timestamp; y is the count of transactions. Chronological gaps remain proportionally spaced.
- Count labels are integers; axis titles, date labels and legends occupy separate rows to prevent overlap and clipping.
- Series toggles, native SVG hover titles with exact counts, raw peak in aria text, totals and `No transactions fall in the selected range.` empty state are present.
- Supported ranges: 24h, 7d, 30d, 90d and custom from/to values in browser-local time converted to UTC for the API.
- Shared filters: channel, merchant, currency, risk level, provenance, interval and date range. Channel and risk sections recompute from the same filtered response, so combined filters cannot create divergent totals.
- Manual refresh, 30-second auto refresh, reset filters, stale warning, loading status, error alert and disconnected state are implemented.
- Authorised CSV export uses the existing report permission and never includes raw payload or explanation fields.

## 10. ML Health corrections

- Detailed roles see measured processing/inference/explanation P50/P95/P99 with distinct colours and a phase legend; missing measurements remain `—`/`Not recorded` rather than zero.
- Latency bars use integer-scaled axes and exact `x.xx ms` hover titles; no null percentile is rendered as a fabricated bar.
- Throughput series (accepted, published, scored, failed) use distinct colours, dash patterns and markers, with legend toggles, exact hover counts, integer axes and explicit TPS derived from the requested window duration.
- Presets: Last hour, Last 24 hours, Last 7 days, Last 30 days, Last 90 days and custom. Reset restores interval, range, series visibility and auto-refresh.
- Manual refresh, 30-second auto refresh, stale badge, loading state, disconnected/no-telemetry state and unavailable service state are explicit.
- Datetime-local inputs use browser timezone; chart labels state that buckets are UTC, keeping the two representations consistent.
- MERCHANT_OWNER and VIEWER receive the backend `serviceView` projection: fraud detection/monitoring status, last update/observed time and bounded alerts only. MERCHANT_OWNER may see allowed alert detail; VIEWER does not. Neither receives latency, throughput, governance, model versions, weights, drift, missing-feature counts or XAI evidence.
- Missing PSI/drift and missing-feature values remain explicit `null` in the API and `Not recorded`/`—` in the UI.

## 11. Live monitoring preservation

The existing Live Transactions/Streaming Operations implementation remains authoritative:

- Five-second abortable polling pauses while the browser tab is hidden.
- Risk, review, merchant, provenance and date filters remain available with server pagination.
- Provenance and synthetic scenario/ground-truth labels are displayed separately from model predictions.
- Durable ledger metrics, TPS counters, processing states, model states and XAI availability remain unchanged.
- New simulator status fields do not alter scoring, decision or review semantics.
- Live-update-after-ingestion verification requires an authenticated owner session and approved simulated traffic; it is not claimed here.

## 12. Actual counts, telemetry and non-fabrication

- Analytics and telemetry are read from authoritative backend aggregation and ingestion-ledger projections only.
- Configured simulator channel percentages are explicit targets; observed channel counters come only from accepted ingestion and are never substituted with the configured mix.
- `flagged + unflagged = total`; channel rows reconcile to the same total; risk series totals reconcile with risk classification counts.
- Confirmed fraud/false positives are `null` when no synthetic ground truth exists; they are never inferred from risk level, scenario or model score.
- Currency values are grouped by currency code and displayed as formatted per-currency strings.
- Model telemetry reports `null` for unmeasured latency/metrics and explicit status for unavailable services.
- The final bounded benchmark remains 4.91 acceptance TPS / 4.50 completed TPS with `sustainedTargetValidated=false`; it is not a 10 TPS certification.

## 13. Verification, build, Prisma and audit results

| Check | Command/context | Final result |
|---|---|---|
| Targeted web regression | Three modified web test files (`dashboard-interactions.test.mjs`, `transaction-analytics.test.mjs`, `model-health.test.mjs`) | **44/44 PASS**; with `live-streaming.test.mjs` the four-file targeted run is **57/57 PASS**. |
| Full web suite | All files in `web-test-files.txt` | **162 tests PASS**. |
| Active-navigation regression | `dashboard-interactions.test.mjs` | **15/15 PASS**, including three new FS-UAT-024 tests covering all five roles, every authorised item, direct URLs, fresh mounts/refresh, anchor clicks, `hashchange` and `popstate`. |
| Clean frontend build | `Remove-Item -Recurse -Force .next`; `pnpm build` from `apps/web` with no process on 3001 | **PASS**; Next.js 16.4.5 webpack build, 76 static pages generated, all 17 dedicated routes in the route table. New `BUILD_ID=XUQsNEG5doZ0Gs4kfw1PU`. |
| Single-frontend static asset verification | One detached `node node_modules/next/dist/bin/next start -p 3001` from `apps/web` with `API_INTERNAL_URL=http://localhost:3300` | Root `/` HTTP 200; API health/readiness and scorer health HTTP 200; 7 JS/CSS assets referenced by `/` all HTTP 200; 5 assets referenced by each of `/tenant`, `/dashboard`, `/analyst`, `/merchant` and `/viewer` all HTTP 200; the previously reported `5133-860346dbed95d78b.js` is present (14,551 bytes) and HTTP 200. |
| Frontend cleanup | Stop the single verification PID; recheck listeners/processes | Port 3001 listeners=0; Next/launcher processes=0; API and scorer still HTTP 200. No restart observed after the stop. |
| API TypeScript | `pnpm --dir apps/api exec tsc --noEmit -p tsconfig.json` | PASS, no diagnostics. |
| API suite | `pnpm --dir apps/api test -- --runInBand --forceExit` | **53 suites / 526 tests PASS**. |
| API targeted regression | Simulation, reports and onboarding-worker suites | **31/31 PASS**. |
| API build | `pnpm --dir apps/api build` | PASS. |
| Web TypeScript | `pnpm --dir apps/web exec tsc --noEmit` | PASS, no diagnostics. |
| Web build | `pnpm --dir apps/web build` | PASS; all 17 dedicated routes present. |
| ML suite | `python -B -m unittest discover -s . -p "test_*.py" -v` from `apps/ml-service` | **11 tests PASS / 5 subtests PASS**. Python writes progress to stderr, which PowerShell surfaced as a `NativeCommandError`; the unittest result was OK. |
| Simulator suite | `src/transactions/simulation.spec.ts` | **19 PASS**; channel validation, persistence, audit metadata, counters and security included. |
| Prisma validate | `pnpm --dir apps/api exec prisma validate` | PASS. |
| Prisma migrate status | `pnpm --dir apps/api exec prisma migrate deploy` then `prisma migrate status` | **20 migrations**; `20261126140000_simulation_channel_mix` applied; database `fraudsentinel` at `localhost:5456` up to date. |
| Dependency audit | `pnpm audit --prod --audit-level=moderate` | No known production vulnerabilities. Full `pnpm audit --json`: **0 HIGH / 4 MODERATE**, advisories `1244013`, `1244623`; 0 low/critical. |
| API lint | `pnpm --dir apps/api exec oxlint src/ test/` | PASS with warnings. `pnpm --dir apps/api lint` type-aware runner crashes with `spawnSync ... tsgolint.exe UNKNOWN`; not a clean gate. |
| Web lint | `pnpm --dir apps/web lint` | Fails: **45 errors / 41 warnings**, including test-harness `module` assignments and existing effect-state patterns; not a clean gate. |
| Docker/runtime restoration | Docker Desktop after PC restart; `scripts/start-streaming-development.ps1 -RestartApi -EnableSimulator` | Docker healthy; Postgres/Redis healthy; API/web restarted from fresh builds; scorer healthy on `127.0.0.1:8001/health`. |
| Local health | Fresh API/web builds restarted on 3300/3001 | `/api/v1/health` 200 with `status=ok`, `database=connected`, `redis=connected`; `/api/v1/health/ready` 200; web `/` 200. |
| Report SQL probe | Direct `ReportsService.summary` against the live development database | 408 transactions, 8 risk/decision groups, 4 channels, NGN 403 / USD 5; no `42703`; currencies not summed. |
| Controlled simulation | Authenticated API run `cmwxio997008luq78q5vxd1jv` | Invalid total 400; valid Bank Transfer 100/0 at 0.1 TPS produced 2 accepted/published/scored records; RUNNING→PAUSED→STOPPED; no active runs. |
| Onboarding worker runtime log | Fresh API startup | Redacted, throttled warning: `Onboarding delivery processing unavailable: Transaction API error: Unable to start a transaction in the given time.` No endpoint or secret detail exposed. |
| Protected BFF probes | Unauthenticated | `/api/transactions/analytics`, `/api/models/telemetry`, `/api/reports/summary`, `/api/reports/export`, `/api/rules` all 401. |
| Protected API probes | Unauthenticated | `/api/v1/transactions/analytics`, `/api/v1/models/telemetry`, `/api/v1/reports/summary`, `/api/v1/reports/export`, `/api/v1/rules`, `/api/v1/simulations` all 401. |
| Direct route probes | All 17 dedicated routes, unauthenticated | HTTP 200 app shell with `NEXT_REDIRECT;replace;/;307`; no 500s. |

The additive local migration `20261125130000_merchant_owner_simplified_ml_health` grants only `models.read` to MERCHANT_OWNER so the service-status view can load. The additive migration `20261126140000_simulation_channel_mix` only adds nullable `SimulationRun.channelMix`; historical runs keep `NULL`. Both were applied only to the local development database. No destructive migration, seed rewrite, push, commit of this work or production deployment was performed.

### Current evidence register (2026-11-26)

| ID | Scope | Result |
|---|---|---|
| FS-UAT-019 | Report-summary SQL repair | Persisted `t."riskLevel"::text` now drives `GROUP BY`/`ORDER BY`; live direct-service probe succeeded with per-currency totals preserved. |
| FS-ENH-001 | Simulator channel-distribution enhancement | Independent configurable mix, presets/custom/single-channel editing, deterministic selection, persisted configuration and accepted-ingestion-derived per-channel counters. |
| FS-UAT-020 | Channel-mix validation/persistence | Invalid totals, negative, non-integer, non-finite, out-of-range and missing configurations rejected at UI and API; 100/0 works; historical `NULL` displays `Not recorded`; 19 simulator tests PASS. |
| FS-UAT-021 | Controlled API simulation | Run `cmwxio997008luq78q5vxd1jv`: invalid total 400, valid Bank Transfer 100/0, 2 generated/accepted/published/scored, RUNNING→PAUSED→STOPPED, no active runs. |
| FS-UAT-022 | Onboarding worker warning | `safeDetail(error)` redacts endpoints/bearer tokens and truncates; 30-second throttle; runtime warning contained only the bounded transaction-timeout reason. |
| FS-UAT-023 | Docker/migration/runtime restoration | Docker healthy after PC restart; 20 migrations applied; API/web/scorer restarted; health/readiness and scorer health 200; local simulator flags confirmed enabled. |
| FS-UAT-024 | Sidebar active navigation correction | Existing manual fix retained: no scroll-based active listener; URL pathname/hash authoritative with `hashchange`/`popstate`. Regression tests cover all five roles, every authorised item, direct URLs, refresh, anchor clicks and history; ADMIN `/tenant#escalations` selects Escalations, not Transactions. Browser visual confirmation NOT PERFORMED. |
| FS-UAT-025 | Frontend chunk 404 and port conflict | Stale build/server race and detached 3001 occupant removed; clean rebuild and one correctly configured Next server served all referenced JS/CSS assets with HTTP 200. Server stopped; port 3001 free. Browser render check NOT PERFORMED. |

These are development evidence IDs, not owner UAT PASS records. FS-UAT-024/025 close the development-level defects; authenticated five-role browser confirmation remains an owner gate.

## 14. Owner UAT register

Owner personal UAT is **PENDING**. Development verification does not substitute for owner sign-off.

| Role | Account supplied? | Required personal checks | Development evidence | Owner result |
|---|---|---|---|---|
| SUPER_ADMIN | Not supplied | Platform dashboard, sidebar, four dedicated routes, graph, channel, channel distribution, simulator, ML Health, direct URL/refresh | Tests/builds/route probes PASS; FS-UAT-024 active-nav regressions PASS; API-level run FS-UAT-021 PASS | PENDING |
| ADMIN | Not supplied | Tenant dashboard, own-tenant scope, four dedicated routes, export, simulator/channel distribution, active nav | Tests/builds/route probes PASS; FS-UAT-024 confirms `/tenant#escalations` selects Escalations; API-level run FS-UAT-021 PASS | PENDING |
| ANALYST | Not supplied | Three read-only items, no simulator, rules read/test, authorised XAI preserved | Tests/builds/route probes PASS | PENDING |
| MERCHANT_OWNER | Not supplied | Owned merchants only, service-status ML Health, no technical telemetry, no simulator | Tests/builds/permissions PASS | PENDING |
| VIEWER | Not supplied | Read-only records, simplified service status, no simulator, no mutations | Tests/builds/permissions PASS | PENDING |

Additional pending owner/operational checks: authenticated five-role browser rendering and navigation after the FS-UAT-024/025 repairs, desktop/tablet/mobile visual pass, screenshots, live visual update after ingestion, browser-driven controlled simulation with approved accounts and MFA, channel-distribution interaction in the browser, browser console review, keyboard navigation, sustained 10 TPS certification, real-world model validation and production smoke/rollback rehearsal. The component/history harness, static HTTP probes and API-level controlled run are not substitutes for these checks. No browser automation library is installed, so browser verification is explicitly **NOT PERFORMED**, not PASS.

## 15. Seven-phase tracker and requirement reconciliation

- Phases 1–7: **7/7 IMPLEMENTED**.
- Phases 1–6: **6/7 VERIFIED at development scope**; phase 7 integration/deployment remains **IMPLEMENTED / TESTING**.
- Requirements R01–R16 and R18: **17/17 implementation-scoped VERIFIED**.
- Including the release gate: **17/18**; **R17 BLOCKED — NO-GO**.
- No phase is marked COMPLETED before consolidated owner acceptance.
- The 2026-11-26 repairs and enhancement (FS-UAT-019 through FS-UAT-025 and FS-ENH-001) strengthen phase 5 simulation/reliability, phase 6 interfaces, active-navigation correctness and phase 7 runtime/asset evidence. They do not promote any phase to COMPLETED or change the 17/18 implementation count.
- Phase 6 now has automated URL/hash/history active-nav coverage for all five roles; phase 7 has a clean build, one correctly configured frontend, HTTP 200 for all referenced assets and a free port 3001. Authenticated browser acceptance remains the open gate.
- Historical numbered roadmap rows in `FRAUDSENTINEL-EXECUTION.md` remain context and are not used to inflate these counts.

## 16. Blockers and caveats

1. No stable five-role credentials/TOTP or approved synthetic fixture accounts were supplied; authenticated browser walkthrough and screenshots are pending.
2. Neither Playwright, playwright-core nor Puppeteer is installed. Component/history tests and HTTP probes are not a visual browser PASS; FS-UAT-024/025 browser rendering and navigation are explicitly **NOT PERFORMED**.
3. Local `SIMULATOR_ENABLED` and `SIMULATOR_WORKER_ENABLED` are now `true` for development, and the API-level controlled run passed (FS-UAT-021); owner-driven browser simulation remains pending.
4. Live visual update after ingestion still requires authorised accounts, MFA and an owner-observed browser session. The API lifecycle and counters are verified, not the visual UI result.
5. `scripts/verify-stream-replay.mjs` remains a scaffold, not executed evidence.
6. Web lint is not clean (45 errors / 41 warnings); API type-aware lint crashes in the local Windows toolchain.
7. Dependency audit has 4 MODERATE advisories requiring release acceptance or remediation.
8. Real-world model validation, cold-start recall 0.36036 and sustained 10 TPS are not certified.
9. Production secrets, HTTPS domain/certificates, Kafka TLS/SASL, external providers, registry/CI runner, monitoring/backup storage, deployment smoke and rollback rehearsal remain external.

## 17. Deployment recommendation

**NO-GO for production. Do not deploy.** The implementation is ready for owner review, not release. No public endpoint, paid infrastructure, destructive migration or production secret change was performed. Proceed only after explicit owner approval and completion of the personal UAT steps below, followed by the separate operational gates in `docs/V2-DEPLOYMENT-READINESS.md`.

## 18. Exact owner UAT steps

Use existing accounts and mandatory MFA. Do not bypass MFA, invent credentials or create production fixtures. Record browser/version, viewport, date, PASS/FAIL and defect IDs for every role.

Port 3001 is free at handoff. To start the already-built frontend manually from PowerShell, use exactly:

```powershell
cd "C:\Users\user\Documents\TheBigFish Lab\Needed\Projects\apps2\fraudsentinel\apps\web"
$env:API_INTERNAL_URL='http://localhost:3300'
node node_modules/next/dist/bin/next start -p 3001
```

Do not run `scripts/start-streaming-development.ps1` during a production build, and do not start a second frontend on 3001. The API on 3300 and scorer on 8001 were left running and healthy.

1. Confirm Docker/Postgres/Redis are healthy and run `pnpm exec prisma migrate deploy` from `apps/api` (20 migrations, including `20261126140000_simulation_channel_mix`). Build both apps, then start the stack with `powershell -ExecutionPolicy Bypass -File scripts/start-streaming-development.ps1 -RestartApi -EnableSimulator` only if you intentionally need the launcher; alternatively start the already-built frontend with the exact command above. If the `uv`-managed scorer is blocked by Windows Application Control, start the scorer with `python -B enterprise_server.py` from `apps/ml-service`, then rerun the project script if used. Confirm `/api/v1/health`, `/api/v1/health/ready`, `http://127.0.0.1:8001/health` and `/` return 200.
2. Sign in as **SUPER_ADMIN**. Confirm the existing dashboard appears immediately with the three mandated components already mounted. Inspect the sidebar: names, order, icons, `Audit Logs` fourth, width, colours, active/hover states and mobile drawer are unchanged; four new items are appended without duplicates or a new group.
3. Open each SUPER_ADMIN item: Transaction Simulator, ML Health, Transaction Channel Count, Live Risk Distribution. Confirm correct title, active sidebar state, layout inside the shell, refresh, direct URL, browser back/forward and no console errors.
4. On Live Risk Distribution, verify LOW/MEDIUM/HIGH/CRITICAL lines are green `#34d399`, yellow `#fbbf24`, orange `#f97316`, red `#f87171`; x labels are chronological, y labels are integer counts, legends/toggles work, hover shows exact counts, totals reconcile and labels do not overlap or clip.
5. Apply each range preset and a custom range; combine channel + merchant + currency + provenance + risk filters. Confirm both chart and channel table use the same filtered response. Test reset, manual refresh, auto refresh, stale badge and an empty-filter result.
6. On Transaction Channel Count, confirm exactly Mobile Money, Card, Bank Transfer, USSD, Other / unknown; verify risk/flagged/unflagged counts, confirmed fraud only where ground truth exists, percentages/contribution, per-currency values and the `All channels` reconciliation row. As an administrator, confirm authorised CSV export; as a lower role, confirm it is absent.
7. On ML Health, verify P50/P95/P99 under Processing, Inference and Explanation; hover values include `ms`; throughput series are visually distinct and toggles/hover/axis units work. Test Last hour/24h/7d/30d/90d/custom, reset, refresh/auto-refresh, timezone note and unavailable/disconnected/stale states.
8. On Transaction Simulator, with `SIMULATOR_ENABLED=true` in an authorised non-production environment, select an organisation, start at a low rate, pause, resume and stop. Confirm rate/scenario validation; select each channel preset, edit a custom split, reject a total other than 100%, and run one 100/0 single-channel case. Confirm configured percentages are shown separately from generated/accepted/published/scored/pending/failed counters derived from ingestion, synthetic provenance, no real-world label claim and audit entries. For a historical run with no stored mix, confirm `Not recorded`. When disabled without the flag, confirm the explicit reason and read-only behaviour.
9. Sign in as **ADMIN**. Repeat steps 2–8; organisation selection must be absent or forced to the authenticated tenant. Specifically open `/tenant#escalations` and confirm Escalations—not Transactions—is highlighted, then repeat with `/tenant#transaction-records`, a page refresh and browser back/forward. Confirm CSV export and simulator are available, and cross-tenant identifiers cannot be selected.
10. Sign in as **ANALYST**. Confirm only ML Health, Transaction Channel Count and Live Risk Distribution appear; no simulator item or direct simulator route. Verify read-only analytics/ML detail and existing investigation/rules-read/test/XAI behaviour remain intact.
11. Sign in as **MERCHANT_OWNER**. Confirm only the three scoped items; only owned merchants appear in filters/records; ML Health shows service status and allowed alert detail only, with no latency, throughput, governance, weight, drift, missing-feature or XAI internals; no simulator.
12. Sign in as **VIEWER**. Confirm the same three read-only items, no simulator, no mutation controls, no export and no technical telemetry. Confirm the existing viewer loading text remains correct.
13. Repeat navigation and component checks at desktop (≥1280px), tablet (768–1024px) and mobile (360–430px). Test Tab/Enter/Space, empty filters, horizontal table overflow, scroll/focus destinations and logout.
14. Directly enter every role's three or four URLs and refresh them; then attempt restricted simulator URLs with lower roles. Confirm correct redirect/denial, no data leak and no 500 response.
15. With approved accounts and MFA, repeat one controlled simulation in the browser and verify visually that a newly ingested row appears in Live Transactions/Risk Distribution/Channel Count after processing, that the configured and observed channel views remain distinct, and that provenance is preserved with no real-world fraud claim. The prior API-level run `cmwxio997008luq78q5vxd1jv` is supporting evidence only.
16. Record the signed matrix. Only after all five roles PASS and the remaining operational gates are met can a GO recommendation be reconsidered. Until then the supported decision remains **NO-GO** and production deployment remains unauthorized.

Traceability: `PROJECT_PROGRESS.md`, `FRAUDSENTINEL-EXECUTION.md`, `docs/V2-FEATURE-MATRIX.md`, `docs/V2-VERIFICATION.md`, `docs/V2-DEPLOYMENT-READINESS.md`, `MODEL_CARD.md` and `infrastructure/STREAMING-RUNBOOK.md`. Current evidence IDs: FS-UAT-019, FS-ENH-001, FS-UAT-020, FS-UAT-021, FS-UAT-022, FS-UAT-023, FS-UAT-024 and FS-UAT-025.
