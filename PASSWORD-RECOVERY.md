# Password recovery

The 20261120_add_password_reset_tokens migration adds only User.authVersion and PasswordResetToken with its indexes and foreign key. It uses a five-second lock timeout inside a transaction. Do not run migrate reset.

POST /api/v1/auth/forgot-password accepts {email}. Eligible accounts must already be active and belong to an active organization, unless they are platform accounts. Responses remain generic for absent, inactive, limited and delivery-failure cases. Redis limits each email to three requests and each source IP to twenty requests per fifteen minutes. The frontend proxy currently shares its backend source IP, so that IP budget is shared by browser clients.

POST /api/v1/auth/reset-password accepts {token,password}. Tokens contain 256 random bits, expire after fifteen minutes and are stored as SHA-256 digests in PostgreSQL. Reset transactions lock the user, atomically consume the token, hash the password with Argon2, increment authVersion, invalidate other recovery tokens and append an audit record. Existing JWTs are rejected after a reset. Legacy JWTs with no version remain valid only while the account version is zero. Passwords follow the existing onboarding policy of 16–128 characters. Recovery never changes roles, tenant membership, approval or activation state.

The login screen links to /forgot-password. Email links use /reset-password#token; the page removes the fragment immediately and holds the token in memory. Reloading requires reopening the original link. Successful resets clear the browser authentication cookie.

## Development email capture

Without PASSWORD_RESET_EMAIL_ENDPOINT, non-production delivery captures encrypted mail in Redis for at most the token lifetime. No external messages are sent. From apps/api, in PowerShell, after requesting recovery in the UI and waiting a few seconds:

```powershell
Read-Host 'Account email' | pnpm exec tsx scripts/open-local-recovery.ts
```

The operator utility opens the captured link in the default browser without printing tokens or putting them in process arguments. It permits only loopback recovery links and refuses production mode. Redis access and JWT_SECRET must remain restricted; the encrypted delivery envelope derives a domain-specific encryption key from JWT_SECRET.

## Email gateway

Configure PASSWORD_RESET_PUBLIC_URL (or existing CORS_ORIGIN), PASSWORD_RESET_EMAIL_ENDPOINT, PASSWORD_RESET_EMAIL_FROM and PASSWORD_RESET_EMAIL_TOKEN. The gateway accepts POST JSON {from,to,subject,text} with bearer authorization and an Idempotency-Key header. HTTPS is mandatory except for a development loopback gateway. Never log request bodies. The receiver must deduplicate Idempotency-Key. Production mail is not sent until a gateway is configured. These settings were not added to the live environment.

Pending encrypted Redis messages retry after gateway failures until token expiry. Redis persistence is needed to survive Redis restarts; message loss requires another recovery request. Delivery is at least once, bounded by expiration, and depends on receiver deduplication. This implementation does not claim durable PostgreSQL email-outbox delivery or provider delivery receipts. Rotating JWT_SECRET invalidates outstanding encrypted recovery messages and JWTs.

## Verification

Run backend authentication unit tests and recovery-email.worker.spec.ts with local HTTP access; frontend proxy tests use node --test src/app/api/auth/recovery-contract.test.mjs from apps/web. TypeScript checks run in each app. The explicit rollback integration test uses the configured PostgreSQL database, synthetic users and real Redis capture:

```powershell
# apps/api; synthetic database writes are always rolled back
$env:RECOVERY_ROLLBACK_TEST = '1'
node --env-file=.env -r ts-node/register/transpile-only test/password-recovery.integration.ts
```

It exercises login/reset/session invalidation, expiration, consumed tokens and pending-account denial for all five roles without changing existing passwords. Redis is real, with a unique temporary namespace that is cleaned after testing; existing Redis keys are preserved. These are synthetic-account checks, not proof of manual login using the existing users' private passwords.

Verified 2026-11-21: 300 backend tests across 33 suites passed; 15 frontend recovery/invitation contract tests passed; API and frontend TypeScript checks and production builds passed. The backend suite used --forceExit because the wider test suite leaves open handles; it did not report failed tests. The initial sandbox blocked local HTTP tests and frontend output creation; reruns outside those restrictions passed. The live API health endpoint reports PostgreSQL and Redis connected, and the running frontend recovery proxy returns the expected generic response. Manual browser acceptance and external mailbox delivery have not been performed.
