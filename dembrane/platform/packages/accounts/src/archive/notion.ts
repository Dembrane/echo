import { z } from "zod";
import {
  blank,
  type Candidate,
  type Config,
  type InventoryRows,
  type Pointer,
  requireArchive,
  type Slot,
  sha256,
  unique,
  uuid,
} from "./model";
import { hosted, type Reader } from "./transport";

const listing = z.object({
  results: z.array(z.unknown()),
  has_more: z.boolean(),
  next_cursor: z.string().nullable(),
  request_status: z
    .object({
      type: z.enum(["complete", "incomplete"]),
      incomplete_reason: z.string().nullable().optional(),
    })
    .nullish(),
});
const file = z.object({
  type: z.string(),
  name: z.string().optional(),
  file: z.object({ url: z.string() }).optional(),
});
const property = z.object({
  type: z.string(),
  files: z.array(file).optional(),
  unique_id: z.object({ number: z.int().nonnegative().nullable() }).optional(),
  relation: z.array(z.object({ id: uuid })).optional(),
  has_more: z.boolean().optional(),
  checkbox: z.boolean().optional(),
  number: z.number().nullable().optional(),
  date: z.object({ start: z.string() }).nullable().optional(),
  select: z.object({ name: z.string() }).nullable().optional(),
});
const page = z.object({
  id: uuid,
  parent: z.object({ data_source_id: uuid }),
  last_edited_time: z.string(),
  in_trash: z.boolean(),
  properties: z.record(z.string(), property),
});
type Page = z.infer<typeof page>;
const block = z.object({
  id: uuid,
  parent: z.object({ page_id: uuid }),
  type: z.string(),
  in_trash: z.boolean(),
  last_edited_time: z.string(),
  has_children: z.boolean(),
  pdf: file.optional(),
  file: file.optional(),
});

// From 2026-12-01 an unfiltered query returns only the title. Ask for the
// exact fields on each page. Never request customer notes or contact details.
function properties(fields: string[]) {
  const params = new URLSearchParams();
  for (const field of fields) params.append("filter_properties", field);
  return params.toString();
}

async function* pages(reader: Reader, id: string, fields: string[] | null) {
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const data: unknown =
      fields === null
        ? await reader.json(
            "notion",
            "blocks/" +
              id +
              "/children?page_size=50" +
              (cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ""),
          )
        : await reader.json("notion", `data_sources/${id}/query?${properties(fields)}`, {
            page_size: 50,
            ...(cursor && { start_cursor: cursor }),
          });
    const result = listing.parse(data);
    requireArchive(
      result.request_status?.type !== "incomplete" && !result.request_status?.incomplete_reason,
      "Incomplete Notion result",
    );
    yield* result.results;
    cursor = result.next_cursor;
    requireArchive(
      result.has_more === Boolean(cursor) && (!cursor || !cursors.has(cursor)),
      "Invalid Notion pagination",
    );
    if (cursor) cursors.add(cursor);
  } while (cursor);
}

function attachment(item: z.infer<typeof file> | undefined) {
  if (item?.type !== "file" || !item.file) return null;
  const url = hosted(item.file.url);
  if (!url || !(item.name || url.pathname).toLowerCase().endsWith(".pdf")) return null;
  return { object: sha256(url.origin + url.pathname), url: url.href };
}

function relation(row: Page, key: string) {
  const prop = row.properties[key];
  requireArchive(
    prop?.relation,
    "Notion relation unavailable. Check the source schema and permissions.",
  );
  return prop.relation.map((r) => r.id);
}

function offerFacts(row: Page) {
  const p = row.properties;
  const orgs = relation(row, "Organisations");
  const stems = relation(row, "Stems");
  requireArchive(
    p.ID?.unique_id !== undefined &&
      p.SubType?.select !== undefined &&
      p["Can ignore"]?.checkbox !== undefined &&
      p["Date rejected"]?.date !== undefined &&
      p["Date accepted"]?.date !== undefined &&
      p["Rejection Category"]?.select !== undefined,
    "Notion offer schema changed",
  );
  const excluded =
    row.in_trash ||
    p["Can ignore"].checkbox ||
    !!p["Date rejected"].date ||
    p["Rejection Category"].select?.name === "disregard - error";
  const holds: Candidate["holds"] = [];
  if (excluded) holds.push("excluded_offer");
  if (p.SubType.select?.name === "Partnership") holds.push("partner");
  if (p.Organisations?.has_more || p.Stems?.has_more) holds.push("incomplete_relation");
  const number = p.ID?.unique_id?.number;
  return {
    orgs,
    stems,
    holds,
    accepted: !!p["Date accepted"].date,
    number: number == null ? null : String(number),
  };
}

const offerSlots: Slot[] = ["Signed Offer PDF", "Orderbevestiging", "Extra info"];

