BEGIN;
SET LOCAL lock_timeout = '5s';
-- Retain invitation kind, target-user and capacity restrictions while permitting
-- independently approved ADMIN and SUPER_ADMIN applications. Tenant/platform
-- separation remains enforced by OnboardingInvitation_role_scope_check.
ALTER TABLE "OnboardingInvitation" DROP CONSTRAINT "OnboardingInvitation_scope_check";
ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_scope_check" CHECK (
 ("kind"='INITIAL_ADMIN' AND "role"='ADMIN' AND "targetUserId" IS NOT NULL AND "emailRestriction" IS NOT NULL AND "maxRegistrations"=1)
 OR ("kind"='INDIVIDUAL' AND "role" IN ('ANALYST','MERCHANT_OWNER','VIEWER','ADMIN','SUPER_ADMIN') AND "targetUserId" IS NULL AND "maxRegistrations"=1)
 OR ("kind"='TEAM' AND "role" IN ('ANALYST','MERCHANT_OWNER','VIEWER','ADMIN','SUPER_ADMIN') AND "targetUserId" IS NULL AND "emailRestriction" IS NULL AND "maxRegistrations" BETWEEN 1 AND 10000)
);
COMMIT;
