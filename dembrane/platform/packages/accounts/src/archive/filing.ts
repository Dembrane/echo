import { randomUUID } from "node:crypto";
import { type Db, schema } from "@dembrane/db";
import type { ObjectStorage } from "@dembrane/storage";
import { and, arrayOverlaps, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Conn, Tx } from "../deps";
import { type Approval, authorise, type Trust } from "./approval";
import { validateDestination } from "./destination";
import { checkPdf } from "./inventory";
import {
  ArchiveError,
  digest,
  externalId,
  financial,
  hash,
  matchKeys,
  requireArchive,
  sourceKey,
  uuid,
} from "./model";
import { checkOriginal, readOriginal, storeOriginal } from "./original";
import { assertPlan, type Filing, type Plan } from "./review";

const {
  account_archive_original: original,
  account_archive_source: source,
  account_archive_entry: entry,
  account_archive_workspace: link,
  account_document: live,
  account_signature: signature,
} = schema;

async function conflicts(db: Conn, filing: Filing) {
  const { decision: d, entityKey } = filing;
  const invoice = financial(d.kind);
  const [existing] = await db
    .select({ id: entry.id })
    .from(entry)
    .where(
      and(
        isNull(entry.withdrawnAt),
        ne(entry.id, d.id),
        or(
          eq(entry.sha256, d.sha256),
          and(eq(entry.orgId, d.orgId), ne(entry.entityKey, entityKey)),
          and(eq(entry.entityKey, entityKey), ne(entry.orgId, d.orgId)),
          and(
            eq(entry.reference, d.reference),
            invoice
              ? or(eq(entry.kind, "invoice"), eq(entry.kind, "credit_note"))
              : and(eq(entry.orgId, d.orgId), eq(entry.kind, d.kind)),
          ),
        ),
      ),
    )
    .limit(1);
  requireArchive(!existing, "An active filing already owns these bytes, reference or identity");
  const [other] = await db
    .select({ id: entry.id })
    .from(entry)
    .innerJoin(source, eq(entry.sha256, source.sha256))
    .where(
      and(
        isNull(entry.withdrawnAt),
        or(isNull(entry.orgId), ne(entry.orgId, d.orgId)),
        arrayOverlaps(source.matchKeys, filing.sources.flatMap(matchKeys)),
      ),
    )
    .limit(1);
  requireArchive(!other, "A source is already mapped to a different organisation");
  const [doc] = await db
    .select({ id: live.id })
    .from(live)
    .where(
      or(
        eq(live.sha256, d.sha256),
        and(
          sql`upper(trim(${live.reference})) = ${d.reference}`,
          invoice ? eq(live.kind, "invoice") : eq(live.orgId, d.orgId),
        ),
      ),
    )
    .limit(1);
  const [signed] = await db
    .select({ id: signature.id })
    .from(signature)
    .where(
      or(
        eq(signature.signedPdfSha256, d.sha256),
        eq(signature.evidenceSha256, d.sha256),
        eq(signature.sha256, d.sha256),
      ),
    )
    .limit(1);
  requireArchive(!doc && !signed, "Original or reference already present in live records");
}

const linksFor = (filing: Filing) =>
  filing.decision.scope.type === "workspaces"
    ? filing.decision.scope.workspaces
        .map((w) => ({
          entryId: filing.decision.id,
          workspaceId: w.id,
          billingAccountId: w.billingAccountId,
        }))
        .sort((a, b) => a.workspaceId.localeCompare(b.workspaceId))
    : [];

