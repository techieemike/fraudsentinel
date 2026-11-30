-- Merchant owners need read access to the simplified, merchant-scoped service
-- status rendered on their dashboard. The telemetry service returns no model
-- internals, throughput telemetry or other merchants' records to this role.
INSERT INTO "Permission" ("id", "orgId", "role", "action")
SELECT 'perm_merchant_owner_models_read', NULL::text, 'MERCHANT_OWNER'::"Role", 'models.read'
WHERE NOT EXISTS (
  SELECT 1
  FROM "Permission"
  WHERE "orgId" IS NULL
    AND "role" = 'MERCHANT_OWNER'
    AND "action" = 'models.read'
);
