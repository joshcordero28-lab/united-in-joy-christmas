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

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  imageDataUrl: z.string().optional().nullable(),
  quantity: z.number().int().min(1).max(100).default(1),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});

export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }
    const prizes = await prisma.rafflePrize.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    const views = await Promise.all(
      prizes.map(async (p) => {
        const confirmed = await prisma.raffleDraw.count({
          where: { prizeId: p.id, status: RaffleDrawStatus.CONFIRMED },
        });
        return {
          ...p,
          confirmed,
          remaining: Math.max(0, p.quantity - confirmed),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
      }),
    );
    return NextResponse.json({ prizes: views });
  } catch (err) {
    console.error("raffle prizes get failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

export async function POST(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid prize." }, { status: 400 });
    }
    const image = validatePrizeImageDataUrl(parsed.data.imageDataUrl);
    if (!image.ok) {
      return NextResponse.json({ error: image.error }, { status: 400 });
    }

    const maxSort = await prisma.rafflePrize.aggregate({ _max: { sortOrder: true } });
    const sortOrder =
      parsed.data.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 10;

    const prize = await prisma.rafflePrize.create({
      data: {
        name: parsed.data.name,
        description: parsed.data.description || null,
        imageDataUrl: image.value,
        quantity: parsed.data.quantity,
        sortOrder,
      },
    });

    invalidatePublicRaffleSnapshot();

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "raffle.prize.create",
      entityType: "RafflePrize",
      entityId: prize.id,
      detail: `name=${prize.name}; qty=${prize.quantity}`,
    });

    return NextResponse.json({
      prize: {
        ...prize,
        confirmed: 0,
        remaining: prize.quantity,
        createdAt: prize.createdAt.toISOString(),
        updatedAt: prize.updatedAt.toISOString(),
      },
    });
  } catch (err) {
    console.error("raffle prize create failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}
