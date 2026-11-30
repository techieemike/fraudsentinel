# Email-or-phone login — 2026-11-21

Status: IMPLEMENTED / TESTING. Manual browser acceptance and live SMS delivery remain pending.

## Existing implementation reused

Argon2 password verification, JWT authentication, database-backed role/tenant checks, authVersion session revocation, email-based password recovery, invitation provisioning, E.164 validation in tenant/member creation, and ordered onboarding contact verification already existed. User-level phone ownership binding and phone login did not exist. Direct administrator provisioning and platform bootstrap previously allowed a missing phone. The Viewer dashboard already used `Loading viewer dashboard...`; its file was not modified.

## Login and ownership contracts

POST /api/v1/auth/login accepts {identifier,password}; identifier can be email or international E.164 phone. Legacy {email,password} clients remain supported. Supplying both fields is rejected. Emails are trimmed and lowercased; phones are trimmed and must already include + and country code with no spaces/dashes. Country codes are never inferred. Invalid credentials, unverified phones, inactive/pending accounts and suspended organizations return the same 401 message. Existing JWT claims, roles, tenant membership and password hashes are preserved.

Phone login requires User.phone, phoneVerifiedNumber and phoneVerifiedAt to agree. Onboarding SMS verification now records this binding without activating pending users or bypassing MFA/approval. Existing active users of every role can visit /verify-phone or select Enable phone login from the shared account menu:

1. POST /api/v1/auth/phone/request, authenticated with the current JWT, accepts {phone,password}. It checks the current password and active account/tenant, reserves no unverified login identity, and queues delivery. Limits are three requests per user and per number, and twenty per backend source IP, per fifteen minutes.
2. POST /api/v1/auth/phone/confirm, authenticated, accepts {code}. Codes expire after five minutes and allow five guesses. Redis atomically consumes a valid challenge once. The code is bound to the authenticated user, target phone and authVersion. A database transaction locks/rechecks the user, sets the verified binding, increments authVersion and appends LOGIN_PHONE_VERIFIED. Existing sessions expire; sign in again with either identifier. Phone confirmation attempts are also limited.

The frontend proxy uses the current HTTP-only cookie, checks request origin and never exposes codes or JWTs in JSON. Confirmation clears the browser session cookie. Another tenant's session cannot confirm your challenge. Password recovery remains email-based, and the resulting new password works with either login identifier.

## Database and backup results

Applied only 20261121_email_phone_login through prisma migrate deploy. The migration adds two nullable fields, globally unique expression indexes on lower(btrim(email)) and btrim(phone), an E.164 check and a verification-to-phone binding check. Both indexes are valid/unique; both checks are validated. It uses BEGIN/COMMIT and SET LOCAL lock_timeout = '5s'. There is no data backfill, password rewrite or automatic verification. Expression indexes/checks are maintained in migration SQL; Prisma schema does not represent those expression indexes.

Fresh archive: database-backups/standard_pre_phone_login_20261121_090431.dump (105150 bytes). It was validated by reading the archive through pg_restore without connecting a restore target. Baseline: the same filename plus .baseline.json. An initial backup helper attempt failed before backup creation or migration execution; its unsupported .NET file API was corrected before retrying.

Before/after signatures of every original table and historical migration record matched, excluding only the two new nullable User fields and the newly applied migration row. Preserved counts: Organization 6, User 11, Transaction 106, Escalation 7, AuditLog 132, PasswordResetToken 1, Merchant 4, MerchantOwnership 1, Permission 61, InvestigationNote 4, PlatformSetting 3, AlertOutbox 4, NotificationLog 12. All previously empty tables remain empty. The 132 audit rows and one reset token were present at this task's baseline; they were not removed to match an earlier checkpoint. All 11 legacy users still have no phone and no verified-phone binding. Prisma schema validation and migration status passed. No reset, seed, deletion or historical migration edit was performed.

## SMS delivery and local acceptance

The live environment was not changed and no external SMS was sent. In development, the active-account flow captures an encrypted SMS in Redis for five minutes. Only a keyed digest of the challenge is used for verification; the delivery capture is encrypted using a domain-specific key derived from JWT_SECRET. Codes do not appear in HTTP responses, logs or audit metadata.

