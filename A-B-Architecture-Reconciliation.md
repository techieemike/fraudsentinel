# FRAUDSENTINEL: A+B ARCHITECTURE RECONCILIATION REPORT

**Current state:** `feature/tenancy-layer` branch, staged 492 paths (101 A + 37 M + 354 D)
**Architecture directive:** A = canonical foundation (preserve original fraud detection platform), B = governance enhancement (integrate into A, not replace)

---

## 1. A Components to Preserve (Canonical Foundation)

| Category | Key Directories/Files | Count (from backup) | Significance |
|----------|----------------------|---------------------|-------------|
| **NestJS Fraud API** | `apps/api/src/` core modules | 52 files | The fraud detection engine, API routes, NestJS bootstrap |
| **Python ML Service** | `apps/ml-service/` | 59+ files (50 dirs + 67 zip entries) | XGBoost, LightGBM, GraphSAGE models, data pipelines, training/eval scripts |
| **Kafka Stream Processor** | `apps/stream-processor/` | Full TypeScript service | Real-time fraud stream processing |
| **Transaction Generator** | `services/transaction-generator/` | Full JS simulation | Transaction creation and simulation pipeline |
| **Original Frontend** | `apps/web/` (majority of files) | ~150+ pages/components | User interface, dashboards, API contracts |
| **Infrastructure** | `infrastructure/` | Dockerfiles, Caddyfile, monitoring configs | Deployment, networking, observability |
| **Tests & Benchmarks** | `apps/*/test/`, `apps/*/__tests__/`, `ml-*.py`, `bench-*.js`, `profile_ml*.py` | 20+ test/spec files | Validation, performance profiling |
| **Documentation** | `docs/` (legacy root scaffold + full docs) | 30+ doc files | Engineering decisions, requirements, architecture |
| **Package Configs** | `packages/`, `tsconfig*.json`, `pnpm*.yaml`, `package.json` | 30+ config files | Shared ESLint, TS configs, workspace setup |
| **SQL & Scripts** | `*.sql`, `hist.sql`, `orgbackfill.sql`, `*.js` scripts | 15+ SQL + 15+ JS scripts | Database operations, benchmarks, data generation |

---

## 2. B Components to Integrate (Governance Enhancement)

| Category | Key Directories/Files | Purpose |
|----------|----------------------|---------|
| **Authentication** | `apps/api/src/auth/` guard/strategy patterns | Argon2/JWT, JWT strategy, permission guards |
| **Tenant Management** | `apps/api/src/tenants/` (101st addition) | Tenant dto, controller, module, service, specs |
| **User Management** | `apps/api/src/users/` (partially added) | User dto with tenant awareness, controller, module, service |
| **Role/Permission Guards** | Auth decorator/guard files | Role-based access control, permission guards |
| **Platform Administration** | `apps/api/src/platform-settings/` (101st addition) | Platform settings dto, controller, module, service, specs |
| **Tenant-Scoped Services** | New service patterns | Services scoped to tenant organization |
| **Audit Logging** | New audit-logs API routes | Audit log query, controller, module, service, dto |
| **Governance Dashboards** | New web API routes + `eslint.config.mjs` | `/api/tenant/`, `/api/platform-settings/`, `/api/auth/` routes |
| **Integration APIs** | New NestJS routes under `apps/web/src/app/api/` | Login, logout, me, session-expired, tenant/reactivate, tenant/route, users/[id]/activate/deactivate |

---

## 3. Conflicts Requiring Reconciliation

| Area | Conflict | Required Action |
|------|----------|-----------------|
| **Prisma schemas** | B adds `platform_settings`, `tenant` relationships; A has existing `user`, `organization` models | MERGE: Add B entities/relationships to A's Prisma schema without removing A models |
| **User/organization/tenant relationships** | A has `user↔organization`; B adds `user↔tenant↔organization` | MERGE: Extend A's user model with tenant_id, add Tenant model, preserve organization |
| **Authentication/authorization** | A has JWT strategy/guards; B adds Argon2 + enhanced JWT + role/permission guards | INTEGRATE B's Argon2/JWT INTO A's existing auth system (not replace) |
| **NestJS modules** | B adds tenant/module/platform-settings/module; A has auth/module/health/module/etc. | MERGE: Add B modules to A's app structure, preserve A modules |
| **Package versions/dependencies** | B introduces new packages (argon2, @neon/auth, etc.) | UPDATE: Add B deps to A's package.json, resolve compatibility |
| **API prefixes/ports** | B uses `/api/tenant/`, `/api/platform-settings/`; A has existing `/api/` prefixes | MERGE: Prefix B routes under `/api/`, preserve A's existing route structure |
| **Frontend routing/API contracts** | B adds new API routes + `eslint.config.mjs`; A has full frontend | MERGE: Extend A's frontend with B routes, preserve A pages/components |
| **Docker/infrastructure config** | B adds `docker-compose.yml`; A has individual Dockerfiles | MERGE: Extend A's Dockerfiles with B services, use B's compose for dev |
| **Environment variables** | B adds new env vars for tenant/platform; A has existing vars | UPDATE: Add B vars to A's .env/.env.local, preserve existing |