const offerFields = [
  ...offerSlots,
  "ID",
  "Can ignore",
  "Date rejected",
  "Date accepted",
  "Rejection Category",
  "SubType",
  "Organisations",
  "Stems",
];
const invoiceFields = ["Invoice file", "Invoice date", "Krediet", "Offer", "Stems"];

function add(
  row: Page,
  slot: Slot,
  rows: InventoryRows,
  offers: Map<string, ReturnType<typeof offerFacts>>,
) {
  const files = row.properties[slot]?.files;
  requireArchive(files, "Missing Notion file property");
  const invoice = slot === "Invoice file";
  if (!files.length && (invoice || slot === "Signed Offer PDF"))
    rows.gap({
      system: "notion",
      root: row.parent.data_source_id,
      id: row.id,
      slot,
      reason: invoice ? "invoice_without_file" : "offer_without_pdf",
    });
  for (const [index, raw] of files.entries()) {
    const item = attachment(raw);
    if (!item) {
      rows.gap({
        system: "notion",
        root: row.parent.data_source_id,
        id: row.id,
        slot,
        index,
        reason: "unsupported_notion_attachment",
      });
      continue;
    }
    const candidate = blank(
      {
        system: "notion",
        root: row.parent.data_source_id,
        page: row.id,
        slot,
        index,
        object: item.object,
        revision: row.last_edited_time,
      },
      invoice ? "invoices" : "agreements",
    );
    candidate.dateHint =
      row.properties[invoice ? "Invoice date" : "Date accepted"]?.date?.start.slice(0, 10) ?? null;
    candidate.offerIds = invoice ? relation(row, "Offer") : [row.id];
    if (invoice) {
      requireArchive(row.properties.Krediet?.checkbox !== undefined, "Missing credit flag");
      if (row.properties.Krediet.checkbox) candidate.flags.push("credit_or_correction");
      if (row.properties.Offer?.has_more || row.properties.Stems?.has_more)
        candidate.holds.push("incomplete_relation");
      candidate.stemIds = relation(row, "Stems");
    }
    if (!candidate.offerIds.length) candidate.flags.push("missing_offer");
    if (candidate.offerIds.length > 1) candidate.holds.push("conflicting_offers");
    for (const offerId of candidate.offerIds) {
      const match = offers.get(offerId);
      if (!match) {
        candidate.holds.push("unknown_offer");
        continue;
      }
      candidate.offerNumberHint = match.number;
      candidate.notionOrgIds.push(...match.orgs);
      candidate.stemIds.push(...match.stems);
      candidate.holds.push(...match.holds);
      if (!match.accepted && !invoice) candidate.flags.push("no_acceptance_date");
    }
    if (slot === "Extra info") candidate.flags.push("unclassified_attachment");
    rows.candidates.push(candidate);
  }
}

const stemFields = [
  "Organisation",
  "Organisations",
  "Partnerships",
  "Referrals / Sales Agent",
  "Referred by",
  "Sales Agent Commission",
];

async function addStemFacts(reader: Reader, root: string, rows: InventoryRows) {
  const needed = new Set(rows.candidates.flatMap((c) => c.stemIds));
  const stems = new Map<string, { orgs: string[]; partner: boolean; incomplete: boolean }>();
  const seen = new Set<string>();
  if (needed.size) {
    for await (const raw of pages(reader, root, stemFields)) {
      const row = page.parse(raw);
      requireArchive(
        row.parent.data_source_id === root && !seen.has(row.id),
        "Repeated or unexpected Notion deal",
      );
      seen.add(row.id);
      rows.count("notion_stems");
      if (row.in_trash || !needed.has(row.id)) continue;
      const p = row.properties;
      requireArchive(
        p["Referred by"]?.select !== undefined && p["Sales Agent Commission"]?.number !== undefined,
        "Notion deal schema changed",
      );
      const partnerships = relation(row, "Partnerships");
      const referrals = relation(row, "Referrals / Sales Agent");
      stems.set(row.id, {
        orgs: [...relation(row, "Organisation"), ...relation(row, "Organisations")],
        partner: !!(
          partnerships.length ||
          referrals.length ||
          p["Referred by"].select ||
          p["Sales Agent Commission"].number
        ),
        incomplete: stemFields.some((key) => p[key]?.has_more),
      });
    }
  }
  for (const candidate of rows.candidates) {
    const direct = candidate.notionOrgIds.length > 0;
    for (const id of unique(candidate.stemIds)) {
      const deal = stems.get(id);
      if (!deal) {
        candidate.holds.push("unknown_stem");
        continue;
      }
      if (deal.partner) candidate.holds.push("partner");
      if (deal.incomplete) candidate.holds.push("incomplete_relation");
      candidate.notionOrgIds.push(...deal.orgs);
    }
    const orgs = unique(candidate.notionOrgIds);
    if (orgs.length > 1) candidate.holds.push("conflicting_organisations");
    if (orgs.length === 0) candidate.flags.push("no_organisation_relation");
    else if (!direct) candidate.flags.push("stem_match_only");
    if (unique(candidate.stemIds).length > 1) candidate.flags.push("multiple_deals");
  }
}

