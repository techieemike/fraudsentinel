# V2 testing guide

Run the exact commands in `../V2-VERIFICATION.md`. The final recorded results
were 510 API tests across 53 suites, 131 web tests, both TypeScript checks and
both production builds passing.

Test files are deliberately colocated with their areas:

- `apps/api/src/rules`, `apps/api/src/reports` and `apps/api/src/rules-reports.rbac.spec.ts` cover service, contract, evaluation and endpoint RBAC.
- `apps/api/src/transactions` covers worker escalation and null-payload handling.
- `apps/web/src/app/api/rules` and `apps/web/src/app/api/reports` cover BFF allowlists, session forwarding and upstream status preservation.
- `apps/web/src/app/rule-management.test.mjs` and `report-management.test.mjs` cover role-aware rendering, dry-run and bounded CSV behaviour.
- `web-test-files.txt` is the authoritative full web test list.

Do not claim visual browser acceptance from component rendering. Manual
desktop/mobile checks remain a release gate in `../V2-DEPLOYMENT-READINESS.md`.
