# V2 architecture note

The Next.js App Router application in `apps/web` is both the user interface and
the browser-facing backend-for-frontend. It holds operational sessions in
HTTP-only cookies and proxies only explicit allowlisted fields to the NestJS API
in `apps/api`. No client-supplied bearer token or credential is trusted by the
BFF.

The API owns all authorisation. Guards authenticate the session/JWT; services
apply tenant, merchant and platform scope to every query. Analytics, telemetry,
rules and reports return aggregates or scoped records with explicit definitions
and provenance. `SUPER_ADMIN` may select a tenant for aggregate narrowing but
never receives tenant case content or XAI evidence.

Rules are additive (`FraudRule` plus `rules.*` permissions) and the worker injects
rule outcomes after model scoring. Rules may only preserve or escalate decisions;
`BLOCK` wins over `REVIEW`; no rule can produce `ALLOW`.

Streaming, ML artifacts and explanations remain in their existing components:
KafkaJS ingestion/worker in the API, Python hybrid scorer in `apps/ml-service`,
and the restricted XAI workspace package. V2 does not replace those mechanisms.
See `../V2-FEATURE-MATRIX.md` for requirement traceability and the root
`README.md` for local startup.