export async function collectNotion(reader: Reader, config: Config["notion"], rows: InventoryRows) {
  const offers = new Map<string, ReturnType<typeof offerFacts>>();
  const byNumber = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const root of [config.offers, config.invoices]) {
    const invoice = root === config.invoices;
    for await (const raw of pages(reader, root, invoice ? invoiceFields : offerFields)) {
      const row = page.parse(raw);
      requireArchive(
        row.parent.data_source_id === root && !seen.has(row.id),
        "Notion page repeated or outside the selected source",
      );
      seen.add(row.id);
      rows.count(invoice ? "notion_invoices" : "notion_offers");
      if (row.in_trash) {
        rows.count("notion_trash");
        continue;
      }
      if (invoice) add(row, "Invoice file", rows, offers);
      else {
        const facts = offerFacts(row);
        offers.set(row.id, facts);
        if (facts.number)
          byNumber.set(facts.number, [...(byNumber.get(facts.number) ?? []), row.id]);
        if (facts.holds.includes("excluded_offer")) {
          rows.count("excluded_offer");
          continue;
        }
        for (const slot of offerSlots) add(row, slot, rows, offers);
      }
    }
  }
  // Numbers in filenames propose a match. They never supply a legal identity,
  // client-facing reference, billing status or filing date.
  for (const candidate of rows.candidates) {
    if (candidate.source.system !== "drive" || !candidate.offerNumberHint) continue;
    const matches = byNumber.get(candidate.offerNumberHint) ?? [];
    const key = matches[0];
    if (!key) {
      candidate.flags.push("missing_offer");
      continue;
    }
    if (matches.length !== 1) {
      candidate.holds.push("conflicting_offers");
      continue;
    }
    const offer = offers.get(key);
    if (!offer) continue;
    candidate.offerIds.push(key);
    candidate.flags.push("filename_match_only");
    candidate.notionOrgIds.push(...offer.orgs);
    candidate.stemIds.push(...offer.stems);
    candidate.holds.push(...offer.holds);
  }
  for (const root of config.taskPages) {
    for await (const raw of pages(reader, root, null)) {
      const row = block.parse(raw);
      requireArchive(row.parent.page_id === root, "Unexpected task attachment parent");
      if (row.has_children)
        rows.gap({
          system: "notion-task",
          root,
          id: row.id,
          reason: "nested_task_blocks_not_scanned",
        });
      if (row.in_trash || (row.type !== "pdf" && row.type !== "file")) continue;
      const item = attachment(row[row.type]);
      if (!item) {
        rows.gap({
          system: "notion-task",
          root,
          id: row.id,
          reason: "unsupported_task_attachment",
        });
        continue;
      }
      const candidate = blank(
        {
          system: "notion-task",
          root,
          block: row.id,
          object: item.object,
          revision: row.last_edited_time,
        },
        "agreements",
      );
      candidate.flags.push("unclassified_attachment");
      rows.candidates.push(candidate);
    }
  }
  await addStemFacts(reader, config.stems, rows);
}

async function resolve(
  reader: Reader,
  config: Config["notion"],
  source: Exclude<Pointer, { system: "drive" }>,
) {
  if (source.system === "notion-task") {
    requireArchive(config.taskPages.includes(source.root), "Task outside the selected pages");
    const row = block.parse(await reader.json("notion", `blocks/${source.block}`));
    requireArchive(
      row.id === source.block &&
        row.parent.page_id === source.root &&
        !row.in_trash &&
        (row.type === "pdf" || row.type === "file") &&
        row.last_edited_time === source.revision,
      "Task attachment changed",
    );
    return attachment(row[row.type]);
  }
  requireArchive(
    source.root === (source.slot === "Invoice file" ? config.invoices : config.offers),
    "Unexpected Notion source",
  );
  const row = page.parse(
    await reader.json("notion", `pages/${source.page}?${properties([source.slot])}`),
  );
  requireArchive(
    row.id === source.page &&
      row.parent.data_source_id === source.root &&
      !row.in_trash &&
      row.last_edited_time === source.revision,
    "Notion page changed",
  );
  return attachment(row.properties[source.slot]?.files?.[source.index]);
}

export async function readNotion(
  reader: Reader,
  config: Config["notion"],
  source: Exclude<Pointer, { system: "drive" }>,
) {
  const before = await resolve(reader, config, source);
  requireArchive(before?.object === source.object, "Notion attachment changed");
  const bytes = await reader.notionPdf(before.url);
  const after = await resolve(reader, config, source);
  requireArchive(after?.object === before.object, "Notion attachment changed during download");
  return bytes;
}
