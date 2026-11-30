# V2 least-privilege summary

| Role | Rules | Reports | Analytics / telemetry |
|---|---|---|---|
| `SUPER_ADMIN` | Manage/test for an explicitly targeted tenant; platform aggregate reads otherwise. | Summary and CSV for platform aggregate or selected tenant; no case detail. | Platform or selected-tenant aggregates only. |
| `ADMIN` | Manage/test inside own tenant. | Summary and CSV inside own tenant. | Own tenant. |
| `ANALYST` | Read and stateless dry-run test; no writes. | Summary only; no CSV. | Own tenant where existing dashboard permission allows. |
| `MERCHANT_OWNER` | None. | Summary limited to owned merchants; no CSV. | No platform analytics; only owned merchant records where authorised. |
| `VIEWER` | Read only. | Summary only; no CSV. | Own tenant read-only where authorised. |

BFF routes forward only allowlisted fields, use the server-held session, preserve
upstream 401/403 responses, and set `Cache-Control: no-store`. Backend services
force tenant scope in SQL predicates, so body/query `orgId` overrides cannot
escape the authenticated scope. Exports cap at 10,000 rows and omit
`rawPayload` and `aiExplanation`; formula-prefix cells are escaped.

XAI and case detail are never included in platform aggregates. Tenant
explanation access still requires transaction authorisation and merchant
ownership. See `../V2-FEATURE-MATRIX.md` for evidence references.
