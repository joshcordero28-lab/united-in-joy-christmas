import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";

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

    const sessions = await prisma.staffSession.findMany({
      where: { revokedAt: null },
      orderBy: { lastSeenAt: "desc" },
      include: {
        staffAccount: {
          select: {
            id: true,
            username: true,
            displayName: true,
            role: true,
            isActive: true,
          },
        },
      },
    });

    return NextResponse.json({
      sessions: sessions.map((s) => ({
        id: s.id,
        deviceLabel: s.deviceLabel,
        userAgent: s.userAgent,
        lastSeenAt: s.lastSeenAt,
        createdAt: s.createdAt,
        account: s.staffAccount,
      })),
    });
  } catch (err) {
    console.error("staff sessions list failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}
