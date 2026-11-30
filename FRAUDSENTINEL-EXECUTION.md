# FraudSentinel execution tracker

| Phase | Status | Evidence or next dependency |
|---|---|---|
| 0. Repository baseline | IMPLEMENTED | The working tree contains the current Next.js and NestJS applications. The historical Kafka generator, stream processor, and Python scoring service are available in Git history for selective reuse. |
| 1. Workflow stabilization | TESTING | Settings isolation and review transitions passed focused tests. Analyst queue pagination is implemented. A read-only development query found zero duplicate pending pairs. The uniqueness migration awaits approval. A fresh analyst review needs suitable synthetic fixtures. |
| 2. Kafka streaming | IN PROGRESS | Versioned transaction ingestion, KafkaJS producer, and consumer group are in source. The worker commits after durable writes or a dead-letter acknowledgement. Live broker, retry behavior, and offset recovery still require integration verification. |
| 3. Simulation | IN PROGRESS | The authenticated CLI samples synthetic labels, emits account/device/network relationships, and supports shared-device coordination and amount anomalies. Optional JSONL ground truth stays outside Kafka and inference. Geographic, velocity, and browser controls remain open. |
| 4–5. Tabular ML and GNN | TESTING | Logistic regression and a trained mean-aggregation GNN have persisted artifacts and held-out synthetic results. Representative temporal graph data, baseline expansion, and architecture comparison are outstanding. |
| 6–8. Fusion, thresholds, and explanations | TESTING | The Python scorer calibrates both models and fits the blend on validation data. The measured blend selected 100% graph weight when context exists; the tabular model supplies fallback. The worker persists both probabilities and the explanation. Tenant administrators can configure audited thresholds used by the worker. Live pipeline verification remains open. |
| 9–11. Automation, alerts, and dashboards | TESTING | Worker, alerts and investigations are retained. V2 adds Live Monitoring analytics, tenant-scoped detection rules with stateless dry-run test, and reports with bounded CSV export. Browser visual acceptance remains open. |
| 12–13. Performance and observability | TESTING | Platform streaming view retains rates/errors/retries/lag. V2 adds aggregate ML telemetry and ML Health charts. Multi-replica aggregation and sustained load results remain open. |
| 14–16. Security verification, QA, and deployment | TESTING | Current automated QA passes (526 API tests, 159 web tests, 11 ML tests plus 5 subtests, 19 simulator tests within a 31/31 targeted API run, both builds, 20 migrations); production-scoped audit finds no known vulnerabilities while the full audit is 0 HIGH / 4 MODERATE and deployment assets pass local validation. Web/API lint is not release-clean. Owner UAT, production credentials, backup drill and deployment smoke remain open. |
| 19–20. Acceptance and enterprise demo | TESTING | Requirement-level traceability and manual checklists are recorded in `docs/V2-FEATURE-MATRIX.md`, `docs/V2-DEPLOYMENT-READINESS.md` and `docs/V2-FINAL-DELIVERY-REPORT.md`. Only the user can confirm completion. |

## Phase 1 acceptance

