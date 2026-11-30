-- ============================================================================
-- Migration 5: Add PlatformSetting id primary key + org scoping
-- ============================================================================
-- Purpose:
--   Transition PlatformSetting from key-as-PK to id-as-PK with org scoping.
--   Preserve all existing key values and data.
--   Add global and organization-specific uniqueness constraints.
-- ============================================================================

-- Step 1: Add the new ID column as nullable for backfilling.
ALTER TABLE "PlatformSetting"
ADD COLUMN "id" TEXT;

-- Step 2: Backfill existing rows with deterministic, unique IDs.
-- Use ctid to identify rows because the newly added id column is NULL.
WITH numbered AS (
  SELECT
    ctid AS row_locator,
    row_number() OVER (
      ORDER BY "createdAt", "key"
    ) AS rn
  FROM "PlatformSetting"
)
UPDATE "PlatformSetting" AS settings
SET "id" = 'PS-' || lpad(numbered.rn::text, 6, '0')
FROM numbered
WHERE settings.ctid = numbered.row_locator;

-- Step 3: Enforce the new primary key.
ALTER TABLE "PlatformSetting"
ALTER COLUMN "id" SET NOT NULL;

ALTER TABLE "PlatformSetting"
DROP CONSTRAINT "PlatformSetting_pkey";

ALTER TABLE "PlatformSetting"
ADD CONSTRAINT "PlatformSetting_pkey" PRIMARY KEY ("id");

-- Step 4: Add nullable organisation scoping.
ALTER TABLE "PlatformSetting"
ADD COLUMN "orgId" TEXT;

-- Step 5: Add the organisation foreign key.
ALTER TABLE "PlatformSetting"
ADD CONSTRAINT "PlatformSetting_orgId_fkey"
FOREIGN KEY ("orgId")
REFERENCES "Organization"("id")
ON DELETE SET NULL
ON UPDATE CASCADE;

-- Step 6: Enforce one global setting per key.
CREATE UNIQUE INDEX "PlatformSetting_globalKey_idx"
ON "PlatformSetting"("key")
WHERE "orgId" IS NULL;

-- Step 7: Enforce one setting per key within each organisation.
CREATE UNIQUE INDEX "PlatformSetting_orgKey_idx"
ON "PlatformSetting"("key", "orgId");

-- Step 8: Retain the category index created by the previous migration.
-- PlatformSetting_category_idx already exists; no action is required.
