# Task 3 of 40 · Secure onboarding cutover

## Schema and verification

The additive Prisma migration `20261126120000_secure_onboarding` creates four
tables and three enums. It leaves existing organization and user columns and
values intact. Pending accounts continue to use the existing
`User.activationStatus` and `User.isActive` authentication gates. The more
specific onboarding stages live on the registration row.

Tenant-scoped composite foreign keys tie the invitation target, registration,
and delivery job to their organization. A database check prevents team and
individual invitations from assigning privileged roles. The migration has a
five-second lock timeout and wraps its changes in a transaction.

An isolated PostgreSQL transaction exercised the full migration SQL, a
20-capacity team record, and rejection of an ADMIN team invitation. Organization
and user fingerprints matched before and after the DDL. The transaction rolled
back and the onboarding table was confirmed absent afterward.

## Cutover and rollback

Apply this migration to the unified database only with explicit approval.
Before deployment, verify it is the only pending migration and validate a
fresh recovery archive. Regenerate the Prisma client while the Windows engine
file is free, then restart and confirm legacy login and health. Keep unfinished
onboarding API and delivery paths disconnected from the running application.
An execution failure rolls back the DDL. After a successful deployment, the
legacy application can run with the additive schema. Leave the new tables
intact across application rollback so onboarding records are retained.

## Service design and delivery

- The initial invitation is bound to the designated administrator and uses a
  24-hour expiry. Its producer can write the encrypted email job and audit
  entry in the caller's existing transaction.
- Invitation records contain SHA-256 token digests. The delivery queue needs
  the link to send the email, so it temporarily holds an authenticated,
  encrypted envelope. The future worker must clear this envelope after
  acceptance, revocation, or expiry. Link fragments keep tokens out of HTTP
  request URLs.
- Individual registration locks its invitation and permanently claims its
  single slot. Team registration locks the invitation and reserves capacity for
  up to one hour, bounded by invitation expiry. Expired incomplete sessions
  free their slot. Completed registrations continue to count. Expired pending
  account recovery and final approval will require the later onboarding stages.
- Separate keyed OTP digests bind verification to registration and channel.
  Authenticator secrets use AES-GCM and TOTP verification supports a
  monotonic last-used counter. Live OTP and MFA transitions and recovery-code
  consumption still need implementation and integration tests.
- No production provider is selected. Email can use a managed transactional
  API or an existing SMTP relay. SMS can use a programmable messaging API or
  an existing organizational gateway. Managed APIs need provider credentials,
  sender verification, and usually usage-based billing. An existing relay or
  gateway needs approved credentials and a verified sender. Country-specific
  SMS pricing, coverage, and sender registration should be verified before
  selecting a provider. No credentials or external delivery were configured.
- The email adapter posts JSON `{from,to,subject,text,html}` to
  `ONBOARDING_EMAIL_ENDPOINT` using the outbox ID as `Idempotency-Key`. A
  production gateway must deduplicate on this key, return success only after
  acceptance, and provide its own verified sender and delivery handling.
  Configure `ONBOARDING_EMAIL_FROM` and `ONBOARDING_EMAIL_TOKEN` for an
  authenticated HTTPS gateway. Loopback HTTP is accepted only outside
  production. The Jest loopback test supplies a capture server with no relay.
  HTTP success means gateway acceptance. There is no recipient receipt yet.

## API integration

Set a random 32-byte hexadecimal `ONBOARDING_KEY` and the trusted
`ONBOARDING_PUBLIC_URL` before creating an organisation. Initial-admin
invitation issuance and the outbox write are part of the organisation
transaction. Missing configuration aborts that transaction with HTTP 503.
The outbox worker stays off until its email endpoint is configured. These
values belong in the deployment's secret/configuration store.

- `POST /api/v1/tenants` returns the queued invitation ID and expiry along with
  the organisation.
- `POST /api/v1/onboarding/invitations` creates a member link for the
  authenticated tenant administrator.
- `GET /api/v1/onboarding/invitations/:id` returns scoped status, delivery
  attempts, and registrations started. `POST /api/v1/onboarding/invitations/:id/revoke`
  revokes the issuing administrator's member link.
- `POST /api/v1/onboarding/inspect` and `POST /api/v1/onboarding/register`
  accept the token in the request body. Responses include `Cache-Control:
  no-store`, and Redis limits attempts by source IP. A registration returns an
  onboarding session token and `EMAIL_VERIFICATION`. It never issues a login JWT.

The public registration route now supports email and SMS contact verification.
It queues codes with a five-minute maximum age, five attempts, and a 60-second
resend cooldown. Configure the SMS gateway with `ONBOARDING_SMS_ENDPOINT`,
`ONBOARDING_SMS_FROM`, and for HTTPS `ONBOARDING_SMS_TOKEN`. Use the same
idempotency header and JSON contract as email. SMS jobs carry plain-text
content and a bound E.164 recipient. Loopback capture is for development only.

The UI keeps the onboarding session in memory; refreshing after registration
currently requires a replacement or future recovery workflow. Authenticator
enrollment, MFA login, recovery and approval are still pending. Keep real
delivery disabled until recipients can complete onboarding. Manual user
creation retains its prior behavior until the Tenant Administrator invitation
interface replaces it.
