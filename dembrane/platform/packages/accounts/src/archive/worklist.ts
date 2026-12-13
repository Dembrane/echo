import {
  type Candidate,
  digest,
  type Inventory,
  matchKeys,
  requireArchive,
  sourceKey,
  unique,
} from "./model";

// A Notion path can identify the same hosted object before download. Only
// a checksum can connect the same bytes across providers.
function copyOf(row: Candidate) {
  const pointer = row.source;
  if (pointer.system === "drive") return pointer.sha256 ? `pdf:${pointer.sha256}` : null;
  return `notion:${pointer.object}`;
}

// Follow explicit IDs and known copies across the entire inventory before
// slicing it into batches. A shared key is cause for review, never a merge.
// Each index entry is visited once, even for an account with many documents.
function groups(rows: Candidate[]) {
  const index = new Map<string, Candidate[]>();
  const edges = new Map<Candidate, string[]>();
  for (const row of rows) {
    const keys = matchKeys(row);
    for (const id of row.echoOrgIds) keys.push(`echo:${id}`);
    const copy = copyOf(row);
    if (copy) keys.push(copy);
    edges.set(row, keys);
    for (const key of keys) {
      const bucket = index.get(key) ?? [];
      bucket.push(row);
      index.set(key, bucket);
    }
  }
  const result = [];
  for (const seed of rows) {
    if (!edges.has(seed)) continue;
    const items = new Set([seed]);
    for (const row of items) {
      for (const key of edges.get(row) ?? []) {
        for (const neighbour of index.get(key) ?? []) items.add(neighbour);
        index.delete(key);
      }
      edges.delete(row);
    }
    const candidates = Array.from(items);
    result.push({
      echoOrgIds: unique(candidates.flatMap((c) => c.echoOrgIds)),
      notionOrgIds: unique(candidates.flatMap((c) => c.notionOrgIds)),
      attioCompanies: unique(candidates.flatMap((c) => c.attioCompanies)),
      candidates,
    });
  }
  return result;
}

export function checkLinks(rows: Candidate[]) {
  for (const { candidates, notionOrgIds, attioCompanies, echoOrgIds } of groups(rows)) {
    const holds = new Set<Candidate["holds"][number]>();
    if (notionOrgIds.length > 1 || echoOrgIds.length > 1) holds.add("conflicting_organisations");
    if (attioCompanies.length > 1) holds.add("ambiguous_company");
    for (const row of candidates)
      for (const hold of row.holds)
        if (hold === "partner" || hold === "invalid_echo_link" || hold === "duplicate_echo_link")
          holds.add(hold);
    for (const row of candidates) {
      row.holds.push(...holds);
      // The hint constrains the reviewer. It never sets an approved destination.
      if (!row.echoOrgIds.length && echoOrgIds.length === 1) {
        row.echoOrgIds = [...echoOrgIds];
        row.flags = row.flags.filter((flag) => flag !== "no_org_hint");
        row.flags.push("linked_org_hint");
      }
    }
  }
}

// Keep the full provenance in inventory.json. Give the operator a much
// shorter list of related keys to review together, with no preselection.
export function worklist(inventory: Inventory) {
  const copies = new Map<string, number>();
  for (const candidate of inventory.candidates) {
    const copy = copyOf(candidate);
    if (copy) copies.set(copy, (copies.get(copy) ?? 0) + 1);
  }
  const rows = groups(inventory.candidates).map(({ candidates, ...ids }) => ({
    ...ids,
    items: candidates.map((row) => {
      const copy = copyOf(row);
      return {
        key: sourceKey(row.source),
        system: row.source.system,
        ...(row.source.system === "drive"
          ? { file: row.source.file, sha256: row.source.sha256 }
          : row.source.system === "notion"
            ? { page: row.source.page, slot: row.source.slot, index: row.source.index }
            : { block: row.source.block }),
        ...(copy && (copies.get(copy) ?? 0) > 1 ? { copyGroup: digest(copy) } : {}),
        family: row.family,
        offer: row.offerNumberHint,
        invoice: row.invoiceNumberHint,
        date: row.dateHint,
        flags: row.flags,
        holds: row.holds,
      };
    }),
  }));
  return { inventory: digest(inventory), groups: rows };
}

// A duplicate on hold in one folder must not pass through a different folder.
export function checkSelection(candidates: Map<string, Candidate>, selected: string[]) {
  const keys = new Set(selected);
  const copies = new Set<string>();
  for (const [key, row] of candidates) {
    const copy = copyOf(row);
    if (copy && keys.has(key)) copies.add(copy);
  }
  for (const [key, row] of candidates) {
    const copy = copyOf(row);
    requireArchive(!copy || !copies.has(copy) || keys.has(key), "Select all known copies together");
  }
}

// Download may reveal an extra Drive copy of a Notion attachment. Recheck
// after retrieval and when new files have arrived since the initial review.
export function checkCopies(
  candidates: Map<string, Candidate>,
  files: { sha256: string; sourceKeys: string[] }[],
  previous?: Map<string, Candidate>,
) {
  const known = new Map<string, (typeof files)[number]>();
  for (const file of files) {
    known.set(`pdf:${file.sha256}`, file);
    for (const key of file.sourceKeys) {
      const row = candidates.get(key);
      requireArchive(row, "Missing source revision");
      const copy = copyOf(row);
      if (!copy) continue;
      requireArchive(
        !known.has(copy) || known.get(copy)?.sha256 === file.sha256,
        "Conflicting copies",
      );
      known.set(copy, file);
    }
  }
  for (const [key, row] of candidates) {
    const copy = copyOf(row);
    const included = copy && known.get(copy);
    // During comparison only new information can invalidate a review. The
    // original review already requires every copy of each approved file.
    const prior = previous?.get(key);
    if (included && prior && digest(prior) === digest(row)) continue;
    requireArchive(
      !included || included.sourceKeys.includes(key),
      "Another copy of a selected original needs review. Review all copies together.",
    );
  }
}
