# Phase 1: Database Reconciliation - A vs B Schema Comparison

**Current state:** `feature/tenancy-layer` branch, Phase 0 restoration complete
- 354 A foundation paths restored from HEAD
- 101 B governance additions staged
- 37 B governance modifications staged
- 8 exclusion files untracked
- **OBJECTIVE:** Add B's governance capabilities additively to A's canonical schema

---

## 1. A vs B Schema Comparison

### A's Current Schema (Canonical Foundation)
**Source:** `apps/api/prisma/schema.prisma` + 4 migrations

**Migration history (canonical order):**
1. `20261107120842_init` - Initial schema (Organization, User, Permission, Merchant, Transaction, FraudFeature, Escalation, InvestigationNote, AlertConfig, AlertRecipient, AlertOutbox, NotificationLog, AuditLog, FeatureCache)
2. `20261107182937_global_user_email_unique` - Unique index on User.email (drop orgId+email composite, create standalone)
3. `20261109132853_add_organization_status` - Add `isActive` column to Organization
4. `20261111162929_add_platform_settings` - Create PlatformSetting table + PlatformSettingCategory enum

**A's core models:**
- **Organization** - id, name, slug, isActive, users, merchants, transactions, permissions, auditLogs, fraudFeatures, escalations, investigationNotes, alertConfigs, alertRecipients, alertOutbox, notificationLogs, featureCaches
- **User** - id, orgId?, email (unique), password, name, role, phone, avatar, isActive, createdAt, updatedAt; relation to Organization (org)
- **Permission** - id, orgId?, action, role; unique(orgId, role, action)
- **Merchant** - id, orgId, name, email, riskProfile, alertThreshold, baseAmount, stdAmount, isActive, metadata; relation to Organization
- **Transaction** - id, orgId, merchantId, transactionRef, idempotencyKey, amount, currency, paymentChannel, country, rawPayload, features, riskScore, confidence, riskLevel, decision, decisionReason, modelVersion, aiExplanation, reviewStatus, reviewedById, reviewedAt, reviewedNote, transactionTimestamp, createdAt, updatedAt; relations to Organization, Merchant, User; 7 indexes including riskLevel
- **FraudFeature** - id, orgId, transactionId, signalType, signalValue, riskContribution; relations to Organization, Transaction
- **Escalation** - id, orgId, transactionId, originalRiskLevel, riskScore, aiExplanation, createdById, resolvedById, escalatedAt, resolvedAt, status, reason, resolution; relations to Organization, Transaction, User; investigationNotes
- **InvestigationNote** - id, orgId, transactionId, escalationId, userId, note; relations to Organization, Transaction, Escalation, User
- **AlertConfig** - id, orgId, merchantId, channel, webhookUrl, threshold, isActive; unique(merchantId, channel); 1 index
- **AlertRecipient** - id, orgId, userId?, email?, phone, emailEnabled, whatsappEnabled; unique(orgId, userId); 1 index
- **AlertOutbox** - id, orgId, eventType, aggregateId, payload, status, attempts, availableAt, processedAt, lastError, createdAt, updatedAt; 3 indexes
- **NotificationLog** - id, orgId, transactionRef, channel, recipientEmail, recipientPhone, riskScore, riskLevel, messageContent, status, sentAt, errorMessage; 2 indexes
- **AuditLog** - id, orgId?, userId?, action, entity, entityId, metadata, ipAddress, createdAt; 3 indexes
- **FeatureCache** - id, orgId, merchantId, date, features; unique(merchantId, date); 1 index

**A's enums:** Role (5), RiskProfile (4), RiskLevel (4), Decision (3), ReviewStatus (4), AlertChannel (5), AlertStatus (4), OutboxStatus (4), EscalationStatus (2), NotificationStatus (2), NotificationChannel (3), PlatformSettingCategory (6) **(B adds)**

**A's unique constraints:**
- User.email (standalone, after migration 2)
- User.id+orgId
- Permission.orgId+role+action
- Merchant.id+orgId
- Merchant.orgId+email
- Transaction.id+orgId
- Transaction.orgId+transactionRef
- Transaction.orgId+idempotencyKey
- AlertConfig.merchantId+channel
- AlertRecipient.orgId+userId
- FeatureCache.merchantId+date

**A's indexes (critical for fraud workflow):** 21+ indexes supporting org-scoped queries, riskLevel filtering, transaction lookups by various dimensions.

---

### B's Governance Additions (from staged paths)

**B's new schema elements (additive, not replacing A):**

