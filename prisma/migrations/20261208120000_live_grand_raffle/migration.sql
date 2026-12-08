-- Live Grand Raffle (additive only)

CREATE TYPE "RaffleEligibilityMode" AS ENUM ('ALL_REGISTERED', 'CHECKED_IN_ONLY');
CREATE TYPE "RaffleDrawStatus" AS ENUM ('ANIMATING', 'REVEALED', 'CONFIRMED', 'VOIDED');

CREATE TABLE "RaffleSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "eligibilityMode" "RaffleEligibilityMode" NOT NULL DEFAULT 'CHECKED_IN_ONLY',
    "excludePreviousWinners" BOOLEAN NOT NULL DEFAULT true,
    "animationDurationMs" INTEGER NOT NULL DEFAULT 10000,
    "countdownMs" INTEGER NOT NULL DEFAULT 3000,
    "activeDrawId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaffleSettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RaffleSettings_activeDrawId_key" ON "RaffleSettings"("activeDrawId");

CREATE TABLE "RafflePrize" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "imageDataUrl" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RafflePrize_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "RafflePrize_sortOrder_idx" ON "RafflePrize"("sortOrder");
CREATE INDEX "RafflePrize_isActive_idx" ON "RafflePrize"("isActive");

CREATE TABLE "RaffleExclusion" (
    "id" TEXT NOT NULL,
    "attendeeId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RaffleExclusion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RaffleExclusion_attendeeId_key" ON "RaffleExclusion"("attendeeId");
CREATE INDEX "RaffleExclusion_createdAt_idx" ON "RaffleExclusion"("createdAt");

CREATE TABLE "RaffleDraw" (
    "id" TEXT NOT NULL,
    "prizeId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "winnerAttendeeId" TEXT NOT NULL,
    "winnerDisplayName" TEXT NOT NULL,
    "eligibleCount" INTEGER NOT NULL,
    "eligibleSnapshotHash" TEXT NOT NULL,
    "status" "RaffleDrawStatus" NOT NULL DEFAULT 'ANIMATING',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "countdownEndsAt" TIMESTAMP(3) NOT NULL,
    "shuffleEndsAt" TIMESTAMP(3) NOT NULL,
    "revealAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "claimedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RaffleDraw_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "RaffleDraw_idempotencyKey_key" ON "RaffleDraw"("idempotencyKey");
CREATE INDEX "RaffleDraw_prizeId_idx" ON "RaffleDraw"("prizeId");
CREATE INDEX "RaffleDraw_winnerAttendeeId_idx" ON "RaffleDraw"("winnerAttendeeId");
CREATE INDEX "RaffleDraw_status_idx" ON "RaffleDraw"("status");
CREATE INDEX "RaffleDraw_createdAt_idx" ON "RaffleDraw"("createdAt");
CREATE INDEX "RaffleDraw_claimedAt_idx" ON "RaffleDraw"("claimedAt");

-- At most one animating/revealed draw at a time (DB-level concurrency lock).
CREATE UNIQUE INDEX "RaffleDraw_one_active" ON "RaffleDraw" ((1))
WHERE "status" IN ('ANIMATING', 'REVEALED');

ALTER TABLE "RaffleExclusion" ADD CONSTRAINT "RaffleExclusion_attendeeId_fkey" FOREIGN KEY ("attendeeId") REFERENCES "Attendee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RaffleDraw" ADD CONSTRAINT "RaffleDraw_prizeId_fkey" FOREIGN KEY ("prizeId") REFERENCES "RafflePrize"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RaffleDraw" ADD CONSTRAINT "RaffleDraw_winnerAttendeeId_fkey" FOREIGN KEY ("winnerAttendeeId") REFERENCES "Attendee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RaffleSettings" ADD CONSTRAINT "RaffleSettings_activeDrawId_fkey" FOREIGN KEY ("activeDrawId") REFERENCES "RaffleDraw"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "RaffleSettings" ("id", "eligibilityMode", "excludePreviousWinners", "animationDurationMs", "countdownMs", "updatedAt")
VALUES ('default', 'CHECKED_IN_ONLY', true, 10000, 3000, CURRENT_TIMESTAMP);
