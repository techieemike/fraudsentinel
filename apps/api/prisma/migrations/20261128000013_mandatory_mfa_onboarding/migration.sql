BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TYPE "OnboardingStage" ADD VALUE IF NOT EXISTS 'PENDING_PLATFORM_APPROVAL';
ALTER TABLE "OnboardingInvitation" ADD COLUMN "description" TEXT, ADD COLUMN "encryptedLink" TEXT,
 ADD COLUMN "nameRestriction" TEXT, ADD COLUMN "phoneRestriction" TEXT, ALTER COLUMN "orgId" DROP NOT NULL;
ALTER TABLE "OnboardingRegistration" ADD COLUMN "decidedById" TEXT, ADD COLUMN "submittedAt" TIMESTAMP(3),
 ADD COLUMN "recoveryAcknowledgedAt" TIMESTAMP(3), ALTER COLUMN "orgId" DROP NOT NULL;
ALTER TABLE "OnboardingMessage" ADD COLUMN "deduplicationKey" TEXT, ALTER COLUMN "orgId" DROP NOT NULL;
ALTER TABLE "OnboardingRegistration" DROP CONSTRAINT "OnboardingRegistration_invitationId_orgId_fkey",
 DROP CONSTRAINT "OnboardingRegistration_userId_orgId_fkey";
ALTER TABLE "OnboardingMessage" DROP CONSTRAINT "OnboardingMessage_invitationId_orgId_fkey";
ALTER TABLE "OnboardingRegistration" ADD CONSTRAINT "OnboardingRegistration_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "OnboardingInvitation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 ADD CONSTRAINT "OnboardingRegistration_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 ADD CONSTRAINT "OnboardingRegistration_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"(id) ON DELETE RESTRICT;
ALTER TABLE "OnboardingMessage" ADD CONSTRAINT "OnboardingMessage_invitationId_fkey" FOREIGN KEY ("invitationId") REFERENCES "OnboardingInvitation"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_role_scope_check" CHECK ((role='SUPER_ADMIN' AND "orgId" IS NULL) OR (role<>'SUPER_ADMIN' AND "orgId" IS NOT NULL));
CREATE UNIQUE INDEX "OnboardingMessage_deduplicationKey_key" ON "OnboardingMessage"("deduplicationKey");

CREATE TABLE "MfaCredential" (
 id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 "encryptedSecret" TEXT NOT NULL, "lastCounter" BIGINT, "recoveryHashes" JSONB,
 "enabledAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MfaCredential_userId_idx" ON "MfaCredential"("userId");
CREATE UNIQUE INDEX "MfaCredential_current_user_key" ON "MfaCredential"("userId") WHERE "revokedAt" IS NULL;
CREATE TABLE "MfaResetRequest" (
 id TEXT PRIMARY KEY, "userId" TEXT NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT,
 "orgId" TEXT REFERENCES "Organization"(id) ON DELETE RESTRICT, role "Role" NOT NULL,
 reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
 "firstApproverId" TEXT REFERENCES "User"(id) ON DELETE RESTRICT,
 "decidedById" TEXT REFERENCES "User"(id) ON DELETE RESTRICT, "decidedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MfaResetRequest_orgId_status_idx" ON "MfaResetRequest"("orgId",status);
CREATE INDEX "MfaResetRequest_userId_status_idx" ON "MfaResetRequest"("userId",status);
CREATE UNIQUE INDEX "MfaResetRequest_pending_user_key" ON "MfaResetRequest"("userId") WHERE status='PENDING';

-- Null-safe tenant/role checks preserve the previous composite-FK protections and
-- additionally support platform registrations without inventing an organisation.
CREATE FUNCTION fraudsentinel_onboarding_scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE invitation_org TEXT; invitation_role "Role"; account_org TEXT; account_role "Role";
BEGIN
 SELECT "orgId",role INTO invitation_org,invitation_role FROM "OnboardingInvitation" WHERE id=NEW."invitationId";
 IF NOT FOUND OR NEW."orgId" IS DISTINCT FROM invitation_org THEN RAISE EXCEPTION 'Onboarding organisation mismatch' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='OnboardingRegistration' THEN
  SELECT "orgId",role INTO account_org,account_role FROM "User" WHERE id=NEW."userId";
  IF NOT FOUND OR account_org IS DISTINCT FROM NEW."orgId" OR account_role<>invitation_role THEN RAISE EXCEPTION 'Onboarding account scope mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "OnboardingRegistration_scope_guard" BEFORE INSERT OR UPDATE ON "OnboardingRegistration" FOR EACH ROW EXECUTE FUNCTION fraudsentinel_onboarding_scope_guard();
CREATE TRIGGER "OnboardingMessage_scope_guard" BEFORE INSERT OR UPDATE ON "OnboardingMessage" FOR EACH ROW EXECUTE FUNCTION fraudsentinel_onboarding_scope_guard();
COMMIT;
