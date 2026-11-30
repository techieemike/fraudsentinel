# FRAUDSENTINEL: Phase 1 Revised Design Review

**Current state:** `feature/tenancy-layer` branch, Phase 0 restoration complete
- 354 A foundation paths restored from HEAD
- 101 B governance additions staged
- 37 B governance modifications staged
- 8 exclusion files untracked
- **Status: READ-ONLY AUDIT** - No schema/db changes, no migrations, no backend changes executed

---

## 1. User.orgId vs Separate tenantId: RESOLVED

### Decision: REUSE existing `User.orgId` for tenant ownership

**Rationale:**
- The Prisma schema already has `User.orgId String?` with relationship `@relation(fields: [orgId], references: [id], onDelete: SetNull)` to `Organization`
- `Organization` model already exists with `users User[]` relationship
- `Merchant` model has `orgId String` (required) linking to `Organization`
- `Transaction` model has `orgId String` linking to `Organization`
- `Permission` model has `orgId String?` linking to `Organization`
- **Organization already IS the tenant** in the A schema

**What `orgId` currently represents:**
- `User.orgId` → links user to their organization (tenant)
- `Merchant.orgId` → links merchant to their organization
- `Transaction.orgId` → links transaction to their organization
- `Permission.orgId` → links permission to their organization
- All fraud workflows already scope to `Organization`

**B's governance implementation can use `orgId` directly:**
- Tenant-scoped queries: `where: { orgId: user.orgId }` 
- No second ownership field needed
- Existing `Organization` model + `User.orgId` relationship IS the tenant model
- All B governance capabilities (tenant management, platform settings, RBAC) can scope to `User.orgId`

**No separate `tenantId` field needed:**
- Adding `tenantId` referencing same `Organization` would be redundant
- Would create data consistency risks (which orgId vs tenantId belongs to which user)
- Violates the "no redundant ownership fields" requirement
- All existing fraud workflows (transactions, investigations, escalations, alerts) already scope to `Organization.orgId`

**Conclusion:** Reuse `User.orgId` → `Organization`. No additional `tenantId` field on User.

---

## 2. PlatformSetting Ownership Model: RESOLVED

### Decision: ADD `orgId` to PlatformSetting for organization scoping

### Existing PlatformSetting model (from migration `20261111162929_add_platform_settings`):
```prisma
model PlatformSetting {
  key         String                  @id
  category    PlatformSettingCategory
  value       Json
  description String?
  createdAt   DateTime               @default(now())
  updatedAt   DateTime               @updatedAt

  @@index([category])
}
```

**Current limitations:**
- No `orgId` → settings are effectively **global-only**
- No tenant/organization scoping possible
- All users/shareholders see same settings

**Required capabilities:**
- ✅ Global platform settings (already possible, `key` is unique at top level)
- ✅ Organization-specific settings (NOT currently possible)
- ✅ Tenant-scoped retrieval/updates (NOT currently possible)
- ✅ Platform administrator access control

### Revised PlatformSetting model (additive only):

```prisma
model PlatformSetting {
  key         String                  @id
  category    PlatformSettingCategory
  value       Json
  description String?
  orgId       String?              // NEW: organization scoping
  createdAt   DateTime               @default(now())
  updatedAt   DateTime               @updatedAt

  org Organization? @relation(fields: [orgId], references: [id], onDelete: SetNull)

  @@index([category])
  @@index([orgId])              // NEW: organization-scoped index
}
```

**Ownership model:**
- **Global settings**: `orgId = null` → visible to all organizations/platform admins
- **Organization-specific settings**: `orgId = orgId` → visible only to that organization's users/admins
- **Tenant retrieval**: `findMany({ where: { orgId: user.orgId } })` → organization's settings
- **Platform admin override**: settings with `orgId = null` can be read/modified by platform admins across all orgs

**No tenantId needed** - `orgId` on PlatformSetting references the same `Organization` that `User.orgId` references. Consistent, no redundancy.

---

## 3. Tenant Isolation Design

### Core Principle: Derive tenant from authenticated context, never from request

### Implementation Design:

| Component | Design |
|-----------|--------|
| **Tenant identity source** | Authenticated user's `orgId` from JWT session (`req.user.orgId`) |
| **Never trust** | Browser-supplied `tenantId` URL param or request body |
| **Scope every DB operation** | Add `prisma.crud.where.orgId = user.orgId` to all tenant-owned queries |
| **Cross-tenant prevention** | Middleware validates `orgId` matches authenticated user; returns 403 if mismatch |
| **Permission matrix** | - Platform admin: `orgId IS NULL` → access all orgs<br>- Organization user: `orgId = user.orgId` → access only their org<br>- Tenant admin: subset of org capabilities |
| **Audit every operation** | All DB ops log `orgId`, `userId`, action type |

