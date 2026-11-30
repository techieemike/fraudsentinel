# FraudSentinel V2 deployment readiness

## Decision: NO-GO

The V2 implementation passes its development verification gates: **526 API
tests across 53 suites, 162 web tests, 44 targeted web regressions (57/57 with
`live-streaming.test.mjs`), 19 simulator tests within a 31/31 targeted API
regression run, 11 ML tests plus 5 pytest subtests**, both TypeScript checks,
both production builds,
`prisma validate`, local `migrate status` (**20 migrations**, up to date),
fresh health/fail-closed probes, a direct report-summary SQL probe, one API-level
controlled single-channel simulation, URL/hash/history active-navigation
regressions for all five roles, a clean frontend rebuild with all referenced
JS/CSS assets returning HTTP 200, and local syntax/config validation of the
prepared deployment assets. `pnpm audit --prod --audit-level=moderate` reports
no known production vulnerabilities; the full audit is **0 HIGH / 4 MODERATE**
(advisories `1244013`, `1244623`); lint is not release-clean. Port 3001 is free
for the owner's manual startup.

This is a code and test PASS, **not** production clearance. Owner personal UAT
is **PENDING**, authenticated browser live-update and browser-driven simulation
checks are unverified, and operational gates remain open. R17 remains BLOCKED.
Do not deploy to live production, provision paid infrastructure, expose a public
endpoint, or run destructive migrations without separate, explicit user
approval. No production deployment was performed.

## Ready evidence

| Area | Evidence |
|---|---|
| Code and builds | API and web TypeScript PASS; API and Next.js production builds PASS; all 17 dedicated feature routes present in the web build table. |
| Automated regression | 526 API tests / 53 suites; 162 web tests; targeted web 44/44 (57/57 with live-streaming); simulator 19 tests within a 31/31 targeted API regression run; ML 11 tests plus 5 subtests; ingestion decoupling 13/13; targeted RBAC, service, route, worker and component suites PASS. |
| Scope enforcement | Backend guards/service predicates and BFF allowlists deny cross-tenant, cross-merchant and lower-role writes; unauthenticated API and BFF routes return 401. |
| Schema | `prisma validate` PASS and local `migrate status` reports **20 migrations** up to date. Additive rules, merchant-owner permission and nullable `SimulationRun.channelMix` migrations applied only to local development and guarded isolated test databases; idempotent permission seeds verified. |
| Contracts | Analytics, telemetry, rules, reports, simulator, sidebar/route, channel-mix and readiness definitions, filters, roles and response shapes are test-covered. |
| Preserved behaviour | Existing auth/MFA, audit, investigations, realtime feed, XAI restrictions, five role dashboards, dark theme and append-only sidebar retained; `Audit Logs` remains fourth. FS-UAT-024 keeps URL/hash authoritative for active navigation with unchanged visuals, smooth scroll/focus and mobile drawer. |
| Correction evidence | Four new navigation items appended without redesign; 17 dedicated routes reuse existing components; risk graph uses mandated colours, actual-time spacing and integer counts; channel generator emits core channels with no historical backfill; ML Health is role-specific; simulator retains lifecycle/RBAC/queue/provenance/audit gates and now reports `published` plus `disabledReason`. Report SQL alias defect fixed; onboarding warning redacted/throttled. |
| Security audit | `pnpm audit --prod --audit-level=moderate`: no known production vulnerabilities. Full `pnpm audit --json`: 0 HIGH / 4 MODERATE under advisories `1244013` and `1244623`. Targeted overrides resolved the former HIGH advisories without `audit --fix` or a Prisma major upgrade. |
| Lint caveat | Web lint reports 45 errors / 41 warnings; API `oxlint src/ test/` passes with warnings; type-aware `pnpm --dir apps/api lint` crashes locally with `spawnSync ... tsgolint.exe UNKNOWN`. Not a clean release gate. |
| Infrastructure assets | Compose, Caddy proxy, Kubernetes, CI and deploy/smoke/rollback scripts prepared and locally validated by config/dry-run checks only. |
| Health endpoints | Fresh builds returned `/api/v1/health` 200 with `status=ok`, `database=connected`, `redis=connected`, `/api/v1/health/ready` 200, web `/` 200, scorer `/health` 200, and all 17 dedicated routes returned the app shell with an unauthenticated redirect marker and no 500. After the FS-UAT-025 clean rebuild, all referenced JS/CSS assets returned HTTP 200; the single verification server was stopped and port 3001 listeners/Next processes are zero. |

### Current evidence register (2026-11-26)

