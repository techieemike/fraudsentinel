BEGIN;
SET LOCAL lock_timeout = '5s';
-- Additive only: historical simulation runs retain NULL and remain compatible.
ALTER TABLE "SimulationRun" ADD COLUMN "channelMix" JSONB;
COMMIT;
