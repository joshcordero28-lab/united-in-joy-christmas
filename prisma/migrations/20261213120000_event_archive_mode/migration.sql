-- Post-event archive flag. Additive only: no guest, vote, raffle, or audit rows are changed.
ALTER TABLE "EventConfig" ADD COLUMN "archiveMode" BOOLEAN NOT NULL DEFAULT false;

-- This release closes the existing event. A missing row is created later by the app.
UPDATE "EventConfig" SET "archiveMode" = true WHERE "id" = 'default';