---

## 4. Staged Deletions That Must Be Reversed

**Critical A components being deleted by the B snapshot (354 staged D entries). These MUST be reversed to preserve A:**

### Core A Foundation (MUST REVERSE)

| # | Deleted Paths | Count | Reason |
|---|--------------|-------|--------|
| 1 | `apps/ml-service/` | ~59 files | **CRITICAL** - Complete Python ML service deletion removes XGBoost, LightGBM, GraphSAGE models and pipelines. Must be preserved as A foundation. |
| 2 | `apps/api/src/admin/` | ~15 files | Admin module (controllers, modules, services) - core fraud management functionality. |
| 3 | `apps/api/src/alerts/` | ~25 files | Alert system (controller, dto, module, service, brevo/high-risk/medium-risk services). |
| 4 | `apps/api/src/auth/` | ~45 files | Authentication ( dto, strategy, guards, roles, permissions, jwt.strategy). BUT: Integrate B's Argon2/JWT INTO A's auth, not keep deleted A auth. |
| 5 | `apps/api/src/dashboard/` | ~30 files | Dashboard UI and pages - core user-facing interface. |
| 6 | `apps/api/src/demo/` | ~10 files | Demo module (controller, module, service). |
| 7 | `apps/api/src/fraud-rings/` | ~15 files | Fraud rings module (controller, module, service). |
| 8 | `apps/api/src/health/` | ~10 files | Health check module (controller, module, service). |
| 9 | `apps/api/src/merchants/` | ~15 files | Merchant module (controller, module, service). |
| 10 | `apps/api/src/common/` | ~15 files | Common interceptors, decorators, filters, services. |
| 11 | `apps/api/src/metrics/` | ~10 files | Metrics interceptor, module, service. |
| 12 | `apps/api/src/stream/` | ~10 files | Stream processor service. |
| 13 | `apps/api/src/transactions/` | ~20 files | Transaction services (high-risk, medium-risk, controller, module). |
| 14 | `apps/api/src/users/` | ~25 files | User services (partially overlapped by B's tenant/user additions). |
| 15 | `apps/stream-processor/` | ~40 files | TypeScript stream processor service - real-time fraud stream. |
| 16 | `apps/web/` (most files) | ~100+ files | **CRITICAL** - Original frontend: pages, components, layouts, CSS, configs. Most deleted; only AGENTS.md, eslint.config.mjs, new routes, favicon.svg added. |
| 17 | `infrastructure/docker/Dockerfile.api` | 1 file | API Dockerfile. |
| 18 | `infrastructure/docker/Dockerfile.generator` | 1 file | Generator Dockerfile. |
| 19 | `infrastructure/monitoring/` | 5+ files | Grafana/Prometheus dashboards and data sources. |
| 20 | `docs/` (all legacy) | 30+ files | All legacy documentation - engineering decisions, requirements, architecture, data model. |
| 21 | `docs/legacy-root-scaffold/` | 30+ files | Complete A-generation scaffold - _root-.env.example, _root-.gitignore, _root-README.md, create_dirs.ps1, docker-compose.dev.yml, etc. |
| 21 | `scripts/smoke-test.js, stream-e2e.js, validate_sample.py` | 3 files | A's test and smoke scripts. |
| 21 | `scripts/validate_sample.py` | 1 file | Sample validation script. |
| 21 | `packages/eslint-config/` | 6 files | All shared ESLint configs (base, nextjs, react-internal, etc.). |
| 21 | `uv.lock` | 1 file | Dependency lock file. |
| 21 | `hist.sql, orgbackfill.sql, check_*.sql, insert_*.sql, list_*.sql, delete_*.sql, cleanup_*.sql` | 15+ SQL files | Database operation scripts. |
| 21 | `profile-hotpath.js, profile_ml2.py, profile_ml3.py` | 3 files | ML profiling/hotpath analysis scripts. |
| 21 | `persist-bench.js` | 1 file | Benchmark script. |
| 21 | `data/sample-transactions.json` | 1 file | Sample transaction data. |
| 21 | `check_demo.sql, check_txns.sql` | 2 SQL files | SQL check scripts. |
| 21 | `ml-verify.js, ml-bench.js` | 2 files | ML verification/benchmark scripts. |
| 21 | `bench-kafka.js, concurrent-bench.js, count_txn.js` | 3 files | Benchmark/kakai scripts. |
| 21 | `sample-offsets.sh, sample-stream.js` | 2 shell scripts | Sample data offset/stream scripts. |

### B Integrate (Keep Additions, Not Delete A)

| # | Added/Modified Paths | Count | Action |
|---|---------------------|-------|--------|
| 1 | `apps/api/src/tenants/` | 10+ files | **KEEP** - Tenant module is pure B governance enhancement. |
| 2 | `apps/api/src/platform-settings/` | 10+ files | **KEEP** - Platform settings are pure B governance. |
| 3 | `apps/api/src/redis/` | ~5 files | **KEEP** - Redis module is B integration. |
| 4 | `apps/web/src/app/api/` (new routes) | ~20 routes | **KEEP** - New auth/platform/tenant/user API routes. |
| 5 | `apps/web/eslint.config.mjs` | 1 file | **KEEP** - New ESLint config. |
| 6 | `apps/web/public/file.svg, file-text.svg` | 2 assets | **KEEP** - New assets. |
| 7 | `infrastructure/docker/docker-compose.yml` | 1 file | **KEEP** - New dev compose. |
| 8 | 5 new integration scripts (`scripts/provision-*.integration.ps1`, `scripts/test-*.integration.ps1`) | 5 files | **KEEP** - B governance provisioning/tests. |
| 9 | `package.json, pnpm-lock.yaml, pnpm-workspace.yaml` modifications | 3 files | **KEEP** - B dependency/package updates. |
| 10 | `apps/api/prisma/migrations/` new migrations | 6 files | **KEEP** - B schema migrations. |
| 11 | `apps/api/prisma/schema.prisma` modifications | 1 file | **KEEP** - B schema additions (platform_settings, tenant). |
| 12 | `apps/api/tsconfig.build.json, tsconfig.json` modifications | 2 files | **KEEP** - B TypeScript config updates. |
| 13 | `apps/web/tsconfig.json` modification | 1 file | **KEEP** - Web TS config. |

---

## 5. Integration Manifest (File-Level Classification)

| Path | Classification | Reason |
|------|---------------|--------|
| `apps/api/src/admin/` | **REVERSE DELETION** | Core A admin module; must be preserved |
| `apps/api/src/alerts/` | **REVERSE DELETION** | Core A alert system; must be preserved |
| `apps/api/src/auth/` | **REVERSE + INTEGRATE** | Delete A auth, INTEGRATE B Argon2/JWT into preserved A auth structure |
| `apps/api/src/dashboard/` | **REVERSE DELETION** | Core A dashboard; must be preserved |
| `apps/api/src/demo/` | **REVERSE DELETION** | Core A demo module; must be preserved |
| `apps/api/src/fraud-rings/` | **REVERSE DELETION** | Core A fraud rings; must be preserved |
| `apps/api/src/health/` | **REVERSE DELETION** | Core A health checks; must be preserved |
| `apps/api/src/merchants/` | **REVERSE DELETION** | Core A merchant module; must be preserved |
| `apps/api/src/common/` | **REVERSE DELETION** | Core A shared utilities; must be preserved |
| `apps/api/src/metrics/` | **REVERSE DELETION** | Core A metrics; must be preserved |
| `apps/api/src/stream/` | **REVERSE DELETION** | Core A stream processor; must be preserved |
| `apps/api/src/transactions/` | **REVERSE DELETION** | Core A transaction handling; must be preserved |
| `apps/api/src/users/` | **REVERSE + MERGE** | Delete A users, MERGE B tenant-aware user management |
| `apps/ml-service/` | **REVERSE DELETION (CRITICAL)** | **Complete Python ML service** - must be preserved as A foundation |
| `apps/stream-processor/` | **REVERSE DELETION** | TypeScript stream processor; must be preserved |
| `apps/web/` (most files) | **REVERSE DELETION (CRITICAL)** | **Original frontend** - must be preserved and extended with B routes |
| `infrastructure/docker/Dockerfile.api` | **REVERSE DELETION** | A's API Dockerfile |
| `infrastructure/docker/Dockerfile.generator` | **REVERSE DELETION** | A's generator Dockerfile |
| `infrastructure/monitoring/` | **REVERSE DELETION** | A's monitoring configs |
| `docs/` (all legacy) | **REVERSE DELETION → ARCHIVE** | Move to archive; preserve as reference |
| `docs/legacy-root-scaffold/` | **REVERSE DELETION → ARCHIVE** | Complete A scaffold archive |
| `scripts/test-*.integration.ps1, scripts/smoke-test.js, ml-verify.js` | **REVERSE DELETION → ARCHIVE** | A's test scripts, archive not delete |
| `packages/eslint-config/` | **REVERSE DELETION → UPDATE** | Restore A configs, add B compat entries |
| `uv.lock` | **REVERSE DELETION** | Restore A dependency lock |
| `*.sql, bench-*.js, profile_ml*.py, persist-bench.js` | **REVERSE DELETION → ARCHIVE/UPDATE** | A's benchmarks/scripts, archive or update |
| `apps/api/src/tenants/` | **INTEGRATE B** | Pure B governance - keep and integrate |
| `apps/api/src/platform-settings/` | **INTEGRATE B** | Pure B governance - keep and integrate |
| `apps/api/src/redis/` | **INTEGRATE B** | Pure B integration - keep and integrate |
| `apps/api/src/tenants/dto/`, `platform-settings/dto/` | **INTEGRATE B** | Tenant/PS DTOs |
| `apps/web/src/app/api/` new routes | **INTEGRATE B** | New governance APIs |
| `apps/web/eslint.config.mjs` | **INTEGRATE B** | New ESLint config |
| `infrastructure/docker/docker-compose.yml` | **INTEGRATE B** | New dev compose |
| `apps/web/AGENTS.md` | **INTEGRATE B** | New agents doc |
| `apps/web/public/file.svg, file-text.svg` | **INTEGRATE B** | New assets |

---

## 6. Database Reconciliation Strategy

**Prisma Schema Conflict:**
- A has: `user`, `organization`, `session`, `verification_code`, `fraud_report`, `transaction`
- B adds: `platform_settings`, `tenant`, extended `user` with `tenant_id`

**Strategy:**
1. **Preserve A's existing Prisma models** (`user`, `organization`, `session`, etc.)
2. **Add B entities**: `tenant`, `platform_settings`
3. **Extend A's `user` model**: Add `tenant_id?: string` (nullable, optional integration)
4. **Add relationships**: `user ↔ tenant ↔ organization` (many-to-many possible)
5. **Generate new migrations** from the merged schema
6. **Do NOT remove A's existing tables/columns** - add B extensions alongside

**Migration History Reconciliation:**
- A's existing migrations: `20261107120842_init`, `20261107182937_global_user_email_unique`, `20261109132853_add_organization_status`
- B's new migrations: add `platform_settings`, `tenant` tables
- **Strategy**: Append B's migrations after A's last migration. Do NOT squash/replace A's migration history.

**User/Organization/Tenant Relationship Design:**
```
Model User {
  id String @id
  email String @unique
  name String?
  organizationId String?
  tenantId String?  // NEW - optional, nullable for gradual integration
  role Role @default(USER)
  
  organization Organization @relation(fields: [organizationId], references: [id])
  tenant Tenant? @relation(fields: [tenantId], references: [id])
  
  // A's existing fields preserved
  // B's new fields added alongside
}
```
**Risk:** Low - nullable `tenantId` allows gradual rollout; existing users without tenant still work.

---

## 7. API and Frontend Integration Contracts

### A's Existing API Structure
- `GET/POST /api/auth/*` - authentication
- `GET/POST /api/users/*` - user management
- `GET/POST /api/transactions/*` - transaction operations
- `GET/POST /api/alerts/*` - alert system
- `GET/POST /api/health` - health checks

### B's New API Routes (to be INTEGRATED, not replacing A)
- `GET/POST /api/tenants/*` - tenant management
- `GET/POST /api/platform-settings/*` - platform administration
- `GET/POST /api/auth/session-expired` - session expiry check
- `GET/POST /api/auth/login`, `/api/auth/logout`, `/api/auth/me` - enhanced auth
- `POST /api/tenant/[id]/reactivate` - tenant reactivation
- `GET/POST /api/tenant/[id]/route` - tenant routing

**Integration Pattern:** B routes prefixed under `/api/` alongside A's existing routes. No route conflicts because A uses `/api/auth/`, `/api/users/`, etc. and B uses `/api/tenants/`, `/api/platform-settings/`, etc.

### Frontend Integration

**A's Existing Frontend:**
- Page components, dashboards, layouts, CSS, services under `apps/web/app/`
- Next.js config, Tailwind config, ESLint config
- API routes under `apps/web/src/app/api/` (limited)

**B's New Frontend Additions:**
- `eslint.config.mjs` - new config
- `file.svg`, `file-text.svg` - new assets
- New API routes: `/api/tenant/`, `/api/platform-settings/`, auth routes
- New dashboard pages (risk gauges, org directory, org switcher)

**Integration Pattern:**
1. Preserve A's entire `apps/web/app/` directory structure
2. Add B's new API routes under `apps/web/src/app/api/`
3. Add B's new pages/components as additions, NOT deletions of A's pages
4. Extend `next.config.ts`/`tailwind.config.ts` with B configurations, not replacements
5. Add `eslint.config.mjs` alongside A's `.eslintrc.json` (or merge)

---

## 8. Dependency and Migration Risks

| Risk | Impact | Mitigation |
|------|--------|-----------|
| **Prisma schema merge** | Medium - adding `tenant`/`platform_settings` may conflict with existing models | Use `nullable` fields for B extensions; generate migrations incrementally |
| **Argon2 JWT integration** | Low - Argon2 is standard; integrate into A's existing JWT strategy without removing it | Add Argon2 password hashing as an option in A's auth service; keep existing JWT strategy working |
| **New package dependencies** | Medium - `argon2`, `@neon/auth`, new NestJS modules | Add to `package.json`devDependencies; run `pnpm install`; resolve type conflicts |
| **TypeScript config merge** | Low - `tsconfig.json`/`.build.json` additions | Merge configs; `extends` pattern; avoid overwriting `compilerOptions` |
| **Frontend route conflicts** | Low - B routes under different prefixes (`/api/tenants/` vs `/api/users/`) | Ensure route ordering; use NestJS `prefixes` carefully |
| **Docker compose conflict** | Low - B's compose adds services to A's existing structure | Extend A's compose; do NOT replace A's individual Dockerfiles |
| **Monitoring/Grafana dashboards** | Low - B adds new dashboards alongside A's | Add new JSON dashboards; preserve A's existing dashboards |
| **Test fragmentation** | Medium - B additions may need new tests; A's tests deleted in staging | Archive A's tests; add B-specific tests; do NOT remove A test coverage |

---

## 9. Revised Phase-by-Phase Execution Plan

### Phase 0: Restore A Baseline (IMMEDIATE - requires approval)
1. **Revert 354 staged deletions** - restore A's `apps/ml-service/`, `apps/api/src/`, `apps/stream-processor/`, `apps/web/`, `infrastructure/`, `docs/`, `scripts/`, `packages/`, SQL/benchmark scripts
2. **Keep 101 additions + 37 modifications** - B governance enhancements remain staged
3. **Keep 8 exclusions absent** - scratch files and procedure metadata stay untracked
4. **Verify `main` at `b0c9e4440e59688148170c1f7498f3a833b5addc`** - unchanged

### Phase 1: Reconcile Database Architecture
1. Merge Prisma schema: Add `tenant`, `platform_settings` to A's existing models
2. Add `tenant_id?: string` to `User` model (nullable)
3. Generate new migration: `20261113_add_tenant_and_platform_settings`
4. Run `pnpm prisma migrate deploy` - verify database compatibility
5. Seed/verify existing data migrates without loss

### Phase 2: Integrate B's Authentication into A
1. Keep A's NestJS `auth/` module structure (reverse deletion of `apps/api/src/auth/`)
2. Integrate Argon2 password hashing into A's auth service (add as option, don't replace JWT)
3. Keep B's JWT strategy enhancements alongside A's existing strategy
4. Add permission guard patterns from B into A's guard structure
5. Verify `npm run auth` and `npm run login` still work