From apps/api in PowerShell, after requesting a code while signed in:

```powershell
Read-Host 'Account email' | pnpm exec tsx scripts/open-local-phone-code.ts
```

The local operator utility opens /verify-phone with the captured code in a URL fragment, without printing the code or putting it in process arguments. The page immediately removes the fragment and prefills the code. Use the same browser/profile and localhost hostname as the original login so its authentication cookie is available. The utility refuses production and externally enabled delivery. Redis/operator access must remain restricted.

Production requires PHONE_LOGIN_SMS_ENABLED=true, PHONE_LOGIN_SMS_ENDPOINT (HTTPS), PHONE_LOGIN_SMS_TOKEN (bearer credential for a non-loopback gateway) and a gateway implementing POST JSON {to,text}. The gateway bridges to the selected SMS provider and must suppress request-body/code logging. Missing production configuration fails closed. PHONE_LOGIN_PUBLIC_URL is optional for the local helper; it otherwise uses CORS_ORIGIN. Existing pending-user onboarding continues using its separate ONBOARDING_KEY and ONBOARDING_SMS_ENDPOINT/TOKEN/SENDER configuration and established worker. Paid provider selection, credentials, real SMS delivery and delivery receipts have not been configured or verified.

Limits: browser clients share the Next.js proxy's backend source IP budget. Redis availability is required for ownership verification; challenge loss requires a new request. Active-account SMS gateway failure returns 503 and invalidates that challenge; the user must request another code within the limits. No real-world phone ownership is claimed for synthetic capture tests. Existing email-only users must explicitly verify a real number before phone login works.

## Automated verification

- Backend: 328 tests across 35 suites passed. The wider Jest suite uses --forceExit for existing open handles; no failed tests were hidden.
- Frontend: 32 login, verification-proxy, recovery and invitation contract tests passed, including both identifiers and all five role destinations.
- API/frontend TypeScript checks and both production builds passed.
- PostgreSQL + real Redis rollback integration covers all five roles: legacy email and normalized email login; registered-but-unverified phone rejection; current-password authorization; encrypted local SMS; incorrect/exhausted/expired/replayed codes; cross-tenant code rejection; concurrent single-use confirmation; verified-phone login; old-session revocation; password-reset compatibility; inactive/pending accounts; suspended synthetic tenants; database-enforced global email/phone uniqueness across tenants. All database fixtures roll back and only a unique test Redis namespace is cleaned.
- Running API health reports PostgreSQL/Redis connected. Frontend renders the new login label and /verify-phone returns HTTP 200. Unsigned verification requests return HTTP 401. These checks do not substitute for interactive browser acceptance or existing users' private-password login tests.

Reproduce from apps/api in PowerShell:

```powershell
$env:PHONE_LOGIN_ROLLBACK_TEST = '1'
node --env-file=.env -r ts-node/register/transpile-only test/email-phone-login.integration.ts
# Legacy missing-phone/password recovery regression:
$env:RECOVERY_ROLLBACK_TEST = '1'
node --env-file=.env -r ts-node/register/transpile-only test/password-recovery.integration.ts
```

## Exact browser acceptance checklist

