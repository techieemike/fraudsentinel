BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateEnum
CREATE TYPE "InAppPriority" AS ENUM ('NORMAL', 'HIGH', 'URGENT');

-- CreateTable
CREATE TABLE "InAppNotification" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "priority" "InAppPriority" NOT NULL,
    "transactionId" TEXT NOT NULL,
    "escalationId" TEXT,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "InAppNotification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InAppNotification_orgId_recipientId_readAt_createdAt_idx" ON "InAppNotification"("orgId", "recipientId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InAppNotification_orgId_recipientId_eventKey_key" ON "InAppNotification"("orgId", "recipientId", "eventKey");

-- AddForeignKey
ALTER TABLE "InAppNotification" ADD CONSTRAINT "InAppNotification_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InAppNotification" ADD CONSTRAINT "InAppNotification_recipientId_orgId_fkey" FOREIGN KEY ("recipientId", "orgId") REFERENCES "User"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InAppNotification" ADD CONSTRAINT "InAppNotification_transactionId_orgId_fkey" FOREIGN KEY ("transactionId", "orgId") REFERENCES "Transaction"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InAppNotification" ADD CONSTRAINT "InAppNotification_escalationId_orgId_fkey" FOREIGN KEY ("escalationId", "orgId") REFERENCES "Escalation"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
