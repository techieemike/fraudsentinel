BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "RuleAction" AS ENUM ('REVIEW', 'BLOCK');
CREATE TYPE "RuleField" AS ENUM ('amount', 'currency', 'paymentChannel', 'country', 'merchantId', 'riskScore', 'riskLevel');
CREATE TYPE "RuleOperator" AS ENUM ('eq', 'in', 'gte', 'lte', 'contains');

CREATE TABLE "FraudRule" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "conditions" JSONB NOT NULL,
    "action" "RuleAction" NOT NULL DEFAULT 'REVIEW',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FraudRule_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "FraudRule" ADD CONSTRAINT "FraudRule_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "FraudRule_orgId_name_key" ON "FraudRule"("orgId", "name");
CREATE INDEX "FraudRule_orgId_enabled_priority_idx" ON "FraudRule"("orgId", "enabled", "priority");

COMMIT;