1. Open http://localhost:3001. Confirm Email address or phone number, password visibility/loading states and Forgot Password remain available.
2. For each role, sign in with its existing email/password. Verify destinations: SUPER_ADMIN /dashboard, ADMIN /tenant, ANALYST /analyst, MERCHANT_OWNER /merchant, VIEWER /viewer. Confirm the Viewer loading text remains Loading viewer dashboard....
3. While signed in, open Enable phone login or http://localhost:3001/verify-phone. A local/national-format number must be rejected. An incorrect current password must not issue a challenge.
4. Request a code for an owned, globally unused E.164 number with the correct current password. In another signed-out session, phone login must still fail before confirmation. For local testing, use the PowerShell inbox command above; no real SMS is expected.
5. Enter an incorrect code, then the captured code. Confirm success requires signing in again, the old session cannot access protected APIs, and the same code cannot be reused.
6. Sign in with the verified phone and unchanged password. Verify the same role destination, tenant and permitted data as email login. Repeat with email, including mixed case and surrounding whitespace. National-format and unknown numbers or incorrect passwords must fail generically.
7. Repeat ownership/login checks for all five roles using distinct owned numbers. Attempt another user's reserved number; it must not be reassigned. A code obtained by one account must not work in another account/session.
8. Request a new code and wait over five minutes; it must fail. Request another and submit five wrong codes; the correct code must then fail. Respect request limits before retrying.
9. Use controlled test accounts to check inactive, pending and suspended-tenant rejection with both identifiers. Do not change live organizations merely to test this; synthetic automated tests already cover these states.
10. Exercise Forgot Password for a controlled test account. After reset, only the new password must work with email and verified phone, and old sessions must be rejected.
11. Confirm tenant/member creation still requires phone and email. New pending accounts remain unable to log in after contact verification until existing onboarding activation requirements are satisfied. Do not create unwanted live test tenants.

## Files changed for this feature

Existing files modified (all backed up before editing):

- apps/api/prisma/schema.prisma
- apps/api/prisma/bootstrap-admin.ts
- apps/api/src/auth/auth.controller.ts
- apps/api/src/auth/auth.module.ts
- apps/api/src/auth/auth.service.ts
- apps/api/src/auth/auth.service.spec.ts
- apps/api/src/onboarding/contact-verification.service.ts
- apps/api/src/onboarding/contact-verification.service.spec.ts
- apps/api/src/users/dto/provision-tenant-admin.dto.ts
- apps/api/src/users/users.controller.spec.ts
- apps/web/src/app/page.tsx
- apps/web/src/app/profile-dropdown.tsx
- apps/web/src/app/api/auth/login/route.ts
- PROJECT_PROGRESS.md

New files:

- apps/api/prisma/migrations/20261121_email_phone_login/migration.sql
- apps/api/src/auth/login-identifier.ts
- apps/api/src/auth/login-identifier.spec.ts
- apps/api/src/auth/phone-verification.controller.ts
- apps/api/src/auth/phone-verification.service.ts
- apps/api/src/auth/phone-verification.service.spec.ts
- apps/api/scripts/phone-login-preflight.cjs
- apps/api/scripts/open-local-phone-code.ts
- apps/api/test/email-phone-login.integration.ts
- apps/web/src/app/api/auth/phone/[action]/route.ts
- apps/web/src/app/api/auth/phone/phone-contract.test.mjs
- apps/web/src/app/api/auth/login/login-contract.test.mjs
- apps/web/src/app/verify-phone/page.tsx
- scripts/apply-email-phone-login.ps1
- EMAIL-PHONE-LOGIN.md

Generated Prisma Client/build outputs and timestamped .phone-login-*.backup files are verification/backup artifacts. Pre-existing staged, unstaged and untracked work was preserved; the full working-tree diff contains unrelated earlier changes and is not this feature's change list.

## Phone-verification repair checkpoint — 2026-11-21

The reported Authentication unavailable message came from the proxy's catch-all branch, which previously treated transport failure, non-JSON upstream responses and response/cookie handling failures identically. The exact original thrown exception was not retained, so it is not possible to attribute that historical request conclusively to one branch. Current backend TypeScript initially passed; the seven reported stale-client errors did not reproduce. Prisma was nevertheless validated and regenerated safely, including explicit checks for authVersion, phone-verification fields and the passwordResetToken delegate. A historical API startup trace showed an invalid class-level Header decorator; current source already has correct method-level decorators.

A live Nest watcher was found rebuilding/restarting the API while client/build verification ran. Stopping only its child allowed the watcher to restart it; a replacement instance then failed with EADDRINUSE on 3300. The verified watcher tree was stopped, Prisma regenerated, and one clean compiled API instance restored on 3300. No environment values, ports, schema or existing credentials were changed. The restored API reports PostgreSQL and Redis connected; frontend/verification page return 200 on localhost:3001. This operational repair is verified; the historical browser exception itself was not independently reproduced after the clean rebuild.

Code fixes:

- Proxy distinguishes an invalid backend response from unreachable service, preserves API error statuses, gives safe sign-in/recovery guidance, and explicitly expires the root HTTP-only authentication cookie after successful confirmation.
- A successful database verification/audit/session-version transaction stays successful if optional Redis inbox cleanup fails afterward. The encrypted inbox still expires; the OTP has already been consumed. This is covered by a regression test.
- Verification UI checks session availability, clears sensitive fields on expiration and guides the user back to email sign-in. Wrong current-password errors remain retryable instead of falsely expiring the session.
- Local helper verifies the capture against the current unexpired, unexhausted, account/version-bound challenge. It no longer opens stale or consumed codes. Default browser opening remains available. Explicit terminal display is permitted only with --print-code AND NODE_ENV=development; production rejection was executed and passed before database access.

For convenient local verification, while signed in at localhost:3001, request a code at /verify-phone. From apps/api in your own PowerShell terminal:

```powershell
# Default: open the captured code in the same browser/profile used for login.
Read-Host 'Account email' | pnpm exec tsx scripts/open-local-phone-code.ts

# Optional explicit terminal display, development only. Never use in shared logs or production.
$env:NODE_ENV = 'development'
Read-Host 'Account email' | pnpm exec tsx scripts/open-local-phone-code.ts --print-code
```

Do not copy a code into chat or application logs. The API never returns OTPs. Existing five-minute expiry, five-guess cap, single-use confirmation, request limits, tenant restrictions and pending-account restrictions remain enforced. No production SMS was sent or configured.

Executed repair verification: 329 backend tests across 35 suites passed; 40 frontend contract/form tests passed; Prisma validation and generation passed; API/web TypeScript checks and production builds passed. The wider backend suite still uses --forceExit for pre-existing open handles. Initial isolated full-stack harness attempts failed origin checks because Next normalized the test hostname to localhost; the harness was corrected to use localhost consistently, without changing application CSRF protection. One stalled isolated attempt was stopped, allowing PostgreSQL to roll back its fixtures. Final real-network checks passed.

The new full-stack test runs a real production Next server and real Nest server on ephemeral loopback ports, forwarding actual HTTP requests/cookies through the proxy. Its authenticated requests use real PostgreSQL fixtures and real namespaced Redis, not mocked HTTP or database results. For every role it verifies email login, unverified-phone rejection, code issuance/capture, confirmation, stored phone binding/authVersion, cookie expiry, old-session rejection, phone login with the same password, correct redirect selection, replay rejection and logout. Synthetic database writes are rolled back; before/after signatures of every original table match. This verifies the actual proxy/API path without changing an existing user's password or phone.

```powershell
# apps/api; build apps/web first so its production route bundle is available.
$env:PHONE_STACK_ROLLBACK_TEST = '1'
node --env-file=.env -r ts-node/register/transpile-only test/phone-verification.e2e.ts
```

The separate email-phone-login and password-recovery integration runners remain the security and legacy regression checks. Migration status is up to date (12 migration directories); no additional migration was created or applied for this repair. Preserved current counts: organizations 6, users 11, transactions 106, escalations 7, audit logs 132. Existing passwords, phone identities and audit history were not modified by the tests.

Files changed in this repair (distinct from the earlier implementation list above):

- apps/web/src/app/api/auth/phone/[action]/route.ts
- apps/web/src/app/api/auth/phone/phone-contract.test.mjs
- apps/web/src/app/verify-phone/page.tsx
- apps/web/src/app/verify-phone/verification-form.test.mjs (new)
- apps/api/src/auth/phone-verification.service.ts
- apps/api/src/auth/phone-verification.service.spec.ts
- apps/api/scripts/open-local-phone-code.ts
- apps/api/test/phone-verification.e2e.ts (new)
- EMAIL-PHONE-LOGIN.md
- PROJECT_PROGRESS.md

