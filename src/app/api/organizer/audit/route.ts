import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireValidStaffSession } from "@/lib/staff-session";

export async function GET() {
  try {
    let session;
    try {
      session = await requireValidStaffSession(["ORGANIZER"]);
    } catch {
      return NextResponse.json({ error: "Organizer only." }, { status: 403 });
    }

    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    });

    return NextResponse.json({ logs });
  } catch (err) {
    console.error("audit failed", err);
    return NextResponse.json({ error: "Failed." }, { status: 500 });
  }
}
