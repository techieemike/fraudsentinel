BEGIN;
SET LOCAL lock_timeout = '5s';

-- No backfill: legacy accounts remain eligible for email login only.
ALTER TABLE "User" ADD COLUMN "phoneVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "phoneVerifiedNumber" TEXT;

-- Expression indexes protect identities across tenants and mixed-case clients.
CREATE UNIQUE INDEX "User_normalized_email_key" ON "User" (lower(btrim("email")));
CREATE UNIQUE INDEX "User_normalized_phone_key" ON "User" (btrim("phone")) WHERE "phone" IS NOT NULL;
ALTER TABLE "User" ADD CONSTRAINT "User_phone_e164_check"
  CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{1,14}$');
ALTER TABLE "User" ADD CONSTRAINT "User_verified_phone_binding_check" CHECK (
  ("phoneVerifiedAt" IS NULL AND "phoneVerifiedNumber" IS NULL) OR
  ("phoneVerifiedAt" IS NOT NULL AND "phoneVerifiedNumber" IS NOT NULL AND
    "phone" IS NOT NULL AND "phoneVerifiedNumber" = "phone")
);
COMMIT;