async function inspect(db: Conn, plan: Plan, filing: Filing) {
  const { decision: d, entityKey } = filing;
  await validateDestination(db, d);
  await conflicts(db, filing);
  const [prior] = await db.select().from(entry).where(eq(entry.id, d.id));
  const [stored] = await db.select().from(original).where(eq(original.sha256, d.sha256));
  requireArchive(!stored || stored.byteCount === filing.size, "Stored byte count differs");
  const [last] = await db
    .select({ id: entry.id })
    .from(entry)
    .where(and(eq(entry.sha256, d.sha256), isNotNull(entry.withdrawnAt)))
    .orderBy(sql`${entry.withdrawnAt} desc`)
    .limit(1);
  requireArchive(
    (last?.id ?? null) === d.replaces,
    "A withdrawn original requires an explicit new review",
  );
  const links = linksFor(filing);
  const facts = {
    id: d.id,
    sha256: d.sha256,
    orgId: d.orgId,
    entityKey,
    scope: d.scope.type,
    kind: d.kind,
    reference: d.reference,
    documentDate: d.documentDate,
    batchDigest: plan.batchDigest,
  };
  if (prior) {
    requireArchive(
      !prior.withdrawnAt &&
        stored &&
        Object.entries(facts).every(([key, value]) => prior[key as keyof typeof prior] === value),
      "Filing changed or withdrawn",
    );
    const savedLinks = await db.select().from(link).where(eq(link.entryId, d.id));
    savedLinks.sort((a, b) => a.workspaceId.localeCompare(b.workspaceId));
    requireArchive(digest(savedLinks) === digest(links), "Workspace links changed");
  }
  const sources: (typeof source.$inferInsert)[] = [];
  for (const candidate of filing.sources) {
    const key = sourceKey(candidate.source);
    const [existing] = await db.select().from(source).where(eq(source.sourceKey, key));
    if (existing) {
      requireArchive(
        existing.sha256 === d.sha256 &&
          existing.sourceDigest === digest(candidate) &&
          digest(existing.matchKeys) === digest(matchKeys(candidate)) &&
          digest(existing.pointer) === digest(candidate.source),
        "Source revision has different bytes or metadata",
      );
    } else {
      requireArchive(!prior, "Staged source missing");
      sources.push({
        sourceKey: key,
        sourceDigest: digest(candidate),
        matchKeys: matchKeys(candidate),
        sha256: d.sha256,
        pointer: candidate.source,
        retrievedAt: plan.retrievedAt,
      });
    }
  }
  return { prior, stored, links, facts, sources };
}

// A snapshot covers all eligibility and conflict checks. Locking customer
// rows FOR SHARE would require UPDATE rights on live accounts and identities.
// If another transfer is running, retry with a new snapshot after it commits.
// The callback only works on database rows. Blob I/O stays outside the retry.
async function serial<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const result = await db.transaction(
        async (tx) => {
          const [lock] = await tx.execute<{ ready: boolean }>(
            sql`select pg_try_advisory_xact_lock(hashtext('echo.account_archive')) as ready`,
          );
          if (!lock?.ready) return null;
          return { value: await fn(tx) };
        },
        { isolationLevel: "serializable" },
      );
      if (result) return result.value;
    } catch (error) {
      const cause = error instanceof Error ? error.cause : null;
      if (
        ![error, cause].some((e) => e && typeof e === "object" && "code" in e && e.code === "40001")
      )
        throw error;
    }
    if (attempt < 5) await Bun.sleep(50 * 2 ** attempt);
  }
  throw new ArchiveError("Concurrent transfer or customer update. Retry the same batch.");
}

export type LoadFile = (sha: string) => Promise<Uint8Array>;
async function verifyLocal(f: Filing, load: LoadFile) {
  const bytes = await load(f.decision.sha256);
  checkOriginal(bytes, { byteCount: f.size, sha256: f.decision.sha256 });
  await checkPdf(bytes);
}