| ID | Evidence | Release relevance |
|---|---|---|
| FS-UAT-019 | Report-summary SQL repair and live probe; per-currency totals preserved. | Removes the `42703` runtime defect; production smoke must repeat it. |
| FS-ENH-001 | Independent configurable simulator channel distribution, deterministic selection, persisted mix and live per-channel counters. | Development-complete; owner browser interaction remains open. |
| FS-UAT-020 | UI/API validation rejects missing, non-finite, negative, out-of-range and non-100 totals; 100/0 works; historical `NULL` shows `Not recorded`. | Reduces misconfiguration risk; owner UAT still required. |
| FS-UAT-021 | Controlled API run `cmwxio997008luq78q5vxd1jv` passed lifecycle and counters. | API-level only; browser-driven simulation is an open gate. |
| FS-UAT-022 | Onboarding worker warning redacted and throttled; timeout cause visible without secrets. | Operational caveat remains; no secret exposure in logs. |
| FS-UAT-023 | Docker, Postgres, Redis, API, web and scorer restored; 20 migrations applied. | Local runtime restored; no production deployment. |
| FS-UAT-024 | URL/hash-authoritative active navigation for all five roles; regressions cover direct URLs, refresh, anchor clicks and history, including ADMIN Escalations versus Transactions. | Development-level defect closed. Authenticated browser navigation remains an open owner gate and was NOT PERFORMED here. |
| FS-UAT-025 | Stale build/server race and 3001 occupant removed; clean rebuild, one correctly configured Next server, all referenced assets HTTP 200, server stopped and port free. | Static asset defect closed at HTTP level. Authenticated dashboard browser rendering remains an open owner gate and was NOT PERFORMED here. |

## Open release gates

1. **Authenticated five-role browser acceptance.** Each role must be exercised
   at desktop, tablet and mobile widths, including sidebar preservation, the
   three components on the main dashboard, all dedicated routes, active nav,
   refresh/direct URL, back/forward, colours/legends/toggles/hover, combined
   filters, ML state handling, role-specific telemetry, export visibility,
   empty/error/stale states, console, keyboard navigation and logout.
   Screenshots and a signed matrix are required. The post-FS-UAT-024/025
   authenticated browser run is NOT PERFORMED; automated component/history
   rendering and static HTTP probes are not a visual browser PASS. Exact steps
   and the manual-start PowerShell command are in
   `docs/V2-FINAL-DELIVERY-REPORT.md`.
2. **Browser live monitoring and controlled simulation.** Visual
   live-update-after-ingestion and a browser-driven controlled simulation
   require authorised accounts, MFA and confirmed simulator flags. Local
   development flags are enabled and one API-level controlled run passed
   (FS-UAT-021), but the 19 simulator unit tests and that API run are not an
   authenticated browser E2E PASS. The owner must also exercise channel presets,
   invalid totals, a 100/0 case and configured-versus-observed counters.
3. **Model evidence.** Evaluation is synthetic-only. Cold-start recall is
   0.36036; no representative real-world chronological validation exists. Do
   not promote thresholds or claim production detection quality from these
   results. Real-world precision/recall/PR-AUC/drift/channel performance must
   be signed off separately.
4. **Load and streaming.** Sustained 10 TPS is unvalidated. The final bounded,
   isolated synthetic observation was 4.91 acceptance TPS / 4.50 completed TPS
   with p95 525.51 ms; `sustainedTargetValidated=false`. The development broker
   is single-node/RF1. A longer certification must record submitted, accepted
   and completed counts, latency percentiles, errors/retries, lag/backlog,
   duplicates/loss and CPU/memory/DB utilisation. `scripts/verify-stream-replay.mjs`
   remains a scaffold, not executed evidence.
5. **Lint and advisory acceptance.** Web lint errors/warnings and the API
   type-aware lint crash must be fixed or explicitly accepted; the four
   MODERATE advisory findings require release acceptance or remediation.
6. **Infrastructure credentials and topology.** Production HTTPS domain and
   certificates, Kafka TLS/SASL credentials and ACLs, application secrets,
   external email/SMS providers, registry/CI runner, monitoring retention and
   backup storage are external dependencies. Multi-replica telemetry aggregation
   is not certified.
7. **Deployment and recovery rehearsal.** No live deployment, public endpoint
   probe, production permission audit, bounded production smoke with synthetic
   transactions or rollback rehearsal has been performed.

## Safe approval-gated release sequence

Only after explicit approval and owner PASS:

1. Take and verify a fresh database backup; record table signatures and counts.
2. Review the additive `20261126130000_fraud_rules`,
   `20261125130000_merchant_owner_simplified_ml_health` and
   `20261126140000_simulation_channel_mix` migrations with a lock timeout;
   regenerate Prisma Client in a controlled maintenance window. The last
   migration only adds nullable `SimulationRun.channelMix`; historical rows
   remain `NULL`.
3. Deploy API, web and ML artifacts with production secrets, HTTPS, proxy and
   broker TLS/SASL; keep the simulator disabled or at the documented 1 TPS
   default until separately measured.
4. Confirm `/api/v1/health`, `/api/v1/health/ready`, BFF 401 behaviour, MFA
   login for each role, rule permissions, report export cap/headers, analytics
   reconciliation, telemetry role projection, sidebar/route access and audit
   scope.
5. Perform the five-role desktop/tablet/mobile browser checklist and the
   controlled simulation check, then a bounded production smoke with synthetic
   transactions only.
6. Record rollback steps and verify that no tenant case content or XAI evidence
   appears in platform aggregates.

## Approval boundary

The following require separate user approval: live deployment, paid
infrastructure, destructive or irreversible data operations, dependency or
lockfile changes beyond the targeted compatibility overrides already applied,
significant visual redesign, and unavailable external credentials. Preserve all
existing user data and configuration unless a change is explicitly approved
and backed up. Owner personal UAT has not been performed on the owner's behalf.
Current development evidence IDs: FS-UAT-019, FS-ENH-001, FS-UAT-020,
FS-UAT-021, FS-UAT-022, FS-UAT-023, FS-UAT-024 and FS-UAT-025.
