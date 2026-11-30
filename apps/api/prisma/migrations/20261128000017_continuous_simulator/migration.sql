BEGIN;
SET LOCAL lock_timeout = '5s';
-- CreateEnum
CREATE TYPE "SimulationStatus" AS ENUM ('RUNNING', 'PAUSED', 'STOPPED');

-- AlterTable
ALTER TABLE "TransactionIngestion" ADD COLUMN     "syntheticGroundTruthFraud" BOOLEAN,
ADD COLUMN     "syntheticScenario" TEXT,
ALTER COLUMN "actorId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "SimulationRun" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" "SimulationStatus" NOT NULL DEFAULT 'RUNNING',
    "rate" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "scenarioMix" JSONB NOT NULL,
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "generated" INTEGER NOT NULL DEFAULT 0,
    "nextAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseOwner" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimulationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SimulationRun_status_nextAt_idx" ON "SimulationRun"("status", "nextAt");

-- CreateIndex
CREATE INDEX "SimulationRun_orgId_createdAt_idx" ON "SimulationRun"("orgId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SimulationRun_id_orgId_key" ON "SimulationRun"("id", "orgId");

-- AddForeignKey
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_simulationRunId_orgId_fkey" FOREIGN KEY ("simulationRunId", "orgId") REFERENCES "SimulationRun"("id", "orgId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SimulationRun" ADD CONSTRAINT "SimulationRun_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "SimulationRun_one_active_per_org" ON "SimulationRun"("orgId") WHERE "status" IN ('RUNNING','PAUSED');
ALTER TABLE "TransactionIngestion" ADD CONSTRAINT "TransactionIngestion_actor_source_check" CHECK (("actorId" IS NOT NULL AND "simulationRunId" IS NULL) OR ("actorId" IS NULL AND "simulationRunId" IS NOT NULL));
COMMIT;
