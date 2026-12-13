/**
 * Executable proposal for the first transfer. Only the synthetic tests import this.
 * It plans links to historical evidence, with no account, file or provider adapters.
 */
import { createHash } from "node:crypto";

type Origin = { system: string; tenant: string };
export type Row = Origin & {
  document: string;
  revision: string;
  kind: "offer" | "dpa" | "amendment";
  organisation: string;
  legalId: string; // independently checked country, registry and exact identifier
  scope: "organisation" | readonly string[] | null;
  signer: string;
  bytes: string; // fixed synthetic content only
};
export type Directory = {
  // A verified, scoped crosswalk. Names, domains and email addresses never enter this decision.
  organisations: readonly (Origin & { ref: string; id: string; legalId: string })[];
  workspaces: readonly (Origin & { ref: string; id: string; owner: string })[];
  checks: "verified" | "privacy hold" | "partner decision" | "signature pending";
};
type Link = {
  key: string;
  binding: string;
  digest: string;
  organisation: string;
  workspaces: readonly string[];
};
type Action = {
  revision: number;
  actor: string;
  reason: string;
  link: Link;
  kind: "file" | "withdraw";
};
export type History = readonly Action[];
const hash = (content: string) => createHash("sha256").update(content).digest("hex");
const sourceKey = (r: Row) => JSON.stringify([r.system, r.tenant, r.document, r.revision]);

/** In a real transfer this must come from an independent, protected source manifest. */
export function manifestEntry(r: Row) {
  return hash(
    JSON.stringify([
      sourceKey(r),
      hash(r.bytes),
      r.kind,
      r.organisation,
      r.legalId,
      r.scope,
      r.signer,
    ]),
  );
}

function sameTarget(a: Link, b: Link) {
  return (
    a.organisation === b.organisation &&
    a.workspaces.length === b.workspaces.length &&
    a.workspaces.every((id, i) => b.workspaces[i] === id)
  );
}

export function current(history: History) {
  const links = new Map<string, Link>();
  for (const event of history) {
    if (event.kind === "withdraw") links.delete(event.link.key);
    else links.set(event.link.key, event.link);
  }
  return links;
}

export type Input = { row: Row; manifest: string; directory: Directory };

export function preview(input: Input, history: History) {
  return previewWithin(input, history, [input.directory]);
}

// A local match needs evidence in its own directory. Other mappings can veto
// that match, but they must never supply a missing identity.
function previewWithin(
  { row, manifest, directory }: Input,
  history: History,
  directories: readonly Directory[],
) {
  if (directory.checks !== "verified") return directory.checks;
  if (!row.signer.trim()) return "signature pending";
  if (
    [row.system, row.tenant, row.document, row.revision, row.organisation, row.legalId].some(
      (v) => !v.trim(),
    ) ||
    !row.bytes ||
    manifestEntry(row) !== manifest
  )
    return "manifest mismatch";
  const key = sourceKey(row);
  const digest = hash(row.bytes);
  const previous = history.find((event) => event.link.key === key);
  if (previous && previous.link.binding !== manifest) return "source conflict";
  const sameOrigin = (r: Origin) => r.system === row.system && r.tenant === row.tenant;
  const matches = directory.organisations.filter(
    (r) => sameOrigin(r) && r.ref === row.organisation,
  );
  const org = matches[0];
  if (!org) return "unmatched organisation";
  // A shared registry number or duplicate import must be resolved before filing.
  if (
    !org.id.trim() ||
    matches.length !== 1 ||
    org.legalId !== row.legalId ||
    directories.some((d) =>
      d.organisations.some((r) =>
        r.id === org.id
          ? r.legalId !== org.legalId
          : r.legalId === org.legalId || (sameOrigin(r) && r.ref === org.ref),
      ),
    )
  ) {
    return "ambiguous organisation";
  }
  const workspaces: string[] = [];
  if (row.scope !== "organisation") {
    if (!row.scope?.length) return "unknown scope";
    for (const ref of row.scope) {
      const targets = directory.workspaces.filter((r) => sameOrigin(r) && r.ref === ref);
      const target = targets[0];
      if (
        !ref.trim() ||
        targets.length !== 1 ||
        !target?.id.trim() ||
        target.owner !== org.id ||
        workspaces.includes(target.id) ||
        directories.some((d) =>
          d.workspaces.some((r) =>
            r.id === target.id ? r.owner !== org.id : sameOrigin(r) && r.ref === ref,
          ),
        )
      ) {
        return "workspace conflict";
      }
      workspaces.push(target.id);
    }
    workspaces.sort();
  }
  const link: Link = { key, digest, binding: manifest, organisation: org.id, workspaces };
  const filed = current(history);
  for (const other of filed.values()) {
    if (other.digest === digest && !sameTarget(other, link)) return "target conflict";
  }
  if (filed.has(key)) return "already filed";
  return { link, revision: history.length };
}