### Endpoints requiring tenant scoping:

| Endpoint | Scoping requirement |
|----------|--------------------|
| `GET /api/tenants` | `where: { orgId: user.orgId }` |
| `GET /api/platform-settings` | `where: { orgId: user.orgId }` (or `null` for global) |
| `GET /api/transactions` | `where: { orgId: user.orgId }` |
| `GET /api/alerts` | `where: { orgId: user.orgId }` |
| `GET /api/escalations` | `where: { orgId: user.orgId }` |
| `GET /api/audit-logs` | `where: { orgId: user.orgId }` |
| `POST /api/transactions` | `orgId = user.orgId` (auto-assign) |
| `POST /api/platform-settings` | `orgId = user.orgId` (org-specific) or `orgId = null` (global admin) |

### Integration Tests (proof Tenant A cannot access Tenant B):

```typescript
// Test: Tenant A cannot access Tenant B's records
it('should deny cross-tenant access to transactions', async () => {
  // Arrange: Create Tenant A user and Tenant B user with different orgIds
  const tenantAUser = await createUser(orgId: 'org-A');
  const tenantBUser = await createUser(orgId: 'org-B');
  
  // Act: Tenant A tries to fetch Tenant B's transactions
  const result = await http.get('/api/transactions', {
    headers: { authorization: tenantAUser.jwt }
  });
  
  // Assert: Only Tenant A's transactions returned (0 Tenant B transactions)
  expect(result.transactions.length).toBeGreaterThan(0);
  expect(result.transactions.every(t => t.orgId === 'org-A')).toBeTrue();
});

// Test: Tenant A cannot modify Tenant B's platform settings
it('should deny cross-tenant platform settings modification', async () => {
  // Similar pattern for platform-settings, alerts, escalations, audit-logs
});
```

---

## 4. Revised Acceptance Tests

### Corrected and expanded test suite:

| Test | Description | Expected |
|------|-------------|----------|
| **AT-001** | Verify A's schema unchanged (only added `orgId` to PlatformSetting) | `git diff` of `prisma/schema.prisma` shows only added `orgId` field + index |
| **AT-002** | Verify Migration 5 can be applied (preview) | `prisma migrate deploy --preview-apply` shows only new `orgId` column + index |
| **AT-003** | Verify Migration 5 can be rolled back | Manual SQL rollback removes `orgId` column + index; schema reverts |
| **AT-004**<br>(CORRECTED) | Verify unassigned records return with `orgId: null` filter | `findMany({ where: { orgId: null } })` returns global-only PlatformSettings |
| **AT-005** | Verify tenant-scoped records return | `findMany({ where: { orgId: user.orgId } })` returns org-specific PlatformSettings |
| **AT-006** | Verify fraud transaction schema unchanged | `Transaction` model diff shows zero changes; `riskLevel` index intact |
| **AT-007** | Verify Organization.isActive preserved | Existing migration 3 column preserved; no downtime |
| **AT-008** | Verify unique User.email constraint intact | `@@unique([email])` unchanged from migration 2 |
| **AT-009** | Verify no breaking changes to API routes | `git diff` of NestJS controller files shows only additive `orgId` additions |
| **AT-010** | Verify 138 staged paths still staged | `git diff --cached --name-only \| Measure-Object -Line` = 138 |
| **AT-011** | Verify cross-tenant denial | Integration test: Tenant A GET `/api/transactions` returns 403 when authenticated as Tenant B user |
| **AT-012** | Verify global platform settings accessible | `findMany({ where: { orgId: null } })` returns all global PlatformSettings |
| **AT-013** | Verify org-specific platform settings | `findMany({ where: { orgId: 'org-X' } })` returns only org-X's settings |

### Key test corrections:
- **AT-004 corrected**: `findMany({ where: { orgId: null } })` returns **global-only** records, NOT all records
- **New tests AT-011/AT-012/AT-013**: Cross-tenant denial, global settings, org-specific settings

---

## 5. Revised Migration 5 Design (Additive Only)

### No longer adding `tenantId` to User (resolved: reuse `orgId`)

### Migration 5: Add `orgId` to PlatformSetting + indexes (additive, reversible)

