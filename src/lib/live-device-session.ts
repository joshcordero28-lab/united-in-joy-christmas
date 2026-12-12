import { createHash } from "crypto";
import { getIronSession, SessionOptions } from "iron-session";
import { cookies } from "next/headers";
import { generateOpaqueToken } from "./crypto";
import { SessionConfigError } from "./session";

/**
 * Per-browser Live Voting device tokens (one opaque token per poll publicId).
 * Cookie is httpOnly + signed via iron-session. Raw tokens never appear in API JSON
 * or projector payloads; only a hash is stored with each ballot.
 */
export type LiveDeviceSessionData = {
  /** publicId → opaque device token for that poll */
  tokens?: Record<string, string>;
};

function sessionPassword(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new SessionConfigError(
      "SESSION_SECRET must be at least 32 characters. Update it in Cursor Secrets, then republish.",
    );
  }
  return secret;
}

function useSecureCookies(): boolean {
  const base = process.env.APP_BASE_URL || "";
  if (base.startsWith("https://")) return true;
  return process.env.NODE_ENV === "production";
}

function liveDeviceSessionOptions(): SessionOptions {
  return {
    cookieName: "uilc_live_device_session",
    password: sessionPassword(),
    cookieOptions: {
      secure: useSecureCookies(),
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    },
  };
}

export async function getLiveDeviceSession() {
  return getIronSession<LiveDeviceSessionData>(
    await cookies(),
    liveDeviceSessionOptions(),
  );
}

export function hashLiveDeviceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Read an existing device token for this poll. Does not create one.
 * Vote submits must use a token issued earlier by the auth handshake.
 */
export async function getExistingLiveDeviceToken(publicId: string): Promise<{
  token: string;
  tokenHash: string;
} | null> {
  const session = await getLiveDeviceSession();
  const existing = session.tokens?.[publicId];
  if (!existing || existing.length < 16) return null;
  return {
    token: existing,
    tokenHash: hashLiveDeviceToken(existing),
  };
}

/**
 * Ensure this browser has a stable opaque token for the given poll.
 * Creates and persists one on first visit (auth / page load only).
 */
export async function ensureLiveDeviceToken(publicId: string): Promise<{
  token: string;
  tokenHash: string;
  created: boolean;
}> {
  const session = await getLiveDeviceSession();
  const existing = session.tokens?.[publicId];
  if (existing && existing.length >= 16) {
    return {
      token: existing,
      tokenHash: hashLiveDeviceToken(existing),
      created: false,
    };
  }

  const token = generateOpaqueToken(24);
  session.tokens = { ...(session.tokens || {}), [publicId]: token };
  await session.save();
  return {
    token,
    tokenHash: hashLiveDeviceToken(token),
    created: true,
  };
}
