import { NextResponse } from "next/server";
import { z } from "zod";
import { StaffRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/crypto";
import { writeAudit } from "@/lib/audit";
import {
  requireValidStaffSession,
  revokeAllStaffDeviceSessions,
} from "@/lib/staff-session";
import { rejectIfArchiveReadOnly } from "@/lib/event-archive";

const patchSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  role: z.enum(["ORGANIZER", "STAFF"]).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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

    const { id } = await context.params;
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) {
      return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
    }

    const account = await prisma.staffAccount.findUnique({ where: { id } });
    if (!account) {
      return NextResponse.json({ error: "Staff account not found." }, { status: 404 });
    }

    // Prevent locking yourself out of the last organizer.
    if (
      account.role === "ORGANIZER" &&
      (parsed.data.isActive === false || parsed.data.role === "STAFF")
    ) {
      const otherActiveOrganizers = await prisma.staffAccount.count({
        where: {
          role: "ORGANIZER",
          isActive: true,
          id: { not: account.id },
        },
      });
      if (otherActiveOrganizers === 0) {
        return NextResponse.json(
          { error: "Cannot deactivate or demote the last active organizer." },
          { status: 409 },
        );
      }
    }

    const data: {
      displayName?: string;
      role?: StaffRole;
      isActive?: boolean;
      passwordHash?: string;
    } = {};
    if (parsed.data.displayName) data.displayName = parsed.data.displayName;
    if (parsed.data.role) data.role = parsed.data.role as StaffRole;
    if (typeof parsed.data.isActive === "boolean") data.isActive = parsed.data.isActive;
    if (parsed.data.password) data.passwordHash = await hashPassword(parsed.data.password);

    const updated = await prisma.staffAccount.update({
      where: { id },
      data,
      select: {
        id: true,
        username: true,
        displayName: true,
        role: true,
        isActive: true,
      },
    });

    let revokedSessions = 0;
    if (parsed.data.isActive === false) {
      revokedSessions = await revokeAllStaffDeviceSessions(
        id,
        "account_deactivated",
      );
    }

    await writeAudit({
      actorId: session.staffId,
      actorLabel: session.username,
      action: "staff.account_updated",
      entityType: "StaffAccount",
      entityId: id,
      detail: JSON.stringify({
        ...parsed.data,
        password: parsed.data.password ? "[set]" : undefined,
        revokedSessions,
      }),
    });

    return NextResponse.json({ ok: true, account: updated, revokedSessions });
  } catch (err) {
    console.error("staff patch failed", err);
    return NextResponse.json({ error: "Failed to update staff account." }, { status: 500 });
  }
}
