BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateEnum
CREATE TYPE "TransactionProcessingStatus" AS ENUM ('ACCEPTED', 'PROCESSING', 'SCORED', 'FAILED');

-- CreateTable
CREATE TABLE "TransactionIngestion" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "merchantId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "eventId" UUID NOT NULL,
    "transactionRef" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "status" "TransactionProcessingStatus" NOT NULL DEFAULT 'ACCEPTED',
    "transactionId" TEXT,
    "simulationRunId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "publishAttempts" INTEGER NOT NULL DEFAULT 0,
    "publishOwner" TEXT,
    "publishLeaseUntil" TIMESTAMP(3),
    "nextPublishAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processingStartedAt" TIMESTAMP(3),
    "scoredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "processingMs" DOUBLE PRECISION,
    "inferenceMs" DOUBLE PRECISION,
    "explanationMs" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionIngestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TransactionIngestion_publishedAt_nextPublishAt_idx" ON "TransactionIngestion"("publishedAt", "nextPublishAt");

-- CreateIndex
CREATE INDEX "TransactionIngestion_orgId_status_createdAt_idx" ON "TransactionIngestion"("orgId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "TransactionIngestion_simulationRunId_idx" ON "TransactionIngestion"("simulationRunId");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionIngestion_orgId_eventId_key" ON "TransactionIngestion"("orgId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionIngestion_orgId_transactionRef_key" ON "TransactionIngestion"("orgId", "transactionRef");

-- CreateIndex
CREATE UNIQUE INDEX "TransactionIngestion_transactionId_orgId_key" ON "TransactionIngestion"("transactionId", "orgId");

-- AddForeignKey
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_actorId_orgId_fkey" FOREIGN KEY ("actorId", "orgId") REFERENCES "User"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_merchantId_orgId_fkey" FOREIGN KEY ("merchantId", "orgId") REFERENCES "Merchant"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_transactionId_orgId_fkey" FOREIGN KEY ("transactionId", "orgId") REFERENCES "Transaction"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
