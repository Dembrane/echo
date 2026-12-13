import { randomUUID } from "node:crypto";
import { z } from "zod";
import { byKey } from "./inventory";
import {
  type Candidate,
  digest,
  type Evidence,
  externalId,
  financial,
  hash,
  type Inventory,
  kinds,
  MAX_BATCH,
  matchKeys,
  requireArchive,
  unique,
  uuid,
} from "./model";
import { checkCopies } from "./worklist";

const decisionSchema = z.strictObject({
  id: uuid,
  sha256: hash,
  sourceKeys: z.array(hash).min(1),
  replaces: uuid.nullable(),
  kind: z.enum(kinds),
  reference: z.string().regex(/^[A-Z0-9][A-Z0-9._/-]{0,63}$/),
  documentDate: z.iso.date(),
  orgId: uuid,
  currentAdminId: uuid,
  // Registration numbers are strings. Never infer identity from a name, domain or contact.
  entity: z.strictObject({
    jurisdiction: z.string().regex(/^[A-Z]{2}$/),
    registry: z.string().regex(/^[A-Z0-9_-]{1,32}$/),
    registration: z.string().regex(/^[A-Z0-9-]{1,64}$/),
  }),
  scope: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("organisation") }),
    z.strictObject({
      type: z.literal("workspaces"),
      workspaces: z
        .array(
          z.strictObject({
            id: uuid,
            billingAccountId: uuid,
          }),
        )
        .min(1)
        .max(100),
    }),
  ]),
  // Opaque references into the restricted review packet, never links or addresses.
  evidence: z.strictObject({
    legalEntity: externalId,
    authority: externalId,
    scope: externalId,
    malwareScan: externalId,
    privacyClearance: externalId,
    original: externalId,
    proof: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("client_signed"), execution: externalId }),
      z.strictObject({
        type: z.literal("issued"),
        ledger: externalId,
        payerMatchesClient: z.literal(true),
      }),
    ]),
    noPartnerOrHandoff: z.literal(true),
  }),
});
export type Decision = z.infer<typeof decisionSchema>;

export const reviewSchema = z.strictObject({
  version: z.literal(1),
  target: externalId,
  releaseBefore: z.iso.datetime(),
  evidenceDigest: hash,
  decisions: z.array(decisionSchema).max(MAX_BATCH),
  held: z.array(z.strictObject({ sha256: hash, reason: externalId })).max(MAX_BATCH),
});
export type Review = z.infer<typeof reviewSchema>;

export function template(evidence: Evidence, target: string) {
  return {
    version: 1,
    target,
    releaseBefore: null,
    evidenceDigest: digest(evidence),
    decisions: evidence.files.map((file) => ({
      id: randomUUID(),
      sha256: file.sha256,
      sourceKeys: file.sourceKeys,
      replaces: null,
      kind: null,
      reference: null,
      documentDate: null,
      orgId: null,
      currentAdminId: null,
      entity: { jurisdiction: null, registry: null, registration: null },
      scope: { type: null },
      evidence: {
        legalEntity: null,
        authority: null,
        scope: null,
        malwareScan: null,
        privacyClearance: null,
        original: null,
        proof: { type: null },
        noPartnerOrHandoff: null,
      },
    })),
    held: [],
  };
}

export interface Filing {
  decision: Decision;
  entityKey: string;
  size: number;
  sources: Candidate[];
}
export interface Plan {
  review: Review;
  batchDigest: string;
  retrievedAt: Date;
  filings: Filing[];
}

function bind(map: Map<string, string>, key: string, value: string) {
  requireArchive(
    !map.has(key) || map.get(key) === value,
    "Conflicting identity, source or document reference",
  );
  map.set(key, value);
}

