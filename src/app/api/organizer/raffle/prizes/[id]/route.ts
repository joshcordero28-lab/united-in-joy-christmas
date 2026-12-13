import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";
import { writeAudit } from "@/lib/audit";
import {
  invalidatePublicRaffleSnapshot,
  validatePrizeImageDataUrl,
} from "@/lib/raffle";
import { RaffleDrawStatus } from "@prisma/client";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

type Params = { params: Promise<{ id: string }> };

const updateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional().nullable(),
  imageDataUrl: z.string().optional().nullable(),
  quantity: z.number().int().min(1).max(100).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(request: Request, { params }: Params) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const { id } = await params;
    const existing = await prisma.rafflePrize.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Prize not found." }, { status: 404 });
    }

    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid prize." }, { status: 400 });
    }

    let imageDataUrl: string | null | undefined = undefined;
    if ("imageDataUrl" in parsed.data) {
      const image = validatePrizeImageDataUrl(parsed.data.imageDataUrl);
      if (!image.ok) {
        return NextResponse.json({ error: image.error }, { status: 400 });
      }
      imageDataUrl = image.value;
    }

    if (parsed.data.quantity != null) {
      const confirmed = await prisma.raffleDraw.count({
        where: { prizeId: id, status: RaffleDrawStatus.CONFIRMED },
      });
      if (parsed.data.quantity < confirmed) {
        return NextResponse.json(
          {
            error: `Quantity cannot be below confirmed winners (${confirmed}).`,
          },
          { status: 400 },
        );
      }
    }

    const prize = await prisma.rafflePrize.update({
      where: { id },
      data: {
        name: parsed.data.name,
        description:
          parsed.data.description === undefined
            ? undefined
            : parsed.data.description || null,
        imageDataUrl,
        quantity: parsed.data.quantity,
        sortOrder: parsed.data.sortOrder,
        isActive: parsed.data.isActive,
      },
    });

    invalidatePublicRaffleSnapshot();

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.prize.update",
      entityType: "RafflePrize",
      entityId: prize.id,
      detail: `name=${prize.name}; qty=${prize.quantity}; active=${prize.isActive}`,
    });

    const confirmed = await prisma.raffleDraw.count({
      where: { prizeId: prize.id, status: RaffleDrawStatus.CONFIRMED },
    });

    return NextResponse.json({
      prize: {
        ...prize,
        confirmed,
        remaining: Math.max(0, prize.quantity - confirmed),
        createdAt: prize.createdAt.toISOString(),
        updatedAt: prize.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("raffle prize patch failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: Params) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const { id } = await params;
    const existing = await prisma.rafflePrize.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Prize not found." }, { status: 404 });
    }

    const draws = await prisma.raffleDraw.count({ where: { prizeId: id } });
    if (draws > 0) {
      // Soft-delete: keep history, hide from future draws.
      const prize = await prisma.rafflePrize.update({
        where: { id },
        data: { isActive: false },
      });
      invalidatePublicRaffleSnapshot();
      await writeAudit({
        actorId: session.staffId,
        actorLabel: session.username,
        action: "raffle.prize.deactivate",
        entityType: "RafflePrize",
        entityId: id,
        detail: `name=${prize.name}; hadDraws=${draws}`,
      });
      return NextResponse.json({ ok: true, deactivated: true });
    }

    await prisma.rafflePrize.delete({ where: { id } });
    invalidatePublicRaffleSnapshot();
    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.prize.delete",
      entityType: "RafflePrize",
      entityId: id,
      detail: `name=${existing.name}`,
    });
    return NextResponse.json({ ok: true, deactivated: false });
  } catch (err) {
    console.error("raffle prize delete failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}