| Element | Path | Type |
|---------|------|------|
| **PlatformSetting** | `apps/api/src/platform-settings/` | New model + DTOs + controller + service |
| **PlatformSettingCategory** | `prisma/schema.prisma` line 83-90 | Already in A (from migration 4) |
| **Tenant** | Not explicitly in schema; handled via `orgId` extension | Conceptual |
| **User.tenantId** | Conceptual extension | Not yet in schema |
| **New API routes** | `apps/web/src/app/api/` | Route-level, not schema-level |
| **New DTOs** | `apps/api/src/tenants/dto/` | Tenant DTOs (data transfer) |
| **Tenant module** | `apps/api/src/tenants/` | NestJS module structure |

**Note:** B's governance capabilities are implemented through NestJS modules, DTOs, and API routes **additive to** A's existing Prisma schema. The `PlatformSetting` model and `PlatformSettingCategory` enum are **already in A** (from migration `20261111162929_add_platform_settings`). B's tenant/organization enhancement extends via `User.orgId` which already exists.

---

## 2. Canonical Target Schema Design

**Goal:** Add B's governance capabilities to A's schema without breaking A's fraud transaction pipeline.

### A's schema preserved exactly as-is:
- All 4 migrations remain canonical and immutable
- All existing models, enums, indexes, foreign keys preserved
- `User.email` unique constraint preserved
- `Transaction.riskLevel` index preserved
- `Organization.isActive` preserved (from migration 3)

### Additive B integrations:

| B Capability | A's Existing Structure | Additive Approach |
|-------------|----------------------|-------------------|
| **Platform settings** | `PlatformSetting` model + `PlatformSettingCategory` enum (migration 4) | No change needed - already in A |
| **Tenant isolation** | `User.orgId` already references `Organization.id` | Extend `User` with optional `tenantId`; tenant-scoped services use existing `orgId` |
| **Authentication** | `Auth` model structure via NestJS guards/`@nestjs/auth` | Add Argon2 password hashing as option alongside existing JWT; no schema change |
| **Role/permission guards** | `Permission` model + `Role` enum | Extend `Permission` with optional tenant scoping; no schema change |
| **Audit logging** | `AuditLog` model (already comprehensive) | Extend `AuditLog` with `tenantId?` field; no breaking changes |
| **Platform settings UI** | `PlatformSetting` model already exists | Add NestJS CRUD module; no schema change |
| **User management** | `User` model already exists | Extend with `tenantId?`; tenant-aware services use existing structure |

### Proposed Target Schema (Additive Only)

```prisma
model User {
  id        String   @id @default(cuid())
  orgId     String?   // Already exists - organization relationship
  tenantId  String?   // NEW: optional tenant scoping (B governance)
  email     String   @unique
  password  String
  name      String
  role      Role     @default(ANALYST)
  phone     String?
  avatar    String?
  isActive  Boolean  @default(true)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  org  Organization?  @relation(fields: [orgId], references: [id], onDelete: SetNull)
  tenant Tenant?       @relation(fields: [tenantId], references: [id], onDelete: SetNull) // NEW
  
  reviewedTransactions Transaction[]       @relation("TransactionReviewer")
  createdEscalations   Escalation[]        @relation("EscalationCreator")
  resolvedEscalations  Escalation[]        @relation("EscalationResolver")
  investigationNotes   InvestigationNote[]
  auditLogs            AuditLog[]
  alertRecipients      AlertRecipient[]

  @@unique([id, orgId])
  @@index([orgId, role])
  @@index([isActive])
  // NO UNIQUE constraint on tenantId - allows gradual rollout
}

model PlatformSetting {
  key         String                  @id
  category    PlatformSettingCategory
  value       Json
  description String?
  tenantId    String?              // NEW: tenant-specific settings (B)
  description String?
  createdAt   DateTime             @default(now())
  updatedAt   DateTime             @updatedAt

  @@index([category])
  // B can have tenant-specific platform settings alongside global A settings
}
```

**Key design decisions:**

1. **`tenantId` on User is optional (`?`)** - Allows gradual rollout; existing users without tenantId still work
2. **`Tenant` model not created** - Uses `Organization` relationship directly; `tenantId` on User provides scoped isolation without new model complexity
3. **`PlatformSetting.tenantId` is optional** - Global settings (A) + tenant-specific settings (B) can coexist
4. **No unique constraint on `tenantId`** - Permits users/organizations without tenant affiliation
5. **All existing indexes preserved** - No breaking changes to query performance
6. **`Organization.isActive` preserved** - Already in A from migration 3

---

## 3. Proposed Additive Migration Plan

**DO NOT execute migrations yet.** This is a design plan for review.

### Migration 5 (additive): Add `tenantId` to User + PlatformSetting.tenantId

