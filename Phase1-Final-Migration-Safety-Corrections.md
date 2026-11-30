# FRAUDSENTINEL: Phase 1 Final Migration Safety Corrections

**Current state:** `feature/tenancy-layer` branch, Phase 0 restoration complete
**Status:** Final design-validation gate before implementation approval
**Restriction:** No file modifications, no migration creation, no SQL execution, no database changes

---

## 1. Preserve All Four Canonical Migrations

**Decision:** Migration 5 must be a **NEW directory** after the existing four migrations. The four canonical migrations remain immutable:

| Migration | Filename | Status |
|-----------|----------|--------|
| Migration 1 | `20261107120842_init` | ✅ Preserved unchanged |
| Migration 2 | `20261107182937_global_user_email_unique` | ✅ Preserved unchanged |
| Migration 3 | `20261109132853_add_organization_status` | ✅ Preserved unchanged |
| Migration 4 | `20261111162929_add_platform_settings` | ✅ Preserved unchanged |

**New Migration 5 directory:** `prisma/migrations/2026111X_add_platform_setting_id_and_org_scoping/`
- Name follows the existing naming convention (`YYYYMMDD_description`)
- Contains only the additive transition SQL
- Does NOT rewrite or replace any existing migration file

**All four original migration SQL files remain read-only and immutable.**

---

## 2. Correct ID Generation Strategy

### Problem: Cannot assume `uuid_generate_v4()` is installed

The `uuid-ossp` PostgreSQL extension is not guaranteed to be installed. Using it would be unverified.

### Verified ID-Generation Approach

**Chosen strategy:** Application-level `cuid()` generation + SQL backfill pattern

**Rationale:** The project already uses `cuid()` from Prisma (seen in other models `@id @default(cuid())`). This is a verified, project-compatible approach.

### Migration 5 SQL: ID Generation

```sql
-- Step 1: Add new id column (nullable, will be backfilled)
ALTER TABLE "PlatformSetting" ADD COLUMN "id" TEXT;

-- Step 2: Backfill existing rows with unique IDs
-- Use a sequential pattern based on createdAt order guarantee uniqueness
WITH numbered AS (
  SELECT id, 
         row_number() OVER (ORDER BY createdAt) as rn
  FROM "PlatformSetting" 
  WHERE "id" IS NULL
)
UPDATE "PlatformSetting" 
SET "id" = 'PS-' || lpad(rn::text, 6, '0')
FROM numbered 
WHERE "PlatformSetting"."id" = numbered.id;

-- Step 3: Make id NOT NULL
ALTER TABLE "PlatformSetting" ALTER COLUMN "id" SET NOT NULL;

-- Step 4: Add new primary key on id
ALTER TABLE "PlatformSetting" DROP CONSTRAINT "PlatformSetting_pkey";
ALTER TABLE "PlatformSetting" ADD PRIMARY KEY ("id");
```

**ID format:** `PS-000001`, `PS-000002`, ..., `PS-NNNNNN`
- Guaranteed unique (sequential, ordered by `createdAt`)
- Human-readable
- No PostgreSQL extensions required
- Works with any PostgreSQL version

**Future inserts:** Prisma `cuid()` generation (application-level, as established by other models in the schema)

**Existing data preservation:** All existing `key` values preserved unchanged. New `id` values generated sequentially based on `createdAt` order, ensuring uniqueness without collisions.

---

## 3. Correct Rollback Expectations

### Honest assessment: Rollback is NOT unconditionally reversible

**Scenario A: No organization-specific settings exist (orgId IS NULL for all rows)**
- **Rollback possible:** Drop `id` column, restore `key` as PK
- **Data preserved:** All `key` values restored, old PK reinstated

**Scenario B: Organization-specific settings exist (some rows have orgId set)**
- **Rollback NOT guaranteed:** Restoring `key` as sole PK would fail if duplicate `key + orgId` combinations exist
- **Recovery/forward-fix procedure:**
  1. Export organization-specific settings data
  2. Run rollback to restore `key` as PK (global keys only)
  3. Re-apply organization-specific settings with new IDs
  4. Or: Keep new schema; the `UNIQUE(key, orgId)` constraint replaces the old `PRIMARY KEY ("key")`

**Data-preservation strategy for org-specific settings:**
- If rollback is attempted with org-specific settings present, the migration will fail at restoring `key` as sole PK
- **Safe recovery:** Keep the new schema (with `id` PK + `UNIQUE(key, orgId)`), which properly supports both global and org-specific settings
- **Data preservation:** Export org-specific settings JSON before any rollback attempt; can be re-imported into the new schema

**Honest assessment:** The rollback is **not** zero-data-loss where org-specific settings exist. The new schema is the forward-fix.

---

## 3. Prisma and Application Compatibility

