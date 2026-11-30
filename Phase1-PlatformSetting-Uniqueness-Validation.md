# Phase 1: PlatformSetting Uniqueness Validation

**Current state:** `feature/tenancy-layer` branch, Phase 0 restoration complete
**Validation type:** READ-ONLY inspection of current Prisma model + SQL migration
**Restriction:** No file modifications, no migration creation, no SQL execution, no database changes

---

## 1. Current PlatformSetting Model Inspection

### Current Prisma schema (`prisma/schema.prisma`, lines 400-409):

```prisma
model PlatformSetting {
  key         String                  @id
  category    PlatformSettingCategory
  value       Json
  description String?
  createdAt   DateTime                @default(now())
  updatedAt   DateTime                @updatedAt

  @@index([category])
}
```

### Current SQL migration (`prisma/migrations/20261111162929_add_platform_settings/migration.sql`, lines 1-17):

```sql
-- CreateEnum
CREATE TYPE "PlatformSettingCategory" AS ENUM ('GENERAL', 'SECURITY', 'ACCESS_CONTROL', 'NOTIFICATIONS', 'AUDIT_COMPLIANCE', 'SYSTEM');

-- CreateTable
CREATE TABLE "PlatformSetting" (
    "key" TEXT NOT NULL,
    "category" "PlatformSettingCategory" NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "PlatformSetting_category_idx" ON "PlatformSetting"("category");
```

---

## 2. Current Uniqueness and Index Analysis

| Feature | Status |
|---------|--------|
| **`key` PRIMARY KEY** | ✅ Yes - globally unique across ALL records |
| **`orgId` column** | ❌ No - does not exist yet |
| **`orgId` index** | ❌ No - does not exist yet |
| **Partial unique index** | ❌ No - does not exist yet |
| **Category index** | ✅ Yes - `PlatformSetting_category_idx` |

### Current behavior:

| Scenario | Result |
|----------|--------|
| Insert first PlatformSetting row | ✅ Allowed (key becomes primary key) |
| Insert second row with SAME key | ❌ FAILS - PRIMARY KEY constraint violation |
| Insert row with different key | ✅ Allowed |
| Query by `key` | ✅ Unique - returns at most 1 row |
| Query by `category` | ✅ Returns all rows with that category |

### Current limitations for B governance:

| Requirement | Current Status | Issue |
|-----------|---------------|-------|
| Global settings (`orgId = null`) unique | ✅ Yes (PKEY) | Prevents org-specific settings with same key |
| Org-specific settings same key different org | ❌ Impossible | PKEY prevents any duplicate key |
| Different orgs same setting key | ❌ Impossible | Single global PKEY |
| One org can't duplicate key | ✅ Yes (enforced) | But prevents the multi-org use case |
| Different orgs same key | ❌ Impossible | Single global PKEY |
| Platform admin can change global | ⚠️ Limited | No org scoping mechanism |
| Tenant admin manages own settings | ❌ Impossible | No orgId field |</think>
<tool_call>
<function=shell>
<parameter=command>
powershell -NoProfile -Command "Get-Content 'prisma/schema.prisma' | select-string 'model PlatformSetting' -Context 0,20"