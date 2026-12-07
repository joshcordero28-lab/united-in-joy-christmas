import { prisma } from "@/lib/db";
import { getEventConfig } from "@/lib/event";

export type AttendanceLiveSnapshot = {
  registered: number;
  checkedIn: number;
  remaining: number;
  capacity: number;
  attendancePercent: number;
  recent: {
    id: string;
    action: string;
    result: string | null;
    method: string | null;
    guestName: string | null;
    attendeeId: string;
    staffUserId: string | null;
    staffLabel: string | null;
    stationId: string | null;
    createdAt: string;
  }[];
  generatedAt: string;
};

export async function getAttendanceLiveSnapshot(
  recentLimit = 20,
): Promise<AttendanceLiveSnapshot> {
  const event = await getEventConfig();
  const [registered, checkedIn, recentRows, staffRows] = await Promise.all([
    prisma.attendee.count({ where: { status: { not: "REMOVED" } } }),
    prisma.attendee.count({
      where: { checkedInAt: { not: null }, status: "ISSUED" },
    }),
    prisma.checkInEvent.findMany({
      orderBy: { createdAt: "desc" },
      take: recentLimit,
      select: {
        id: true,
        action: true,
        result: true,
        method: true,
        guestName: true,
        attendeeId: true,
        staffUserId: true,
        stationId: true,
        createdAt: true,
        attendee: { select: { fullName: true } },
      },
    }),
    prisma.staffAccount.findMany({
      select: { id: true, displayName: true, username: true },
    }),
  ]);

  const staffMap = new Map(
    staffRows.map((s) => [s.id, s.displayName || s.username]),
  );
  const remaining = Math.max(0, registered - checkedIn);
  const attendancePercent =
    registered > 0 ? Math.round((checkedIn / registered) * 1000) / 10 : 0;

  return {
    registered,
    checkedIn,
    remaining,
    capacity: event.capacity,
    attendancePercent,
    recent: recentRows.map((r) => ({
      id: r.id,
      action: r.action,
      result: r.result,
      method: r.method,
      guestName: r.guestName || r.attendee.fullName,
      attendeeId: r.attendeeId,
      staffUserId: r.staffUserId,
      staffLabel: r.staffUserId ? staffMap.get(r.staffUserId) || null : null,
      stationId: r.stationId,
      createdAt: r.createdAt.toISOString(),
    })),
    generatedAt: new Date().toISOString(),
  };
}