export async function dryRun(db: Db, plan: Plan, load: LoadFile) {
  for (const f of plan.filings) await verifyLocal(f, load);
  return db.transaction(
    async (tx) => {
      const results = [];
      for (const f of plan.filings) {
        const { prior } = await inspect(tx, plan, f);
        results.push({
          id: f.decision.id,
          state: prior?.publishedAt ? "published" : prior ? "staged" : "new",
        });
      }
      return { batchDigest: plan.batchDigest, held: plan.review.held.length, results };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

export interface ArchiveOperator {
  db: Db;
  files: ObjectStorage;
  trust: Trust;
}

// Reserve all destinations together before copying. A failed copy can leave
// only hidden rows. A retry verifies existing bytes without overwriting them.
export async function stage(op: ArchiveOperator, plan: Plan, load: LoadFile, prepare: Approval) {
  requireArchive(
    plan.review.target === op.trust.target && plan.filings.length,
    "Empty batch or wrong target",
  );
  assertPlan(plan);
  authorise(op.trust, plan.batchDigest, prepare);
  for (const filing of plan.filings) await verifyLocal(filing, load);
  const originals = await serial(op.db, async (tx) => {
    assertPlan(plan);
    const rows = [];
    for (const f of plan.filings) {
      const { prior, stored, links, facts, sources } = await inspect(tx, plan, f);
      const blob = stored ?? { sha256: facts.sha256, objectId: randomUUID(), byteCount: f.size };
      if (!stored) await tx.insert(original).values(blob);
      if (sources.length) await tx.insert(source).values(sources);
      if (!prior) {
        await tx.insert(entry).values({ ...facts, preparedBy: prepare.actor });
        if (links.length) await tx.insert(link).values(links);
      } else
        requireArchive(
          prior.preparedBy === prepare.actor,
          "Different preparer for existing filing",
        );
      // Only a new or interrupted staging operation may fill a missing object.
      // A retry is never a way to restore a previously released original.
      const [released] = f.decision.replaces
        ? await tx
            .select({ id: entry.id })
            .from(entry)
            .where(and(eq(entry.sha256, facts.sha256), isNotNull(entry.publishedAt)))
            .limit(1)
        : [];
      const verifyOnly = !!prior?.publishedAt || !!released;
      rows.push({ blob, verifyOnly });
    }
    return rows;
  });
  for (const { blob, verifyOnly } of originals) {
    if (verifyOnly) await readOriginal(op.files, blob);
    else await storeOriginal(op.files, blob, await load(blob.sha256));
  }
  return originals.length;
}

export async function publish(
  op: ArchiveOperator,
  plan: Plan,
  prepare: Approval,
  approval: Approval,
) {
  requireArchive(
    plan.review.target === op.trust.target && plan.filings.length,
    "Empty batch or wrong target",
  );
  assertPlan(plan);
  authorise(op.trust, plan.batchDigest, prepare, approval);
  const verified = new Set<string>();
  for (const f of plan.filings) {
    const [stored] = await op.db
      .select()
      .from(original)
      .where(eq(original.sha256, f.decision.sha256));
    requireArchive(stored, "Stage every original before publication");
    await readOriginal(op.files, stored);
    verified.add(digest(stored));
  }
  return serial(op.db, async (tx) => {
    assertPlan(plan);
    let published = 0;
    for (const f of plan.filings) {
      const { prior, stored } = await inspect(tx, plan, f);
      requireArchive(
        prior && prior.preparedBy === prepare.actor && stored && verified.has(digest(stored)),
        "Staged batch missing or changed",
      );
      if (prior.publishedAt) {
        requireArchive(prior.publishedBy === approval.actor, "Different approval on file");
        continue;
      }
      const updated = await tx
        .update(entry)
        .set({ publishedAt: sql`clock_timestamp()`, publishedBy: approval.actor })
        .where(and(eq(entry.id, prior.id), isNull(entry.withdrawnAt), isNull(entry.publishedAt)))
        .returning({ id: entry.id });
      requireArchive(updated.length === 1, "Filing changed during approval");
      published++;
    }
    assertPlan(plan);
    return published;
  });
}

// Immediate denial needs no second approval. Never erase evidence or restore an old link.
export async function withdraw(
  db: Db,
  id: string,
  batchDigest: string,
  actor: string,
  reason: string,
) {
  uuid.parse(id);
  hash.parse(batchDigest);
  externalId.parse(actor);
  externalId.parse(reason);
  return serial(db, async (tx) => {
    const [row] = await tx
      .select()
      .from(entry)
      .where(and(eq(entry.id, id), eq(entry.batchDigest, batchDigest)))
      .for("update");
    requireArchive(row, "Unknown filing or batch");
    if (row.withdrawnAt) return false;
    await tx
      .update(entry)
      .set({ withdrawnAt: sql`clock_timestamp()`, withdrawnBy: actor, withdrawalReason: reason })
      .where(eq(entry.id, id));
    return true;
  });
}