1. Open [FraudSentinel](http://localhost:3001/) and confirm the [API health endpoint](http://localhost:3000/api/v1/health) returns HTTP 200.
2. Sign in as an Analyst and open the Review Queue. With a tenant containing more than 50 matching transactions, use Next and Prev. Confirm records switch pages, then change a risk or review-state filter and confirm the queue returns to page 1. The transactions API should receive the corresponding page and filter parameters.
3. With an eligible synthetic transaction, start a review, add an investigation note, and create an escalation. Confirm the review becomes ESCALATED and direct review writes return HTTP 409. Confirm a second tenant receives HTTP 404 for the same transaction ID.
4. Sign in as the same tenant's Administrator, open the pending synthetic case, and approve or reject it with a resolution. Verify the API response and read-only database records show the case outcome, the linked CLOSED review, and both audit entries. Use separate synthetic cases to verify both outcomes.
5. Pass when browser behavior, API results, database state, and audit history agree. The last readiness check found no fresh review fixture and only one pending escalation. Confirm fixture provenance before any browser action that writes data.

The read-only preflight found zero duplicate PENDING tenant-transaction pairs. Recheck before deployment because the result reflects one point in time. Applying the migration requires explicit approval. Practical acceptance and live PostgreSQL concurrency verification remain pending.

## Streaming development setup

- Use `infrastructure/docker/docker-compose.kafka.yml` with an isolated development environment. Create `fraudsentinel.transactions.v1` and `fraudsentinel.transactions.v1.dead-letter` explicitly. The local broker binds only to loopback and uses plaintext transport.
- Set `KAFKA_BROKERS` for the API process. Enable consumers with `KAFKA_WORKER_ENABLED=true` only when an isolated database and `FRAUD_SCORER_URL` are ready. See `apps/ml-service/HYBRID-SCORING.md` for model training and startup. The worker also validates the returned tabular and graph probabilities.
- The ingestion route requires `transactions.ingest`, included in the repository's permission provisioning for tenant administrators. Existing environments require authorized provisioning. No permissions have been written in this work.
- Kafka keys encode tenant and transaction reference. Ordering is per partition. Delivery is at least once. Database uniqueness covers tenant transaction reference and event ID, and routing side effects share the insertion transaction.
- The CLI can be invoked with `node scripts/simulate-transactions.mjs 100 10 0.02 42` after setting the test tenant credentials in the local shell. Point it at an isolated synthetic tenant and merchant. No simulator traffic has been sent.

### Automated verification

- Five focused Jest suites passed, with 53 tests across routing, ingestion, risk classification, transaction reviews, and escalations. Three Python scoring tests passed.
- On 6,000 held-out synthetic transactions with 120 positives, the updated relation-aware model measured average precision 0.145 for logistic regression, 0.116 for random forest, and 0.591 for GNN. The selected blend used 100% graph weight when context was available. Both-model single-row inference measured approximately 0.20 ms p50 and 0.42 ms p95 in-process. See `apps/ml-service/hybrid-evaluation.json`.
- Kafka broker integration, offset and replay tests, representative model evaluation, full builds, and consolidated browser acceptance remain pending. No throughput measurements have been collected.

### Priority inbox and thresholds

- `GET /api/v1/transactions/priority-alerts` returns up to 50 recent HIGH alerts for authorized tenant analysts and administrators. Both dashboards refresh the list every 15 seconds. Unread state and delivery tracking remain open.
- Tenant administrators can read and update `/api/v1/transactions/risk-thresholds` with `settings.read` and `settings.manage`, respectively. Updates audit previous and new values. The worker applies the effective tenant thresholds to newly processed events and records those thresholds with the scoring audit entry.
- `SANDBOX_ALERTS_ENABLED=true` enables local-only email, Slack, and WhatsApp capture. The worker atomically records all three captures and completes the outbox event. Claims use a compare-and-set update, and failed attempts back off and stop after five attempts. Provider sandbox endpoints, recipient configuration, and live database verification remain open.

### Operational verification

- See `STREAMING-VERIFICATION.md` for isolated service configuration, replay smoke test, recovery steps, and assessment of errors at the 40/70 defaults. Migration approval is required before initializing the isolated relational schema.
- Worker attempts now retry transient failures twice through bounded backoff. Invalid events take the dead-letter path; exhausted transient failures leave offsets uncommitted.
- API and Next.js production builds passed, along with the API TypeScript check and 18 focused ingestion, worker, threshold, and alert tests. The web build now uses webpack and PostCSS on Windows. A UTF-8 BOM was removed from the workspace manifest. The production build currently needs access to Google Fonts.
- Isolated Compose configuration and the replay script passed static checks. No isolated schema migration or live replay was run.

## Interactive dashboards, audit access and session security — 2026-11-21

Status: IMPLEMENTED / TESTING. Automated checks have passed; consolidated browser acceptance remains for the user. No phase is marked COMPLETED by this checkpoint.

### Implemented role behavior

| Role | Implemented records and navigation |
|---|---|
| SUPER_ADMIN | Total, active and suspended organisation cards apply filters, reset pagination and scroll/focus the organisation records. Reset and previous/next controls operate on the complete authorised organisation list. Existing platform settings and organisation management remain intact. |
| ADMIN | Total/active/inactive user cards open the existing user-management page with validated URL filters. Role-composition cards select ANALYST, MERCHANT_OWNER or VIEWER records. User records have pagination and reset. Transaction cards select all/LOW/MEDIUM/HIGH/CRITICAL records using the existing scoped API with server pagination. Escalation cards select ALL/PENDING/APPROVED/REJECTED, clear competing search/detail selection, scroll/focus the actual table and paginate. Merchant count leads to the tenant's merchant table. Existing approval/rejection, thresholds and priority alerts remain intact. |
| ANALYST | Existing drilldown behavior was preserved without changing its dashboard source. A new regression invokes its actual handler and verifies queue navigation, page reset and pending-escalation filtering. Existing review/security tests and real authenticated transaction reads also pass. |
| MERCHANT_OWNER | Reusable transaction summary cards and rows apply all/LOW/MEDIUM/HIGH/CRITICAL filters, scroll/focus, reset and server pagination. Backend ownership and tenant predicates apply to both statistics and rows; another merchant or tenant cannot be selected by manipulating identifiers. |
| VIEWER | Same risk/transaction drilldowns and paging, with read-only records. No decision/review controls were added. Actual write attempts remain denied by backend permissions and review authorization. The corrected Viewer loading message is unchanged. |

Cards are native keyboard-accessible buttons with existing dark dashboard styling. Record destinations, empty/error states, filter resets, mobile grids/overflow and refresh behavior are implemented. Refresh reloads shared records while preserving the selected risk/page. Invalid page positions clamp after data/filter changes. Transaction and audit ordering now includes an ID tie-breaker for deterministic pagination. Client-side pagination is used for existing complete scoped organisation/user/escalation/merchant collections; transactions and audit logs filter/page on the server.

### Shared administrative audit interface

SUPER_ADMIN keeps /dashboard/activity. ADMIN now has /tenant/activity. Both render the same AuditBrowser component, including category tabs (with an all-events view), action/entity/search/date/user filters, server pagination and event-detail metadata. The user-ID filter can also be set using Filter this actor in a recorded event's detail panel.

SUPER_ADMIN can select all organisations, a specific organisation or explicit platform-level events with orgId null. ADMIN has no organisation-switch control and receives only its own organisation's records. Platform events are labelled as platform events, not assigned to a tenant. Tenant header/footer text reflects its own organisation.

The shared AdminAuditLink uses the same Activity icon, label and CSS classes. It occupies the fourth navigation slot in both dashboards:

| Position | SUPER_ADMIN | ADMIN |
|---|---|---|
| 1 | Overview | Overview |
| 2 | Organisations | User management |
| 3 | Platform settings | Escalations |
| 4 | Audit Logs | Audit Logs |

Both dashboards also expose the same audit link in the mobile header when the desktop sidebar is hidden. A regression checks the actual sidebar component position, not only label presence. The existing SUPER_ADMIN audit route was not relocated.

Backend roles and service checks allow only platform SUPER_ADMIN and tenant ADMIN. ADMIN's orgId is forced into both count and list predicates; cross-organisation and platform-scope overrides return 403. Search OR clauses, actor filters, date filters and pagination cannot bypass that scope. ANALYST, MERCHANT_OWNER and VIEWER remain denied. No audit update/delete/create API was added. POST to the read-only endpoint returns 404. Sensitive nested metadata is redacted on read, with depth/size bounds; the stored audit record is never rewritten. Actor, organisation and timestamp fields remain intact. A resource-level 403 no longer clears an otherwise valid browser session; authentication 401 still clears it. Request-version protection prevents a slow older filter response replacing newer audit results.

### Phone session findings and labels

The configured JWT lifetime is 15 minutes and the login cookie lifetime is 900 seconds. OTP lifetime is independently five minutes. Eight minutes is not an expiration boundary and no eight-minute logout timer was added.

/verify-phone now has a backend-validating server layout and a narrowly matched Next.js proxy guard. Real HTTP testing initially found that a layout-only redirect could be streamed after a 200 page shell; the request guard now rejects/redirects before rendering begins. Missing cookies redirect to login. Expired, invalid and revoked sessions clear the root HTTP-only cookie and use the existing session-expired/login route. Valid sessions—including signed eight-minute-old sessions—are allowed. An auth-service outage fails closed with 503 without deleting a still-valid cookie. The guard applies only to /verify-phone and its descendants, avoiding a redirect loop. If a session expires while the page is open, the next protected request redirects for reauthentication. A wrong current password remains retryable; expired/invalid OTP responses do not terminate a valid session.

All five dashboards use these exact shared labels:

- false: Enable phone number login — link to /verify-phone.
- true: Phone number login enabled — non-clickable status.
- unavailable/malformed: Phone number login status unavailable — non-clickable status.

The existing persisted phoneLoginEnabled calculation remains authoritative. No client flag, new JWT status claim or phone-number-only inference was added.

### Endpoints and contracts

- GET /api/v1/audit-logs: extended to tenant ADMIN with mandatory tenant scope; optional orgId and scope=ALL|PLATFORM filters added for SUPER_ADMIN. Existing action, category, entity, actorId, search, from, to, page and pageSize contracts remain supported. Metadata display is sanitized and pagination ordering deterministic.
- GET /api/audit-logs: forwards the new approved filters and preserves valid sessions on resource-level 403.
- GET /api/merchants: new authenticated read-only Next.js proxy to the existing GET /api/v1/merchants service. Existing backend role/ownership restrictions remain authoritative.
- /tenant/activity: new tenant audit page using the shared interface.
- /verify-phone: new pre-render backend authentication guard and server layout; existing request/confirm API contracts are unchanged.
- GET /api/v1/transactions: existing filters/response retained, with deterministic pagination ordering. No transaction decision or escalation mutation behavior was changed.

### Executed verification

- Backend: 342 tests across 36 suites passed. Includes audit scope/filter/redaction and the existing role, tenant, ownership, review, escalation, authentication and recovery regressions. The wider Jest suite retains --forceExit for existing open handles; this was not represented as a cleanup fix.
- Frontend: 74 tests passed. Includes actual statistic handlers, transaction row-query/pagination/reset/empty behavior, Analyst preservation, tenant user links, escalation filters, shared audit filters/navigation, phone labels, session layouts/proxy, login redirects, OTP form handling and existing invitation/recovery contracts.
- Prisma schema validation passed. Prisma generation was unnecessary because no schema/model change was made and current client compilation passed. Migration status is current: 12 migration directories; no migration was created or applied.
- API and web TypeScript checks passed. Both production builds passed.
- Expanded real-network Next -> Nest -> PostgreSQL/Redis integration passed all five roles. It exercised all risk filters/count matching and multiple pages; merchant ownership and cross-tenant direct-ID denial; Viewer/Merchant write denial; platform/tenant audit scopes, actor/date/action/search filters and pagination; metadata redaction and read-only endpoint rejection; missing/expired/revoked/valid-eight-minute sessions; cookie clearing; OTP expiry without session expiry; email/phone login, status refresh, redirects and logout. It uses actual controllers/guards/services, real HTTP/cookies and real PostgreSQL/Redis, with unused ingestion/monitoring collaborators disabled so no Kafka or external messages are sent.
- Synthetic organisations, users, merchants, transactions, permissions and audit events were created only inside an outer rollback transaction. Temporary Redis keys were restricted to a unique test namespace. Every original database table signature matched before/after the successful test.
- Preserved live counts checked read-only: organisations 6, users 11, merchants 4, transactions 106, escalations 7, audit logs 133, password-recovery records 1, verified phone bindings 1. No existing records, credentials, verified phones, permissions or historical migrations were edited by these tests.
- Live API health reports PostgreSQL/Redis connected on port 3300. Frontend responds on port 3001; actual unsigned /verify-phone access returns HTTP 307 to login before rendering.

Reproduce the authenticated integration from apps/api in PowerShell after building apps/web:

```powershell
$env:PHONE_STACK_ROLLBACK_TEST = '1'
node --env-file=.env -r ts-node/register/transpile-only test/phone-verification.e2e.ts
```

### Exact changed files for this checkpoint

Backend:

- apps/api/src/audit-logs/audit-logs.controller.ts
- apps/api/src/audit-logs/audit-logs.service.ts
- apps/api/src/audit-logs/dto/query-audit-logs.dto.ts
- apps/api/src/audit-logs/audit-logs.service.spec.ts
- apps/api/src/audit-logs/redact-audit-metadata.ts (new)
- apps/api/src/audit-logs/redact-audit-metadata.spec.ts (new)
- apps/api/src/transactions/transactions.service.ts
- apps/api/test/phone-verification.e2e.ts

Frontend:

- apps/web/src/app/admin-audit-link.tsx (new)
- apps/web/src/app/audit-browser.tsx (new)
- apps/web/src/app/audit-browser.test.mjs (new)
- apps/web/src/app/dashboard-interactions.test.mjs (new)
- apps/web/src/app/transaction-records.tsx (new)
- apps/web/src/app/dashboard/page.tsx
- apps/web/src/app/dashboard/activity/page.tsx
- apps/web/src/app/tenant/page.tsx
- apps/web/src/app/tenant/activity/page.tsx (new)
- apps/web/src/app/tenant/merchant-records.tsx (new)
- apps/web/src/app/tenant/users/page.tsx
- apps/web/src/app/tenant/escalation-management.tsx
- apps/web/src/app/merchant/page.tsx
- apps/web/src/app/viewer/page.tsx
- apps/web/src/app/api/audit-logs/route.ts
- apps/web/src/app/api/merchants/route.ts (new)
- apps/web/src/app/profile-dropdown.tsx
- apps/web/src/app/profile-dropdown.test.mjs
- apps/web/src/app/verify-phone/page.tsx
- apps/web/src/app/verify-phone/layout.tsx (new)
- apps/web/src/app/verify-phone/protected-layout.test.mjs (new)
- apps/web/src/app/verify-phone/verification-form.test.mjs
- apps/web/src/proxy.ts (new)
- apps/web/src/proxy.test.mjs (new)

Documentation: FRAUDSENTINEL-EXECUTION.md and PROJECT_PROGRESS.md. Timestamped .dashboards-*.backup files and generated Next build/type outputs are backup/verification artifacts. Pre-existing staged, unstaged and untracked work was preserved; the full working-tree diff includes earlier unrelated changes and is not this checkpoint's file list.

### Consolidated manual browser acceptance

1. Sign in at http://localhost:3001 with each existing role. Confirm the existing dashboard destination, account dropdown, phone-number labels and logout. For your already verified Viewer, use phone login and confirm Phone number login enabled is non-clickable; do not reverify that account.
2. SUPER_ADMIN: click total, active and suspended organisations. Check the selected records, reset and pagination. Open Audit Logs in the fourth navigation slot; test All organisations, a specific tenant, Platform-level events, categories, actor/action/date/search filters, detail display, reset and next/previous pages. Platform events must retain no organisation.
3. ADMIN: click total/active/inactive users and all role-composition counts. Confirm the user-management filters, matching records, page controls and reset. Return to the dashboard; click every transaction risk card and compare table risk/total/pagination. Test pending/approved/rejected escalation cards and reset without making unwanted live decisions. Click Total merchants and inspect actual tenant merchant records.
4. ADMIN audit: confirm Audit Logs is in the corresponding fourth slot with the same icon/style and audit table/details as SUPER_ADMIN. Test user/action/date/search filters and paging. There must be no organisation switcher. A controlled direct API attempt to select another organisation or platform events must return 403, never other-tenant rows. Do not modify existing audit records.
5. MERCHANT_OWNER: test every transaction/risk card, reset, refresh and paging; only assigned merchants may appear. VIEWER: repeat for tenant-visible records, with no review/edit/decision controls. ANALYST: confirm all previously working statistic drilldowns, review queue filtering and page resets still work.
6. Session checks using controlled test accounts: signed-out /verify-phone must redirect immediately to login. A valid session at eight minutes must still work. After the actual 15-minute JWT expiry, refresh must redirect and clear the invalid cookie; a next protected request from an already-open page must reauthenticate. A five-minute OTP expiry must only require another code while the session remains valid. A valid OTP must not bypass an expired/revoked session. Automated tests already cover these cases without waiting on real user accounts.
7. Using a controlled unverified test account, complete the existing email -> code -> confirmation -> old-session invalidation -> phone login -> role dashboard -> logout workflow. Development code capture and existing production SMS requirements remain unchanged; no live external notifications were sent.
8. Repeat the navigation/cards/audit table checks at desktop and mobile widths, using Tab/Enter/Space, including zero-result filters. Check scroll/focus destinations and horizontal table overflow. These interactive/visual browser checks are manual acceptance, not claimed as automated visual testing.

Remaining limits: desktop/mobile browser acceptance is not yet performed; existing full-list APIs back client pagination for organisations/users/escalations/merchants, while transaction/audit pagination is server-side. Audit display metadata is intentionally redacted and bounded; original history is preserved. External SMS/email providers and unrelated V3 streaming/ML work were not changed or certified by this checkpoint.

## 2026-11-21 — mandatory MFA and secure onboarding (TESTING)

- User explicitly approved migration `20261121_mandatory_mfa_onboarding`, Prisma generation and a local API restart.
- Fresh backup `database-backups/standard_pre_mandatory_mfa_20261121_175458.dump` completed and was read successfully by pg_restore before deployment. A preceding validated archive is `database-backups/standard_pre_mfa_approval_20261121_175124.dump`.
- Applied only that migration with a five-second lock timeout and transactional protection. Regenerated Prisma Client. All original table signatures and historical migration signatures matched the pre-migration baseline. Preserved 6 organisations, 11 users, 106 transactions, 7 escalations, 133 audit entries, password hashes and the existing verified-phone binding. New MFA tables were empty immediately after migration. The existing compiled API was restored while implementation continued.
- Implemented restricted password-authenticated enrollment/login challenges, encrypted TOTP credentials, QR/manual enrollment, replay prevention, hashed single-use recovery codes, mandatory MFA JWT validation, approval authority and an encrypted development delivery capture. New login, registration and management interfaces are under verification; these are not yet claimed as live or acceptance-ready.
- Verification checkpoint: 364 backend tests / 38 suites passed; 84 frontend tests passed; backend production build and frontend production build passed. Additional MFA recovery tests and rollback-only full-stack verification remain in progress.
- Production email/SMS delivery is not enabled. No real external notification has been sent. Never substitute development capture for production identity verification.
- Platform MFA reset deliberately requires two independent platform approvers besides the target. With only two existing platform administrators, recovery codes are essential; do not weaken recovery oversight to bypass this staffing limitation.

### Additional database blocker discovered by real integration testing

The legacy `OnboardingInvitation_scope_check` from `20261126120000_secure_onboarding` rejects ADMIN/SUPER_ADMIN individual/team invitations. The approved MFA migration added platform null-scope checks but did not replace this old role whitelist. No existing records were changed by the failed rollback-only test.

Prepared (NOT APPLIED): `20261121_onboarding_invitation_scope_correction`. It replaces only the legacy invitation-kind/role/capacity constraint, retains target-user and email restrictions, permits ADMIN/SUPER_ADMIN, and aligns the absolute capacity ceiling to the configured server ceiling (maximum 10000). The separate database role/organisation check and null-safe tenant triggers remain intact. Transaction and five-second lock timeout included. Separate live approval is required; never edit the checksum of the already-applied migration.

### Approved invitation constraint correction — APPLIED

- Separate user approval received for `20261121_onboarding_invitation_scope_correction`.
- Fresh validated archive: `database-backups/standard_pre_invitation_scope_20261121_183702.dump` (matching `.baseline.json`).
- Only that pending migration was deployed; Prisma reports 14 migration directories and an up-to-date schema. Every original record and prior migration signature matched. Existing counts remain Organization 6, User 11, Merchant 4, Permission 61, Transaction 106, Escalation 7, InvestigationNote 4, AuditLog 133, PlatformSetting 3, AlertOutbox 4, NotificationLog 12, MerchantOwnership 1, PasswordResetToken 1. MFA and onboarding tables remain empty outside rolled-back fixtures.
- Real full-stack integration passed for all five existing-role fixtures AND all five newly invited-role fixtures: restricted enrollment, QR/manual setup, TOTP, recovery codes, email/SMS local capture, contact replay prevention, pending-account denial, tenant scope, platform ADMIN approval, independent SUPER_ADMIN approval, idempotent decisions/outbox, capacity exhaustion, verified-phone login, dashboard destinations and logout. All database table signatures matched after rollback.
- Existing password-recovery integration and email/phone integration both passed for all five roles using real MFA proof. Synthetic records rolled back; their original counts remained unchanged.
- Concurrent registration verification is being tested in separate databases named `fraudsentinel_onboarding_test_*`, containing schema and synthetic fixtures only. These databases are deliberately retained for inspection, with no deletion/reset. The unified database signatures are checked independently.

## Secure onboarding and mandatory MFA — consolidated implementation report

**Status: IMPLEMENTED / TESTING. Manual browser acceptance remains pending. No phase is marked COMPLETED.**

### Implemented behaviour

- Single and reusable bulk invitations share one onboarding service. Tenant ADMIN organisation assignment comes exclusively from its authenticated account; explicit body overrides are denied. The backend retains SUPER_ADMIN tenant-scoped invitation compatibility. The refined Platform Invitations UI creates only platform-scoped SUPER_ADMIN invitations; new organisation provisioning stays under Organisations and additional ADMIN invitations originate from that tenant's ADMIN.
- Tenant ADMIN may invite ANALYST, MERCHANT_OWNER, VIEWER and ADMIN. Platform invitations support ADMIN and SUPER_ADMIN. Individual invitations bind name, normalized email and E.164 phone, with capacity fixed at one. Bulk invitations use fixed role/organisation, configurable capacity and expiration, and an optional description.
- Registration reserves capacity while holding the invitation database row lock. Completed/pending/rejected applications permanently consume slots; incomplete reservations expire after at most one hour and release their slots. Resumption requires the same invitation and password proof. Global identity constraints and unique registration-per-user prevent duplicate accounts/reservations.
- Every applicant verifies email and phone using expiring, single-use, rate-limited codes, creates their own 16–128 character password, enrolls Google Authenticator and receives ten hashed single-use recovery codes. Verification never activates an account.
- Every existing and new account, across all five roles, requires password plus TOTP (or a single-use recovery code). Password validation yields only a five-minute restricted challenge. Users without MFA enroll at the next login. Operational JWTs require an enabled, unrevoked persisted MFA credential, current authVersion, an active account and an active organisation. Old password-only sessions cannot bypass this policy.
- Existing-user enrollment invalidates prior sessions and requires a fresh password/TOTP login. Recovery-code login, password reset, verified-phone changes and approved MFA reset invalidate older sessions. TOTP uses RFC-compatible SHA-1, six digits, 30-second periods, limited drift and persisted replay counters. Secrets are AES-GCM encrypted with separate protected key configuration.
- Standard tenant-member approval is restricted to that tenant's ADMIN. ADMIN candidates require SUPER_ADMIN approval. SUPER_ADMIN candidates require a different platform approver than the invitation issuer. Self approval is denied. Approval revalidates identity, MFA, invitation authority, tenant scope and current approver authority, then atomically activates the account, records the decision/audit and queues notifications. Repeated decisions are idempotent; conflicting transitions are rejected.
- Legacy tenant-admin provisioning now issues a secure invitation instead of creating an active password-based administrator. Pending applicants cannot have their invitation roles changed through ordinary user management. Existing direct-activation and privileged-role guards remain enforced.
- Approval, rejection and requesting-administrator notifications use the durable encrypted outbox, stable delivery idempotency keys, retries, terminal failure records and audit events. Approval survives temporary delivery failures because delivery occurs after the decision transaction. Local email/SMS capture requires no paid provider. Captured verification codes are never exposed through ordinary HTTP endpoints or logs.
- `/tenant/onboarding` and `/dashboard/onboarding` provide single/bulk invitation creation, copying/revocation, capacity/expiration/status tables, pending/approved/rejected applications, verification details, approval history and scoped MFA recovery review.
- All five protected role layouts now share persistent desktop navigation with independent sidebar scrolling, active navigation indication, in-page section navigation and a keyboard-accessible mobile drawer. Audit Logs remains fourth in both administrator menus. Existing interactive cards, filters, pagination, transactions and audit screens remain in place.
- MFA recovery supports hashed single-use codes and independently reviewed resets. Resets require the applicant's password-authenticated restricted challenge, documented identity checks and a fresh approver TOTP. Tenant members are reviewed by their own ADMIN; ADMIN recovery is platform reviewed. SUPER_ADMIN resets require two distinct platform approvers besides the target, with current first-approver authority rechecked. Revoked credentials remain in history.

### Final automated verification

| Check | Result |
|---|---|
| Prisma schema validation / generated client | PASS; primary approved migration regenerated Prisma Client |
| Backend TypeScript | PASS |
| Frontend TypeScript | PASS |
| Backend regression suite | 373 tests, 39 suites PASS |
| Frontend regression suite | 84 tests PASS |
| NestJS production build | PASS |
| Next.js production build | PASS |
| Real Next/Nest/PostgreSQL/Redis authentication | All five roles PASS |
| Real invitation/contact/MFA/approval/outbox integration | All five applicant roles PASS |
| Actual password-authenticated MFA reset + administrator TOTP | PASS; session invalidation and forced re-enrollment verified |
| Password recovery integration | All five roles PASS; reset/replay/session revocation |
| Email/verified-phone integration | All five roles PASS; ownership, pending denial and recovery compatibility |
| Isolated PostgreSQL concurrency | PASS; two separate preconnected Prisma clients, one success + one HTTP 409 |
| Rejected/expired/duplicate capacity cases | PASS in isolated database |
| Database cross-tenant association trigger | PASS; foreign outbox association rejected |
| Database preservation | PASS; every original table signature unchanged after rollback tests and live migration checks |
| Manual browser/device acceptance | PENDING; not claimed as tested |
| Live external email/SMS delivery | NOT ENABLED / NOT TESTED |

Initial verification failures were addressed: old contract assertions were updated, loopback tests were rerun with required network access, the legacy invitation role constraint received a separately approved correction, and local capture scheduling uses PostgreSQL wall-clock time. The isolated concurrency harness was corrected to use unique fixture phones and separate preconnected clients rather than treating pool-start timeouts as business conflicts. Final stated results refer to successful reruns, not the earlier failed attempts.

The isolated databases `fraudsentinel_onboarding_test_8c28b2ee75da` and `fraudsentinel_onboarding_test_85c663f2bc4c` are retained, containing only schema and synthetic fixtures. The successful independent-client concurrency run used the latter. No test database was dropped/reset and no unified records were deleted. Optional cleanup needs separate approval.

### Approved migrations and preserved data

1. `apps/api/prisma/migrations/20261121_mandatory_mfa_onboarding/migration.sql` — applied after explicit approval and validated backup; nullable platform scopes, MFA credential/reset tables, approval fields, deduplication and database scope guards.
2. `apps/api/prisma/migrations/20261121_onboarding_invitation_scope_correction/migration.sql` — separately approved/applied; replaces only the old invitation role/kind/capacity constraint while retaining tenant/platform checks.

Validated database archives:

- `database-backups/standard_pre_mfa_approval_20261121_175124.dump`
- `database-backups/standard_pre_mandatory_mfa_20261121_175458.dump`
- `database-backups/standard_pre_invitation_scope_20261121_183702.dump`

Both applied migrations use transaction rollback protection and a five-second lock timeout. Only the specifically approved pending migration was applied each time. Original password hashes, roles, activation states, verified-phone binding and migration records were preserved. Final counts: organisations 6, users 11, merchants 4, permissions 61, transactions 106, escalations 7, investigation notes 4, audit logs 133, platform settings 3, alert outbox 4, notification logs 12, merchant ownerships 1, password-reset tokens 1. New MFA/onboarding tables contain no real-user enrollment/test fixtures; the existing 11 users must enroll themselves. Prisma reports the database schema up to date (14 migration directories).

### API contracts

All backend paths below use `/api/v1`:

- `POST /auth/login`: accepts existing email or identifier/password; now returns `{mfaRequired,mode,challenge,expiresIn}` rather than an operational token after password alone. Existing email payloads remain accepted. Clients must complete MFA.
- `POST /auth/mfa/setup`, `/auth/mfa/enroll`, `/auth/mfa/verify`: restricted challenge setup/confirmation/verification. Recovery-code login uses `recovery: true`. Only successful verification issues a full JWT.
- `POST /auth/mfa/reset/request`: password-authenticated restricted recovery request.
- `GET /auth/mfa/reset/requests`, `POST /auth/mfa/reset/:id/decision`: scoped, fully MFA-authenticated administrative review; decisions additionally require a fresh TOTP and independent identity evidence.
- `GET/POST /onboarding/invitations`, `GET /onboarding/invitations/:id`, `POST /onboarding/invitations/:id/revoke`: invitation management.
- `POST /onboarding/inspect`, `/onboarding/register`, `/onboarding/contact/request`, `/onboarding/contact/verify`: restricted public onboarding with token/session proof.
- `POST /onboarding/status`, `/onboarding/mfa/setup`, `/onboarding/mfa/confirm`: application state and enrollment; no operational JWT is issued.
- `GET /onboarding/applications?state=PENDING|APPROVED|REJECTED&page=1`, `POST /onboarding/applications/:id/decision`: scoped application history and decisions.
- Existing `POST /users` retains safe invitation metadata. `POST /users/provision-admin/:orgId` now returns safe invitation metadata, not an active administrator; administrator-supplied passwords are rejected.
- `GET /auth/me`, verified-phone endpoints, password recovery, logout, transaction and audit response contracts remain intact.

Next.js uses an HTTP-only, five-minute `fs_mfa` cookie restricted to `/api/auth/mfa`; no operational cookie is set before MFA. Authenticated management requests use `/api/onboarding/manage/...` with origin/path/query checks. Invitation/registration session responses are no-store. Setup secrets/recovery codes are shown only in their dedicated restricted flows.

### Environment and local delivery

- Set `APP_PUBLIC_URL` to the official application origin. Production requires HTTPS; development may use the configured loopback CORS origin. Invitation and approval URLs derive from configuration.
- Set independent 64-hex-character `MFA_ENCRYPTION_KEY` and `ONBOARDING_KEY`. Local development loads the owner/SYSTEM-protected `security.env` under `%LOCALAPPDATA%\FraudSentinel`, outside the repository. Production must supply managed environment secrets and never uses this local fallback. Back up these keys securely alongside recovery planning; replacing them blindly would make encrypted credentials unreadable.
- `INVITATION_MAX_REGISTRATIONS` defaults to 100, enforced server-side within 1–10000. Individual capacity is always one. Expiration accepts 1–168 hours; UI options are 1,24,48,72,168. Incomplete reservation sessions last at most one hour or the invitation expiry, whichever comes first.
- MFA restricted challenges expire after five minutes. Contact OTPs expire after five minutes and have resend/attempt controls. TOTP drift tolerance is one 30-second period. Ten single-use recovery codes are displayed once; a fresh TOTP period may be needed immediately after enrollment because enrollment consumes its code.
- Configure `ONBOARDING_EMAIL_ENDPOINT`, `ONBOARDING_EMAIL_FROM`, `ONBOARDING_EMAIL_TOKEN` and equivalent `ONBOARDING_SMS_*` settings for delivery adapters. Remote delivery additionally requires explicit `ONBOARDING_DELIVERY_ENABLED=true`, HTTPS and bearer credentials. Do not enable real messages without approval. The gateway must honor the stable `Idempotency-Key` header. Local loopback adapters are permitted only outside production. Email payloads contain `from,to,subject,text,html`; SMS uses `from,to,text`.
- Without endpoints, development captures encrypted email/SMS envelopes in local Redis until their expiry. Production never falls back to capture; missing contact providers fail closed. No paid services were configured or external messages sent.

Explicit local inspection in PowerShell, from `apps/api`:

```powershell
$env:NODE_ENV = 'development'
node -r ts-node/register/transpile-only scripts/local-onboarding-inbox.ts --show-local-message
```

The helper prompts for the recipient email and reads only matching current unconsumed verification challenges; it does not expose unrelated bulk applicants' codes. It refuses production, non-local database/cache targets and invocation without the explicit flag. Treat its intentionally displayed development codes/links as private. Ordinary server logs and HTTP APIs do not reveal them.

### Reproduction commands (PowerShell)

Backend: `pnpm --dir apps/api exec prisma validate`, `pnpm --dir apps/api exec tsc --noEmit`, `pnpm --dir apps/api test -- --runInBand`, `pnpm --dir apps/api build`.

Frontend: `pnpm --dir apps/web exec tsc --noEmit`, `pnpm --dir apps/web build`; from `apps/web`, run `$testFiles = @(rg --files src -g '*.test.mjs'); node --test @testFiles`.

Full-stack integration, from `apps/api`:

```powershell
$securityFile = Join-Path $env:LOCALAPPDATA 'FraudSentinel/security.env'
$env:PHONE_STACK_ROLLBACK_TEST = '1'
node --env-file=$securityFile --env-file=.env -r ts-node/register/transpile-only test/phone-verification.e2e.ts
$env:RECOVERY_ROLLBACK_TEST = '1'
node --env-file=$securityFile --env-file=.env -r ts-node/register/transpile-only test/password-recovery.integration.ts
$env:PHONE_LOGIN_ROLLBACK_TEST = '1'
node --env-file=$securityFile --env-file=.env -r ts-node/register/transpile-only test/email-phone-login.integration.ts
```

From the repository root, `./scripts/test-onboarding-concurrency.ps1` creates a uniquely named isolated fixture database from schema only and checks the unified database signatures. It does not drop/reset anything. Run only when another isolated fixture database is desired.

### Files added or changed for this implementation

Backend/data/configuration:

- `apps/api/.gitignore`
- `apps/api/package.json`
- `pnpm-lock.yaml`
- `apps/api/prisma/schema.prisma`
- Both migration SQL files listed above
- `apps/api/src/app.module.ts`
- `apps/api/src/auth/auth.module.ts`
- `apps/api/src/auth/auth.controller.ts`
- `apps/api/src/auth/auth.controller.spec.ts`
- `apps/api/src/auth/auth.service.ts`
- `apps/api/src/auth/auth.service.spec.ts`
- `apps/api/src/auth/jwt.strategy/jwt.strategy.ts`
- `apps/api/src/auth/jwt.strategy/jwt.strategy.spec.ts`
- `apps/api/src/auth/mfa.controller.ts`
- `apps/api/src/auth/mfa.service.ts`
- `apps/api/src/auth/mfa.service.spec.ts`
- `apps/api/src/auth/mfa-recovery.service.ts`
- `apps/api/src/auth/mfa-recovery.service.spec.ts`
- `apps/api/src/onboarding/invitation.service.ts`
- `apps/api/src/onboarding/invitation.service.spec.ts`
- `apps/api/src/onboarding/application.service.ts`
- `apps/api/src/onboarding/application.service.spec.ts`
- `apps/api/src/onboarding/contact-verification.service.ts`
- `apps/api/src/onboarding/onboarding.controller.ts`
- `apps/api/src/onboarding/onboarding.module.ts`
- `apps/api/src/onboarding/onboarding-email.worker.ts`
- `apps/api/src/onboarding/onboarding-email.worker.spec.ts`
- `apps/api/src/users/users.service.ts`
- `apps/api/src/users/users.service.spec.ts`
- `apps/api/src/users/users.controller.spec.ts`
- `apps/api/src/users/dto/provision-tenant-admin.dto.ts`

Frontend:

- `apps/web/src/app/page.tsx`
- `apps/web/src/app/authenticator-login.tsx`
- `apps/web/src/app/api/auth/login/route.ts`
- `apps/web/src/app/api/auth/mfa/[action]/route.ts`
- `apps/web/src/app/api/auth/mfa/mfa-contract.test.mjs`
- `apps/web/src/app/api/onboarding/[...step]/route.ts`
- `apps/web/src/app/api/onboarding/manage/[...path]/route.ts`
- `apps/web/src/app/onboarding/page.tsx`
- `apps/web/src/app/onboarding-management.tsx`
- `apps/web/src/app/dashboard-shell.tsx`
- `apps/web/src/app/dashboard-interactions.test.mjs`
- `apps/web/src/app/dashboard/page.tsx`
- `apps/web/src/app/tenant/page.tsx`
- `apps/web/src/app/dashboard/layout.tsx`
- `apps/web/src/app/tenant/layout.tsx`
- `apps/web/src/app/analyst/layout.tsx`
- `apps/web/src/app/merchant/layout.tsx`
- `apps/web/src/app/viewer/layout.tsx`
- `apps/web/src/app/dashboard/onboarding/page.tsx`
- `apps/web/src/app/tenant/onboarding/page.tsx`

Verification/operations/documentation:

- `apps/api/test/fixture-mfa.ts`
- `apps/api/test/phone-verification.e2e.ts`
- `apps/api/test/email-phone-login.integration.ts`
- `apps/api/test/password-recovery.integration.ts`
- `apps/api/test/onboarding-concurrency.integration.ts`
- `apps/api/scripts/security-migration-preflight.cjs`
- `apps/api/scripts/invitation-scope-preflight.cjs`
- `apps/api/scripts/local-onboarding-inbox.ts`
- `scripts/configure-local-onboarding.ps1`
- `scripts/apply-secure-onboarding.ps1`
- `scripts/apply-invitation-scope-correction.ps1`
- `scripts/test-onboarding-concurrency.ps1`
- `FRAUDSENTINEL-EXECUTION.md`

Generated artifacts include source backups, validated archives/baseline snapshots under `database-backups`, ignored Prisma verification artifacts, build output, and `apps/api/security-test-results.json`. Existing staged, unstaged and untracked work was preserved. No commit/push, reseed, reset, data deletion or production deployment was performed.

### Running local application and remaining limits

- Frontend: `http://localhost:3001` (HTTP 200 verified).
- API: `http://127.0.0.1:3300/api/v1/health` (status ok; database and Redis connected). Verified API process after approved restart: PID 41780.
- Standard PostgreSQL: localhost:5456 / `fraudsentinel`; Redis: localhost:6381. Both named containers healthy. No application configuration was switched to an isolated fixture database.
- API startup uses the existing build/start workflow (`pnpm --dir apps/api build`, then from `apps/api` `node dist/main`). Frontend uses the established configured port (`pnpm --dir apps/web dev --port 3001`). Do not launch duplicate services while the verified listeners are running.
- All real existing users still need to enroll MFA themselves. Existing password-only sessions are intentionally invalidated by the new authentication policy; existing passwords, roles and phone ownership are preserved.
- External production email/SMS provider approval/configuration and actual delivery testing remain pending. Development capture is not real-world delivery.
- With two existing SUPER_ADMIN accounts, a SUPER_ADMIN who loses both authenticator and recovery codes lacks two other platform approvers. Securely save recovery codes; establish sufficient independently approved platform staffing before relying on dual-control privileged resets.
- No performance/load target or production-readiness claim is made. Human browser/device, responsive-layout and provider acceptance remain pending.

### Consolidated manual browser acceptance checklist

1. Open `http://localhost:3001`. For each existing role, use its current email/password: dashboard access must wait for authenticator enrollment or challenge completion. Old password-only cookies must be rejected.
2. On first login, scan the QR using Google Authenticator (or enter the manual key), confirm a valid code, privately save the ten recovery codes and return to sign in. Use a fresh 30-second code if the enrollment code was already consumed.
3. Verify both email/password/TOTP and verified-phone/password/TOTP reach the correct role dashboard. Unverified phones, wrong passwords/codes, inactive accounts and suspended organisations must be denied. Verify logout and phone-login status indicators.
4. For all five dashboards, scroll to the bottom: desktop navigation stays visible and scrolls independently. Verify correct section navigation/active highlight, keyboard operation, mobile open/close/Escape/focus behaviour and no horizontal overflow. Audit Logs remains fourth for both administrator roles.
5. Confirm existing statistic drilldowns, transaction risk/status filters, pagination, escalation decisions and organisation-scoped audit filtering still work. Tenant users must not see another organisation's data.
6. As Tenant ADMIN, open Onboarding. Verify there is no organisation selector; create single and bulk invitations for permitted member roles. Single invitation requires name/email/E.164 phone and has capacity one. Try invalid contacts/capacity/expiry and verify actionable errors.
7. Copy a bulk link, inspect status/counters/creator/expiry, and revoke an unused or exhausted link. Revoked/expired links cannot start new registrations. Confirm the ordinary Invite user form also queues onboarding without administrator-supplied passwords.
8. Register an applicant through the link. Organisation and role are fixed. Verify email and SMS using the explicit local capture helper while development delivery is enabled. Wrong/replayed/expired codes fail; resend controls apply.
9. Enroll the applicant's authenticator and save its recovery codes. The account stays pending and cannot access a dashboard with email or phone credentials before approval.
10. As its Tenant ADMIN, inspect pending applicant identity/contact/MFA/invitation details. Approve a normal member; inspect approval history and local approval email (official URL, role, active status, MFA instructions, no secrets). The applicant can now sign in with MFA.
11. Repeat with a rejected applicant: it remains inactive, appears in rejected history and receives only the appropriate non-sensitive rejection message. Rejection does not release its completed slot. Duplicate decisions must not duplicate emails or activation.
12. Create a small-capacity bulk link and register applicants up to its limit. Additional registration fails; duplicate resumption does not consume another slot. Incomplete reservations expire within one hour; completed/rejected ones remain consumed.
13. As Tenant ADMIN, invite another ADMIN. The candidate completes both verifications/MFA and enters PENDING_PLATFORM_APPROVAL. Its requesting ADMIN can view status but cannot approve, activate it or grant ADMIN via ordinary role updates.
14. As SUPER_ADMIN, open Onboarding → Platform Approval Queue → Pending and approve/reject additional ADMIN applications initiated by a Tenant ADMIN. Verify applicant/requester details, contact verifications, MFA status, notifications, decision history and organisation association. New organisation/initial ADMIN provisioning remains under Organisations; Platform Invitations offers SUPER_ADMIN only.
15. Invite a platform SUPER_ADMIN with no organisation. The issuer cannot approve it; a different SUPER_ADMIN can. Pending/rejected privileged candidates cannot sign in. Confirm the approved account requires MFA.
16. Try foreign invitation/application IDs and modified organisation/privileged-role payloads using development tools. Verify denial and no cross-tenant effects. Pending applicants' roles must not be editable through ordinary user management.
17. Use one recovery code to sign in; older sessions should become invalid, and reusing the same code must fail. Do not share recovery codes in screenshots or reports.
18. Request authenticator reset after password validation. An authorised independent reviewer must document identity checks and provide its own fresh TOTP. Verify rejection leaves the credential intact, approval revokes prior sessions and forces new enrollment. Test privileged dual approval only when enough independent SUPER_ADMIN accounts exist.
19. Exercise Forgot Password, expiry/replay rejection and re-login with the changed password plus MFA. Existing MFA and verified-phone ownership must remain intact.
20. Review relevant audit events: invitation creation/revocation, contact verification, MFA enrollment/recovery/reset, submission, approval/rejection, activation and notification outcomes. Verify no OTP, TOTP secret, reset token, password hash or recovery code appears.
21. After any approved production adapter setup, separately verify actual email/SMS delivery, retry/idempotency/failure reporting and official HTTPS URLs. This has not been executed against external providers.

Stop after this implementation for consolidated manual acceptance; do not mark the work COMPLETED until the user verifies it.

Final operational checkpoint: restarted verified API PID 41780; health reports `status=ok`, database connected and Redis connected. Frontend HTTP 200 and restricted MFA proxy HTTP 401 without a challenge cookie verified. Both named containers are healthy. Prisma migration status is current, and the post-restart comparison still matches every pre-correction record/historical migration signature. Final backend/frontend TypeScript checks passed. The read-only local capture helper passed its development empty-inbox check and its production fail-closed check. Implementation stops here for consolidated manual acceptance.

## 2026-11-21 — SUPER_ADMIN onboarding interface refinement (TESTING)

- Preserved Organisations → Create Organisation as the existing organisation/initial administrator provisioning workflow. No new provisioning endpoint, service, schema or migration was introduced.
- Grouped the platform onboarding interface into three labelled sections: Platform Invitations, Platform Approval Queue, MFA Recovery.
- Platform Invitations now fixes the submitted role to SUPER_ADMIN and omits organisation fields. Removed its tenant-organisation selector/fetch and ADMIN creation option. The page links to the existing Organisations interface and explains that additional Tenant ADMIN invitations originate from their own Tenant ADMIN.
- Existing invitations remain listed/manageable; no backend invitation capabilities or permission rules were removed. Tenant onboarding retains its ADMIN invitation option and authenticated organisation assignment. Approval filters, requesting administrator/applicant details, verification states, independent approval controls, history and MFA recovery are preserved.
- Backed up affected existing files before edits. Source changes are confined to `apps/web/src/app/onboarding-management.tsx`; added `apps/web/src/app/onboarding-management.test.mjs` and extended `apps/api/test/phone-verification.e2e.ts` for provisioning, Pending/Approved/Rejected queues and notifications. Updated this execution tracker.
- Frontend regression suite: 89 tests passed (including five new interface/payload/permission regressions). Production builds, backend regressions and expanded rollback-only authenticated integration verification are running; final results follow below.

### Refinement verification results

- Backend: **373 tests passed, 39 suites**. Frontend: **89 tests passed**, including five new render/submission/permission regressions. Backend and frontend TypeScript checks passed; both production builds passed.
- Extended authenticated HTTP integration passed against the real Next/Nest/PostgreSQL/Redis stack: the refined platform page exposes exactly the three intended sections, with no organisation selector. The existing SUPER_ADMIN backend ADMIN invitation capability and existing invitation management history remain compatible.
- Existing Create Organisation → inactive initial ADMIN → bound initial invitation → applicant-selected password → email/SMS verification → mandatory TOTP enrollment → platform approval → captured approval email with official URL → ADMIN MFA login passed.
- Tenant ADMIN → additional ADMIN invitation → applicant email/SMS verification and TOTP → automatic platform Pending queue entry passed. Queue records identified the applicant, requested role and actual requesting administrator with verified contacts/MFA. Tenant ADMIN could not approve the application; SUPER_ADMIN approval/history/idempotent notification and approved ADMIN MFA login passed.
- Separate additional ADMIN rejection passed: Rejected history updated, notification excluded internal review notes, login stayed denied, the account remained inactive and its registration slot stayed consumed. Independent SUPER_ADMIN approval and MFA recovery also passed their existing integration checks.
- Every original database table signature matched after rollback. No schema changes/migrations, permanent test records, backend capability removal, external notifications, service restart, commit or push occurred in this refinement. Only loopback development delivery capture was tested; production provider delivery remains outside this change.
- Files changed: `apps/web/src/app/onboarding-management.tsx`, new `apps/web/src/app/onboarding-management.test.mjs`, `apps/api/test/phone-verification.e2e.ts`, and `FRAUDSENTINEL-EXECUTION.md`. Timestamped source backups were retained. Unrelated existing changes were preserved.

Manual browser follow-up (pending): inspect the three platform sections; confirm Organisations still offers Create Organisation and collects initial ADMIN contacts; confirm Platform Invitations offers SUPER_ADMIN only and no organisation selector; use a Tenant ADMIN to invite another ADMIN and complete applicant verification/TOTP; inspect Pending → approve/reject → history and local notification; verify the approved ADMIN signs in with MFA while the rejected candidate cannot. Check privileged recovery controls and independent approval prompts. This refinement remains TESTING until user acceptance.

## 2026-11-21 - Phase 1 ML and transaction streaming infrastructure AUDIT ONLY

Scope: repository/configuration inspection, aggregate PostgreSQL SELECTs in READ ONLY transactions, local health checks and read-only Kafka metadata. Only this execution report changed. No application code, environments, model artifacts, records, migrations, services, topics or offsets were changed. No training, simulator, replay script, tests, builds, seeds or benchmark was run. Prior test results are historical, not audit verification results. Implementation awaits user review.

### Current versus missing

| Area | CURRENT | MISSING / unresolved |
|---|---|---|
| Transaction storage | Tenant-scoped Prisma Transaction, decimal amounts, unique reference/idempotency keys, scoring and review fields | Processing-status ledger, payload conflict handling, indexed relationship history |
| Ingestion | Authenticated POST /transactions, tenant merchant validation, Kafka acknowledgement then HTTP202 | Broker/scorer runtime wiring, expected topics, acceptance-to-scoring status contract |
| Consumer | KafkaJS retries/DLQ metadata/manual offsets, duplicate-safe persistence, atomic routing/outbox/audit | Verified live broker/scorer integration, durable recovery/supervision, independently deployable worker |
| ML | Python scorer, logistic-regression and neural graph training code, weight artifact and synthetic evaluation report | Running scorer, representative temporal/entity/currency validation, acceptable fallback quality, production packaging |
| Workflow | LOW/MEDIUM/HIGH/CRITICAL classification, analyst reviews, admin decisions, atomic review closure | Explicit automatic-action provenance and complete scoring-to-workflow recovery tests |
| Simulator | Seeded bounded CLI with relationship scenarios, synthetic flag and separate optional ground truth | Correct default port, continuous lifecycle/authentication, browser controls and visible synthetic separation |
| Alerts | Tenant priority inbox and sandbox outbox capture/retries | Recipients/providers, real delivery semantics, per-channel delivery audit/deduplication |
| Dashboards | Five role pages; priority and platform operations polling | Live row/stat refresh, provenance badges/filters, distributed monitoring |
| Infrastructure/tests | Healthy PostgreSQL, Redis and existing Kafka; compose scaffolds and focused tests | Runtime/compose reconciliation, real isolated Kafka/ML integration, recovery tests and deployment packaging |

### 1. Prisma schema and transaction contracts

Source: apps/api/prisma/schema.prisma:342. Transaction contains:

- id, orgId, merchantId, transactionRef, optional idempotencyKey;
- amount Decimal(18,2), currency varchar(3), optional paymentChannel/country, rawPayload/features JSON;
- nullable riskScore, confidence, riskLevel, decisionReason, modelVersion and aiExplanation;
- decision defaults REVIEW; reviewStatus defaults OPEN; reviewedById/reviewedAt/reviewedNote;
- transactionTimestamp and createdAt/updatedAt, FraudFeature/Escalation/InvestigationNote relations.

Tenant/reference and tenant/idempotency uniqueness exist. Merchant/reviewer relationships use composite tenant foreign keys. RiskScore range is enforced by application classification, not a database CHECK. RiskLevel includes LOW,MEDIUM,HIGH,CRITICAL; ReviewStatus is OPEN,IN_PROGRESS,ESCALATED,CLOSED; Decision is ALLOW,REVIEW,BLOCK.

Current defaults are 40/70/90: LOW<40, MEDIUM40-<70, HIGH70-<90, CRITICAL>=90. The threshold service preserves historical three-level policies and supports audited tenant overrides. No live fraud.riskThresholds override was found. Do not silently remove CRITICAL or alter thresholds.

IngestTransactionDto accepts UUID eventId, merchantId, transactionRef, positive decimal-string amount, currency, timezone-qualified timestamp, optional synthetic and opaque accountId/deviceId/networkId. It does not accept country/paymentChannel or richer account/device/velocity features. The worker stores synthetic/entity IDs in rawPayload, model probabilities/neighbor counts in features, and does not populate FraudFeature rows or confidence.

Backend routes (prefix /api/v1):

| Routes | Existing access/behaviour |
|---|---|
| POST /transactions | transactions.ingest; authenticated tenant injection; async202 {eventId,status:ACCEPTED} after Kafka publish |
| GET /transactions, /transactions/:id, /transactions/stats | transactions.read; tenant scope, merchant-owner ownership scope |
| PATCH /transactions/:id/review | transactions.review plus ADMIN/ANALYST restrictions, transition checks and pending-escalation protection |
| GET /transactions/priority-alerts | alerts.read plus tenant ADMIN/ANALYST only |
| GET/PATCH /transactions/risk-thresholds | Tenant ADMIN settings read/manage; audited changes |
| GET /transactions/stream-operations | dashboard.read plus platform SUPER_ADMIN only; aggregate metrics |
| GET /escalations, /escalations/:id; POST /escalations | Scoped browsing/creation and existing permissions |
| PATCH /escalations/:id/decision | escalations.resolve plus ADMIN only; atomic linked review closure/audit |
| GET /investigation-notes/transaction/:transactionId; POST /investigation-notes | Scoped transaction read/review permissions |
| GET /merchants, /merchants/:id; owner GET/POST/DELETE | Merchant browsing and administrator ownership management; no merchant creation endpoint found |

Frontend POST /api/transactions wraps acceptance as {transaction:{eventId,status}}. It is not a created/scored row with ID/riskScore. There is no processing-status lookup by eventId. This contract must be handled explicitly by a future browser simulator.

### 2. Redis and running infrastructure

RedisService supplies ioredis readiness/retries. Current Redis uses cover authentication/onboarding challenges, rate limiting and encrypted development captures. No Redis Streams XADD/XREAD, BullMQ or Redis fraud queue was found. Kafka is already the ingestion transport; do not add a redundant queue by default.

Sanitized development configuration and observed state:

- API .env: PORT3300, prefix api/v1, CORS http://localhost:3001; database localhost:5456/fraudsentinel and Redis localhost:6381. Frontend .env.local points API_INTERNAL_URL to http://127.0.0.1:3300.
- API .env has no KAFKA_BROKERS or FRAUD_SCORER_URL, and no enabled KAFKA_WORKER_ENABLED/SANDBOX_ALERTS_ENABLED flags. Worker startup requires literal true. External launch-time overrides were not inspected.
- API health returned status ok, database connected, Redis connected; frontend localhost:3001 returned HTTP200. Scorer http://127.0.0.1:8000/health refused connection.
- fraudsentinel-postgres and fraudsentinel-redis are healthy, loopback-published on5456/6381.
- Existing fs-kafka/fs-zookeeper belong to Docker Compose project fraudsentinel and use confluentinc/cp-kafka:7.5.0 and cp-zookeeper:7.5.0. Kafka is healthy. Its advertised listeners are host localhost:9092 and internal kafka:29092. Docker publishes9092/29092 and ZooKeeper2181 on all interfaces, unlike the newer loopback compose scaffold.
- Read-only broker metadata found transactions.raw and transactions.dlq; it did NOT find fraudsentinel.transactions.v1 or fraudsentinel.transactions.v1.dead-letter, which current code requires. No consumer groups were reported. No topics/groups/offsets were changed. The probe emitted a negative-timeout warning; cause uninvestigated, requiring a runtime compatibility check.
- infrastructure/docker/docker-compose.yml defines PostgreSQL16/Redis7 with volumes and health checks.
- docker-compose.kafka.yml defines a different Apache Kafka3.9.1 single-node KRaft on9092, replication1, auto topic creation disabled. Starting it blindly would conflict with the existing broker and does not describe its ZooKeeper-backed data.
- docker-compose.integration.yml defines isolated PostgreSQL55456, Redis16381 and Apache Kafka3.8.0/19092, but no API/worker/scorer containers.
- .env.example still uses older API3000/PostgreSQL5432/Redis6379 defaults. No API/worker/ML Dockerfiles or ML requirements/pyproject manifest were found. Python dependency versions are documented through uv commands instead.

Other projects' containers were left untouched. Existing Kafka topics/volumes and all databases must be preserved during any later topology reconciliation.

### 3. Workers and scoring pipeline

transaction-worker.ts already validates versioned envelopes, checks scoped active merchant/actor, deduplicates references, builds up to five earlier same-tenant/same-currency neighbors per merchant/account/device/network, separates synthetic history, calls the scorer with an8-second timeout, validates predictions, applies tenant thresholds and atomically persists result/workflow/outbox/audit.

Routing: LOW -> ALLOW/CLOSED; MEDIUM -> REVIEW/OPEN; HIGH and CRITICAL -> REVIEW/ESCALATED with a pending escalation and fraud.high-risk.v1 outbox. The consumer uses group fraudsentinel-scoring-v1, three concurrent partitions, three processing attempts and post-success/dead-letter offset commits. Producer acks=-1 and idempotence are configured. At-least-once delivery plus idempotent persistence is the appropriate contract, not end-to-end exactly once.

Gaps: no explicit durable recovery/pause/supervision after exhausted transient retries; dead letters contain coordinates/reason rather than original payload; no accepted/processing/error ledger before scoring succeeds; same-key/different-payload inserts can be silently skipped. Entity JSON history queries lack dedicated graph indexes. Cross-partition timing, client-supplied timestamps and late events need tests. Processing workers and process-local metrics currently live inside the API module.

### 4. ML, training data and artifacts

Files: apps/ml-service/hybrid_model.py, hybrid_server.py, hybrid-model.json, hybrid-evaluation.json, test_hybrid_server.py, HYBRID-SCORING.md.

Training code fits logistic regression and a custom NumPy one-hop relation-mean neural aggregator, and evaluates a random-forest baseline. The graph model learns root/relation weights with an8-unit tanh layer; it is a compact neural message-aggregation baseline, not a complete multi-hop account/device/merchant/IP graph platform. Root features are normalized log amount and UTC night flag; relation features are neighbor amounts/counts. Currency is passed by the worker but is not incorporated into scorer transformations. Merchant baseline/velocity/geographic/channel/device features remain absent.

Training generates synthetic disjoint ego graphs in memory:12000 train,4000 validation,6000 test,120 positive test rows. No representative external datasets were found. Calibration and blend selection use validation samples. Saved weights/report exist, but actual training/evaluation was NOT rerun or independently reproduced in this audit. Artifact existence is not production-training certification.

Saved synthetic evaluation at score40 (NOT new measurements):

| Model | Precision | Recall | F1 | PR-AUC/AP | ROC-AUC |
|---|---:|---:|---:|---:|---:|
| Tabular |66.67%|1.67%|3.25%|0.1447|0.8243|
| Graph |58.24%|44.17%|50.24%|0.5907|0.9752|
| Hybrid with history |58.24%|44.17%|50.24%|0.5907|0.9752|

Blend graph_weight=1.0: with history hybrid equals graph; without history it falls back to tabular. Tabular classified118/120 synthetic fraud cases LOW; graph/hybrid classified67/120 LOW. Graph/hybrid saved routing groups5909LOW,56MEDIUM,35>=70. Stored CPU microbenchmark numbers are not end-to-end HTTP/Kafka/database latency or throughput guarantees.

The generator conditions prior-neighbor distributions on the target synthetic label. Disjoint seeds avoid literal row overlap but do not establish chronological shared-entity leakage safety or realistic fraud causality. Representative temporal/entity/currency evaluation, calibration, cold-start false-negative analysis and quality gates are required. Keep demonstration thresholds unchanged pending approval. Do not describe these results as real-world fraud detection performance.

Scorer uses loopback Python ThreadingHTTPServer with /health and /score; no private-service authentication, production packaging, bounded process supervision, registry/provenance pipeline or distributed inference telemetry exists. Explanations compare actual outputs/reference features and supplied prior relationships; they are not causal proof of fraud.

### 5. Simulator, merchants and alerts

scripts/simulate-transactions.mjs already supports seeded label sampling, purchase/shared-device-ring/amount-anomaly scenarios and opaque relationships; it sets synthetic:true and can store accepted-event labels separately in JSONL. Labels/scenario are not sent to inference. A2% Bernoulli generator setting is neither an exact realised fraction nor validated real-world prevalence.

Its default localhost:3000 is wrong for this configured API3300. It runs1-1000 events at at most25/sec, not continuous operation. No browser controls, lifecycle manager or token renewal exist; MFA JWTs last15 minutes. A continuous producer needs a scoped authenticated lifecycle without weakening human MFA. New tenants have no merchant creation API; simulation needs an explicitly provisioned synthetic merchant.

Merchant fields include riskProfile, alertThreshold, baseAmount and stdAmount, but the worker uses tenant thresholds rather than merchant policy/baselines. AlertConfig, AlertRecipient, FraudFeature and FeatureCache are empty and not consumed/populated by the scoring worker.

SandboxAlertWorker claims a pending outbox and creates EMAIL/SLACK/WHATSAPP NotificationLog entries with status SENT and explicit sandbox text; no provider is contacted and no recipients are selected. Retry/backoff/max5 attempts exist, but current SENT means capture, not external delivery. All12 current log rows matched the sandbox marker. Onboarding/recovery adapter patterns are reusable; they are not already fraud-alert integrations. Dedicated delivery audit and per-channel state/recipient/idempotency handling remain to implement.

### 6. Frontend and API gaps

| Role | Current pages/components |
|---|---|
| ADMIN | tenant/page.tsx: transaction filters/records, merchants/ownership, tenant thresholds, priority inbox, escalation decisions |
| ANALYST | analyst/page.tsx: queue/drilldowns, scores/explanations, notes, escalations and pending records |
| MERCHANT_OWNER | merchant/page.tsx: ownership-scoped risk/transaction records |
| VIEWER | viewer/page.tsx: tenant read-only risk/transaction records |
| SUPER_ADMIN | dashboard/page.tsx: organisation overview; dashboard/streaming/page.tsx: global aggregate throughput, means, lag, risks/work queues/outbox |

PriorityAlerts and platform StreamingPage poll every15seconds. TransactionRecords reloads on filters/page/manual refresh; no SSE/WebSocket/EventSource fraud pipeline was found. StreamMetrics is process-local, recent-five-minute counters with mean latencies, resetting on restart; it is not multi-replica telemetry or percentile measurement. Unconfigured/unreachable Kafka both become null lag.

Synthetic provenance is missing from SAFE_TRANSACTION_SELECT and frontend row types: rawPayload.synthetic is not exposed, and there are no synthetic filters/badges. Existing global risk/workload aggregates mix demo and unmarked records. Fix this before continuous traffic, without inventing labels for the five historical unmarked records.

### 7. Security, isolation and audit

Reuse existing JWT/MFA/authVersion/active-organisation guards, tenant-derived ingestion, composite merchant/reviewer relationships, owned-merchant read restrictions, scoped review locks/writes, state-transition guards and ADMIN-only escalation decisions. Live permissions currently grant transactions.ingest only to ADMIN. SUPER_ADMIN has aggregate monitoring access, not tenant transaction-row access through these services.

The live partial unique index Escalation_one_pending_per_transaction_idx exists; zero duplicate pending pairs were found. Escalation decision and linked transaction CLOSED/audit writes are atomic. APPROVED/REJECTED currently close review without changing Transaction.decision to ALLOW/BLOCK; agree business semantics before altering this behaviour.

Hardening required:

- Consumer actor checks cover org/isActive but not current activationStatus, role or transactions.ingest permission. Broker-forged messages or permission revocation do not traverse the HTTP guard. Add trusted producer provenance, broker ACLs and explicit consumer authorization tests.
- Publisher/consumer have no TLS/SASL settings and current broker ports are exposed beyond loopback. Scorer is unauthenticated local-only. Secure service boundaries before production.
- No ingestion-specific rate/backpressure limiter; no durable accepted/error audit/status until scoring succeeds. Define same-key payload conflict handling.
- Synthetic is caller-controlled; enforce dedicated synthetic principals/scopes and visible provenance. Keep ground truth out of inference and real metrics.
- Automatic high-risk processing records TRANSACTION_SCORED but not separate automatic escalation/alert audit actions. Extend existing audit infrastructure rather than replacing it.
- Future recipient CRUD must validate user/org membership; AlertRecipient's user FK alone is not composite tenant isolation. No current recipient rows/CRUD were found.

### 8. Existing tests and reusable fixtures

Inspected only: transaction ingestion/worker/classification/threshold/sandbox/service unit suites; escalation/merchant/RBAC/JWT suites; frontend transaction/audit/proxy interaction tests. Worker Kafka, scorer HTTP and Prisma are mocked. Three Python tests cover tabular fallback, changed graph context and invalid neighbor values, not comprehensive quality/leakage gates.

apps/api/test/phone-verification.e2e.ts has reusable rollback-only two-tenant fixtures with owned/unowned/foreign merchants, four risk levels and audit rows. It directly inserts transaction fixtures and substitutes ingestion/operations providers, so its past success does not prove Kafka/ML integration. Prior373 backend/89 frontend test results are historical and were not rerun here.

scripts/verify-stream-replay.mjs is a scaffold, not evidence of an executed test: its isolation guard accepts the same3300 URL as the unified API without checking database identity; it omits CRITICAL expected routing. Do not run it on existing data merely because its error text says isolated. No isolated full Kafka/PostgreSQL/scorer replay/recovery harness or measured load benchmark was found.

### 9. Current live data - preserve all records

Read-only query approximately23:43WAT on21November2026 confirmed database fraudsentinel and transaction_read_only=on. No secrets, contact details, password hashes or tokens were printed.

| Table | Count |
|---|---:|
| Organization |6|
| User |11|
| Merchant |4|
| Transaction |106|
| Escalation |7|
| InvestigationNote |4|
| AuditLog |138|
| Permission |61|
| PlatformSetting |3|
| AlertOutbox |4|
| NotificationLog |12|
| MerchantOwnership |1|
| MfaCredential |1|
| PasswordResetToken |1|

AlertConfig,AlertRecipient,FraudFeature,FeatureCache,OnboardingInvitation,OnboardingRegistration,OnboardingChallenge,OnboardingMessage and MfaResetRequest each have0 records. Preserve those schemas and every existing row/authentication/migration record as well. No unfinished/unrolled-back migration row was found; no migration was applied.

Transactions: fraudsentinel-demo101,ttt5; the four other existing tenants each0. All106 have scores,features,modelVersion and explanation; only5 have confidence. Provenance:101 synthetic:true with synthetic-relational-v2,5 unmarked with v1.0. Risk totals98LOW,2MEDIUM,6HIGH,0CRITICAL. Reviews:LOW98CLOSED;MEDIUM1OPEN+1CLOSED;HIGH1OPEN+4ESCALATED+1CLOSED. Escalations5PENDING,1APPROVED,1REJECTED. One legacy pending escalation has stored reviewStatus OPEN; the existing effective-status logic accounts for this. Do not repair historical records during audit. All4 outbox records are COMPLETED; all12 notification logs are sandbox captures.

An initial permission metadata SELECT referenced a nonexistent allowed column; it was corrected after reading the actual schema and rerun in read-only mode. No write or environment recovery was attempted.

### 10. Recommended architecture

Authenticated tenant/synthetic producer -> existing Nest validation/ingestion -> versioned Kafka topic -> independently deployable existing worker -> tenant/currency/as-of relationship features -> private packaged Python inference -> tenant thresholds -> atomic PostgreSQL result/review/escalation/outbox/audit -> outbox adapters -> authorized dashboard refresh/SSE invalidation.

Keep PostgreSQL authoritative, Kafka the durable ingestion stream and Redis for rate limits, short-lived features and optional live invalidation. Reuse the existing worker/review/outbox services. Use at-least-once delivery with durable idempotency, explicit provenance and isolated synthetic evaluation. Existing fields suffice for a limited smoke test; new processing ledger/index/recipient schema changes require reviewed additive migrations. Do not introduce Redis Streams as a competing transport without an agreed need.

### 11. Seven proposed implementation phases - NOT STARTED

1. Runtime alignment/isolated baseline: reconcile existing Kafka versus compose, topic/DLQ names, partitions/retention/security; wire worker/scorer configuration and an explicitly isolated synthetic tenant/merchant/principal; correct defaults/runbooks while preserving all data/volumes.
2. Reliable ingestion/consumer lifecycle: explicit accepted/processing/error status, idempotency conflict semantics, synthetic enforcement, rate/backpressure, bounded retry/DLQ/recovery and independently runnable worker. Review any additive schema first.
3. Reproducible data/model validation: versioned data/features/artifacts and temporal/entity/currency splits; reproduce tabular/GNN metrics, improve fallback and calibration, establish quality gates. Preserve40/70/90 absent approval.
4. Inference integration/routing: packaged private scorer and versioned contracts/evidence, persistence and all four risk routes; test atomic escalation/outbox/audit and preserve existing review/decision semantics.
5. Controlled continuous simulation/alerts: lifecycle/rate/seed/scenario controls and producer renewal; separate labels/provenance; recipient configuration and real sandbox adapters with retries/deduplication. External messages remain approval gated.
6. Live dashboards/observability: scoped refresh or SSE, synthetic filters/badges, shared counters/latency histograms, lag/retries/errors/model-health and captured-versus-delivered distinction; preserve filters/pagination/RBAC.
7. Isolated end-to-end/security/deployment: real Kafka/PostgreSQL/Redis/Python duplicate/replay/worker-kill/scorer/broker-outage tests, builds, container health/config, reproducible modest-load scripts. Heavy benchmarks, live migrations, real sends and production deployment require explicit approval. Keep TESTING until user acceptance.

### 12. Exact candidate change paths after approval

These are planned locations, not changes made in this audit; final schema/feature scope requires review.

Runtime/packaging:
- apps/api/.env.example
- apps/api/src/app.module.ts
- infrastructure/docker/docker-compose.yml
- infrastructure/docker/docker-compose.kafka.yml
- infrastructure/docker/docker-compose.integration.yml
- Proposed new apps/api/Dockerfile, apps/api/src/worker.main.ts, apps/ml-service/Dockerfile and apps/ml-service/requirements.txt.
- Actual runtime environment updates only during approved implementation, with secrets withheld.

Backend:
- apps/api/src/transactions/transaction-event.ts
- apps/api/src/transactions/transaction-ingestion.service.ts
- apps/api/src/transactions/kafka-transaction.publisher.ts
- apps/api/src/transactions/transaction-worker.ts
- apps/api/src/transactions/transactions.module.ts
- apps/api/src/transactions/transactions.controller.ts
- apps/api/src/transactions/transactions.service.ts
- apps/api/src/transactions/dto/query-transactions.dto.ts
- apps/api/src/transactions/stream-metrics.ts
- apps/api/src/transactions/stream-operations.service.ts
- apps/api/src/transactions/sandbox-alert-worker.ts
- Conditional apps/api/src/merchants/merchants.controller.ts and merchants.service.ts for approved merchant provisioning scope.
- Conditional apps/api/prisma/schema.prisma and a NEW reviewed migration for processing ledger, relationship indexes or recipients; do not rewrite historical migrations.

ML/simulation:
- apps/ml-service/hybrid_model.py
- apps/ml-service/hybrid_server.py
- apps/ml-service/test_hybrid_server.py
- apps/ml-service/HYBRID-SCORING.md
- scripts/simulate-transactions.mjs
- scripts/verify-stream-replay.mjs
- hybrid-model.json and hybrid-evaluation.json only following actual approved training/evaluation, never placeholder edits. New data/model manifests and temporal/feature tests are proposed.

Frontend:
- apps/web/src/app/api/transactions/route.ts
- apps/web/src/app/transaction-records.tsx
- apps/web/src/app/priority-alerts.tsx
- apps/web/src/app/tenant/page.tsx
- apps/web/src/app/analyst/page.tsx
- apps/web/src/app/merchant/page.tsx
- apps/web/src/app/viewer/page.tsx
- apps/web/src/app/dashboard/streaming/page.tsx
- apps/web/src/app/api/transactions/stream-operations/route.ts if the operations contract extends.
- Proposed role-protected simulator controls/proxy after design approval.

Verification:
- Existing transaction ingestion/worker/classification/threshold/sandbox/service specs alongside changed modules.
- Existing escalation, merchant and permission tests for reused authorization contracts.
- apps/web/src/app/dashboard-interactions.test.mjs plus proposed streaming/provenance/simulator tests.
- Proposed apps/api/test/transaction-streaming.integration.ts using truly isolated real services; existing auth fixtures do not become Kafka coverage by assertion alone.
- FRAUDSENTINEL-EXECUTION.md for measured evidence and progress.

### Blockers / first recommended action

Immediate blockers: unset streaming environment, missing expected topics on the actual broker, absent scorer at8000, simulator default3000, no continuous authenticated producer lifecycle and hidden synthetic provenance. Production additionally needs representative model quality/cold-start recall, secure service transport/ACLs, recipient/provider delivery, durable distributed monitoring and real recovery/deployment testing.

FIRST recommended implementation task after review: reconcile the existing Kafka runtime/topic contract and prepare an isolated low-volume authenticated API -> Kafka -> existing scorer -> PostgreSQL smoke test, with explicit synthetic provenance and health/config checks. Reuse existing services; do not rebuild the pipeline, train replacement models or add Redis Streams before establishing that baseline.

STOPPED AFTER AUDIT. No implementation is started or authorized by this report; awaiting user review.

## 2026-11-22 - Final master directive implementation

Authorization: all seven phases sequentially; preserve existing records and infrastructure, no redundant queue, no competing broker, no weakened human MFA. Non-destructive additive migrations permitted after target/history/backup/preservation checks. Destructive/materially risky actions and production exposure/deployment remain gated.

| Phase | Status | Verification gate |
|---|---|---|
| 1 Kafka/ML runtime | IMPLEMENTING | Real authenticated API -> existing broker -> worker -> scorer -> isolated PostgreSQL |
| 2 Reliability | PENDING | Durable states, conflicting duplicates, retries/DLQ/recovery/isolation |
| 3 Three models/XAI | PENDING | LightGBM, XGBoost, GraphSAGE; held-out ensembles, fallback and genuine attributions |
| 4 Fraud/notifications | PENDING | Committed prediction/escalation events -> durable recipient-specific notifications |
| 5 Continuous simulation | PENDING | Backend lifecycle, scenario labels separate, bounded resource/counter recovery |
| 6 Live interfaces | PENDING | Scoped live feeds, simulator controls, explanations and notification centre |
| 7 Integration/deployment | PENDING | End-to-end security/recovery/builds and measured modest-load evidence |

TTT verified active with one active ADMIN, two ANALYSTs, one MERCHANT_OWNER and one VIEWER. Its three merchants MER-DEMO-001/002/003 are active. Existing user credentials, MFA and permissions will not be modified for integration authentication. Smoke tests use isolated database copies of TTT scope and synthetic MFA-authenticated test identities, preserving all original records and Kafka legacy topics.

### Phase 1 runtime evidence

The existing scorer is running on loopback8000 (synthetic-relational-v2). Existing broker topics were preserved; missing versioned application and isolated topics were added. Topics/group names are now configurable consistently in producer, worker and lag queries. Simulator default URL corrected to3300. Fresh validated archive and original-row digest baseline: database-backups/streaming-91d58f0b1882.dump and matching .baseline.json. Isolated fixture database: fraudsentinel_stream_test_91d58f0b1882; manifest .json and measured smoke evidence .json.phase1.json retained.

Real MFA-authenticated API -> Kafka -> consumer -> HTTP model -> isolated PostgreSQL passed for two TTT-scoped synthetic transactions. Actual scores2.2729838786 LOW (tabular fallback) and51.0219426075 MEDIUM (graph probability0.5102194261); modelVersion persisted. Cross-tenant merchant was denied and duplicate event left one row. These are two low-volume observations, not a throughput claim. All24 original unified tables passed original-row preservation checks. Focused tests46/46 and API TypeScript passed. Production builds are running; proceed to Phase2 only after they pass. No existing human credentials or MFA were changed.

Phase1 gates passed: API and frontend production builds; complete API baseline380 tests/40 suites. Phase1 is IMPLEMENTED / TESTING with isolated end-to-end evidence, not production certification. Proceeding sequentially to Phase2. Its migration will create an empty processing/outbox ledger with tenant-scoped references; no existing record values require modification.

### Phase 2 reliability evidence — 2026-11-22

IMPLEMENTED / TESTING. Added durable TransactionIngestion acceptance/publication ledger with ACCEPTED/PROCESSING/SCORED/FAILED states, tenant/actor/merchant composite references, canonical payload SHA-256 conflict checks, publication leases/backoff, bounded scoring retries, dead-letter delivery and authorised explicit failed-event retry. Worker rechecks tenant, merchant, actor activation/role and ingestion grant before persistence. Terminal scoring failure is committed before Kafka offset acknowledgement; database failure recording errors prevent acknowledgement. Standalone worker entrypoint prepared. Inference latency now excludes subsequent database writes.

Additive migration 20261122090000_transaction_processing_ledger applied first to isolated then unified database after validated backups: database-backups/pre-processing-isolated-1795337265462.dump and pre-processing-live-1795337430185.dump. No existing table values changed; original-row digests PASS across all24 original unified tables. Existing API restored on3300; health confirms PostgreSQL and Redis connected.

Real isolated Kafka/PostgreSQL/HTTP scorer gate passed: authenticated acceptance, actual LOW/MEDIUM predictions, conflicting duplicate409, concurrent duplicates one ledger/transaction, scorer failure three attempts -> FAILED and actual Kafka DLQ record, explicit retry -> SCORED, retry of SCORED409, consumer stop/queued acceptance/restart -> SCORED. Evidence database-backups/streaming-91d58f0b1882.json.phase2.json. Original database data remained read-only throughout integration. Full API386 tests/40 suites, TypeScript and production build PASS; three additional scoped status/lease tests running. No throughput guarantee inferred from five low-volume transactions.

Phase3 started: genuine LightGBM/XGBoost/GraphSAGE training, separated calibration/selection/test evaluation, model-based explanations and explicit fallback; existing synthetic-v2 artifacts remain preserved.

### Phase3 model and inference gate

IMPLEMENTED / TESTING. Genuine pinned LightGBM4.6.0, XGBoost3.0.5 and trained inductive relational GraphSAGE CPU model artifacts in apps/ml-service/artifacts-v3-1. The earlier unsuccessful artifacts-v3 experiment (zero recall at40) is retained; generator redesign after that diagnostic is documented, so these metrics remain synthetic development evidence. Chronological/entity-disjoint train12000/calibration4000/selection4000/test6000 cohorts; history strictly earlier than each root transaction, labels/scenarios excluded. Selected validation-Brier weights60/0/40; separately calibrated cold fallback25/75/0. All requested candidate comparisons, confusion matrices, calibration bins, split hashes, risk distributions and measured model latencies retained in evaluation.json. Held-out synthetic selected precision0.85965 recall0.88288 F1 0.87111 PR-AUC0.90359 ROC-AUC0.98696; cold-start recall0.36036 is a material limitation. No representative real-world validation or production-accuracy claim.

Native per-model TreeSHAP additive margin identities checked; graph relationship-removal ablations expose actual earlier-neighbour counts and calibrated probability differences. Incompatible scales stay separate. Explanation failures return UNAVAILABLE without discarding valid model predictions. Persisted probabilities/weights/features/fallback/version/status and timing through actual Kafka pipeline verified against isolated PostgreSQL using new scorer loopback8001; original8000 preserved. Integration recovery and duplicate gates also passed. Evidence database-backups/streaming-91d58f0b1882.json.phase3.json. Model8 tests PASS; API391 tests/40 suites, TypeScript/build PASS. Full methodology and limitations: apps/ml-service/ENTERPRISE-SCORING.md.

Phase4 underway: durable recipient notifications from committed prediction/escalation/decision events. New HIGH/CRITICAL reviews will remain open for Analyst investigation/escalation; historical automatically-created escalations remain unchanged. CRITICAL prediction notifications are independent of subsequent Analyst escalation; HIGH predictions notify Analysts rather than all Tenant ADMINs.

### Phase4 notification and review gate

IMPLEMENTED / TESTING. Additive recipient-isolated InAppNotification table, unique(orgId,recipientId,eventKey), composite tenant FKs to recipient/transaction/escalation; migration20261122100000_in_app_notifications applied isolated then unified, fresh validated backups pre-notifications-isolated-1795338743054.dump and pre-notifications-live-1795338830042.dump, all25 original table rows preserved. Client regenerated; existing API restored and health PostgreSQL/Redis connected. New predictions retain OPEN reviews (LOW remains CLOSED/ALLOW); historical escalations unchanged. HIGH prediction -> Analyst notification/priority inbox, CRITICAL -> active Tenant ADMIN URGENT; Analyst HIGH/CRITICAL escalation -> ADMIN HIGH/URGENT; decision -> creating active Analyst NORMAL. Distinct stable event keys, transactional existing outbox, bounded retries/FAILED visibility, recipient-level dedup, audit and tenant-scoped paginated list/read/read-all endpoints. No external messages.

Actual isolated model score90.5406265307148 generated CRITICAL; real Analyst escalation and authorised ADMIN decision passed, atomic CLOSED review with payment decision REVIEW unchanged; prediction+escalation produced two separate admin notifications; decision reached original Analyst; foreign ADMIN/Analyst decisions/recipient reads denied; read persisted; outbox replay dedup passed. Evidence .json.phase4.json. Notification10 focused tests; API401 tests/41 suites, TypeScript and production build PASS. Proceeding to Phase5 backend continuous simulation, including explicit SUPER_ADMIN selected-tenant provenance rather than impersonating a tenant user.

### Phase5 continuous simulator gate

IMPLEMENTED / TESTING. Persisted SimulationRun lifecycle, one running/paused run per tenant, deterministic generated identities/relationships,85/10/4/1 scenario mix independent of model predictions, separately stored synthetic ground truth, configurable0.1–10TPS (default1 until measured), generation/publication ledger atomicity, lease/cursor restart recovery,100-pending backpressure, active initiator checks and production disabling. ADMIN own tenant only; SUPER_ADMIN requires explicit selected organisation and retains real initiator identity without tenant-user impersonation. Ledger actor-source database check permits exactly manual actor or scoped simulator provenance.

Migration20261122110000_continuous_simulator applied isolated then unified with fresh validated backups pre-simulation-isolated-1795339424189.dump and pre-simulation-live-1795339480928.dump; original26 tables preserved. Existing actor IDs/records unchanged; optional actor column is protected by explicit actor-source check and simulator FK. Client regenerated safely and API restored.

Actual isolated API->simulator->Kafka->v3.1 models->PG passed lifecycle, persisted counters, new service resume cursor, SUPER selected tenant identity, cross-tenant/role denial and scenario/ground-truth exclusion from scoring payload. Evidence .json.phase5.json. API412 tests/42 suites PASS. A test-only Prisma JSON narrowing error was corrected; subsequent TypeScript and production build PASS. No10TPS sustainability claim yet. Proceeding to Phase6 live UI/XAI/recipient notification centre.

### Phase6 live interface and access gate

IMPLEMENTED / TESTING. Tenant ADMIN Live Transactions navigation/page (no organisation selector) combines scoped live feed, risk/review/merchant/provenance/time filters, pagination, persisted ledger metrics and simulator controls. Existing SUPER_ADMIN Streaming Operations extended with all/selected organisation feed and selected-only shared simulator. Existing metrics now aggregate durable ledger state across processes instead of API-local counters. Five-second non-overlapping abortable polling pauses while browser hidden. All transaction record views expose safe provenance and model explanation access; native tree contributions and graph ablations remain separate, with effective weights/version/fallback/unavailable states. ADMIN/Analyst notification bell/history supports unread counts, priority/type filters, recipient-scoped read/read-all, pagination and direct authorised transaction/case detail links. Backend never returns raw transaction payload or arbitrary feature metadata through these views.

Actual isolated MFA-authenticated all-five-role explanation access PASS; merchant ownership required, foreign tenant explanation404, lower-role live/simulation403, ADMIN cross-tenant monitoring403, SUPER selected tenant monitoring allowed. Evidence .json.phase6.json. UI6 new focused tests, complete frontend95 tests, TypeScript and production build PASS. API423 tests/43 suites, TypeScript/build PASS. Transaction review response sanitisation preserves existing decision semantics. Phase7 begins operational health/DLQ detail, isolated modest benchmark, deployment/startup packaging and consolidated verification.

### Phase7 ongoing verification

Real Kafka replay now checks committed offsets before asserting one transaction/score audit. An isolated loopback PostgreSQL transport proxy permits true connection loss without stopping the shared database. First proxy attempts failed at login because localhost resolved to IPv6 while the proxy listened on IPv4; corrected the test URL to127.0.0.1 and normal pool timeout. Actual P1001 outage was observed; replay resumed automatically and scored after restoration without DLQ. Consumer crash supervision added for non-restarting failures, and database transport/pool outages leave offsets uncommitted rather than falsely marking SCORING_FAILED. Evidence .json.recovery.json PASS.

Application Compose validates without starting services and reuses existing external database/Kafka networks (fraudsentinel-v2_default / fraudsentinel_default); no competing infrastructure or automatic migrations. Local scorer image built using CPU-only XGBoost3.0.5 on Linux, pinned transitive dependencies, unprivileged user and private service-key requirement in production. Owned ephemeral container verified health, unauthenticated401, actualscore90.5406 and genuine explanations; container removed afterward. No production deployment. API image requires OpenSSL in build/runtime; correction underway. Docker builds are being run sequentially after resource contention on the shared3.825GiB Docker engine; unrelated containers remain untouched. Frontend build workers capped in packaging. Cold-start GraphSAGE outputs/latencies now explicitly unavailable rather than presenting unsupported confidence; graph weight remains0 and tabular fallback unchanged.

### Final verification checkpoints and measured limitations

Latest complete API suite439 tests/44 suites PASS; focused39 tests after decoupled simulator publication PASS; TypeScript and native API builds PASS. Frontend99 tests, TypeScript and production build PASS; real all-five-role email/verified-phone/MFA/local ownership/recovery/pending denial/revocation regressions PASS in isolated rolled-back fixtures. Original unified database row-digest verification PASS and Prisma17 migrations up to date.

Kafka localhost forwarding issue reproduced with controlled equivalent metadata requests: default DNS failed, IPv4-first succeeded. Shared Kafka-specific socket factory selects IPv4 only for localhost, preserves ports/other hosts/TLS/SNI/keepalive, and supports optional verified TLS/SCRAM with fail-closed configuration checks. Eight connection tests plus malformed-envelope acceptance protection added. No broker settings, global DNS, environment files or unrelated services changed. Broker health later recovered without restart; transient coordinator/session failures remain documented rather than being reported as successful tests.

Bounded observations retained: first30 events all scored at4.56 acceptanceTPS; decoupled publication31 events all scored at5.47TPS through the failure proxy; final direct PostgreSQL12-connection31-event run all scored at4.96TPS (completed4.22TPS, processingp95 629.48ms, inferenceHTTPmean39.90ms). No sustained10TPS claim; default stays1TPS. Report flags targetMetInShortObservation=false and sustainedTargetValidated=false. Direct benchmark intentionally omits database-outage injection; its separately verified recovery evidence remains preserved. Explicit IPv4 is used for test database connections after fresh localhost connection latency2.31s versus IPv4 47ms was measured. Existing development database configuration is unchanged.

The simulator now commits acceptance independently of Kafka acknowledgement, leaving publication to the existing leased worker (bounded five records/poll). Generation scheduling accounts for work time. Real synthetic scenario/ground-truth labels are separately visible from predictions, and run counters use a repeatable-read snapshot. Scorer uses single-thread DMatrix construction and TCP no-delay; no model parameters or risk defaults changed.

Production dependency audit: two HIGH advisories via existing @prisma/client6.19.3 -> prisma6.19.3 -> @prisma/config6.19.3: deepmerge-ts7.1.5 (GHSA-ggr8-5vv4-36mx; fixed>=8, unsupported major override requires compatibility review), effect3.21.0 (GHSA-7589-6fvf-x4pw; fixed>=3.22.1). No dependency versions/lockfiles were silently changed and no production security clearance is claimed. These tooling dependencies are not newly introduced scoring libraries; production remediation/review remains outstanding. Public advisory sources: https://github.com/advisories/GHSA-ggr8-5vv4-36mx and https://github.com/advisories/GHSA-7589-6fvf-x4pw.

Final current-source container builds/smokes and development service refresh are running sequentially. Full runbook, source-area inventory, startup procedure, model limitations and consolidated all-role browser checklist: infrastructure/STREAMING-RUNBOOK.md. Phases remain IMPLEMENTED / TESTING, never COMPLETED before user acceptance.

### Final development handover — 2026-11-22

All seven implementation phases remain IMPLEMENTED / TESTING, pending consolidated user acceptance. Current-source API, frontend and ML Docker images built successfully. Source-hash checked ephemeral container smoke results: API PASS (PostgreSQL/Redis connected; isolated row snapshots unchanged), web PASS (HTTP200), ML PASS (health, missing-key401, authenticated genuine inference90.5406 with AVAILABLE evidence). One API smoke timed out during the resource-heavy frontend image export; the retry after export passed. This failure is retained here and is not represented as a successful first attempt. No production deployment or unrelated container restart occurred.

Final frontend99 tests and TypeScript PASS; model8 tests PASS. Previously completed API439 tests/44 suites and latest39 focused tests, native builds and isolated pipeline/auth/recovery evidence remain as recorded above. Main API health returned statusok/databaseconnected/redisconnected, frontend3001 HTTP200, scorer8001 version synthetic-trees-graphsage-v3.1 weights60/0/40, Kafka fraudsentinel-scoring-v1 Stable with1 member. A KafkaJS TimeoutNegativeWarning was observed on the final read-only group query; the query succeeded. Node24/KafkaJS timing compatibility remains an operational warning to monitor.

Unified database preservation PASS for all24 baseline tables. Prisma reports17 local migrations and schema up to date (20 historical migration rows remain preserved). Final counts: Organization6, User11, Merchant4, Transaction106, Escalation7, InvestigationNote4, AuditLog138, Permission61, PlatformSetting3, AlertOutbox4, NotificationLog12; new live TransactionIngestion0, InAppNotification0, SimulationRun0. All public foreign keys validated (0 unvalidated). No synthetic demonstration transactions were inserted into the unified live database by these tests. All functional test fixtures remained isolated.

Remaining release limitations: synthetic-only model evidence and weak cold-start recall; sustained10TPS not validated (final bounded direct observation4.96 acceptanceTPS/4.22 completedTPS); single development Kafka broker/RF1; two HIGH existing Prisma-toolchain dependency advisories requiring compatibility-reviewed remediation; production TLS/SASL/service secrets/provider configuration and image/security review; real external delivery, representative real-world evaluation, resource-intensive load tests and production deployment remain outside this safe verification. No claim of production clearance. Default simulator1TPS and40/70/90 thresholds preserved. Complete startup instructions, source inventory and consolidated14-point all-role acceptance checklist are in infrastructure/STREAMING-RUNBOOK.md.

### XAI historical explanation correction — 2026-11-23 — IMPLEMENTED / TESTING

Root cause confirmed against the actual HIGH87.63059893231417 transaction: model evidence/effective weights and relation counts persisted, historicalComparisons did not. Existing current worker source already generates and persists comparison snapshots; the explanation API previously only forwarded stored evidence, leaving older scored records without history. Existing generation uses same tenant/currency/provenance and strictly earlier transaction timestamps. The UI globally ranked raw tree margins across models and omitted useful graph ablations from its Simple view. Merchant relationship naming also differed from the scorer's merchant key.

Targeted changes: historical-comparisons.ts adds SCORING_SNAPSHOT provenance; live-transactions.service.ts reconstructs missing context read-only, bounded to five per relation, with same tenant/currency/explicit synthetic status/entity and strictly earlier transaction AND record-creation timestamps. Authorisation happens before reconstruction. Unknown provenance/missing identity stays unavailable; persisted snapshots are never replaced. Reconstructed evidence is explicitly not an original input snapshot, is never written back and cannot trigger scoring. Account/device/network identifiers and raw payloads are not returned.

Frontend historical-explanation.ts displays current amount, actual average/count/ratio, sparse/empty histories and provenance; removes unsupported claims that a large ratio alone establishes abnormality. risk-explanation.ts preserves Simple/Analyst/Technical views, ranks within each model rather than across margins, interprets only AVAILABLE active TreeSHAP evidence, excludes zero-effective-weight models, displays effective weights and signed GraphSAGE relation-removal measurements, and keeps hybrid/probability/margin scales distinct. Review suggestions refer only to present historical or graph evidence. Synthetic-model limitations remain visible; scores/classifications unchanged.

Actual read-only verification: currentNGN763.19; merchant5 earlier average182.318 ratio4.18604; account3 average1786.48 ratio0.42720; device3 average1676.66333 ratio0.45518; network4 average1762.7675 ratio0.43295. Thus positive account-history SHAP must not be described as current amount exceeding the account average. Full stored transaction JSON before/after was identical, score87.63059893231417/HIGH preserved. No migration, rescoring, record deletion or live fixture insertion.

Changed files: apps/api/src/transactions/historical-comparisons.ts; historical-comparisons.spec.ts (new); live-transactions.service.ts; live-transactions.spec.ts; apps/api/test/xai-explanations.integration.ts (new); apps/web/src/app/historical-explanation.ts; risk-explanation.tsx; live-streaming.test.mjs; this execution report. Timestamped pre-edit backups retained.

Verification: focused backend39 PASS; full backend448 tests/45 suites PASS with loopback access; frontend104 PASS; API and frontend TypeScript PASS; API and frontend production builds PASS. Initial sandbox full-suite run failed18 HTTP tests with EACCES; same suite with local socket access passed without changing those tests. Initial frontend build hit EPERM creating .next output; authorised retry passed. New isolated integration first had a missing required merchant-email fixture and a non-persistent fake Redis session; both fixture issues corrected, final test uses actual prefixed Redis and real password/MFA/JWT flow.

Final isolated HTTP integration PASS for all5 roles; ADMIN/Analyst explanation access, unassigned merchant404, foreign tenant404, unauthenticated401, future event exclusion, late-arrival exclusion, currency/synthetic-status isolation and foreign same-account history exclusion verified. Legacy reconstructed comparison count3/average100/ratio3.2 serialized correctly; stored fixture score/classification/full record unchanged. Only new synthetic fixtures in guarded fraudsentinel_stream_test_91d58f0b1882; existing unified data not edited. Main API safely refreshed; existing frontend/scorer/infrastructure retained. No running simulator before refresh. Unified counts at verification:6 organisations,11 users,311 transactions,569 audit records (includes user's intervening development activity; not the older106-transaction baseline).

Browser verification BLOCKED: computer-use could not reliably determine the current Windows browser URL and stopped for safety; no bypass attempted. Automated component rendering and real MFA-authenticated HTTP tests passed, but a visual browser PASS is not claimed. Model artifacts, predictions, authentication/MFA implementation, schema and API routes remain unchanged; historical evidence adds optional metadata without breaking clients.

Readiness: PASS for implemented code, automated/API verification and production builds; consolidated visual acceptance remains pending. Manual checks: sign in as same-tenant ADMIN, open the87.63 transaction -> Why this risk score? -> Simple; confirm reconstructed label, actual amounts/ratios,3-account/3-device/4-network samples and merchant5. Compare Analyst and Technical tabs, effective60/0/40 weights, zero-weight XGBoost excluded from interpretation, signed graph deltas and unchanged score/HIGH. Repeat as authorised Analyst. Check a snapshot-bearing newer record and an unmarked/sparse-history record; never expect invented averages. Confirm foreign tenant/unassigned merchant cannot access and logout still works. No production deployment.

## V2 completion checkpoint — 2026-11-25 — IMPLEMENTED / TESTING / NO-GO

Implemented without redesigning the existing application: authoritative transaction analytics (KPIs, canonical channel and per-channel risk counts, zero-filled four-series LOW/MEDIUM/HIGH/CRITICAL series, merchant/currency/decision groups, synthetic-only outcomes and reconciliation), aggregate model telemetry with ML Health charts and scorer badge, tenant-scoped detection rules with a stateless dry-run test mode, database-scoped report summaries and bounded CSV export, and matching BFF routes and role-aware UI pages. Existing auth/MFA, navigation, dashboards, audit, investigations, realtime feed, XAI restrictions, Kafka worker, theme and data were preserved.

Definitions are explicit in API responses: flagged means persisted `decision <> ALLOW`; unflagged means `ALLOW`; confirmed fraud/false-positive metrics use only `TransactionIngestion.syntheticGroundTruthFraud` and are `null` when real-world labels are absent. Amounts stay per currency. Payment channels are canonicalised at ingestion, including momo/mobile_money to Mobile Money, wire to Bank Transfer, card variants to Card, and USSD.

Least privilege: SUPER_ADMIN receives platform/selected-tenant aggregates only and never tenant case detail or XAI evidence; tenant users are forced to their own organisation; MERCHANT_OWNER is limited to owned merchants. Rules can only preserve or escalate decisions (`REVIEW`/`BLOCK`, block wins, never downgrade to ALLOW). Permissions match `rules.read|manage|test`; analysts may test but not edit; viewers read only; merchants have no rules access. Report summary requires `dashboard.read`; CSV requires `transactions.export` and is administrator-only, bounded to 10,000 rows, and excludes raw payloads and explanations.

Additive schema: `20261126130000_fraud_rules` adds `RuleAction`, `RuleField`, `RuleOperator`, `FraudRule` and the organisation back-relation. Prisma validation, generation and local seed passed (9 new `rules.*` permissions, 61 already present). The migration was applied only to development database `fraudsentinel` at `localhost:5456`. No live, paid or destructive data operation was performed.

Verification: API TypeScript PASS; full API suite 510 tests / 53 suites PASS; API build PASS. Web TypeScript PASS; full web suite 131 tests PASS; Next.js production build PASS (57 static pages, all new routes present). Targeted rules/reports, worker, BFF and component suites also passed. Local live probes: API health 200 with PostgreSQL/Redis connected; stale `next start` was replaced by a fresh build, after which all new BFF routes returned 401 without a session; all new backend routes returned 401 without a token. Earlier analytics probe reconciled 408 transactions with 20 flagged, 388 unflagged and `consistent: true`.

Requirement-level traceability is in `docs/V2-FEATURE-MATRIX.md`; reproducible commands and evidence are in `docs/V2-VERIFICATION.md`; the NO-GO decision and release gates are in `docs/V2-DEPLOYMENT-READINESS.md`; model limits are in `MODEL_CARD.md`; root usage instructions are in `README.md`.

Remaining blockers at that checkpoint were browser acceptance, real-world model validation, sustained 10 TPS and deployment certification. The counts and security statement below supersede the earlier 510/131 and two-HIGH lines; they are not erased from the historical record.

## Historical reconciliation checkpoint — 2026-11-25 (superseded below)

Verification recorded at that checkpoint: API TypeScript and build PASS with **515 tests / 53 suites**; web TypeScript and Next.js build PASS with **134 tests**; ML suite **11/11 PASS**; ingestion-decoupling suite 13/13 PASS. A web state setter named `setInterval` shadowed the global timer and caused a TypeScript failure; it was renamed to `intervalPreset`/`setIntervalPreset`, after which typecheck, full web suite and build passed. API liveness and a separate `/api/v1/health/ready` endpoint both returned HTTP 200 with PostgreSQL and Redis connected; protected API and BFF routes returned 401 without credentials.

Security remediation was compatibility-reviewed and targeted, not `pnpm audit --fix` or a Prisma major upgrade. Overrides `deepmerge-ts@8.0.2`, `effect@3.22.1`, `undici@6.29.1` and `tmp@0.2.7` were applied, the lockfile regenerated and a frozen install verified. `pnpm why` confirms one version of each and Prisma/Client at 6.19.3. Audit at that checkpoint: **0 HIGH / 2 MODERATE** (`glob@13.0.7`, `minimatch@10.2.6` via Jest reporter tooling). The former HIGH advisories `GHSA-ggr8-5vv4-36mx` and `GHSA-7589-6fvf-x4pw` are resolved. The final audit is 0 HIGH / 4 MODERATE under advisories `1244013` and `1244623`.

Locally safe production assets were added and validated: `.dockerignore`, Caddy proxy configuration, three Compose files, `application.env.example`, GitHub Actions CI, Kubernetes manifests, and deploy/smoke/rollback PowerShell scripts. Compose `config --quiet`, YAML `safe_load_all`, PowerShell parser and `kubectl kustomize | kubectl apply --dry-run=client -f -` all passed. No deployment, paid provisioning or live secret change occurred.

Isolated real-service integration was rerun after applying the already-reviewed additive rules migration to the guarded isolated database only. V2 RBAC assertions were corrected: `SUPER_ADMIN` tenant case XAI returns 403; `VIEWER`/`MERCHANT_OWNER` receive `accessLevel='RESTRICTED'`, `allowedLevels=['simple']` and no `evidence`. The final bounded benchmark recorded `FUNCTIONAL_PASS`, 31 accepted/scored, 0 failed, 4.91 acceptance TPS, 4.50 completed TPS, p95 525.51 ms, mean inference HTTP 38.55 ms and `sustainedTargetValidated=false`. It does not certify sustained 10 TPS.

Reconciliation method: VERIFIED (development) requires code plus final-source automated tests, type checks and builds; operational acceptance is counted separately. Result: **7/7 phases implemented**, **6/7 VERIFIED at development scope**, phase 7 integration/deployment **IMPLEMENTED / TESTING**; **R01–R16 and R18 = 17/17 implementation-scoped VERIFIED**, **17/18 including the release gate**, and **R17 BLOCKED — NO-GO**. No phase is marked COMPLETED before user acceptance.

Remaining release gates: five-role desktop/tablet/mobile visual acceptance; representative real-world model validation and explicit acknowledgement of cold-start recall 0.36036; sustained 10 TPS certification; production secrets, HTTPS domain/certificates, Kafka TLS/SASL credentials and external providers; image/registry/CI and monitoring/backup storage; deployment smoke and rollback rehearsal. The consolidated verification report, owner UAT register and supported decision were recorded in `docs/V2-FINAL-DELIVERY-REPORT.md`.

## Historical final personal-UAT correction cycle — 2026-11-25 — IMPLEMENTED / TESTING / NO-GO (superseded below)

This section superseded the 515/134 and 519/142 counts above; earlier checkpoints remain as history. The 521/157, `15/15` simulator, 19-migration and “simulator disabled locally” statements below are now themselves historical and are superseded by the current 2026-11-26 reconciliation appended after this section.

The four required navigation items were appended to the existing role navigation arrays without changing any existing name, order, icon, group, colour, spacing, `Audit Logs` fourth position, `w-64` shell, active/hover state or responsive/collapse behaviour. Seventeen dedicated role routes were added as thin wrappers around the existing `TransactionAnalytics`, `ModelHealth` and `LiveTransactions` components; no parallel chart, table or simulator was created.

Risk-graph geometry was corrected to use actual bucket timestamps for x spacing, integer count ticks and separated axis/date/legend rows, eliminating label collisions and clipping. The four actual-count lines use LOW `#34d399`, MEDIUM `#fbbf24`, HIGH `#f97316` and CRITICAL `#f87171`, with toggles, exact hover counts, totals and combined date/channel/merchant/currency/provenance/risk filtering. The channel panel uses the fixed canonical five rows and backend-only aggregation with per-currency values. Investigation showed the channel defect came from `generateSynthetic()` never emitting `paymentChannel`; newly generated traffic now cycles all four core channels and historical rows remain `Other / unknown`, with no random backfill or deletion.

ML Health received precise P50/P95/P99 and processing/inference/explanation legends, distinguishable throughput styles/markers/toggles, integer axes, measured TPS, Last hour/24h/7d/30d/90d/custom presets, reset/manual/auto refresh, UTC bucket guidance and explicit loading/empty/error/stale/disconnected states. MERCHANT_OWNER and VIEWER continue to receive backend service-status projection only; the additive local migration `20261125130000_merchant_owner_simplified_ml_health` grants the minimum `models.read` permission needed for that view.

The simulator remains administrator-only and environment-gated (`NODE_ENV !== 'production'`, `SIMULATOR_ENABLED=true`, `SIMULATOR_WORKER_ENABLED !== 'false'`). Lifecycle transitions, rate/scenario validation, queue decoupling, 100-pending backpressure, durable counters, synthetic provenance, audit logging and active-initiator checks were preserved. The snapshot now includes `published` and an explicit `disabledReason`; the local API environment lacks `SIMULATOR_ENABLED`, so controls correctly report `SIMULATOR_ENABLED is not true in this environment.`

Verification: three modified web suites 41/41 PASS; full web suite **157 tests PASS**; API **521 tests / 53 suites PASS** with TypeScript and build PASS; ML **11/11 PASS**; simulator targeted suite **15/15 PASS**; web TypeScript/build PASS with all 17 dedicated routes present. `prisma validate` PASS; `migrate status` reports 19 migrations and an up-to-date local `fraudsentinel` database at `localhost:5456`. `pnpm audit --json`: **0 HIGH / 4 MODERATE** (`1244013`, `1244623`). Lint is not release-clean: web lint reports 45 errors / 41 warnings, API `oxlint src/ test/` passes with warnings, and type-aware `pnpm --dir apps/api lint` crashes locally with `spawnSync ... tsgolint.exe UNKNOWN`.

Fresh builds were restarted on ports 3300/3001. `/api/v1/health` returned 200 with `status=ok`, `database=connected` and `redis=connected`; `/api/v1/health/ready` and web `/` returned 200. Protected BFF and API analytics/telemetry/reports/rules/simulator probes returned 401 without credentials. All 17 dedicated routes returned the Next app shell with the unauthenticated redirect marker and no 500s.

Owner UAT remains PENDING: no stable five-role credentials/TOTP, Playwright installation or approved synthetic fixture accounts were supplied; authenticated browser walkthrough/screenshots, live-update-after-ingestion and controlled E2E simulation were not performed. No owner UAT PASS is claimed. Production GO remains BLOCKED; the consolidated report, UAT register and exact owner steps are in `docs/V2-FINAL-DELIVERY-REPORT.md`.

## Current reconciliation checkpoint — 2026-11-26 — IMPLEMENTED / TESTING / NO-GO

This section supersedes the 521/157, `15/15` simulator, 19-migration and “simulator disabled locally” statements in the historical sections above. It also includes the final FS-UAT-024/FS-UAT-025 repairs: URL/hash-authoritative active navigation across all five roles and a clean frontend rebuild whose referenced JS/CSS assets all return HTTP 200. Nothing was deployed; owner UAT is still PENDING and no PASS is claimed on the owner's behalf. Port 3001 is free.

### Seven-phase progress update

| Phase | Current development status | 2026-11-26 progress | Remaining gate |
|---|---|---|---|
| 1. Workflow stabilization | VERIFIED at development scope | Existing review/escalation semantics, analyst restrictions and audit records preserved; no data rewritten. | Fresh owner-reviewed fixture and browser acceptance. |
| 2. Kafka/streaming reliability | VERIFIED at development scope | Docker/Postgres/Redis restored; 20 migrations applied; stale 100-record backlog drained to SCORED after worker restart. | Production broker TLS/SASL, outage drill and sustained load certification. |
| 3. Simulation | VERIFIED at development scope | Independent configurable channel mix, deterministic selection, persisted nullable config, strict validation and per-channel counters; one controlled API run passed. Browser role interaction and sustained 10 TPS remain open. |
| 4. Models/XAI | VERIFIED at development scope | Scorer healthy on `127.0.0.1:8001` using the local system-Python workaround; frozen artifacts and restricted explanations retained. | Representative real-world chronological validation; cold-start recall 0.36036 is not production evidence. |
| 5. Notifications/review | VERIFIED at development scope | Onboarding warning now redacted, bounded and throttled; delivery/review records unchanged. | Underlying transaction-timeout investigation and external delivery configuration. |
| 6. Live interfaces | VERIFIED at development scope | Four appended nav items, 17 reused routes, role matrices, channel/configured-versus-observed views and report SQL fix in place. FS-UAT-024 adds URL/hash/history active-nav regressions for all five roles without changing navigation visuals. | Five-role desktop/tablet/mobile visual, keyboard, console and live-ingestion browser UAT; active navigation in an authenticated browser NOT PERFORMED. |
| 7. Integration/deployment | IMPLEMENTED / TESTING | Fresh builds restarted; health/readiness 200; production-scoped audit clean; 20 migrations current; deployment assets locally validated only. FS-UAT-025 clean rebuild and one correctly configured Next server served all referenced JS/CSS assets; server stopped and port 3001 free. | Owner PASS, secrets/HTTPS/TLS/SASL, deployment smoke, rollback rehearsal and lint/advisory acceptance. Authenticated dashboard render after clean rebuild NOT PERFORMED. |

Counts remain **7/7 phases IMPLEMENTED**, **6/7 VERIFIED at development scope**, phase 7 **IMPLEMENTED / TESTING**, and **R01–R16/R18 = 17/17 implementation-scoped VERIFIED** with **17/18 including R17 BLOCKED — NO-GO**. FS-UAT-024/025 close development-level sidebar and static-asset defects without changing this count; authenticated browser confirmation remains open. Comprehensive SUPER_ADMIN and ADMIN dashboard audit matrices are in `docs/V2-FINAL-DELIVERY-REPORT.md` section 5; every owner cell there is PENDING.

### Current evidence IDs

| ID | Result recorded in this cycle |
|---|---|
| FS-UAT-019 | Reports summary `GROUP BY`/`ORDER BY` now use `t."riskLevel"::text`; live probe passed with 408 transactions, NGN 403 / USD 5 and no `42703`. |
| FS-ENH-001 | Simulator channel mix made independently configurable with presets/custom/100% validation, deterministic selection, persisted `channelMix`, audit metadata and accepted-ingestion counters. |
| FS-UAT-020 | Invalid, missing, non-finite, negative, out-of-range and non-100 mixes rejected at UI/API; 100/0 works; historical `NULL` displays `Not recorded`; 19 simulator tests PASS. |
| FS-UAT-021 | Controlled API run `cmwxio997008luq78q5vxd1jv`: invalid total 400, Bank Transfer 100/0, 2 accepted/published/scored, RUNNING→PAUSED→STOPPED. |
| FS-UAT-022 | Onboarding worker logs a redacted, bounded reason at most once per 30 seconds; observed reason was the transaction timeout only. |
| FS-UAT-023 | Docker engine restored after PC restart; `20261126140000_simulation_channel_mix` applied; 20 migrations current; API/web/scorer healthy from fresh builds. |
| FS-UAT-024 | Existing fix retained: no scroll-based active listener; `usePathname()` plus hash state with `hashchange`/`popstate`. Three regressions cover all five roles, every item, direct URLs, refresh, anchor clicks and history; `/tenant#escalations` selects Escalations, not Transactions. Browser confirmation NOT PERFORMED. |
| FS-UAT-025 | Stale build/server race and detached 3001 occupant removed; clean rebuild with no listener on 3001; one Next server from `apps/web` with `API_INTERNAL_URL=http://localhost:3300` served all referenced assets HTTP 200; server stopped and port free. Browser render NOT PERFORMED. |

Final-source verification at this checkpoint: API TypeScript/build PASS with **526 tests / 53 suites**, combined targeted API regression **31/31 PASS**, web TypeScript and clean rebuild PASS with **162 tests** and **44/44 targeted web regressions** (57/57 with `live-streaming.test.mjs`), ML **11 tests plus 5 subtests PASS**, `prisma validate` PASS, `migrate status` **20 migrations**, `pnpm audit --prod --audit-level=moderate` with no known production vulnerabilities, and full audit 0 HIGH / 4 MODERATE. One correctly configured Next server returned HTTP 200 for `/`, API health/readiness, scorer health and every referenced JS/CSS asset, including the previously reported chunk; it was stopped with port 3001 free and no Next/launcher process. The stale `RUNNING` run `cmwxgd2vu0005uqkocawu0ljs` was stopped without deleting its 100 records and later drained to SCORED; verification run `cmwxio997008luq78q5vxd1jv` is STOPPED; no simulation is active. Temporary probe scripts were removed. The final bounded benchmark remains 4.91 acceptance / 4.50 completed TPS with `sustainedTargetValidated=false`. Production GO remains BLOCKED.