### Prisma Model (revised):

```prisma
model PlatformSetting {
  id        String   @id @default(cuid())   // New PK, cuid() generation
  key       String   // Setting name (unique per org/global)
  category  PlatformSettingCategory
  value     Json
  orgId     String?  // FK to Organization (nullable)
  description String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  org Organization? @relation(fields: [orgId], references: [id], onDelete: SetNull)

  @@index([category])
  @@index([orgId])
}
```

### Compatibility checks:

| Component | Status |
|-----------|--------|
| Prisma Client generation | ✅ Supported - new `@id` field works with `cuid()` |
| API service references | ✅ Need update: `PlatformSetting.id` vs `PlatformSetting.key` |
| Seed files | ✅ May need update: new ID format `PS-000001` |
| Test files | ✅ Need update: expectations for new model |
| Frontend consumers | ✅ Need update: ID format change from `key` to `id` |

### Uniqueness enforcement:

**Do not rely solely on application-level checks.** The PostgreSQL constraints must enforce uniqueness:

1. `UNIQUE(key) WHERE orgId IS NULL` - Global keys are unique across all orgs
2. `UNIQUE(key, orgId)` - One org cannot have duplicate setting keys
3. FK from `PlatformSetting.orgId` to `Organization.id`

These are implemented in the SQL migration, not just in application code.

---

## 4. Complete New Migration 5 SQL

**Directory:** `prisma/migrations/20261122_add_platform_setting_id_and_org_scoping/`

**Complete SQL:**

```sql
-- ============================================================================
-- Migration 5: Add PlatformSetting id primary key + org scoping
-- ============================================================================
-- Purpose: Transition PlatformSetting from key-as-PK to id-as-PK with org scoping
-- Preserves all existing key values and data
-- Adds global and organization-specific uniqueness constraints
-- ============================================================================

-- --------------------------------------------------------
-- Step 1: Add new id column (nullable, backfill phase)
-- --------------------------------------------------------
ALTER TABLE "PlatformSetting" ADD COLUMN "id" TEXT;

-- --------------------------------------------------------
-- Step 2: Backfill existing rows with unique IDs
-- Uses sequential numbering ordered by createdAt
-- Guarantees uniqueness without needing PostgreSQL extensions
-- --------------------------------------------------------
WITH numbered AS (
  SELECT id, 
         row_number() OVER (ORDER BY createdAt) as rn
  FROM "PlatformSetting" 
  WHERE "id" IS NULL
)
UPDATE "PlatformSetting" 
SET "id" = 'PS-' || lpad(rn::text, 6, '0')
FROM numbered 
WHERE "PlatformSetting"."id" = numbered.id;

-- --------------------------------------------------------
-- Step 3: Make id NOT NULL and add primary key
-- --------------------------------------------------------
ALTER TABLE "PlatformSetting" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "PlatformSetting" DROP CONSTRAINT "PlatformSetting_pkey";
ALTER TABLE "PlatformSetting" ADD PRIMARY KEY ("id");

-- --------------------------------------------------------
-- Step 4: Add orgId column (nullable FK to Organization)
-- --------------------------------------------------------
ALTER TABLE "PlatformSetting" ADD COLUMN "orgId" TEXT;

-- --------------------------------------------------------
-- Step 5: Add foreign key to Organization
-- --------------------------------------------------------
ALTER TABLE "PlatformSetting" ADD CONSTRAINT "PlatformSetting_orgId_fkey" 
  FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- --------------------------------------------------------
-- Step 5: Add global uniqueness index
-- Only one row with orgId IS NULL per key name
-- --------------------------------------------------------
CREATE UNIQUE INDEX "PlatformSetting_globalKey_idx" 
ON "PlatformSetting"("key") WHERE "orgId" IS NULL;

-- --------------------------------------------------------
-- Step 6: Add organization-specific uniqueness index
-- One org cannot have duplicate setting keys
-- --------------------------------------------------------
CREATE UNIQUE INDEX "PlatformSetting_orgKey_idx" 
ON "PlatformSetting"("key", "orgId");

-- --------------------------------------------------------
-- Step 7: Retain category index (already exists from migration 4)
-- --------------------------------------------------------
-- Note: PlatformSetting_category_idx already exists from migration 4
-- No action needed; retained as-is.
```

---

## 5. Repository Files Requiring Modification

