import { createHash } from "crypto";
import { StaffRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { generateOpaqueToken } from "@/lib/crypto";
import {
  getStaffSession,
  requireStaff,
  type StaffSessionData,
} from "@/lib/session";
import { isEventArchived } from "@/lib/event-archive";

const LAST_SEEN_TOUCH_MS = 15_000;

export function hashStaffSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function deviceLabelFromRequest(
  request: Request,
  explicit?: string | null,
): string {
  const trimmed = explicit?.trim().slice(0, 80);
  if (trimmed) return trimmed;
  const ua = request.headers.get("user-agent") || "";
  if (/iPad/i.test(ua)) return "iPad";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua)) return "Android";
  if (/Mobile/i.test(ua)) return "Mobile";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Linux/i.test(ua)) return "Linux";
  return "Unknown device";
}

export async function createStaffDeviceSession(params: {
  staffAccountId: string;
  deviceLabel?: string | null;
  userAgent?: string | null;
}): Promise<{ sessionId: string; token: string }> {
  const token = generateOpaqueToken(32);
  const row = await prisma.staffSession.create({
    data: {
      staffAccountId: params.staffAccountId,
      tokenHash: hashStaffSessionToken(token),
      deviceLabel: params.deviceLabel?.trim().slice(0, 80) || null,
      userAgent: params.userAgent?.trim().slice(0, 300) || null,
      lastSeenAt: new Date(),
    },
  });
  return { sessionId: row.id, token };
}

export async function revokeStaffDeviceSession(
  sessionId: string,
  reason?: string,
): Promise<boolean> {
  const updated = await prisma.staffSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: {
      revokedAt: new Date(),
      revokeReason: reason?.trim().slice(0, 200) || "revoked",
    },
  });
  return updated.count > 0;
}

export async function revokeAllStaffDeviceSessions(
  staffAccountId: string,
  reason?: string,
): Promise<number> {
  const updated = await prisma.staffSession.updateMany({
    where: { staffAccountId, revokedAt: null },
    data: {
      revokedAt: new Date(),
      revokeReason: reason?.trim().slice(0, 200) || "account_deactivated",
    },
  });
  return updated.count;
}

export type ValidStaff = {
  isLoggedIn: true;
  staffId: string;
  username: string;
  role: StaffRole;
  displayName: string;
  sessionId: string;
  sessionToken: string;
  stationId: string | null;
};

/**
 * Validate cookie + DB session row. Optionally require roles.
 * Touches lastSeenAt at most every LAST_SEEN_TOUCH_MS.
 */
export async function requireValidStaffSession(
  roles?: StaffRole[],
): Promise<ValidStaff> {
  const session = await getStaffSession();
  requireStaff(session, roles);

  if (!session.sessionId || !session.sessionToken) {
    throw new Error("UNAUTHORIZED");
  }

  const row = await prisma.staffSession.findUnique({
    where: { id: session.sessionId },
    include: {
      staffAccount: {
        select: {
          id: true,
          username: true,
          role: true,
          displayName: true,
          isActive: true,
        },
      },
    },
  });

  if (
    !row ||
    row.revokedAt ||
    !row.staffAccount.isActive ||
    row.staffAccountId !== session.staffId
  ) {
    session.destroy();
    throw new Error("UNAUTHORIZED");
  }

  const expectedHash = hashStaffSessionToken(session.sessionToken);
  if (expectedHash !== row.tokenHash) {
    session.destroy();
    throw new Error("UNAUTHORIZED");
  }

  // Archive mode: staff stations stay closed unless an organizer reopens the event.
  // Guest credentials never create a staff session, so they cannot pass this check.
  if (row.staffAccount.role === "STAFF" && (await isEventArchived())) {
    throw new Error("FORBIDDEN");
  }

  // Keep cookie fields in sync if organizer renamed / role-changed account.
  session.username = row.staffAccount.username;
  session.role = row.staffAccount.role;
  session.displayName = row.staffAccount.displayName;

  const now = Date.now();
  if (now - row.lastSeenAt.getTime() >= LAST_SEEN_TOUCH_MS) {
    await prisma.staffSession
      .update({
        where: { id: row.id },
        data: { lastSeenAt: new Date() },
      })
      .catch(() => undefined);
  }

  return {
    isLoggedIn: true,
    staffId: row.staffAccount.id,
    username: row.staffAccount.username,
    role: row.staffAccount.role,
    displayName: row.staffAccount.displayName,
    sessionId: row.id,
    sessionToken: session.sessionToken!,
    stationId: session.stationId || row.deviceLabel || null,
  };
}

export async function tryRequireValidStaffSession(
  roles?: StaffRole[],
): Promise<ValidStaff | null> {
  try {
    return await requireValidStaffSession(roles);
  } catch {
    return null;
  }
}
