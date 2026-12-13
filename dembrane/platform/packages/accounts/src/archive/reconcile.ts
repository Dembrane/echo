import { schema } from "@dembrane/db";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Conn } from "../deps";
import { byKey } from "./inventory";
import { type Config, digest, type Inventory, requireArchive } from "./model";

const { account_archive_source: source, account_archive_entry: entry } = schema;

// Report source revisions separately from original PDFs. Scope the lookup to the
// same roots, including revisions that disappeared from the latest inventory.
// No object reads, customer names or provider requests are needed.
export async function reconcile(db: Conn, config: Config, inventory: Inventory) {
  requireArchive(digest(config) === inventory.roots, "Inventory roots changed");
  const current = byKey(inventory);
  const root = sql<string>`${source.pointer}->>'root'`;
  const system = sql<string>`${source.pointer}->>'system'`;
  const parent = sql<string>`${source.pointer}->>'parent'`;
  const saved = await db
    .select({
      sourceKey: source.sourceKey,
      sourceDigest: source.sourceDigest,
      sha256: source.sha256,
      filingId: entry.id,
      batchDigest: entry.batchDigest,
      publishedAt: entry.publishedAt,
      withdrawnAt: entry.withdrawnAt,
    })
    .from(source)
    .innerJoin(entry, eq(entry.sha256, source.sha256))
    .where(
      or(
        and(eq(system, "notion"), inArray(root, [config.notion.offers, config.notion.invoices])),
        and(eq(system, "notion-task"), inArray(root, config.notion.taskPages)),
        ...config.drive.map((f) =>
          and(eq(system, "drive"), eq(root, f.driveId), eq(parent, f.parentId)),
        ),
      ),
    )
    // Use the active filing first, otherwise use the most recent withdrawal.
    .orderBy(source.sourceKey, sql`${entry.withdrawnAt} desc nulls first`, desc(entry.stagedAt));

  const latest = new Map<string, (typeof saved)[number]>();
  for (const row of saved) if (!latest.has(row.sourceKey)) latest.set(row.sourceKey, row);
  const totals = {
    revisions: { new: 0, held: 0, unchanged: 0, changed: 0, absent: 0 },
    originals: { staged: 0, published: 0, withdrawn: 0 },
    gaps: inventory.gaps.length,
  };
  const counted = new Set<string>();
  const revisions = Array.from(new Set([...current.keys(), ...latest.keys()]))
    .sort()
    .map((key) => {
      const row = latest.get(key);
      const candidate = current.get(key);
      const status = !candidate
        ? "absent"
        : row
          ? digest(candidate) === row.sourceDigest
            ? "unchanged"
            : "changed"
          : candidate.holds.length
            ? "held"
            : "new";
      totals.revisions[status]++;
      if (!row) return { key, status, filing: null };
      const state = row.withdrawnAt ? "withdrawn" : row.publishedAt ? "published" : "staged";
      if (!counted.has(row.sha256)) {
        counted.add(row.sha256);
        totals.originals[state]++;
      }
      return {
        key,
        status,
        filing: { state, id: row.filingId, batchDigest: row.batchDigest },
      };
    });
  return { version: 1, inventory: digest(inventory), totals, revisions };
}
