-- Existing duplicate pending rows must be resolved before applying this index.
CREATE UNIQUE INDEX "Escalation_one_pending_per_transaction_idx"
ON "Escalation" ("orgId", "transactionId")
WHERE "status" = 'PENDING';
