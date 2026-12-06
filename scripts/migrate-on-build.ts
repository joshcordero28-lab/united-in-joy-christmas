/**
 * Run during `npm run build` (and `start`) so schema migrations apply when the
 * host has DATABASE_URL. Keeps migrate-on-build (required after Live Voting).
 *
 * Best-effort: repair checksums for intentionally rewritten historical
 * migrations (single attempt), then `prisma migrate deploy` with retries for
 * transient Prisma P1001/P1002 timeouts on the publish build host.
 */
import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { spawnSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const REWRITTEN = ["20261114143000_registration_parties_vote_cast"] as const;
const MAX_MIGRATE_ATTEMPTS = 5;
const BASE_DELAY_MS = 2_000;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ensure the build host gets a longer Postgres connect window than Prisma's default. */
function ensureConnectTimeout(url: string): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.has("connect_timeout")) {
      u.searchParams.set("connect_timeout", "60");
    }
    if (!u.searchParams.has("pool_timeout")) {
      u.searchParams.set("pool_timeout", "60");
    }
    return u.toString();
  } catch {
    return url;
  }
}

function isTransientDbError(message: string): boolean {
  return /P1001|P1002|P1017|timed out|Can't reach database server|Connection reset|ECONNRESET|ETIMEDOUT|ECONNREFUSED/i.test(
    message,
  );
}

async function repairChecksumsBestEffort(): Promise<void> {
  const prisma = new PrismaClient({
    datasources: {
      db: { url: process.env.DATABASE_URL },
    },
  });
  try {
    for (const name of REWRITTEN) {
      const file = join(
        process.cwd(),
        "prisma",
        "migrations",
        name,
        "migration.sql",
      );
      if (!existsSync(file)) continue;
      const checksum = createHash("sha256")
        .update(readFileSync(file))
        .digest("hex");
      const updated = await prisma.$executeRawUnsafe(
        `UPDATE "_prisma_migrations" SET "checksum" = $1 WHERE "migration_name" = $2 AND "checksum" IS DISTINCT FROM $1`,
        checksum,
        name,
      );
      if (updated > 0) {
        console.log(`migrate-on-build: updated checksum for ${name}`);
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Fresh DB, missing table, or transient — migrate deploy is the source of truth.
    console.warn(`migrate-on-build: checksum repair skipped (${msg})`);
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

function migrateDeploy(): void {
  const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    encoding: "utf8",
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const out = `${result.stdout || ""}${result.stderr || ""}`;
  if (out.trim()) process.stdout.write(out);
  if (result.status === 0) return;
  const err = new Error(
    out.trim() || `prisma migrate deploy exited ${result.status}`,
  );
  (err as Error & { transient?: boolean }).transient = isTransientDbError(
    err.message,
  );
  throw err;
}

async function main() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error(
      "migrate-on-build: DATABASE_URL is required during publish build.",
    );
  }
  process.env.DATABASE_URL = ensureConnectTimeout(rawUrl.trim());

  // One best-effort checksum pass — do not retry here (avoids burning the
  // build host's DB connection budget before migrate deploy).
  await repairChecksumsBestEffort();

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_MIGRATE_ATTEMPTS; attempt++) {
    try {
      migrateDeploy();
      console.log(
        `migrate-on-build: migrate deploy ok (attempt ${attempt}/${MAX_MIGRATE_ATTEMPTS})`,
      );
      return;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const transient =
        (err as Error & { transient?: boolean }).transient === true ||
        isTransientDbError(msg);
      console.warn(
        `migrate-on-build: migrate attempt ${attempt}/${MAX_MIGRATE_ATTEMPTS} failed${transient ? " (transient)" : ""}: ${msg}`,
      );
      if (!transient || attempt === MAX_MIGRATE_ATTEMPTS) break;
      await sleep(BASE_DELAY_MS * 2 ** (attempt - 1));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(String(lastError || "migrate-on-build failed"));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