Manual acceptance: sign in with email at localhost:3001; open Enable phone login; enter an owned unused E.164 phone and current password; request a code; use one of the explicit local helper commands; enter the code and click Verify phone; confirm the success message and sign-in requirement; sign in using that phone and unchanged password; verify the expected role destination; log out and confirm protected access requires signing in again. Repeat for SUPER_ADMIN (/dashboard), ADMIN (/tenant), ANALYST (/analyst), MERCHANT_OWNER (/merchant) and VIEWER (/viewer). Use the extended negative-case checklist above for wrong/expired/replayed codes, duplicate phones, tenant restrictions and password reset. Browser interaction remains for your acceptance; live provider SMS delivery remains unconfigured.

## Profile phone-login status correction — 2026-11-21

Root cause: ProfileDropdown always rendered the Enable phone login link; neither its props nor the authenticated-user response included persisted phone-verification status. It could not distinguish verified users from unverified users.

The login response and database-backed JWT strategy now expose phoneLoginEnabled. The shared calculation requires a canonical E.164 phone, matching persisted phoneVerifiedNumber and non-null phoneVerifiedAt. The strategy re-reads those fields from PostgreSQL for /auth/me; it does not read a status claim from the JWT or accept a client flag. Only the resulting boolean is returned, with no phone-verification fields, OTPs, hashes or extra JWT claims. Existing Next login/me proxies already forward the authenticated user object, so no proxy modification was needed.

All five dashboard user types and ProfileDropdown calls carry the field. Explicit false renders the existing verification link. Explicit true renders a non-clickable, aria-disabled Phone login enabled indicator. Missing/malformed status renders a non-clickable Phone login status unavailable indicator, never an enabled claim. Fresh login and /auth/me therefore reflect the persisted binding after verification. Existing authorization, authVersion checks, password recovery and logout behavior are unchanged.

Verified: 337 backend tests across 35 suites; 48 frontend contract/render/form tests; API/frontend TypeScript checks; both production builds. The wider backend suite still uses --forceExit for existing open handles. The actual Next -> Nest -> PostgreSQL/Redis integration passed all five roles, asserting false in initial login and /auth/me, true after phone verification and fresh phone/email login, protected-session invalidation and logout. Its synthetic fixtures rolled back, and every original database table signature matched the pre-test snapshot. The rebuilt API was reloaded on 3300 and reports database/Redis connected; frontend remains available on localhost:3001. No schema migration or database record change was needed for this correction.

Exact files modified for this correction:

- apps/api/src/auth/login-identifier.ts
- apps/api/src/auth/auth.service.ts
- apps/api/src/auth/auth.service.spec.ts
- apps/api/src/auth/auth.controller.ts
- apps/api/src/auth/auth.controller.spec.ts
- apps/api/src/auth/jwt.strategy/jwt.strategy.ts
- apps/api/src/auth/jwt.strategy/jwt.strategy.spec.ts
- apps/api/test/phone-verification.e2e.ts
- apps/web/src/app/profile-dropdown.tsx
- apps/web/src/app/profile-dropdown.test.mjs (new)
- apps/web/src/app/dashboard/page.tsx
- apps/web/src/app/tenant/page.tsx
- apps/web/src/app/analyst/page.tsx
- apps/web/src/app/merchant/page.tsx
- apps/web/src/app/viewer/page.tsx
- EMAIL-PHONE-LOGIN.md
- PROJECT_PROGRESS.md

Manual acceptance for this correction:

1. At localhost:3001, sign out and sign in again with your already verified phone and existing password. Open the Viewer profile dropdown: Phone login enabled must be visible, non-clickable, with no Enable phone login link. Do not repeat verification for that account.
2. Sign in using the same account's email; the dropdown must show the same enabled status.
3. With an existing unverified test account, verify that Enable phone login is a working /verify-phone link. After completing verification and signing in again, it must become the non-clickable enabled indicator.
4. Repeat the verified/unverified checks for SUPER_ADMIN, ADMIN, ANALYST and MERCHANT_OWNER. Automated coverage already exercises all five roles without altering existing accounts.
5. Confirm Sign out still ends browser access and protected pages require signing in again. Refresh an existing open dashboard to load the newly added response field; older in-memory user objects may initially show status unavailable.

No remaining known implementation issue was found in these checks. Interactive browser acceptance remains manual; external SMS-provider configuration is unchanged and outside this UI correction.
