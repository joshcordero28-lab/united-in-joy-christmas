/**
 * Run during `npm run build` (and `start`) so schema migrations apply when the
 * host has DATABASE_URL. Keeps migrate-on-build (required after Live Voting).
 *
 * Best-effort: repair checksums for intentionally rewritten historical
 * migrations (single attempt), then `prisma migrate deploy` with retries for
 * transient Prisma P1001/P1002 timeouts on the publish build host.
 *
 * Logs are diagnostic-only: never print secret values or full connection URLs.
 */
import { createHash } from "crypto";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { spawnSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const REWRITTEN = ["20261114143000_registration_parties_vote_cast"] as const;
const MAX_MIGRATE_ATTEMPTS = 5;
/** Modest bump from 2s — publish hosts often need longer gaps between P1001/P1002. */
const BASE_DELAY_MS = 4_000;

/** Env names that can affect migrate / Next build / runtime on the publish host. Values never logged. */
const BUILD_ENV_NAMES = [
  "DATABASE_URL",
  "SESSION_SECRET",
  "APP_BASE_URL",
  "NODE_ENV",
  "NODE_OPTIONS",
  "NEXT_TELEMETRY_DISABLED",
  "CI",
  "VERCEL",
  "VERCEL_ENV",
  "ORGANIZER_USERNAME",
  "ORGANIZER_PASSWORD",
  "STAFF_USERNAME",
  "STAFF_PASSWORD",
] as const;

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

/** Extract first Prisma error code (e.g. P1001) from a message, if any. */
function extractPrismaCode(message: string): string | null {
  const m = message.match(/\bP\d{4}\b/);
  return m ? m[0] : null;
}

/**
 * Redact credentials / query strings from any accidental URL fragments in logs.
 * Safe to run on free-form Prisma output.
 */
function sanitizeMessage(message: string): string {
  return message
    .replace(/postgresql:\/\/[^\s"'`]+/gi, "postgresql://[REDACTED]")
    .replace(/postgres:\/\/[^\s"'`]+/gi, "postgres://[REDACTED]")
    .replace(/\/\/([^/@\s]+)@/g, "//[REDACTED]@");
}

/** Host:port only — never userinfo or path/query. */
function redactDbEndpoint(url: string): string {
  try {
    const u = new URL(url);
    const port = u.port || (u.protocol === "postgresql:" || u.protocol === "postgres:" ? "5432" : "");
    return port ? `${u.hostname}:${port}` : u.hostname || "[unknown-host]";
  } catch {
    return "[unparseable-DATABASE_URL]";
  }
}

function logEnvPresence(): void {
  const parts = BUILD_ENV_NAMES.map((name) => {
    const present = Boolean(process.env[name] && String(process.env[name]).trim());
    return `${name}=${present ? "set" : "missing"}`;
  });
  console.log(`migrate-on-build: env presence: ${parts.join(" ")}`);
}

function logHostHints(): void {
  const mem = process.memoryUsage();
  const heapMb = Math.round(mem.heapUsed / 1024 / 1024);
  const rssMb = Math.round(mem.rss / 1024 / 1024);
  console.log(
    `migrate-on-build: host hints: node=${process.version} platform=${process.platform} arch=${process.arch} rssMb=${rssMb} heapUsedMb=${heapMb}`,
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
    const msg = sanitizeMessage(err instanceof Error ? err.message : String(err));
    const code = extractPrismaCode(msg);
    // Fresh DB, missing table, or transient — migrate deploy is the source of truth.
    console.warn(
      `migrate-on-build: checksum repair skipped${code ? ` code=${code}` : ""} (${msg})`,
    );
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
  const out = sanitizeMessage(`${result.stdout || ""}${result.stderr || ""}`);
  if (out.trim()) process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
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
  const startedAt = Date.now();
  logEnvPresence();
  logHostHints();

  const rawUrl = process.env.DATABASE_URL;
  const hasDatabaseUrl = Boolean(rawUrl && rawUrl.trim());
  console.log(`migrate-on-build: DATABASE_URL present=${hasDatabaseUrl}`);

  if (!hasDatabaseUrl) {
    throw new Error(
      "migrate-on-build: DATABASE_URL is required during publish build.",
    );
  }

  const endpoint = redactDbEndpoint(rawUrl!.trim());
  process.env.DATABASE_URL = ensureConnectTimeout(rawUrl!.trim());
  console.log(
    `migrate-on-build: starting migrate deploy against ${endpoint} (maxAttempts=${MAX_MIGRATE_ATTEMPTS}, baseDelayMs=${BASE_DELAY_MS})`,
  );

  // One best-effort checksum pass — do not retry here (avoids burning the
  // build host's DB connection budget before migrate deploy).
  await repairChecksumsBestEffort();

  let lastError: unknown;
  let lastCode: string | null = null;
  for (let attempt = 1; attempt <= MAX_MIGRATE_ATTEMPTS; attempt++) {
    const attemptStarted = Date.now();
    try {
      migrateDeploy();
      const elapsedMs = Date.now() - attemptStarted;
      console.log(
        `migrate-on-build: migrate deploy ok (attempt ${attempt}/${MAX_MIGRATE_ATTEMPTS}, ${elapsedMs}ms, host=${endpoint})`,
      );
      return;
    } catch (err) {
      lastError = err;
      const msg = sanitizeMessage(err instanceof Error ? err.message : String(err));
      lastCode = extractPrismaCode(msg);
      const elapsedMs = Date.now() - attemptStarted;
      const transient =
        (err as Error & { transient?: boolean }).transient === true ||
        isTransientDbError(msg);
      console.warn(
        `migrate-on-build: migrate attempt ${attempt}/${MAX_MIGRATE_ATTEMPTS} failed${transient ? " (transient)" : ""} code=${lastCode || "none"} elapsedMs=${elapsedMs} host=${endpoint}: ${msg}`,
      );
      if (!transient || attempt === MAX_MIGRATE_ATTEMPTS) break;
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1);
      console.warn(`migrate-on-build: waiting ${delay}ms before retry`);
      await sleep(delay);
    }
  }

  const totalMs = Date.now() - startedAt;
  const detail = sanitizeMessage(
    lastError instanceof Error ? lastError.message : String(lastError || "unknown"),
  );
  // One clear last line for truncated host logs — never includes secrets/URLs.
  throw new Error(
    `migrate-on-build: FAILED after ${MAX_MIGRATE_ATTEMPTS} attempts in ${totalMs}ms; lastCode=${lastCode || "none"}; host=${endpoint}; detail=${detail.split("\n")[0]}`,
  );
}

main().catch((err) => {
  const msg = sanitizeMessage(err instanceof Error ? err.message : String(err));
  // Ensure the final line is always the last thing printed before exit 1.
  console.error(msg);
  process.exit(1);
});