### Phase 3: Tenant and User Management Integration
1. Keep B's `apps/api/src/tenants/` module (additions, not deletions)
2. Keep B's `apps/api/src/users/` additions (with tenant_id field)
3. Extend A's User model with `tenant_id` (nullable)
4. Implement tenant-scoped service patterns
5. Verify tenant creation, user assignment, and role-based access

### Phase 4: Platform Administration and Settings
1. Keep B's `apps/api/src/platform-settings/` module (additions)
2. Integrate platform settings API into A's existing API structure
3. Add platform settings UI alongside A's existing dashboards
4. Verify API endpoints for CRUD on platform settings

### Phase 5: ML Fraud Detection Pipeline (A Foundation)
1. **Restore `apps/ml-service/`** from backup (CRITICAL - reverse staged deletion)
2. Verify Python dependencies (`pyproject.toml`, `requirements.txt`)
3. Validate XGBoost, LightGBM, GraphSAGE models still load
4. Test data pipelines (`scripts/train_*.py`, `scripts/eval_*.py`)
5. Connect ML output to A's alert system (integrate with preserved `apps/api/src/alerts/`)

### Phase 6: Transaction Streaming and Simulation
1. **Restore `apps/stream-processor/`** from backup (reverse staged deletion)
2. Verify Kafka connectivity configuration
3. Restore `services/transaction-generator/`
4. Test end-to-end transaction flow: generator → stream processor → fraud detection → alert