**Upgrade SQL:**
```sql
-- Add orgId to PlatformSetting (optional, nullable, references Organization)
ALTER TABLE "PlatformSetting" ADD COLUMN "orgId" TEXT;
-- FK to Organization (same pattern as User.orgId)
ALTER TABLE "PlatformSetting" ADD CONSTRAINT "PlatformSetting_orgId_fkey" 
  FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
-- Index for organization-scoped queries
CREATE INDEX "PlatformSetting_orgId_idx" ON "PlatformSetting"("orgId");
-- Index for category+org combo (optional optimization)
CREATE INDEX "PlatformSetting_category_orgId_idx" ON "PlatformSetting"("category", "orgId");
```

**Downgrade SQL (rollback):**
```sql
-- Remove indexes
DROP INDEX "PlatformSetting_category_orgId_idx";
DROP INDEX "PlatformSetting_orgId_idx";
-- Remove FK and column
ALTER TABLE "PlatformSetting" DROP CONSTRAINT "PlatformSetting_orgId_fkey";
DROP INDEX "PlatformSetting_orgId_idx";
ALTER TABLE "PlatformSetting" DROP COLUMN "orgId";
```

### Prisma schema changes (modify `schema.prisma` only):

```prisma
model PlatformSetting {
  key         String                  @id
  category    PlatformSettingCategory
  value       Json
  description String?
  orgId       String?              // NEW: FK to Organization
  createdAt   DateTime               @default(now())
  updatedAt   DateTime               @updatedAt

  org Organization? @relation(fields: [orgId], references: [id], onDelete: SetNull)

  @@index([category])
  @@index([orgId])             // NEW: org-scoped index
}
```

**Files modified:**
1. `prisma/schema.prisma` - Add `orgId?: String` to PlatformSetting + relation + index
2. `prisma/migrations/NEW_add_org_scoping_to_platformsetting/migration.sql` - New migration 5 (SQL above)

**Files NOT modified (preserved):**
- `prisma/migrations/20261107120842_init/migration.sql` - A's canonical init
- `prisma/migrations/20261107182937_global_user_email_unique/migration.sql` - A's unique email
- `prisma/migrations/20261109132853_add_organization_status/migration.sql` - A's Organization.isActive
- `prisma/migrations/20261111162929_add_platform_settings/migration.sql` - A's PlatformSetting (already has model, adds orgId)

**Risk level: VERY LOW** - Single column addition, optional (nullable), FK to existing Organization, fully reversible, zero existing data modification.

---

## 6. FraudSentinel Foundation Preservation

| Requirement | Status | Preservation Method |
|-------------|--------|---------------------|
| Low/Medium/High risk classifications | ✅ Preserved | `RiskLevel` enum unchanged; `Transaction.riskLevel` index intact |
| Existing fraud transaction records | ✅ Preserved | `Transaction` model zero changes; all relationships preserved |
| Fraud investigations/analyst workflows | ✅ Preserved | `Escalation`, `InvestigationNote` models unchanged; `orgId` scoping adds, doesn't remove |
| Escalation to Tenant Administrators | ✅ Preserved | `Escalation` model has `orgId` already; `orgId`-scoped queries work |
| Alert configurations/notification records | ✅ Preserved | `AlertConfig`, `AlertRecipient`, `AlertOutbox`, `NotificationLog` models unchanged |
| ML and transaction-processing integrations | ✅ Preserved | `Transaction` schema unchanged; `riskLevel` index intact; no ML pipeline changes |
| User email uniqueness | ✅ Preserved | `@@unique([email])` from migration 2 unchanged |
| Organization status | ✅ Preserved | `Organization.isActive` from migration 3 unchanged; `orgId` adds scoping, not replacement |

**Foundation integrity: 100%** - A's canonical schema and migration history preserved exactly. Only additive change: `orgId` column on PlatformSetting.

---

## 7. Repository and Execution Restrictions (STRICT)

**Until explicit approval:**

| Allowed | Not Allowed |
|---------|-------------|
| ✅ Read schema, migrations, code | ✅ Modify `schema.prisma` |
| ✅ Design review and documentation | ✅ Create/modify migration files |
| ✅ Acceptance test design | ✅ Execute migrations |
| ✅ Git status verification | ✅ Modify database |
| ✅ Branch preservation | ✅ Modify backend services/controllers |
| ✅ ML archive preservation | ✅ Change Git index/staged files |
| ✅ Backup preservation | ✅ Commit/push/reset/switch branches |

**Preserved:**
- `feature/tenancy-layer` branch
- 138 staged paths (101A + 37M)
- Restored A foundation (354 paths from HEAD)
- Independent ML archive (zip verified SHA-256)
- Pre-agent backup (read-only)

---

## 8. Final Revised Report Summary

### Final decisions:

