import { z } from "zod";
import {
  type Candidate,
  type Config,
  externalId,
  type InventoryRows,
  requireArchive,
  unique,
  uuid,
} from "./model";
import type { Reader } from "./transport";

const recordId = z.object({ workspace_id: uuid, object_id: uuid, record_id: uuid });
const textValue = z.object({ value: z.string() });
const options = z.array(z.object({ option: z.object({ title: z.string() }) })).optional();
const deals = z.object({
  data: z.array(
    z.object({
      id: recordId,
      values: z.object({
        offer_link: z.array(textValue).optional(),
        product_new: options,
        deal_type: options,
        associated_company: z
          .array(z.object({ target_object: z.literal("companies"), target_record_id: uuid }))
          .optional(),
      }),
    }),
  ),
});
const company = z.object({
  data: z.object({
    id: recordId,
    values: z.object({ echo_org_id: z.array(textValue).optional() }),
  }),
});

// Links are keys into an already scoped inventory. They are never HTTP destinations.
export function offerKey(raw: string) {
  let link: URL;
  try {
    link = new URL(raw);
  } catch {
    return null;
  }
  if (link.protocol !== "https:" || link.username || link.password || link.port) return null;
  const parts = link.pathname.split("/").filter(Boolean);
  if (["notion.so", "www.notion.so", "app.notion.com", "www.notion.com"].includes(link.hostname)) {
    const tail = parts.at(-1) ?? "";
    const compact = tail.slice(-32);
    const id = uuid.safeParse(tail).success
      ? tail
      : [
          compact.slice(0, 8),
          compact.slice(8, 12),
          compact.slice(12, 16),
          compact.slice(16, 20),
          compact.slice(20),
        ].join("-");
    const result = uuid.safeParse(id);
    return result.success ? `notion:${result.data}` : null;
  }
  if (link.hostname === "drive.google.com" || link.hostname === "docs.google.com") {
    const id =
      parts[0] === "open"
        ? link.searchParams.get("id")
        : (parts[0] === "file" || parts[0] === "document") && parts[1] === "d"
          ? parts[2]
          : null;
    return externalId.safeParse(id).success ? `drive:${id}` : null;
  }
  return null;
}

function targets(row: Candidate) {
  const keys = row.offerIds.map((id) => `notion:${id}`);
  if (row.source.system === "drive") keys.push(`drive:${row.source.file}`);
  return keys;
}

export async function collectAttio(reader: Reader, config: Config["attio"], rows: InventoryRows) {
  const index = new Map<string, Candidate[]>();
  for (const candidate of rows.candidates)
    for (const key of targets(candidate)) {
      const list = index.get(key) ?? [];
      list.push(candidate);
      index.set(key, list);
    }
  const seen = new Set<string>();
  const referenced = new Map<string, Set<Candidate>>();
  let workspaceId: string | undefined;
  const limit = 50;
  for (let offset = 0; ; offset += limit) {
    const page = deals.parse(
      await reader.json("attio", "objects/deals/records/query", {
        limit,
        offset,
        sorts: [{ attribute: "created_at", direction: "asc" }],
      }),
    );
    for (const { id, values } of page.data) {
      workspaceId ??= id.workspace_id;
      requireArchive(
        id.workspace_id === workspaceId && id.object_id === config.deals && !seen.has(id.record_id),
        "Unexpected or repeated Attio deal",
      );
      rows.count("attio_deals");
      seen.add(id.record_id);
      const urls = values.offer_link ?? [];
      if (urls.length !== 1) {
        rows.gap({
          system: "attio",
          root: config.deals,
          id: id.record_id,
          reason: "attio_missing_or_ambiguous_link",
        });
        continue;
      }
      const key = offerKey(urls[0]?.value ?? "");
      const matches = key ? index.get(key) : undefined;
      if (!matches) {
        rows.gap({
          system: "attio",
          root: config.deals,
          id: id.record_id,
          reason: "attio_unmatched_link",
        });
        continue;
      }
      // The older deal type uses a different spelling from the product list.
      const partner = [...(values.product_new ?? []), ...(values.deal_type ?? [])].some(
        ({ option }) => ["partnership", "partnerschip"].includes(option.title.trim().toLowerCase()),
      );
      for (const match of matches) {
        if (partner) match.holds.push("partner");
        match.attioDeals.push(id.record_id);
        const refs = values.associated_company ?? [];
        if (refs.length > 1) match.holds.push("ambiguous_company");
        if (!refs.length) match.flags.push("unmatched_attio_company");
        for (const companyRef of refs) {
          const id = companyRef.target_record_id;
          match.attioCompanies.push(id);
          const entries = referenced.get(id) ?? new Set<Candidate>();
          entries.add(match);
          referenced.set(id, entries);
        }
      }
    }
    if (page.data.length < limit) break;
  }
  // Request each referenced company once. Discard its other attributes immediately.
  const echoes = new Map<string, Set<string>>();
  for (const [id, entries] of referenced) {
    const { data } = company.parse(await reader.json("attio", `objects/companies/records/${id}`));
    requireArchive(
      data.id.record_id === id &&
        data.id.object_id === config.companies &&
        data.id.workspace_id === workspaceId,
      "Unexpected Attio company",
    );
    rows.count("attio_companies");
    const values = data.values.echo_org_id ?? [];
    if (!values.length) continue;
    const hint = uuid.safeParse(values[0]?.value.trim());
    if (!hint.success || values.length !== 1) {
      for (const entry of entries) entry.holds.push("invalid_echo_link");
      continue;
    }
    for (const entry of entries) entry.echoOrgIds.push(hint.data);
    const companies = echoes.get(hint.data) ?? new Set<string>();
    companies.add(id);
    echoes.set(hint.data, companies);
  }
  for (const row of rows.candidates) {
    if (row.echoOrgIds.some((id) => (echoes.get(id)?.size ?? 0) > 1))
      row.holds.push("duplicate_echo_link");
    if (unique(row.echoOrgIds).length > 1) row.holds.push("conflicting_organisations");
    if (unique(row.attioCompanies).length > 1) row.holds.push("ambiguous_company");
    if (!row.echoOrgIds.length) row.flags.push("no_org_hint");
    if (unique(row.attioDeals).length > 1) row.flags.push("multiple_deals");
  }
}
