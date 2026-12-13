import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { normalizeTicketNumber } from "@/lib/booking-ref";
import { parseAppTicketCredential } from "@/lib/tickets";
import { requireValidStaffSession } from "@/lib/staff-session";
import {
  getCheckInIdempotentResponse,
  saveCheckInIdempotentResponse,
} from "@/lib/checkin-idempotency";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const schema = z.object({
  /** Opaque ticket token or full ticket URL/QR payload. */
  token: z.string().min(8).max(500).optional(),
  /** Printed ticket number e.g. UIJ2026-00425-01 (staff-auth alternate to QR). */
  ticketNumber: z.string().min(8).max(40).optional(),
  attendeeId: z.string().optional(),
  method: z.enum(["qr", "manual"]).default("manual"),
  /** Client-generated key for this scan attempt — retries replay the same response. */
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
  /** Station / device id for audit (falls back to session station). */
  stationId: z.string().trim().min(1).max(80).optional(),
});

function staffLabelLookup(staffId: string | null | undefined) {
  if (!staffId) return Promise.resolve(null);
  return prisma.staffAccount
    .findUnique({
      where: { id: staffId },
      select: { displayName: true, username: true },
    })
    .then((s) => (s ? s.displayName || s.username : null))
    .catch(() => null);
}

async function claimIdempotencyKey(key: string): Promise<"claimed" | "exists"> {
  const id = `idem:checkin:${key}`;
  try {
    await prisma.idempotencyRecord.create({
      data: {
        id,
        responseJson: JSON.stringify({ status: 0, body: { pending: true } }),
      },
    });
    return "claimed";
  } catch {
    return "exists";
  }
}

function isPendingIdempotent(prior: { status: number; body: Record<string, unknown> } | null) {
  return !prior || prior.status === 0 || prior.body?.pending === true;
}

