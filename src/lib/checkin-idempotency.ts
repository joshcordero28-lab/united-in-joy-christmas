import { prisma } from "@/lib/db";

const TTL_MS = 24 * 60 * 60 * 1000;

export type StoredCheckInResponse = {
  status: number;
  body: Record<string, unknown>;
};

export async function getCheckInIdempotentResponse(
  key: string,
): Promise<StoredCheckInResponse | null> {
  const id = `idem:checkin:${key}`;
  try {
    const row = await prisma.idempotencyRecord.findUnique({ where: { id } });
    if (!row) return null;
    if (Date.now() - row.createdAt.getTime() > TTL_MS) {
      await prisma.idempotencyRecord.delete({ where: { id } }).catch(() => undefined);
      return null;
    }
    return JSON.parse(row.responseJson) as StoredCheckInResponse;
  } catch {
    return null;
  }
}

export async function saveCheckInIdempotentResponse(
  key: string,
  response: StoredCheckInResponse,
): Promise<void> {
  const id = `idem:checkin:${key}`;
  const responseJson = JSON.stringify(response);
  try {
    await prisma.idempotencyRecord.upsert({
      where: { id },
      create: { id, responseJson },
      update: { responseJson },
    });
  } catch (err) {
    console.error("checkin idempotency save failed", err);
  }
}