```
-- Migration 5: Add tenant scoping (additive, reversible)
--
-- Add tenantId to User (optional, nullable)
ALTER TABLE "User" ADD COLUMN "tenantId" TEXT;
-- Index for tenant lookups
CREATE INDEX "User_tenantId_idx" ON "User"("tenantId");
-- FK to Organization (same as orgId)
ALTER TABLE "User" ADD CONSTRAINT "User_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Add tenantId to PlatformSetting (optional, nullable)
ALTER TABLE "PlatformSetting" ADD COLUMN "tenantId" TEXT;
-- Index
CREATE INDEX "PlatformSetting_tenantId_idx" ON "PlatformSetting"("tenantId");
-- FK to Organization
ALTER TABLE "PlatformSetting" ADD CONSTRAINT "PlatformSetting_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

### Rollback Migration 5:

```
--
-- Rollback: Remove tenant scoping
--
-- Remove FK and index from PlatformSetting
ALTER TABLE "PlatformSetting" DROP CONSTRAINT "PlatformSetting_tenantId_fkey";
DROP INDEX "PlatformSetting_tenantId_idx";
ALTER TABLE "PlatformSetting" DROP COLUMN "tenantId";

-- Remove FK and index from User
ALTER TABLE "User" DROP CONSTRAINT "User_tenantId_fkey";
DROP INDEX "User_tenantId_idx";
ALTER TABLE "User" DROP COLUMN "tenantId";
```

### Migration 6 (optional): Create Tenant model (if needed)

```
-- Only if B requires separate Tenant model
CREATE TABLE "Tenant" (
  id          TEXT NOT NULL,
  name        TEXT NOT NULL,
  slug        TEXT,
  orgId       TEXT NOT NULL,
  isActive    BOOLEAN NOT NULL DEFAULT true,
  createdAt   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- FK to Organization
ALTER TABLE "Tenant" ADD CONSTRAINT "Tenant_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Unique org+slug
CREATE UNIQUE INDEX "Tenant_orgId_slug_key" ON "Tenant"("orgId", "slug");
```

**However: Recommended to NOT create Tenant model** - Use `Organization` + `User.tenantId` directly. Simpler, less schema complexity, preserves A's canonical structure.

---

## 4. Files That Will Need Modification or Creation

| File | Action | Reason |
|------|--------|--------|
| `prisma/schema.prisma` | **Modify**: Add `tenantId?: String` to User model; Add `tenantId?: String` to PlatformSetting model | Additive schema extension |
| `prisma/migrations/20261111162929_add_platform_settings/migration.sql` | **Already exists** - PlatformSetting added in A's 4th migration | No change needed |
| `prisma/migrations/NEW_add_tenant_scoping/migration.sql` | **Create**: New migration 5 for tenantId columns | Additive, reversible |
| `prisma/seed.ts` | **Check**: Verify seed data doesn't break with new optional fields | Ensure compatibility |
| `prisma/migration_lock.toml` | **Check**: Update if migration order changes | Preserve migration history |
| `apps/api/src/platform-settings/platform-settings.service.ts` | **Modify**: Add tenant-scoped query support | Use `tenantId?` where appropriate |
| `apps/api/src/platform-settings/platform-settings.controller.ts` | **Modify**: Add tenant param to routes | Optional tenant scoping |
| `apps/api/src/tenants/tenants.controller.ts` | **Create/new**: Tenant management controller | New B module |
| `apps/api/src/tenants/tenants.module.ts` | **Create/new**: Tenant management module | New B module |
| `apps/api/src/tenants/dto/create-tenant.dto.ts` | **Create/new**: Tenant DTO | New B module |
| `apps/api/src/tenants/dto/update-tenant.dto.ts` | **Create/new**: Tenant update DTO | New B module |
| `apps/api/src/users/users.service.ts` | **Modify**: Add tenant-aware user queries | Filter by tenantId where appropriate |
| `apps/api/src/users/users.controller.ts` | **Modify**: Add tenant-related routes | Optional tenant routes |
| `nestjs.config` or `auth.guard.ts` | **Modify**: Add Argon2 password hashing option | B auth integration into A's structure |
| `env` files | **Modify**: Add optional `TENANT_` environment variables | Configuration, not schema |

**Files that must NOT be modified:**
- `prisma/migrations/20261107120842_init/migration.sql` - A's canonical init
- `prisma/migrations/20261107182937_global_user_email_unique/migration.sql` - A's unique email migration
- `prisma/migrations/20261109132853_add_organization_status/migration.sql` - A's organization isActive
- All existing NestJS module files in A's `auth/`, `health/`, `admin/` packages

---

## 5. Migration and Rollback Risks

| Risk | Impact | Mitigation |
|------|--------|-----------|
| **Data loss from ALTER TABLE** | Low - columns are optional (`?`), null-tolerant | Use `ADD COLUMN` with `?`; no data removal |
| **Unique constraint violation on User.email** | Low - existing constraint preserved; new `tenantId` has no unique constraint | Migration 5 adds nullable column; no existing data affected |
| **FK violation if Organization rows deleted** | Low - `ON DELETE SET NULL` on both `orgId` and proposed `tenantId` | FK actions are safe; orphan protection |
| **Application breakage from new fields** | Low - fields are optional; Prisma client handles `?` gracefully | Add type guards; gradual rollout |
| **Frontend route conflicts** | Low - new API routes under `/api/tenant/` and `/api/platform-settings/` | Prefix-based; no conflicts with A's `/api/auth/`, `/api/users/` |
| **ML pipeline impact** | None - `Transaction` schema unchanged; `riskLevel` index preserved | Fraud detection pipeline untouched |
| **Migration 5 rollback failure** | Low - rollback removes columns and indexes; reversible by design | Test rollback in dev environment first |
| **TenatId duplication/orphan issues** | Medium - `tenantId` references `Organization.id`; ensure org exists | Application logic validates org exists before assigning tenantId |

**Risk level: LOW** - All changes are additive, optional, and reversible. No existing data or schema structures are modified or removed.

---

## 6. Database Verification and Acceptance Tests

### Acceptance Test Suite

| Test | Description | Expected |
|------|-------------|----------|
| **AT-001** | Verify A's existing schema unchanged | `git diff` of `prisma/schema.prisma` shows only added `tenantId` fields |
| **AT-002** | Verify Migration 5 can be applied | `prisma migrate deploy` (preview) shows only new columns |
| **AT-003** | Verify Migration 5 can be rolled back | `prisma migrate reset` or manual SQL rollback restores original schema |
| **AT-004** | Verify User.query with/without tenantId works | Prisma `findMany({ where: { tenantId: null } })` returns all existing users |
| **AT-005** | Verify PlatformSetting.query with/without tenantId works | `findMany` returns global settings + tenant-specific settings |
| **AT-006** | Verify fraud transaction schema unchanged | `Transaction` model diff shows zero changes; `riskLevel` index intact |
| **AT-007** | Verify Organization.isActive preserved | Existing migration 3 column preserved |
| **AT-008** | Verify unique User.email constraint intact | `@@unique([email])` unchanged from migration 2 |
| **AT-009** | Verify no breaking changes to API routes | `git diff` of NestJS controller files shows only additive changes |
| **AT-010** | Verify 138 staged paths still staged | `git diff --cached --name-only \| Measure-Object -Line` = 138 |

### Database Configuration Verification

| Item | Status |
|------|--------|
| **DATABASE_URL** | Must point to Postgres instance; verify connection string includes `postgresql://...` |
| **Current environment** | Development/test environment safe for migration 5; production requires data backup first |
| **Migration tool** | `prisma migrate` recommended; manual SQL also viable |
| **Seed data compatibility** | Verify `prisma/seed.ts` doesn't reference removed/changed fields |
| **Connection pool** | Ensure `prisma.json` or `schema.prisma` `datasource` config is valid |

---

## Summary: Canonical Target Schema

**A's schema is preserved exactly.** The following additive changes are proposed:

1. **`User.tenantId?: String`** - Optional tenant affiliation; references `Organization.id`; no unique constraint; allows gradual B integration
2. **`PlatformSetting.tenantId?: String`** - Tenant-specific platform settings alongside global A settings
3. **Migration 5**: Add both optional columns + indexes + FKs; fully reversible
4. **No new models** - Use `Organization` + `User.tenantId` directly; simpler, less complexity
5. **All existing indexes, constraints, enums preserved** - Zero breaking changes to A's canonical schema

**The goal is an end-to-end demonstration today.** The proposed changes are:
- Minimal: 1 migration file, 2 model field additions
- Reversible: Full rollback script included
- Non-breaking: All optional, zero existing data modification
- Focused: Only tenant/platform scoping; no fraud transaction changes

**Wait for approval before executing any schema or database modifications.**

---

**STRICTLY READ-ONLY:** This report is a read-only design inspection. No migrations, schema changes, or database modifications have been executed. Wait for explicit approval before proceeding to Phase 1 implementation.

**Phase 1 objective: Reconcile B's governance database architecture with A's original FraudSentinel schema, keeping A's schema and migration history canonical. Goal: working end-to-end demonstration today.**