async function waitForIdempotentResponse(key: string, attempts = 20) {
  for (let i = 0; i < attempts; i++) {
    const prior = await getCheckInIdempotentResponse(key);
    if (prior && !isPendingIdempotent(prior)) {
      return prior;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return getCheckInIdempotentResponse(key);
}

export async function POST(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER", "STAFF"]);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }

    const ip = clientIp(request);
    const limited = await rateLimit(`checkin:${session.staffId}:${ip}`, 450, 60_000);
    if (!limited.ok) {
      return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
    }

    const body = await request.json();
    const parsed = schema.safeParse(body);
    const hasId = Boolean(parsed.success && parsed.data.attendeeId);
    const hasToken = Boolean(parsed.success && parsed.data.token);
    const hasNumber = Boolean(parsed.success && parsed.data.ticketNumber);
    if (!parsed.success || (!hasId && !hasToken && !hasNumber)) {
      return NextResponse.json(
        {
          error:
            "Provide a ticket QR/link, printed ticket number (UIJ2026-#####-NN), or attendee id.",
          feedback: "invalid",
        },
        { status: 400 },
      );
    }

    const idempotencyKey = parsed.data.idempotencyKey;
    if (idempotencyKey) {
      const claim = await claimIdempotencyKey(idempotencyKey);
      if (claim === "exists") {
        const prior = await waitForIdempotentResponse(idempotencyKey);
        if (prior && !isPendingIdempotent(prior)) {
          return NextResponse.json(prior.body, { status: prior.status });
        }
        return NextResponse.json(
          {
            error: "Check-in still processing for this scan. Retry shortly.",
            feedback: "invalid",
          },
          { status: 409 },
        );
      }
    }

    const stationId =
      parsed.data.stationId || session.stationId || session.sessionId.slice(0, 8);

    type TxResult =
      | {
          status: 200;
          feedback: "success";
          attendee: {
            id: string;
            fullName: string;
            ticketNumber: string;
            status: string;
            checkedInAt: Date | null;
            checkInMethod: string | null;
            checkedInById: string | null;
          };
        }
      | {
          status: 400 | 403 | 404 | 409;
          error: string;
          feedback: "duplicate" | "invalid";
          attendee?: {
            id: string;
            fullName: string;
            ticketNumber: string;
            status: string;
            checkedInAt: Date | null;
            checkInMethod: string | null;
            checkedInById: string | null;
          };
          checkedInAt?: Date | null;
          checkInMethod?: string | null;
          checkedInById?: string | null;
        };

    const result: TxResult = await prisma.$transaction(async (tx) => {
      let attendee = null;
      if (parsed.data.attendeeId) {
        attendee = await tx.attendee.findUnique({ where: { id: parsed.data.attendeeId } });
      } else if (parsed.data.ticketNumber) {
        const tn = normalizeTicketNumber(parsed.data.ticketNumber);
        if (!tn) {
          return {
            status: 400 as const,
            error: "Invalid ticket number. Use the printed form UIJ2026-#####-NN.",
            feedback: "invalid" as const,
          };
        }
        attendee = await tx.attendee.findUnique({ where: { ticketNumber: tn } });
      } else if (parsed.data.token) {
        const token = parseAppTicketCredential(parsed.data.token);
        if (token.length < 16) {
          const tn = normalizeTicketNumber(parsed.data.token);
          if (tn) {
            attendee = await tx.attendee.findUnique({ where: { ticketNumber: tn } });
          } else {
            return {
              status: 400 as const,
              error: "Invalid ticket credential.",
              feedback: "invalid" as const,
            };
          }
        } else {
          attendee = await tx.attendee.findUnique({ where: { ticketToken: token } });
        }
      }

      if (!attendee) {
        return {
          status: 404 as const,
          error: "Ticket not found.",
          feedback: "invalid" as const,
        };
      }

      const auditBase = {
        attendeeId: attendee.id,
        action: "CHECK_IN",
        method: parsed.data.method,
        staffUserId: session.staffId,
        stationId,
        guestName: attendee.fullName,
        idempotencyKey: idempotencyKey || undefined,
      };

      if (attendee.status === "REVOKED") {
        await tx.checkInEvent.create({
          data: { ...auditBase, result: "invalid", note: "revoked" },
        });
        return {
          status: 403 as const,
          error: "Ticket revoked.",
          feedback: "invalid" as const,
          attendee,
        };
      }
      if (attendee.status === "REMOVED") {
        await tx.checkInEvent.create({
          data: { ...auditBase, result: "invalid", note: "removed" },
        });
        return {
          status: 403 as const,
          error: "Ticket removed.",
          feedback: "invalid" as const,
          attendee,
        };
      }
      if (attendee.status === "PENDING") {
        await tx.checkInEvent.create({
          data: { ...auditBase, result: "invalid", note: "pending" },
        });
        return {
          status: 403 as const,
          error: "Ticket not yet issued.",
          feedback: "invalid" as const,
          attendee,
        };
      }
      if (attendee.status !== "ISSUED") {
        await tx.checkInEvent.create({
          data: { ...auditBase, result: "invalid" },
        });
        return {
          status: 403 as const,
          error: "Ticket not valid for check-in.",
          feedback: "invalid" as const,
          attendee,
        };
      }
      if (attendee.checkedInAt) {
        await tx.checkInEvent.create({
          data: {
            ...auditBase,
            result: "duplicate",
            note: `already=${attendee.checkedInAt.toISOString()}`,
          },
        });
        return {
          status: 409 as const,
          error: "Already Checked In",
          feedback: "duplicate" as const,
          attendee,
          checkedInAt: attendee.checkedInAt,
          checkInMethod: attendee.checkInMethod,
          checkedInById: attendee.checkedInById,
        };
      }

      // Atomic: only ISSUED + not yet checked in may succeed.
      const updatedRows = await tx.attendee.updateMany({
        where: {
          id: attendee.id,
          status: "ISSUED",
          checkedInAt: null,
        },
        data: {
          checkedInAt: new Date(),
          checkedInById: session.staffId,
          checkInMethod: parsed.data.method,
        },
      });
      if (updatedRows.count !== 1) {
        const latest = await tx.attendee.findUnique({ where: { id: attendee.id } });
        if (latest?.status === "REMOVED") {
          await tx.checkInEvent.create({
            data: { ...auditBase, result: "invalid", note: "removed_race", guestName: latest.fullName },
          });
          return {
            status: 403 as const,
            error: "Ticket removed.",
            feedback: "invalid" as const,
            attendee: latest,
          };
        }
        if (latest?.checkedInAt) {
          await tx.checkInEvent.create({
            data: {
              ...auditBase,
              result: "duplicate",
              guestName: latest.fullName,
              note: `race=${latest.checkedInAt.toISOString()}`,
            },
          });
          return {
            status: 409 as const,
            error: "Already Checked In",
            feedback: "duplicate" as const,
            attendee: latest,
            checkedInAt: latest.checkedInAt,
            checkInMethod: latest.checkInMethod,
            checkedInById: latest.checkedInById,
          };
        }
        return {
          status: 409 as const,
          error: "Check-in conflict. Retry.",
          feedback: "invalid" as const,
          attendee: latest || attendee,
        };
      }

      const updated = await tx.attendee.findUniqueOrThrow({ where: { id: attendee.id } });

      await tx.checkInEvent.create({
        data: {
          ...auditBase,
          result: "success",
          guestName: updated.fullName,
        },
      });

      return {
        status: 200 as const,
        feedback: "success" as const,
        attendee: updated,
      };
    });

    async function persistAndRespond(
      status: number,
      responseBody: Record<string, unknown>,
    ) {
      if (idempotencyKey) {
        await saveCheckInIdempotentResponse(idempotencyKey, {
          status,
          body: responseBody,
        });
      }
      return NextResponse.json(responseBody, { status });
    }

    if (result.status !== 200) {
      const checkedInById = result.checkedInById;
      const checkedInByName = await staffLabelLookup(checkedInById);

      await writeAudit({
        actorId: session.staffId,
        actorLabel: session.username,
        action: "checkin.rejected",
        entityType: "Attendee",
        entityId: result.attendee?.id,
        detail: `${result.error};feedback=${result.feedback};station=${stationId}`,
      });

      return persistAndRespond(result.status, {
        error: result.error,
        feedback: result.feedback,
        checkedInAt: result.checkedInAt,
        checkInMethod: result.checkInMethod,
        checkedInById,
        checkedInByName,
        attendee: result.attendee
          ? {
              id: result.attendee.id,
              fullName: result.attendee.fullName,
              ticketNumber: result.attendee.ticketNumber,
              status: result.attendee.status,
              checkedInAt: result.attendee.checkedInAt,
              checkInMethod: result.attendee.checkInMethod,
              checkedInById: result.attendee.checkedInById,
            }
          : undefined,
      });
    }

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "checkin.success",
      entityType: "Attendee",
      entityId: result.attendee.id,
      detail: `method=${parsed.data.method};ticketNumber=${result.attendee.ticketNumber};station=${stationId}`,
    });

    return persistAndRespond(200, {
      ok: true,
      feedback: "success",
      attendee: {
        id: result.attendee.id,
        fullName: result.attendee.fullName,
        ticketNumber: result.attendee.ticketNumber,
        status: result.attendee.status,
        checkedInAt: result.attendee.checkedInAt,
        checkInMethod: result.attendee.checkInMethod,
        checkedInById: result.attendee.checkedInById,
      },
      checkedInByName: session.displayName,
      stationId,
    });
  } catch (err) {
    console.error("checkin failed", err);
    return NextResponse.json(
      { error: "Check-in failed.", feedback: "invalid" },
      { status: 500 },
    );
  }
}