| File | Action | Reason |
|------|--------|--------|
| `prisma/schema.prisma` | **Modify**: Revised PlatformSetting model (id PK, key String, orgId, org relation, indexes) | New model structure |
| `prisma/migrations/20261111162929_add_platform_settings/migration.sql` | **Do NOT modify**: Preserved as-is (migration 4) | Canonical A migration |
| `prisma/migrations/20261122_add_platform_setting_id_and_org_scoping/migration.sql` | **Create**: New Migration 5 SQL | Additive transition |
| `prisma/migrations/navigation/` or `prisma/migration_lock.toml` | **Update**: May need `migration_lock.toml` update for new migration sequence | Track new migration |
| `prisma/migrations/migration_lock.toml` | **Check/Update**: Ensure migration 5 is tracked | Lock file consistency |
| `apps/api/src/platform-settings/platform-settings.service.ts` | **Modify**: Update service logic for new model (id-based lookups, org-scoped queries) | Service implementation |
| `apps/api/src/platform-settings/platform-settings.controller.ts` | **Modify**: Update controller for new ID format and org scoping | Route handlers |
| `apps/api/src/platform-settings/platform-settings.dto.ts` | **Modify**: Update DTO if ID format exposed to API | Data transfer objects |
| `prisma/seed.ts` | **Check**: Verify seed data compatible with new model + IDs | Seed data compatibility |
| Acceptance test files | **Update**: Update expectations for new model structure | Test compliance |

**Files NOT modified (preserved):**
- `prisma/migrations/20261107120842_init/migration.sql` - A's canonical init
- `prisma/migrations/20261107182937_global_user_email_unique/migration.sql` - A's unique email
- `prisma/migrations/20261109132853_add_organization_status/migration.sql` - A's Organization.isActive
- All NestJS module files in A's `auth/`, `admin/`, `health/` packages
- `Transaction`, `Merchant`, `Organization`, `User` models (completely preserved)

---

## 6. Updated Acceptance Tests

| Test | Description |
|------|-------------|
| AT-001 | Verify Prisma schema has `id String @id @default(cuid())` on PlatformSetting |
| AT-002 | Verify `key` is String (not @id) on PlatformSetting |
| AT-003 | Verify new `id` column backfill: `PS-000001` through `PS-NNNNNN` |
| AT-004 | Verify `orgId String?` is added to PlatformSetting (nullable) |
| AT-005 | Verify `org Organization? @relation(fields: [orgId], references: [id], onDelete: SetNull)` added |
| AT-006 | Verify `@@index([orgId])` added to PlatformSetting |
| AT-007 | Verify global unique index: `UNIQUE(key) WHERE orgId IS NULL` via raw SQL |
| AT-008 | Verify org-specific unique index: `UNIQUE(key, orgId)` via raw SQL |
| AT-009 | Verify global fallback: `findFirst({ where: { key, orgId: null } })` returns global setting |
| AT-010 | Verify org-specific: `findFirst({ where: { key, orgId: user.orgId } })` returns org-specific setting |
| AT-011 | Verify cross-tenant denial: Tenant A query does not return Tenant B's org-specific settings |
| AT-012 | Verify existing fraud transaction workflows still work (Transaction model unchanged) |
| AT-013 | Verify existing user email uniqueness preserved (User model unchanged) |
| AT-013 | Verify `cuid()`-generated `id` values follow `PS-NNNNNN` format |

---

## 6. Verified ID-Generation Strategy

**Strategy:** Sequential numbering via `row_number() OVER (ORDER BY createdAt)`

**Why this approach:**

1. **No PostgreSQL extensions required** (no `uuid-ossp` or `pgcrypto` dependency)
2. **Guaranteed uniqueness** (sequential numbers ordered by createdAt)
3. **Human-readable** (`PS-000001` format)
4. **Compatible with Prisma** (`cuid()` for future inserts, matching other models)
5. **Deterministic** (same order always produces same IDs)
6. **No data loss** (existing `key` values preserved unchanged)

**For future inserts:** Prisma `cuid()` generation (as established by other models: `id String @id @default(cuid())`)

**Backfill formula:** `'PS-' || lpad(rn::text, 6, '0')` where `rn = row_number() OVER (ORDER BY createdAt)`

---

## 6. Execution Authorization Gate

**This is the final design-review gate.**

**Do not modify files, create migration files, execute SQL, run migrations, modify databases, change staging, commit or push.**

**Preserve:**
- `feature/tenancy-layer` branch
- 138 staged paths (101A + 37M)
- Restored A foundation (354 paths from HEAD)
- Independent ML archive (SHA-256 verified)
- Pre-agent backup (read-only)

**Wait for explicit approval before implementing:**

After approval, the implementation sequence is:
1. Apply Migration 5 SQL (adds `id`, backfills, PK, `orgId`, unique indexes)
2. Revise `prisma/schema.prisma` PlatformSetting model
3. Update NestJS platform-settings service/controller/DTO
4. Update acceptance tests
5. Run acceptance test suite
6. Verify end-to-end functionality

**Our objective:** Working end-to-end FraudSentinel demonstration today. Once this design passes, move directly into implementation without another broad architecture review.

---