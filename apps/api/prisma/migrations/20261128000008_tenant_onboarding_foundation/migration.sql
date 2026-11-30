BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "ActivationStatus" AS ENUM ('ACTIVE', 'PENDING_ACTIVATION');
ALTER TABLE "Organization" ADD COLUMN "email" TEXT, ADD COLUMN "phone" TEXT;
ALTER TABLE "User" ADD COLUMN "activationStatus" "ActivationStatus" NOT NULL DEFAULT 'ACTIVE';

COMMIT;
