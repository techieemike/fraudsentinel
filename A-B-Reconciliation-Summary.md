# A+B Architecture Reconciliation Summary

**Current state:** `feature/tenancy-layer` branch, 492 staged paths (101 A + 37 M + 354 D)
**Architecture directive:** A = canonical foundation (preserve), B = governance enhancement (integrate, not replace)
**Status:** READ-ONLY AUDIT - no commits, resets, branch switches, or modifications executed

---

## Critical Findings

| Check | Result |
|-------|--------|
| **A foundation preservation** | ❌ GATE 1 would destroy A - ML service, NestJS API, frontend largely deleted |
| **B integration approach** | ✅ Correct - B should integrate INTO A, not replace A |
| **Staged deletions requiring reversal** | ✅ 354 of 492 paths remove A components - CRITICAL |
| **Additions to keep** | ✅ 101 additions are pure B governance enhancements |
| **Modifications to keep** | ✅ 37 modifications update configs/schemas for integration |
| **8 excluded scratch files** | ✅ Unstaged throughout, confirmed absent |
| **Procedure metadata file** | ✅ Unstaged (`??`), explicitly excluded from 492-path scope |
| **`main` branch unchanged** | ✅ At `b0c9e4440e59688148170c1f7498f3a833b5addc` |
| **No commits/pushes/resets** | ✅ None executed (stopped before commit per instructions) |

---

## Must-Reverse Deletions (Critical Path)

| Priority | Component | Impact | Action |
|----------|-----------|--------|--------|
| **P0** | `apps/ml-service/` (59 files) | **CRITICAL** - Complete Python ML service deletion removes XGBoost, LightGBM, GraphSAGE models and pipelines | **REVERSE** - restore from backup |
| **P0** | `apps/web/` (100+ files) | **CRITICAL** - Original frontend: pages, components, layouts, CSS, configs mostly deleted | **REVERSE** - restore from backup |
| **P0** | `apps/api/src/auth/` (45 files) | **CRITICAL** - A's auth structure deleted; B's Argon2/JWT must be integrated INTO preserved A | **REVERSE + INTEGRATE** |
| **P0** | `apps/api/src/admin/` (15 files) | **HIGH** - Core admin module deleted | **REVERSE** |
| **P0** | `apps/api/src/alerts/` (25 files) | **HIGH** - A's alert system deleted | **REVERSE** |
| **P0** | `apps/api/src/dashboard/` (30 files) | **HIGH** - A's dashboard UI deleted | **REVERSE** |
| **P0** | `apps/api/src/stream/` (10 files) | **HIGH** - A's stream processor deleted | **REVERSE** |
| **P1** | `apps/api/src/common/` (15 files) | **MEDIUM** - A's shared utilities deleted | **REVERSE** |
| **P1** | `apps/api/src/metrics/` (10 files) | **MEDIUM** - A's metrics deleted | **REVERSE** |
| **P1** | `apps/api/src/transactions/` (20 files) | **MEDIUM** - A's transaction handling deleted | **REVERSE** |
| **P1** | `apps/api/src/users/` (25 files) | **MEDIUM** - A's user services deleted (merge with B's tenant-aware users) | **REVERSE + MERGE** |
| **P1** | `apps/stream-processor/` (40 files) | **MEDIUM** - TypeScript stream processor deleted | **REVERSE** |
| **P2** | `infrastructure/` (Dockerfiles, monitoring) | **LOW-MEDIUM** - A's deployment configs deleted | **REVERSE** |
| **P2** | `docs/` + `docs/legacy-root-scaffold/` (30+ each) | **LOW** - A's documentation deleted | **REVERSE → ARCHIVE** |
| **P2** | `scripts/`, `packages/`, SQL files | **LOW** - A's scripts/configs deleted | **REVERSE → ARCHIVE/UPDATE** |

---

## B Components to Keep (Integrate into A)

| Category | Paths | Action |
|----------|-------|--------|
| **Tenant management** | `apps/api/src/tenants/` | **KEEP** - pure B governance |
| **Platform settings** | `apps/api/src/platform-settings/` | **KEEP** - pure B governance |
| **Redis integration** | `apps/api/src/redis/` | **KEEP** - B integration |
| **New API routes** | `apps/web/src/app/api/` (20 routes) | **KEEP** - governance APIs |
| **ESLint config** | `apps/web/eslint.config.mjs` | **KEEP** - new config |
| **New assets** | `apps/web/public/file.svg, file-text.svg` | **KEEP** - new assets |
| **Docker compose** | `infrastructure/docker/docker-compose.yml` | **KEEP** - new dev compose |
| **Provisioning scripts** | 5 integration scripts under `scripts/` | **KEEP** - B governance provisioning |
| **Package updates** | `package.json, pnpm-lock.yaml, pnpm-workspace.yaml` | **KEEP** - B deps/configs |
| **Prisma migrations** | `apps/api/prisma/migrations/` (6 new) | **KEEP** - B schema migrations |
| **Prisma schema** | `apps/api/prisma/schema.prisma` | **KEEP** - add tenant/platform_settings to A's schema |

---

## Integration Manifest Summary

| Classification | Count | Description |
|---------------|-------|-------------|
| **REVERSE DELETION (CRITICAL)** | ~200 files | `apps/ml-service/`, `apps/web/`, core `apps/api/src/` modules |
| **REVERSE DELETION (HIGH)** | ~80 files | `apps/api/src/{admin,alerts,dashboard,auth,fraud-rings,health,merchants}` |
| **REVERSE DELETION (MEDIUM)** | ~50 files | `apps/api/src/{common,metrics,stream,transactions,users}`, `apps/stream-processor/` |
| **REVERSE → ARCHIVE** | ~30 files | `docs/`, `docs/legacy-root-scaffold/`, test scripts |
| **KEEP as B integrations** | 101 files | Additions pure to B governance |
| **KEEP as A+B merges** | 37 files | Modifications for integration |
| **Already excluded** | 8 files | Scratch files from `.phase0/staging-excluded.txt` |

**Total: 354 reverse + 101 keep + 37 keep = 492 staged paths**

---

## Revised Execution Sequence (After Approval)

1. **Phase 0:** Restore A baseline (reverse 354 staged deletions, keep 101A + 37M)
2. **Phase 1:** Reconcile database schema (merge Prisma, add tenant/platform_settings)
3. **Phase 2:** Integrate B auth (Argon2/JWT into A's preserved auth structure)
4. **Phase 3:** Tenant/user management (extend A's User with tenant_id)
5. **Phase 4:** Platform administration (integrate B's platform-settings module)
6. **Phase 5:** ML pipeline (restore `apps/ml-service/`, verify models, connect to alerts)
7. **Phase 6:** Transaction streaming (restore `apps/stream-processor/`, generator)
8. **Phase 7:** Alert system (restore `apps/api/src/alerts/`, connect ML output)
9. **Phase 8:** Frontend dashboards (restore `apps/web/`, add B routes as additions)
10. **Phase 9:** E2E demonstration (full stack: transaction → ML detection → alert → dashboard)

**Critical path bottleneck: ~21-22 days, driven by ML service restoration and database reconciliation.**

---

## STRICT STOP

**This is a read-only audit. No files have been modified, no commits executed, no branches switched, no resets or cleans performed.**

**Wait for explicit approval before implementing any restoration or integration work.**

**After approval:** Phase 0 task - restore A baseline by reversing the 354 staged deletions while keeping 101 additions and 37 modifications intact on `feature/tenancy-layer` branch.