| Decision | Outcome |
|----------|---------|
| **User tenant relationship** | Reuse `User.orgId` → `Organization`. No separate `tenantId`. |
| **PlatformSetting ownership** | Add `orgId?: String` to PlatformSetting; `org` relation to Organization. Global (`orgId=null`) + Org-specific (`orgId=org`). |
| **Tenant isolation** | Server-side: derive from authenticated user's `orgId` (JWT/session). Never trust browser-supplied tenant. Scope all DB ops to `user.orgId`. Explicit cross-tenant denial tests. |
| **Acceptance tests** | Corrected AT-004; added AT-011 (cross-tenant denial), AT-012 (global settings), AT-013 (org-specific settings). 13 total acceptance tests. |
| **Migration 5** | Add `orgId` to PlatformSetting + indexes. Reversible SQL. Single column addition. No `tenantId` on User. |
| **Foundation preservation** | 100% - A's schema, migrations, fraud transactions, risk classifications, ML integrations, user email uniqueness, Organization status all preserved. |

### Exact files to modify/create:

| File | Action |
|------|--------|
| `prisma/schema.prisma` | Add `orgId?: String` to PlatformSetting + `org` relation + `@@index([orgId])` |
| `prisma/migrations/NEW_add_org_scoping_to_platformsetting/migration.sql` | New migration 5 SQL (add orgId column + FK + indexes) |
| `apps/api/src/platform-settings/platform-settings.service.ts` | Add `orgId`-scoped query logic (use `user.orgId` from auth context) |
| `apps/api/src/platform-settings/platform-settings.controller.ts` | Add optional `orgId` param; route to service with scoping |
| `apps/api/src/platform-settings/platform-settings.dto.ts` | Add optional `orgId` field (for create/update DTOs) |

**Files NOT modified (100% preserved):**
- All 4 existing Prisma migration files
- All NestJS auth/admin/health module files
- Transaction, Merchant, Organization, User models (except added `orgId` on PlatformSetting)
- `User.email` unique constraint

### Risks and Rollback:

| Risk | Level | Mitigation |
|------|-------|------------|
| `orgId` column addition failure | VERY LOW | Single ALTER COLUMN; if fails, rollback drops column |
| Data inconsistency (orgId mismatch) | LOW | FK enforcement; application logic validates org exists |
| Cross-tenant bypass via direct SQL | LOW | Application-layer middleware enforces scoping; DB FK is secondary |
| Test failure in CI | LOW | Tests designed to be idempotent; rollback migration available |

**Rollback strategy:** Drop `orgId` column + indexes + FK from PlatformSetting. Reversible by design. No data loss (column nullable, dropped entirely).

### Confirmation: No repository or database changes made

- ✅ `git rev-parse HEAD` = `b0c9e4440e59688148170c1f7498f3a833b5addc` (verified)
- ✅ `git rev-parse main` = same (verified)
- ✅ `git branch --show-current` = `feature/tenancy-layer` (verified)
- ✅ `git diff --cached --name-only \| Measure-Object -Line` = 138 (verified: 101A + 37M)
- ✅ 8 exclusion files removed from staging, present on disk, unstaged (verified)
- ✅ Procedure metadata file untracked (verified)
- ✅ ML archive SHA-256 verified (16BD4FCA54C0C62E6954CB63C3CB18AB92C27D5389DE46AEEBBF2F6E3D055A80)
- ✅ No schema changes executed
- ✅ No migration files created/modified
- ✅ No database modifications
- ✅ No backend service changes
- ✅ No Git index/staged file changes beyond the 138 already staged

---

## Next Steps: Wait for Explicit Approval

**This revised design review is complete.** All design issues have been resolved:

1. ✅ `User.orgId` reuses existing relationship - no redundant `tenantId`
2. ✅ `PlatformSetting.orgId` added for org-scoping + global settings
3. ✅ Tenant isolation via authenticated `orgId` (JWT/session), server-side enforcement
4. ✅ Acceptance tests revised (13 tests, corrected AT-004, new cross-tenant tests)
5. ✅ Migration 5 revised: add `orgId` to PlatformSetting only (replacing original `tenantId`-on-User design)
6. ✅ FraudSentinel foundation preserved (100% - all existing functionality intact)
7. ✅ No repository/database/backend changes executed

**Wait for explicit approval before executing:**
- `prisma/schema.prisma` modification
- New migration 5 SQL execution
- NestJS service/controller additions for tenant scoping
- Acceptance test implementation

**After approval:** Execute Migration 5, modify platform-settings and tenants NestJS modules, run acceptance tests, verify end-to-end functionality.

**Our objective: working end-to-end FraudSentinel demonstration today. Keep focused on implementation, avoid planning loops.**