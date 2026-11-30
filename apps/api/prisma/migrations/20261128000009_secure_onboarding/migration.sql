BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateEnum
CREATE TYPE "InvitationKind" AS ENUM ('INITIAL_ADMIN', 'INDIVIDUAL', 'TEAM');

-- CreateEnum
CREATE TYPE "OnboardingStage" AS ENUM ('EMAIL_VERIFICATION', 'PHONE_VERIFICATION', 'MFA_SETUP', 'RECOVERY_ACKNOWLEDGMENT', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED');

-- CreateEnum
CREATE TYPE "VerificationChannel" AS ENUM ('EMAIL', 'SMS');

-- CreateTable
CREATE TABLE "OnboardingInvitation" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "targetUserId" TEXT,
    "kind" "InvitationKind" NOT NULL,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "emailRestriction" TEXT,
    "maxRegistrations" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingRegistration" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionHash" TEXT,
    "sessionExpiresAt" TIMESTAMP(3),
    "stage" "OnboardingStage" NOT NULL DEFAULT 'EMAIL_VERIFICATION',
    "emailVerifiedAt" TIMESTAMP(3),
    "phoneVerifiedAt" TIMESTAMP(3),
    "encryptedTotpSecret" TEXT,
    "lastTotpCounter" BIGINT,
    "recoveryCodes" JSONB,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingRegistration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OnboardingChallenge" (
    "registrationId" TEXT NOT NULL,
    "channel" "VerificationChannel" NOT NULL,
    "codeDigest" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resendAfter" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "OnboardingChallenge_pkey" PRIMARY KEY ("registrationId","channel")
);

-- CreateTable
CREATE TABLE "OnboardingMessage" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "invitationId" TEXT NOT NULL,
    "channel" "VerificationChannel" NOT NULL,
    "purpose" TEXT NOT NULL,
    "encryptedPayload" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "acceptedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OnboardingMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingInvitation_tokenHash_key" ON "OnboardingInvitation"("tokenHash");

-- CreateIndex
CREATE INDEX "OnboardingInvitation_orgId_createdAt_idx" ON "OnboardingInvitation"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingInvitation_id_orgId_key" ON "OnboardingInvitation"("id", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingRegistration_userId_key" ON "OnboardingRegistration"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingRegistration_sessionHash_key" ON "OnboardingRegistration"("sessionHash");

-- CreateIndex
CREATE INDEX "OnboardingRegistration_orgId_stage_idx" ON "OnboardingRegistration"("orgId", "stage");

-- CreateIndex
CREATE INDEX "OnboardingRegistration_invitationId_orgId_idx" ON "OnboardingRegistration"("invitationId", "orgId");

-- CreateIndex
CREATE UNIQUE INDEX "OnboardingRegistration_userId_orgId_key" ON "OnboardingRegistration"("userId", "orgId");

-- CreateIndex
CREATE INDEX "OnboardingMessage_availableAt_acceptedAt_failedAt_idx" ON "OnboardingMessage"("availableAt", "acceptedAt", "failedAt");

-- CreateIndex
CREATE INDEX "OnboardingMessage_invitationId_orgId_idx" ON "OnboardingMessage"("invitationId", "orgId");

-- AddForeignKey
ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_targetUserId_orgId_fkey" FOREIGN KEY ("targetUserId", "orgId") REFERENCES "User"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingRegistration" ADD CONSTRAINT "OnboardingRegistration_invitationId_orgId_fkey" FOREIGN KEY ("invitationId", "orgId") REFERENCES "OnboardingInvitation"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingRegistration" ADD CONSTRAINT "OnboardingRegistration_userId_orgId_fkey" FOREIGN KEY ("userId", "orgId") REFERENCES "User"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingChallenge" ADD CONSTRAINT "OnboardingChallenge_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "OnboardingRegistration"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OnboardingMessage" ADD CONSTRAINT "OnboardingMessage_invitationId_orgId_fkey" FOREIGN KEY ("invitationId", "orgId") REFERENCES "OnboardingInvitation"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "OnboardingInvitation" ADD CONSTRAINT "OnboardingInvitation_scope_check" CHECK (
    ("kind" = 'INITIAL_ADMIN' AND "role" = 'ADMIN' AND "targetUserId" IS NOT NULL
        AND "emailRestriction" IS NOT NULL AND "maxRegistrations" = 1)
    OR ("kind" = 'INDIVIDUAL' AND "role" IN ('ANALYST', 'MERCHANT_OWNER', 'VIEWER')
        AND "targetUserId" IS NULL AND "maxRegistrations" = 1)
    OR ("kind" = 'TEAM' AND "role" IN ('ANALYST', 'MERCHANT_OWNER', 'VIEWER')
        AND "targetUserId" IS NULL AND "emailRestriction" IS NULL AND "maxRegistrations" BETWEEN 1 AND 100)
);
ALTER TABLE "OnboardingChallenge" ADD CONSTRAINT "OnboardingChallenge_attempts_check"
    CHECK ("attempts" BETWEEN 0 AND 5);
COMMIT;
