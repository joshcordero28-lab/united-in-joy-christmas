import { NextResponse } from "next/server";
import { z } from "zod";
import { VotingState, VotingVisibility } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { getEventConfig } from "@/lib/event";
import { isAudienceChoiceEnabled } from "@/lib/feature-flags";
import { writeAudit } from "@/lib/audit";
import { activeVoteWhere, countActiveVotes } from "@/lib/attendee-removal";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const patchSchema = z.object({
  /// HIDDEN | REVEALED — whether attendees may access the ballot at all.
  visibility: z.nativeEnum(VotingVisibility).optional(),
  /// CLOSED | OPEN — whether votes are accepted (OPEN only meaningful when revealed).
  state: z.enum(["CLOSED", "OPEN"]).optional(),
  /// Publish Audience Choice tallies to attendees (requires visibility REVEALED).
  resultsPublished: z.boolean().optional(),
  resolveTieGroupId: z.string().optional(),
  /// Clear correction-pending after organizer reviews voided-ballot impact.
  acknowledgeResultsCorrection: z.boolean().optional(),
});

export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const featureEnabled = isAudienceChoiceEnabled();
    if (!featureEnabled) {
      return NextResponse.json({
        enabled: false,
        featureEnabled: false,
        visibility: "HIDDEN",
        talentVotingState: "CLOSED",
        resultsPublished: false,
        resultsCorrectionPending: false,
        resultsLabel: "Audience Choice",
        privateResults: [],
        ties: null,
        voteCount: 0,
        voidedVoteCount: 0,
        approvedGroups: [],
        ballotAudit: [],
        legacyKingQueenVoteCount: 0,
        publicPhase: "feature_disabled",
        note: "Audience Choice is disabled for this event (AUDIENCE_CHOICE_ENABLED). Set to true and restart to restore.",
      });
    }

    const event = await getEventConfig();
    const tallies = await prisma.audienceVote.groupBy({
      by: ["groupId"],
      where: activeVoteWhere(),
      _count: { _all: true },
    });

    const groups = await prisma.talentGroup.findMany({
      where: { status: "APPROVED" },
      select: { id: true, groupName: true, performanceTitle: true, performanceOrder: true },
      orderBy: [{ performanceOrder: "asc" }, { groupName: "asc" }],
    });
    const nameById = Object.fromEntries(
      groups.map((g) => [g.id, { name: g.groupName, title: g.performanceTitle }]),
    );

    const results = tallies
      .map((t) => ({
        groupId: t.groupId,
        groupName: nameById[t.groupId]?.name || t.groupId,
        performanceTitle: nameById[t.groupId]?.title || "",
        votes: t._count._all,
      }))
      .sort((a, b) => b.votes - a.votes);

    const recentVotes = await prisma.audienceVote.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        castBy: true,
        createdAt: true,
        voidedAt: true,
        voidedReason: true,
        voter: { select: { fullName: true, registrationPartyId: true } },
        group: { select: { groupName: true } },
        castByParty: { select: { managerName: true } },
      },
    });

    return NextResponse.json({
      enabled: true,
      featureEnabled: true,
      visibility: event.talentVotingVisibility,
      talentVotingState:
        event.talentVotingState === "OPEN" ? "OPEN" : "CLOSED",
      resultsPublished: event.talentResultsPublished,
      resultsCorrectionPending: event.talentResultsCorrectionPending,
      resultsLabel: "Audience Choice",
      // Organizer always sees private tallies in dashboard (not public).
      privateResults: results,
      ties: detectTie(results),
      voteCount: await countActiveVotes(),
      voidedVoteCount: await prisma.audienceVote.count({
        where: { voidedAt: { not: null } },
      }),
      approvedGroups: groups,
      ballotAudit: recentVotes.map((v) => ({
        id: v.id,
        attendeeName: v.voter.fullName,
        groupName: v.group.groupName,
        castBy: v.castBy,
        managerName: v.castByParty?.managerName || null,
        partyId: v.voter.registrationPartyId,
        createdAt: v.createdAt,
        voidedAt: v.voidedAt,
        voidedReason: v.voidedReason,
      })),
      legacyKingQueenVoteCount: await prisma.legacyKingQueenVote.count(),
      publicPhase: describePhase(event),
      note: "Audience Choice is separate from any judged overall talent-show winner unless you announce otherwise.",
    });
  } catch (err) {
    console.error("voting status failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

function describePhase(event: {
  talentVotingVisibility: VotingVisibility;
  talentVotingState: VotingState;
  talentResultsPublished: boolean;
  talentResultsCorrectionPending?: boolean;
}) {
  if (event.talentResultsCorrectionPending) return "results_correction_pending";
  if (event.talentVotingVisibility === "HIDDEN") return "hidden";
  if (event.talentVotingState === "OPEN") return "open";
  if (event.talentResultsPublished) return "closed_results_published";
  return "revealed_but_closed";
}

function detectTie(rows: { groupId: string; groupName: string; votes: number }[]) {
  if (rows.length < 2) return null;
  const top = rows[0].votes;
  const tied = rows.filter((r) => r.votes === top && top > 0);
  if (tied.length > 1) return tied;
  return null;
}

export async function PATCH(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    if (!isAudienceChoiceEnabled()) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const current = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "EventConfig" WHERE id = 'default' FOR UPDATE`;
      return tx.eventConfig.findUnique({ where: { id: "default" } });
    });
    if (!current) {
      return NextResponse.json({ error: "Event is not configured." }, { status: 500 });
    }
    const nextVisibility = parsed.data.visibility ?? current.talentVotingVisibility;
    const nextState = parsed.data.state ?? (current.talentVotingState === "OPEN" ? "OPEN" : "CLOSED");
    let nextResults =
      parsed.data.resultsPublished ?? current.talentResultsPublished;

    // Hiding from the public always unpublishes attendee-facing results first.
    if (nextVisibility === "HIDDEN") {
      nextResults = false;
    }

    if (nextResults && nextVisibility !== "REVEALED") {
      return NextResponse.json(
        { error: "Reveal voting to attendees before publishing results." },
        { status: 400 },
      );
    }

    if (parsed.data.resultsPublished === true) {
      const tallies = await prisma.audienceVote.groupBy({
        by: ["groupId"],
        where: activeVoteWhere(),
        _count: { _all: true },
      });
      const sorted = [...tallies].sort((a, b) => b._count._all - a._count._all);
      if (sorted.length >= 2 && sorted[0]._count._all === sorted[1]._count._all) {
        if (!parsed.data.resolveTieGroupId) {
          return NextResponse.json(
            {
              error: "Tie detected for Audience Choice. Provide resolveTieGroupId.",
              tied: sorted
                .filter((s) => s._count._all === sorted[0]._count._all)
                .map((s) => s.groupId),
            },
            { status: 409 },
          );
        }
        const ok = sorted.some(
          (s) =>
            s.groupId === parsed.data.resolveTieGroupId &&
            s._count._all === sorted[0]._count._all,
        );
        if (!ok) {
          return NextResponse.json({ error: "Invalid tie resolution group." }, { status: 400 });
        }
        await writeAudit({
          actorId: session.staffId,
          actorLabel: session.username,
          action: "audience_vote.tie_resolved",
          entityType: "AudienceChoice",
          entityId: parsed.data.resolveTieGroupId,
        });
      }
    }

    const clearCorrection =
      parsed.data.acknowledgeResultsCorrection === true ||
      parsed.data.resultsPublished === true;

    await prisma.eventConfig.update({
      where: { id: "default" },
      data: {
        talentVotingVisibility: nextVisibility,
        talentVotingState: nextState,
        talentResultsPublished: nextResults,
        ...(clearCorrection ? { talentResultsCorrectionPending: false } : {}),
      },
    });

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "audience_vote.config_change",
      entityType: "AudienceChoice",
      detail: `visibility=${nextVisibility}; state=${nextState}; resultsPublished=${nextResults}; correctionCleared=${clearCorrection}`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("voting patch failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}