### Phase 7: Risk-Based Alerting and Escalation
1. Restore `apps/api/src/alerts/` from backup (reverse staged deletion)
2. Integrate ML fraud scores with alert system
3. Implement high-risk/medium-risk/low-risk alert categorization
4. Test alert delivery (Brevo/smtp pathways preserved from A)

### Phase 8: Frontend and Role-Specific Dashboards
1. **Restore `apps/web/`** from backup (reverse most staged deletions)
2. Add B's new API routes under `apps/web/src/app/api/`
3. Add B's new pages/components as ADDITIONS alongside A's pages
4. Extend `next.config.ts`, `tailwind.config.ts` with B configurations
5. Verify dashboard access control by role/tenant

### Phase 9: End-to-End Verification and Demonstration
1. Run full stack: Frontend → NestJS API → ML fraud detection → Alert system → Transaction stream
2. Verify tenant isolation: different tenants see only their data
3. Verify RBAC: different roles see different dashboards/features
4. Verify admin functionality: platform settings, user/tenant management
5. Demonstrate complete workflow from transaction generation to risk alert

---

## 10. Estimated Critical Path to Working Demonstration

| Phase | Key Deliverable | Estimated Effort | Dependencies |
|-------|----------------|-----------------|--------------|
| **Phase 0** | A baseline restored, B additions kept | 1 day | Gate 1 approval |
| **Phase 1** | Database schema merged | 2 days | Phase 0 |
| **Phase 2** | Auth Argon2/JWT integrated | 2 days | Phase 1 |
| **Phase 3** | Tenant management working | 2 days | Phase 2 |
| **Phase 4** | Platform settings operational | 1 day | Phase 3 |
| **Phase 5** | ML pipeline restored + connected | 3 days | **CRITICAL** - requires `apps/ml-service/` restoration |
| **Phase 6** | Transaction streaming operational | 2 days | Phase 5 |
| **Phase 7** | Alert system operational | 2 days | Phase 6 + Phase 5 |
| **Phase 8** | Frontend dashboards + B routes | 3 days | Phase 7 |
| **Phase 9** | E2E demonstration | 2 days | Phase 8 |

**Total critical path: ~21-22 days**
**Bottleneck: Phase 5 (ML service restoration) and Phase 1 (database reconciliation)**

---

## STRICTLY READ-ONLY

**This report is a read-only audit. Do NOT:**
- Commit the 492 staged paths
- Reset, clean, or restore files (except as directed after approval)
- Switch branches or modify the Git index
- Run database migrations (except after approval)
- Modify backup or ML archive
- Execute any code modifications

**Wait for explicit approval of the reconciliation report before implementing any restoration or integration.**

---

**Key Decision Point:** The current 492 staged paths (101A + 37M + 354D) create a B-governance-only snapshot that replaces A. The approved architecture requires A = canonical foundation with B integrated. This requires reversing ALL 354 staged deletions that remove A components, while keeping the 101 additions and 37 modifications as B integrations.

**The ML service (`apps/ml-service/`) is the single most critical reversal - without it, there is no A foundation to integrate B upon.**