// Reconcile the entire set before allowing a single write. Joins are keyed,
// never positional. Unknown or omitted rows invalidate the batch.
export function plan(
  inventory: Inventory,
  evidence: Evidence,
  review: Review,
  target: string,
  now = new Date(),
): Plan {
  requireArchive(
    review.target === target &&
      review.evidenceDigest === digest(evidence) &&
      evidence.inventory === digest(inventory),
    "Target, inventory or evidence digest changed",
  );
  requireArchive(Date.parse(review.releaseBefore) > now.getTime(), "The release window has ended");
  const candidates = byKey(inventory);
  const files = new Map(evidence.files.map((f) => [f.sha256, f]));
  const keys = evidence.files.flatMap((f) => f.sourceKeys);
  requireArchive(
    files.size === evidence.files.length &&
      unique(keys).length === keys.length &&
      keys.length <= MAX_BATCH &&
      keys.every((key) => candidates.has(key)),
    "Missing or duplicate evidence",
  );
  const all = [...review.decisions, ...review.held].map((r) => r.sha256);
  requireArchive(
    all.length === files.size &&
      unique(all).length === all.length &&
      all.every((id) => files.has(id)),
    "Every original needs exactly one decision or hold",
  );
  const ids = review.decisions.map((r) => r.id);
  requireArchive(new Set(ids).size === ids.length, "Duplicate filing ID");
  const mappings = new Map<string, string>();
  const filings = review.decisions.map((decision) => {
    const file = files.get(decision.sha256);
    requireArchive(
      file && digest(file.sourceKeys) === digest(decision.sourceKeys),
      "The source list changed",
    );
    const isInvoice = financial(decision.kind);
    requireArchive(
      isInvoice === (decision.evidence.proof.type === "issued"),
      "Wrong proof for this document type",
    );
    requireArchive(
      decision.documentDate <= now.toISOString().slice(0, 10),
      "Future historical document",
    );
    const entityKey = digest(decision.entity);
    const org = decision.orgId;
    bind(mappings, `entity:${entityKey}`, org);
    bind(mappings, `org:${org}`, entityKey);
    bind(
      mappings,
      `reference:${isInvoice ? "ledger" : `${org}:${decision.kind}`}:${decision.reference}`,
      decision.sha256,
    );
    if (decision.scope.type === "workspaces") {
      const workspaces = decision.scope.workspaces;
      requireArchive(
        unique(workspaces.map((w) => w.id)).length === workspaces.length,
        "Repeated workspace",
      );
      for (const w of workspaces)
        bind(mappings, `workspace:${w.id}`, `${org}:${w.billingAccountId}`);
    }
    const sources = file.sourceKeys.map((key) => {
      const candidate = candidates.get(key);
      requireArchive(candidate && !candidate.holds.length, "Held or unknown source");
      requireArchive(
        isInvoice === (candidate.family === "invoices") &&
          (candidate.family !== "dpa" || decision.kind === "dpa"),
        "Incompatible source and document type",
      );
      requireArchive(
        candidate.echoOrgIds.every((id) => id === org),
        "Organisation disagrees with source evidence",
      );
      for (const key of matchKeys(candidate)) bind(mappings, key, org);
      if (candidate.source.system === "drive") {
        requireArchive(
          candidate.source.size === file.size &&
            (!candidate.source.sha256 || candidate.source.sha256 === file.sha256),
          "Drive evidence mismatch",
        );
      }
      return candidate;
    });
    requireArchive(
      unique(sources.flatMap((s) => s.notionOrgIds)).length <= 1 &&
        unique(sources.flatMap((s) => s.attioCompanies)).length <= 1,
      "Conflicting copies of the original",
    );
    return { decision, entityKey, size: file.size, sources };
  });
  checkCopies(candidates, review.decisions);
  return {
    review,
    batchDigest: digest({
      review,
      filings,
      retrievedAt: new Date(evidence.retrievedAt).toISOString(),
    }),
    retrievedAt: new Date(evidence.retrievedAt),
    filings,
  };
}

export function assertPlan({ review, filings, retrievedAt, batchDigest }: Plan) {
  requireArchive(
    batchDigest === digest({ review, filings, retrievedAt: retrievedAt.toISOString() }),
    "The signed plan changed",
  );
  requireArchive(Date.parse(review.releaseBefore) > Date.now(), "The release window has ended");
}
