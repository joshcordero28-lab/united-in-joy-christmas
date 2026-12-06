/**
 * After an intentional rewrite of an already-applied migration (security fix),
 * Prisma migrate deploy fails on checksum mismatch. Sync recorded checksums
 * for the known rewritten migrations before deploy.
 */
import { createHash } from "crypto";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

const REWRITTEN = ["20261114143000_registration_parties_vote_cast"] as const;

async function main() {
  const prisma = new PrismaClient();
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
        console.log(`Updated checksum for ${name}`);
      }
    }
  } catch (err) {
    // Fresh DB / table missing — migrate deploy will create it.
    console.warn(
      "repair-migration-checksums: skipped (",
      err instanceof Error ? err.message : err,
      ")",
    );
  } finally {
    await prisma.$disconnect();
  }
}

main();