type Review = Exclude<ReturnType<typeof preview>, string>;

export function file(
  batch: readonly Input[],
  history: History,
  reviewed: Review,
  actor: string,
  reason: string,
): History {
  const fresh = previewBatch(batch, history).find(
    (p) => typeof p !== "string" && p.link.binding === reviewed.link.binding,
  );
  if (
    !fresh ||
    typeof fresh === "string" ||
    fresh.revision !== reviewed.revision ||
    !sameTarget(fresh.link, reviewed.link) ||
    !actor.trim() ||
    !reason.trim()
  )
    return history;
  return [...history, { ...fresh, actor, reason, kind: "file" }];
}

export function withdraw(history: History, filing: Action, actor: string, reason: string): History {
  const latest = history.findLast((event) => event.link.key === filing.link.key);
  if (
    latest?.kind !== "file" ||
    latest.revision !== filing.revision ||
    !actor.trim() ||
    !reason.trim()
  )
    return history;
  return [
    ...history,
    { revision: history.length, kind: "withdraw", link: latest.link, actor, reason },
  ];
}

type Subject = Origin & { person: string };
type AdminScope = { organisation: string; workspace: string | null };
export type AdminEvidence = {
  source: Subject;
  scope: AdminScope;
  verifiedPeople: readonly (Subject & { user: string })[];
  activeAdmins: readonly (AdminScope & { user: string })[];
};

/** A read-only identity check, separate from document filing or a transfer of authority. */
export function compareAdmin({ source, scope, verifiedPeople, activeAdmins }: AdminEvidence) {
  const identities = verifiedPeople.filter(
    (p) => source.system === p.system && source.tenant === p.tenant && source.person === p.person,
  );
  const user = identities[0]?.user;
  if (
    !source.system.trim() ||
    !source.tenant.trim() ||
    !source.person.trim() ||
    identities.length !== 1 ||
    !user?.trim()
  )
    return "identity review";
  if (!scope.organisation.trim() || (scope.workspace !== null && !scope.workspace.trim()))
    return "authority review";
  return activeAdmins.some(
    (m) =>
      m.user === user && m.organisation === scope.organisation && m.workspace === scope.workspace,
  )
    ? "current admin"
    : "authority review";
}

/** Check competing claims before proposing any row. No file wins by arriving first. */
export function previewBatch(inputs: readonly Input[], history: History) {
  const sources = new Map<string, Set<string>>();
  const claims = new Map<string, Set<string>>();
  const add = (index: Map<string, Set<string>>, key: string, value: string) => {
    const values = index.get(key) ?? new Set<string>();
    values.add(value);
    index.set(key, values);
  };
  const directories = [...new Set(inputs.map((input) => input.directory))];
  const rows = inputs.map((input) => {
    const outcome = previewWithin(input, history, directories);
    const key = sourceKey(input.row);
    const digest = hash(input.row.bytes);
    add(sources, key, manifestEntry(input.row));
    if (typeof outcome !== "string") {
      add(claims, digest, JSON.stringify([outcome.link.organisation, outcome.link.workspaces]));
    } else if (outcome !== "already filed") {
      // A held copy must also block publishing an identical file under another reference.
      add(claims, digest, "hold");
    }
    return { key, digest, outcome };
  });
  // A conflicting source revision also holds copies filed under other IDs.
  const disputed = new Set(
    rows.filter(({ key }) => sources.get(key)!.size > 1).map(({ digest }) => digest),
  );
  const seen = new Set<string>();
  return rows.map(({ key, digest, outcome }) => {
    if (typeof outcome === "string") return outcome;
    if (disputed.has(digest)) return "source conflict";
    if (claims.get(digest)!.size > 1) return "target conflict";
    if (seen.has(key)) return "repeat";
    seen.add(key);
    return outcome;
  });
}
