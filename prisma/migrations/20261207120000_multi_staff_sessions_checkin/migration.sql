-- Multi-staff sessions + richer check-in audit (additive only).

ALTER TABLE "StaffAccount" ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "StaffSession" (
    "id" TEXT NOT NULL,
    "staffAccountId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "deviceLabel" TEXT,
    "userAgent" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" TEXT,

    CONSTRAINT "StaffSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "StaffSession_tokenHash_key" ON "StaffSession"("tokenHash");
CREATE INDEX IF NOT EXISTS "StaffSession_staffAccountId_idx" ON "StaffSession"("staffAccountId");
CREATE INDEX IF NOT EXISTS "StaffSession_lastSeenAt_idx" ON "StaffSession"("lastSeenAt");
CREATE INDEX IF NOT EXISTS "StaffSession_revokedAt_idx" ON "StaffSession"("revokedAt");

DO $$ BEGIN
  ALTER TABLE "StaffSession" ADD CONSTRAINT "StaffSession_staffAccountId_fkey"
    FOREIGN KEY ("staffAccountId") REFERENCES "StaffAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "CheckInEvent" ADD COLUMN IF NOT EXISTS "result" TEXT;
ALTER TABLE "CheckInEvent" ADD COLUMN IF NOT EXISTS "stationId" TEXT;
ALTER TABLE "CheckInEvent" ADD COLUMN IF NOT EXISTS "guestName" TEXT;
ALTER TABLE "CheckInEvent" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "CheckInEvent_idempotencyKey_key" ON "CheckInEvent"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "CheckInEvent_staffUserId_idx" ON "CheckInEvent"("staffUserId");
CREATE INDEX IF NOT EXISTS "CheckInEvent_result_idx" ON "CheckInEvent"("result");
