BEGIN;

ALTER TABLE "Transaction"
    ADD COLUMN "acquiredById" TEXT,
    ADD COLUMN "acquiredAt" TIMESTAMP(3);

ALTER TABLE "Transaction"
    ADD CONSTRAINT "Transaction_acquiredById_orgId_fkey"
    FOREIGN KEY ("acquiredById", "orgId")
    REFERENCES "User"("id", "orgId")
    ON DELETE RESTRICT
    ON UPDATE CASCADE;

ALTER TABLE "Transaction"
    ADD CONSTRAINT "Transaction_acquisition_pair_check"
    CHECK (
        ("acquiredById" IS NULL AND "acquiredAt" IS NULL)
        OR
        ("acquiredById" IS NOT NULL AND "acquiredAt" IS NOT NULL)
    );

CREATE INDEX "Transaction_orgId_acquiredById_reviewStatus_idx"
    ON "Transaction"("orgId", "acquiredById", "reviewStatus");

COMMIT;
