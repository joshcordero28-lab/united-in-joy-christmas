import { NextResponse } from "next/server";
import { z } from "zod";
import { StaffRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/crypto";
import { writeAudit } from "@/lib/audit";
import { requireValidStaffSession } from "@/lib/staff-session";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

export async function GET() {
  try {
    try {
      await requireValidStaffSession(["ORGANIZER"]);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") {
        return NextResponse.json({ error: "Organizer only." }, { status: 403 });
      }
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }

    const accounts = await prisma.staffAccount.findMany({
      orderBy: [{ role: "asc" }, { username: "asc" }],
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: {
          select: {
            sessions: { where: { revokedAt: null } },
          },
        },
      },
    });

    return NextResponse.json({
      accounts: accounts.map((a) => ({
        id: a.id,
        username: a.username,
        displayName: a.displayName,
        role: a.role,
        isActive: a.isActive,
        createdAt: a.createdAt,
        activeSessionCount: a._count.sessions,
      })),
    });
  } catch (err) {
    console.error("staff list failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}

const createSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, "Username may use letters, numbers, . _ -"),
  password: z.string().min(8).max(200),
  displayName: z.string().trim().min(1).max(80),
  role: z.enum(["ORGANIZER", "STAFF"]).default("STAFF"),
});

export async function POST(request: Request) {
    const archiveBlock = await rejectIfArchiveReadOnly();
    if (archiveBlock) return archiveBlock;
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") {
        return NextResponse.json({ error: "Organizer only." }, { status: 403 });
      }
      return NextResponse.json({ error: "Staff login required." }, { status: 401 });
    }

    const body = await request.json();
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Provide username (3+), password (8+), and display name." },
        { status: 400 },
      );
    }

    const existing = await prisma.staffAccount.findUnique({
      where: { username: parsed.data.username },
    });
    if (existing) {
      return NextResponse.json({ error: "Username already taken." }, { status: 409 });
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const created = await prisma.staffAccount.create({
      data: {
        username: parsed.data.username,
        passwordHash,
        displayName: parsed.data.displayName,
        role: parsed.data.role as StaffRole,
        isActive: true,
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        isActive: true,
      },
    });

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "staff.account_created",
      entityType: "StaffAccount",
      entityId: created.id,
      detail: `username=${created.username};role=${created.role}`,
    });

    return NextResponse.json({ ok: true, account: created });
  } catch (err) {
    console.error("staff create failed", err);
    return NextResponse.json({ error: "Failed to create staff account." }, { status: 500 });
  }
}
