-- Live Voting (timed polls). Additive only — no changes to existing tables.
-- Eligibility: QR/link is enough at the venue. One vote per browser/device via
-- httpOnly signed device token (deviceTokenHash). If a verified voter session
-- already exists, voterId is also recorded so that identity cannot vote twice
-- across devices. Limitation: a guest on a different phone with no verified
-- session can cast another ballot.

CREATE TYPE "LivePollStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

CREATE TABLE "LivePoll" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" "LivePollStatus" NOT NULL DEFAULT 'DRAFT',
    "durationSeconds" INTEGER NOT NULL DEFAULT 60,
    "opensAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LivePoll_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LivePoll_publicId_key" ON "LivePoll"("publicId");
CREATE INDEX "LivePoll_status_idx" ON "LivePoll"("status");
CREATE INDEX "LivePoll_createdAt_idx" ON "LivePoll"("createdAt");

CREATE TABLE "LivePollChoice" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LivePollChoice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LivePollChoice_pollId_sortOrder_idx" ON "LivePollChoice"("pollId", "sortOrder");

CREATE TABLE "LivePollVote" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "choiceId" TEXT NOT NULL,
    "voterId" TEXT,
    "deviceTokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LivePollVote_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LivePollVote_pollId_deviceTokenHash_key" ON "LivePollVote"("pollId", "deviceTokenHash");
CREATE UNIQUE INDEX "LivePollVote_pollId_voterId_key" ON "LivePollVote"("pollId", "voterId");
CREATE INDEX "LivePollVote_pollId_idx" ON "LivePollVote"("pollId");
CREATE INDEX "LivePollVote_choiceId_idx" ON "LivePollVote"("choiceId");
CREATE INDEX "LivePollVote_voterId_idx" ON "LivePollVote"("voterId");

ALTER TABLE "LivePollChoice" ADD CONSTRAINT "LivePollChoice_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "LivePoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LivePollVote" ADD CONSTRAINT "LivePollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "LivePoll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LivePollVote" ADD CONSTRAINT "LivePollVote_choiceId_fkey" FOREIGN KEY ("choiceId") REFERENCES "LivePollChoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "LivePollVote" ADD CONSTRAINT "LivePollVote_voterId_fkey" FOREIGN KEY ("voterId") REFERENCES "Attendee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
