import { createHash, randomBytes } from "node:crypto";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  newId,
  StatusError,
  trimEdges,
} from "@dembrane/core";
import { schema } from "@dembrane/db";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { inRoom } from "./access";
import type { Conn } from "./deps";
import {
  type GitHistoryEntry,
  type MirrorResult,
  mirrorPublicResourceToGit,
  siteTypeOf,
} from "./resources-git-mirror";
import { ROOM_ACTIVITY_MONTHS, roomActivityCutoff } from "./room-activity";
import { languageOf, taskTitle } from "./task-text";

/**
 * The resources single source of truth (legal texts, assessments, checklists, security
 * notes, templates, commercial guides) and the sales data room built on it. Published
 * versions are immutable (a trigger refuses UPDATE and DELETE on resource_version); the
 * active pointer says which version a locale shows. Who sees what is decided here, in SQL:
 * the public queries and the organisation queries each carry their visibility predicate,
 * so a staff_only row or another organisation's org_specific row is never selected.
 */

export const RESOURCE_TYPES = [
  "legal",
  "assessment",
  "checklist",
  "security",
  "commercial",
  "template",
] as const;
export const RESOURCE_VISIBILITIES = [
  "public",
  "room_member",
  "org_specific",
  "staff_only",
] as const;
export const RESOURCE_LOCALES = ["en", "nl", "de", "fr"] as const;
export const PUBLIC_SECTIONS = ["legal", "assessments", "security", "templates"] as const;
export const ROOM_LABELS = [
  "go_ahead",
  "rollout",
  "it_security",
  "privacy_ai",
  "contract_purchasing",
  "staff_stakeholders",
] as const;
export type ResourceType = (typeof RESOURCE_TYPES)[number];
export type ResourceVisibility = (typeof RESOURCE_VISIBILITIES)[number];
export type ResourceLocale = (typeof RESOURCE_LOCALES)[number];
export type PublicSection = (typeof PUBLIC_SECTIONS)[number];

const ri = schema.resource_item;
const rd = schema.resource_draft;
const rv = schema.resource_version;
const rp = schema.resource_active_pointer;
const ov = schema.account_room_resource_override;
const sl = schema.account_resource_share_link;
const ro = schema.account_resource_open;
const rc = schema.account_room_config;
const person = schema.account_room_person;

const iso = (d: Date | string | null | undefined): string | null =>
  d == null ? null : typeof d === "string" ? new Date(d).toISOString() : d.toISOString();
const isoReq = (d: Date | string): string => iso(d) as string;
const isLocale = (v: string): v is ResourceLocale =>
  (RESOURCE_LOCALES as readonly string[]).includes(v);

// ── Markdown, hashing and diff ───────────────────────────────────────

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Only http(s) and mailto links survive; anything else renders as its text. */
export function safeLinkUrl(raw: string): string | null {
  const url = raw.trim();
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null;
}

/** Emphasis on already-escaped text: the only tags added are our own. */
function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*\s][^*]*)\*/g, "<em>$1</em>")
    .replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, "$1<em>$2</em>");
}

function inline(raw: string): string {
  // Read an escape before trying markup. Bounded labels and destinations keep
  // a line of unmatched brackets from rescanning the entire line per opener.
  const re = /\\([\\|<>[\]`*~_&])|`([^`]+)`|\[([^\]]{1,500})\]\(([^)\s]{1,2048})\)/g;
  let out = "";
  let text = "";
  let last = 0;
  for (const m of raw.matchAll(re)) {
    text += escapeHtml(raw.slice(last, m.index));
    const [match, literal, code, words, destination] = m;
    last = (m.index ?? 0) + match.length;
    if (literal !== undefined) {
      // Keep escaped emphasis marks out of the formatting pass.
      text += literal === "*" ? "&#42;" : literal === "_" ? "&#95;" : escapeHtml(literal);
      continue;
    }
    out += emphasis(text);
    text = "";
    if (code !== undefined) out += `<code>${escapeHtml(code)}</code>`;
    else {
      const label = emphasis(escapeHtml(words ?? ""));
      const url = safeLinkUrl(destination ?? "");
      out += url
        ? `<a href="${escapeHtml(url)}" rel="noopener noreferrer" target="_blank">${label}</a>`
        : label;
    }
  }
  return out + emphasis(text + escapeHtml(raw.slice(last)));
}

/** Preserve escape pairs for inline processing and only split on unescaped pipes. */
function cells(line: string): string[] {
  const s = line.trim();
  const values: string[] = [];
  let value = "";
  for (let i = s.startsWith("|") ? 1 : 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && (s[i + 1] === "\\" || s[i + 1] === "|")) {
      value += s.slice(i, i + 2);
      i++;
    } else if (ch === "|") {
      values.push(value.trim());
      value = "";
    } else value += ch;
  }
  if (value || !s.endsWith("|")) values.push(value.trim());
  return values;
}

function isTableRule(line: string): boolean {
  const parts = cells(line);
  return parts.length > 0 && parts.every((part) => /^:?-{2,}:?$/.test(part));
}

/** How deep a quote may sit inside a quote; below that its text is one paragraph. */
const MAX_QUOTE_DEPTH = 8;

/**
 * Markdown to HTML with no raw HTML passing through: every text run is escaped before any
 * tag is added. Headings, bold, italic, inline code, links (http, https, mailto), lists,
 * blockquotes, tables, horizontal rules and paragraphs. `depth` counts the quotes this text
 * sits in: a line of thousands of ">" would otherwise recurse once for each.
 */
export function renderMarkdown(md: string, depth = 0): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = line.match(/^(#{1,6})\s+/);
    if (h) {
      flush();
      const level = (h[1] ?? "#").length;
      out.push(
        `<h${level}>${inline(trimEdges(line.slice(h[0].length).trimEnd(), "#", "end").trimEnd())}</h${level}>`,
      );
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push("<hr />");
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i] ?? "")) {
        quoted.push((lines[i] ?? "").replace(/^\s*>\s?/, ""));
        i++;
      }
      i--;
      out.push(
        depth + 1 >= MAX_QUOTE_DEPTH
          ? `<blockquote><p>${inline(quoted.join(" "))}</p></blockquote>`
          : `<blockquote>${renderMarkdown(quoted.join("\n"), depth + 1)}</blockquote>`,
      );
      continue;
    }
    const list = line.match(/^\s*([-*+]|\d+[.)])\s+/);
    if (list) {
      flush();
      const ordered = /\d/.test(list[1] ?? "");
      const itemRe = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*+]\s+/;
      const items: string[] = [];
      while (i < lines.length) {
        const m = (lines[i] ?? "").match(itemRe);
        if (m) items.push((lines[i] ?? "").slice(m[0].length));
        else if (/^\s{2,}\S/.test(lines[i] ?? "") && items.length)
          items[items.length - 1] += ` ${(lines[i] ?? "").trim()}`;
        else break;
        i++;
      }
      i--;
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (line.includes("|") && isTableRule(lines[i + 1] ?? "")) {
      flush();
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").includes("|") && (lines[i] ?? "").trim()) {
        rows.push(cells(lines[i] ?? ""));
        i++;
      }
      i--;
      const th = head.map((x) => `<th>${inline(x)}</th>`).join("");
      const tb = rows
        .map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? "")}</td>`).join("")}</tr>`)
        .join("");
      out.push(`<table><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table>`);
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join("\n");
}

const normalise = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

/** SHA-256 hex of the body with line endings and trailing whitespace normalised. */
export function computeResourceSha256(text: string): string {
  return createHash("sha256").update(normalise(text), "utf8").digest("hex");
}

export const sha256Hex = (s: string): string =>
  createHash("sha256").update(s, "utf8").digest("hex");

export interface DiffLine {
  readonly type: "context" | "add" | "remove";
  readonly text: string;
  readonly old_line: number | null;
  readonly new_line: number | null;
}

/** The most cells the comparison table may hold: 8 MB of counters, whatever is compared. */
export const DIFF_MAX_CELLS = 2_000_000;
/** The most lines a diff answers with; the counts still cover every line. */
export const DIFF_MAX_LINES = 5_000;

/**
 * Line diff by longest common subsequence, over what the two texts do not share at their
 * start and end. The table is `changed old lines` by `changed new lines`, so its size is
 * capped: two 40 KB texts of short lines would otherwise ask for 1.6 GB in one request.
 * Past the cap the changed part is answered as removed and then added, line for line, and
 * `truncated` says the diff is not the smallest one. `truncated` is also set when the diff
 * has more lines than are sent; its last line then says how many were left out.
 * ponytail: O(n*m) inside the cap; Myers if documents of that size need a minimal diff.
 */
export function computeLineDiff(
  fromText: string,
  toText: string,
): { added_lines: number; removed_lines: number; lines: DiffLine[]; truncated: boolean } {
  const a = fromText ? normalise(fromText).split("\n") : [];
  const b = toText ? normalise(toText).split("\n") : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const n = a.length - head - tail;
  const m = b.length - head - tail;

  const lines: DiffLine[] = [];
  let left = 0;
  const push = (line: DiffLine) => {
    if (lines.length < DIFF_MAX_LINES) lines.push(line);
    else left++;
  };
  const context = (i: number, j: number) =>
    push({ type: "context", text: a[i] as string, old_line: i + 1, new_line: j + 1 });
  const remove = (i: number) =>
    push({ type: "remove", text: a[i] as string, old_line: i + 1, new_line: null });
  const add = (j: number) =>
    push({ type: "add", text: b[j] as string, old_line: null, new_line: j + 1 });

  for (let k = 0; k < head; k++) context(k, k);
  let added = m;
  let removed = n;
  const compared = (n + 1) * (m + 1) <= DIFF_MAX_CELLS;
  if (compared) {
    // lcs[i * width + j]: the longest common subsequence of a[head + i..] and b[head + j..].
    const width = m + 1;
    const lcs = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        lcs[i * width + j] =
          a[head + i] === b[head + j]
            ? (lcs[(i + 1) * width + j + 1] as number) + 1
            : Math.max(lcs[(i + 1) * width + j] as number, lcs[i * width + j + 1] as number);
    added = 0;
    removed = 0;
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[head + i] === b[head + j]) {
        context(head + i, head + j);
        i++;
        j++;
      } else if (
        i < n &&
        (j >= m || (lcs[(i + 1) * width + j] as number) >= (lcs[i * width + j + 1] as number))
      ) {
        // Removals before additions, as unified diffs show them.
        remove(head + i);
        removed++;
        i++;
      } else {
        add(head + j);
        added++;
        j++;
      }
    }
  } else {
    for (let i = 0; i < n; i++) remove(head + i);
    for (let j = 0; j < m; j++) add(head + j);
  }
  for (let k = 0; k < tail; k++) context(a.length - tail + k, b.length - tail + k);
  // Said in the diff itself, so a reader never takes a cut-off diff for the whole of it.
  if (left > 0)
    lines.push({
      type: "context",
      text: `[${left} more lines are not shown: this diff is too long to show in full]`,
      old_line: null,
      new_line: null,
    });
  return {
    added_lines: added,
    removed_lines: removed,
    lines,
    truncated: !compared || left > 0,
  };
}

// ── Visibility predicates (the only way rows leave this module) ──────

/** Public site and manifest: public and not archived, nothing else. */
export const publicVisible = (): SQL =>
  and(eq(ri.visibility, "public"), eq(ri.archived, false)) as SQL;

/** An organisation's data room: shared resources plus its own org_specific ones. */
export const orgVisible = (orgId: string): SQL =>
  and(
    eq(ri.archived, false),
    or(
      inArray(ri.visibility, ["public", "room_member"]),
      and(eq(ri.visibility, "org_specific"), eq(ri.orgId, orgId)),
    ),
  ) as SQL;

// ── Shapes ───────────────────────────────────────────────────────────

type ItemRow = typeof ri.$inferSelect;
type VersionRow = typeof rv.$inferSelect;
type DraftRow = typeof rd.$inferSelect;

export interface VersionMeta {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly summary: string;
  readonly effective_date: string | null;
  readonly sha256: string;
  readonly published_at: string;
  readonly published_by_email: string | null;
  readonly release_notes: string;
  readonly git_commit_sha: string | null;
  readonly git_mirror_path: string | null;
}

const versionMeta = (v: VersionRow): VersionMeta => ({
  id: v.id,
  version: v.version,
  title: v.title,
  summary: v.summary,
  effective_date: v.effectiveDate,
  sha256: v.sha256,
  published_at: isoReq(v.publishedAt),
  published_by_email: v.publishedByEmail,
  release_notes: v.releaseNotes,
  git_commit_sha: v.gitCommitSha,
  git_mirror_path: v.gitMirrorPath,
});

const versionFull = (v: VersionRow, currentId: string | null) => ({
  ...versionMeta(v),
  locale: v.locale as ResourceLocale,
  body_markdown: v.bodyMarkdown,
  rendered_html: v.renderedHtml,
  git_mirror_repo: v.gitMirrorRepo,
  git_mirror_branch: v.gitMirrorBranch,
  git_commit_message: v.gitCommitMessage,
  is_current: v.id === currentId,
});

/**
 * A version as someone outside dembrane reads it (the public reader, a forwarded link, a
 * data room): the text and what proves it. Who at dembrane published it, and where the
 * mirror keeps it, stay with staff.
 */
const readerVersionMeta = (v: VersionRow) => ({
  id: v.id,
  version: v.version,
  title: v.title,
  summary: v.summary,
  effective_date: v.effectiveDate,
  sha256: v.sha256,
  published_at: isoReq(v.publishedAt),
  release_notes: v.releaseNotes,
  git_commit_sha: v.gitCommitSha,
});

const readerVersionFull = (v: VersionRow, currentId: string | null) => ({
  ...readerVersionMeta(v),
  locale: v.locale as ResourceLocale,
  body_markdown: v.bodyMarkdown,
  rendered_html: v.renderedHtml,
  is_current: v.id === currentId,
});

/** "j***@gemeente.nl": enough for a colleague to recognise, not an address to write to. */
const maskEmail = (email: string | null): string | null => {
  const [local = "", domain = ""] = (email ?? "").split("@");
  return local && domain ? `${local.slice(0, 1)}***@${domain}` : null;
};

const draftView = (d: DraftRow) => ({
  locale: d.locale as ResourceLocale,
  title: d.title,
  summary: d.summary,
  body_markdown: d.bodyMarkdown,
  planned_version: d.plannedVersion,
  planned_effective_date: d.plannedEffectiveDate,
  release_notes: d.releaseNotes,
  updated_at: isoReq(d.updatedAt),
});

/** Every version of the resources (bodies included), their pointers and drafts. */
async function loadContent(c: Conn, ids: readonly string[]) {
  if (ids.length === 0) return { versions: [], pointers: [], drafts: [] };
  const [versions, pointers, drafts] = await Promise.all([
    c
      .select()
      .from(rv)
      .where(inArray(rv.resourceId, [...ids]))
      .orderBy(desc(rv.publishedAt)),
    c
      .select()
      .from(rp)
      .where(inArray(rp.resourceId, [...ids])),
    c
      .select()
      .from(rd)
      .where(inArray(rd.resourceId, [...ids])),
  ]);
  return { versions, pointers, drafts };
}
type Content = Awaited<ReturnType<typeof loadContent>>;

function summaryOf(item: ItemRow, orgName: string | null, content: Content) {
  const versions = content.versions.filter((v) => v.resourceId === item.id);
  const drafts = content.drafts.filter((d) => d.resourceId === item.id);
  const pointers = content.pointers.filter((p) => p.resourceId === item.id);
  const locales = [
    ...new Set([...drafts.map((d) => d.locale), ...versions.map((v) => v.locale)]),
  ].sort(
    (x, y) =>
      RESOURCE_LOCALES.indexOf(x as ResourceLocale) - RESOURCE_LOCALES.indexOf(y as ResourceLocale),
  );
  return {
    id: item.id,
    slug: item.slug,
    resource_type: item.resourceType as ResourceType,
    visibility: item.visibility as ResourceVisibility,
    org_id: item.orgId,
    org_name: orgName,
    audiences: item.audiences,
    compliance_frameworks: item.complianceFrameworks,
    owner_email: item.ownerEmail,
    contract_signable: item.contractSignable,
    default_in_room: item.defaultInRoom,
    publish_to_trust_page: item.publishToTrustPage,
    public_section: item.publicSection as PublicSection,
    sort_order: item.sortOrder,
    archived: item.archived,
    updated_at: isoReq(item.updatedAt),
    locales: locales.map((locale) => {
      const draft = drafts.find((d) => d.locale === locale) ?? null;
      const pointer = pointers.find((p) => p.locale === locale);
      const current = pointer
        ? (versions.find((v) => v.id === pointer.currentVersionId) ?? null)
        : null;
      const changed =
        draft !== null &&
        (current === null ||
          computeResourceSha256(draft.bodyMarkdown) !== current.sha256 ||
          draft.title !== current.title ||
          draft.summary !== current.summary);
      return {
        locale: locale as ResourceLocale,
        has_draft: draft !== null,
        draft_title: draft?.title ?? null,
        draft_planned_version: draft?.plannedVersion ?? null,
        draft_updated_at: iso(draft?.updatedAt),
        current_version: current ? versionMeta(current) : null,
        version_count: versions.filter((v) => v.locale === locale).length,
        has_unpublished_changes: changed,
      };
    }),
  };
}
export type AdminResourceSummary = ReturnType<typeof summaryOf>;

async function orgNames(c: Conn, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const rows = await c
    .select({ id: schema.org.id, name: schema.org.name })
    .from(schema.org)
    .where(inArray(schema.org.id, wanted));
  return new Map(rows.map((r) => [r.id, r.name]));
}

// ── Staff: the resources library ─────────────────────────────────────

export interface AdminListFilters {
  readonly resourceType?: ResourceType | undefined;
  readonly visibility?: ResourceVisibility | undefined;
  readonly audience?: string | undefined;
  readonly orgId?: string | undefined;
  readonly includeArchived?: boolean | undefined;
  readonly q?: string | undefined;
}

export async function listAdminResources(c: Conn, f: AdminListFilters) {
  const where: SQL[] = [];
  if (f.resourceType) where.push(eq(ri.resourceType, f.resourceType));
  if (f.visibility) where.push(eq(ri.visibility, f.visibility));
  if (f.audience) where.push(sql`${f.audience} = any(${ri.audiences})`);
  if (f.orgId) where.push(eq(ri.orgId, f.orgId));
  if (!f.includeArchived) where.push(eq(ri.archived, false));
  if (f.q) {
    const pat = `%${f.q.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
    where.push(
      or(
        sql`${ri.slug} ilike ${pat}`,
        sql`exists (select 1 from resource_draft d where d.resource_id = ${ri.id} and d.title ilike ${pat})`,
        sql`exists (select 1 from resource_version v where v.resource_id = ${ri.id} and v.title ilike ${pat})`,
      ) as SQL,
    );
  }
  const items = await c
    .select()
    .from(ri)
    .where(where.length ? and(...where) : undefined)
    .orderBy(asc(ri.sortOrder), asc(ri.slug));
  const [content, names] = await Promise.all([
    loadContent(
      c,
      items.map((i) => i.id),
    ),
    orgNames(
      c,
      items.map((i) => i.orgId),
    ),
  ]);
  return items.map((i) => summaryOf(i, i.orgId ? (names.get(i.orgId) ?? null) : null, content));
}

async function itemById(c: Conn, id: string): Promise<ItemRow> {
  const [item] = await c.select().from(ri).where(eq(ri.id, id)).limit(1);
  if (!item) throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  return item;
}

export async function getAdminResource(c: Conn, id: string) {
  const item = await itemById(c, id);
  const [content, names] = await Promise.all([loadContent(c, [id]), orgNames(c, [item.orgId])]);
  const summary = summaryOf(item, item.orgId ? (names.get(item.orgId) ?? null) : null, content);
  const currentIds = new Set(content.pointers.map((p) => p.currentVersionId));
  return {
    ...summary,
    drafts: Object.fromEntries(content.drafts.map((d) => [d.locale, draftView(d)])),
    versions: content.versions.map((v) => versionFull(v, currentIds.has(v.id) ? v.id : null)),
  };
}
export type AdminResourceDetail = Awaited<ReturnType<typeof getAdminResource>>;

export interface DraftInput {
  readonly title: string;
  readonly summary?: string | undefined;
  readonly body_markdown: string;
  readonly planned_version?: string | undefined;
  readonly planned_effective_date?: string | null | undefined;
  readonly release_notes?: string | undefined;
}

export interface ResourceMetadata {
  readonly resource_type?: ResourceType | undefined;
  readonly visibility?: ResourceVisibility | undefined;
  readonly org_id?: string | null | undefined;
  readonly audiences?: string[] | undefined;
  readonly compliance_frameworks?: string[] | undefined;
  readonly owner_email?: string | undefined;
  readonly contract_signable?: boolean | undefined;
  readonly default_in_room?: boolean | undefined;
  readonly publish_to_trust_page?: boolean | undefined;
  readonly public_section?: PublicSection | undefined;
  readonly sort_order?: number | undefined;
  readonly archived?: boolean | undefined;
}

const metadataSet = (m: ResourceMetadata) => ({
  ...(m.resource_type !== undefined && { resourceType: m.resource_type }),
  ...(m.visibility !== undefined && { visibility: m.visibility }),
  ...(m.org_id !== undefined && { orgId: m.org_id }),
  ...(m.audiences !== undefined && { audiences: m.audiences }),
  ...(m.compliance_frameworks !== undefined && { complianceFrameworks: m.compliance_frameworks }),
  ...(m.owner_email !== undefined && { ownerEmail: m.owner_email.toLowerCase() }),
  ...(m.contract_signable !== undefined && { contractSignable: m.contract_signable }),
  ...(m.default_in_room !== undefined && { defaultInRoom: m.default_in_room }),
  ...(m.publish_to_trust_page !== undefined && { publishToTrustPage: m.publish_to_trust_page }),
  ...(m.public_section !== undefined && { publicSection: m.public_section }),
  ...(m.sort_order !== undefined && { sortOrder: m.sort_order }),
  ...(m.archived !== undefined && { archived: m.archived }),
});

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
};

export async function createResource(
  c: Conn,
  input: ResourceMetadata & {
    readonly slug: string;
    readonly resource_type: ResourceType;
    readonly visibility: ResourceVisibility;
    readonly audiences: string[];
    readonly owner_email: string;
    readonly initial_draft: DraftInput & { readonly locale: ResourceLocale };
  },
  by: string | null,
  now: Date,
): Promise<AdminResourceDetail> {
  const id = newId();
  try {
    await c.transaction(async (tx) => {
      if (input.org_id) await liveOrg(tx, input.org_id);
      await tx.insert(ri).values({
        id,
        slug: input.slug,
        resourceType: input.resource_type,
        visibility: input.visibility,
        audiences: input.audiences,
        ownerEmail: input.owner_email.toLowerCase(),
        createdBy: by,
        createdAt: now,
        updatedAt: now,
        ...metadataSet(input),
      });
      await upsertDraft(tx, id, input.initial_draft.locale, input.initial_draft, by, now);
    });
  } catch (err) {
    if (isUniqueViolation(err))
      throw new ConflictError("request.invalid", {
        message: `A resource with slug "${input.slug}" exists already`,
      });
    throw err;
  }
  return getAdminResource(c, id);
}

/** One field of a resource that a patch changes, with what it was and what it becomes. */
export interface PublishingChange {
  readonly field: string;
  readonly from: unknown;
  readonly to: unknown;
}

/**
 * What of a patch decides who can read a resource or where it is published. A field sent
 * with the value it has already changes nothing. Visibility, the organisation it belongs
 * to and its place on the public site always count; once a version is published, so do
 * being in every room by default, being signable and being archived.
 */
function publishingChanges(
  item: ItemRow,
  patch: ResourceMetadata,
  published: boolean,
): PublishingChange[] {
  const fields: [string, unknown, unknown, boolean][] = [
    ["visibility", item.visibility, patch.visibility, true],
    ["org_id", item.orgId, patch.org_id, true],
    ["publish_to_trust_page", item.publishToTrustPage, patch.publish_to_trust_page, true],
    ["public_section", item.publicSection, patch.public_section, true],
    ["default_in_room", item.defaultInRoom, patch.default_in_room, published],
    ["contract_signable", item.contractSignable, patch.contract_signable, published],
    ["archived", item.archived, patch.archived, published],
  ];
  return fields
    .filter(([, from, to, counts]) => counts && to !== undefined && to !== from)
    .map(([field, from, to]) => ({ field, from, to }));
}

const isPublished = async (c: Conn, id: string): Promise<boolean> =>
  (await c.select({ id: rv.id }).from(rv).where(eq(rv.resourceId, id)).limit(1)).length > 0;

/**
 * The changes in a patch that take the publish permission (staff:resources_publish), read
 * from the resource as it is now. The route asks before it updates, so the refusal and the
 * audit row come before anything is written.
 */
export async function resourcePublishingChanges(
  c: Conn,
  id: string,
  patch: ResourceMetadata,
): Promise<PublishingChange[]> {
  return publishingChanges(await itemById(c, id), patch, await isPublished(c, id));
}

/**
 * Updates a resource's metadata. `cleared` names the publishing fields the caller holds the
 * publish permission for (resourcePublishingChanges). The row is locked and the patch read
 * against it again: when it now changes a publishing field the caller was not cleared for,
 * someone changed the resource in between, and nothing is written (409).
 */
export async function updateResourceMetadata(
  c: Conn,
  id: string,
  patch: ResourceMetadata,
  now: Date,
  cleared: readonly string[],
): Promise<AdminResourceDetail> {
  await c.transaction(async (tx) => {
    const [item] = await tx.select().from(ri).where(eq(ri.id, id)).for("update").limit(1);
    if (!item)
      throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
    const visibility = patch.visibility ?? item.visibility;
    const orgId = patch.org_id !== undefined ? patch.org_id : item.orgId;
    if (visibility === "org_specific" && !orgId)
      throw new ConflictError("request.invalid", {
        message: "An org_specific resource needs org_id",
      });
    const changes = publishingChanges(item, patch, await isPublished(tx, id));
    if (changes.some((change) => !cleared.includes(change.field)))
      throw new ConflictError("request.invalid", {
        message: "This resource changed while you were editing it. Reload it and try again.",
      });
    if (patch.org_id && patch.org_id !== item.orgId) await liveOrg(tx, patch.org_id);
    await tx
      .update(ri)
      .set({ ...metadataSet(patch), updatedAt: now })
      .where(eq(ri.id, id));
  });
  return getAdminResource(c, id);
}

/** The organisation a resource is made for must exist: a 404, not a foreign key's 500. */
async function liveOrg(c: Conn, orgId: string): Promise<void> {
  const [row] = await c
    .select({ deleted: schema.org.deleted_at })
    .from(schema.org)
    .where(eq(schema.org.id, orgId))
    .limit(1);
  if (!row || row.deleted) throw new NotFoundError("organisation.not_found");
}

export async function upsertDraft(
  c: Conn,
  resourceId: string,
  locale: ResourceLocale,
  d: DraftInput,
  by: string | null,
  now: Date,
) {
  const values = {
    title: d.title,
    summary: d.summary ?? "",
    bodyMarkdown: d.body_markdown,
    ...(d.planned_version !== undefined && { plannedVersion: d.planned_version }),
    ...(d.planned_effective_date !== undefined && {
      plannedEffectiveDate: d.planned_effective_date,
    }),
    releaseNotes: d.release_notes ?? "",
    updatedBy: by,
    updatedAt: now,
  };
  const [row] = await c
    .insert(rd)
    .values({ resourceId, locale, ...values })
    .onConflictDoUpdate({ target: [rd.resourceId, rd.locale], set: values })
    .returning();
  return draftView(row as DraftRow);
}

export async function saveDraft(
  c: Conn,
  resourceId: string,
  locale: ResourceLocale,
  d: DraftInput,
  by: string | null,
  now: Date,
) {
  await itemById(c, resourceId);
  const draft = await upsertDraft(c, resourceId, locale, d, by, now);
  await c.update(ri).set({ updatedAt: now }).where(eq(ri.id, resourceId));
  return draft;
}

// ── Public manifest ──────────────────────────────────────────────────

export interface ManifestLocale {
  readonly locale: ResourceLocale;
  readonly version: string;
  readonly version_id: string;
  readonly title: string;
  readonly summary: string;
  readonly effective_date: string | null;
  readonly sha256: string;
  readonly published_at: string;
  readonly git_commit_sha: string | null;
}
export interface ManifestEntry {
  readonly id: string;
  readonly slug: string;
  readonly resource_type: ResourceType;
  readonly site_type: string;
  readonly public_section: PublicSection;
  readonly audiences: string[];
  readonly compliance_frameworks: string[];
  readonly publish_to_trust_page: boolean;
  readonly contract_signable: boolean;
  readonly sort_order: number;
  readonly locales: ManifestLocale[];
}

const manifestLocale = (v: VersionRow): ManifestLocale => ({
  locale: v.locale as ResourceLocale,
  version: v.version,
  version_id: v.id,
  title: v.title,
  summary: v.summary,
  effective_date: v.effectiveDate,
  sha256: v.sha256,
  published_at: isoReq(v.publishedAt),
  git_commit_sha: v.gitCommitSha,
});

const manifestEntry = (item: ItemRow, locales: ManifestLocale[]): ManifestEntry => ({
  id: item.id,
  slug: item.slug,
  resource_type: item.resourceType as ResourceType,
  site_type: siteTypeOf(item.resourceType, item.slug),
  public_section: item.publicSection as PublicSection,
  audiences: item.audiences,
  compliance_frameworks: item.complianceFrameworks,
  publish_to_trust_page: item.publishToTrustPage,
  contract_signable: item.contractSignable,
  sort_order: item.sortOrder,
  locales,
});

/** The public manifest: public, unarchived resources with their current versions. */
export async function publicManifestEntries(c: Conn): Promise<ManifestEntry[]> {
  const rows = await c
    .select({ item: ri, version: rv })
    .from(ri)
    .innerJoin(rp, eq(rp.resourceId, ri.id))
    .innerJoin(rv, eq(rv.id, rp.currentVersionId))
    .where(publicVisible())
    .orderBy(asc(ri.sortOrder), asc(ri.slug), asc(rp.locale));
  const byId = new Map<string, { item: ItemRow; locales: ManifestLocale[] }>();
  for (const r of rows) {
    const e = byId.get(r.item.id) ?? { item: r.item, locales: [] };
    e.locales.push(manifestLocale(r.version));
    byId.set(r.item.id, e);
  }
  return [...byId.values()].map((e) => manifestEntry(e.item, e.locales));
}

export async function publicManifest(c: Conn, now: Date) {
  return {
    generated_at: now.toISOString(),
    source: "echo" as const,
    resources: await publicManifestEntries(c),
  };
}

const resourceHead = (item: ItemRow) => ({
  id: item.id,
  slug: item.slug,
  resource_type: item.resourceType as ResourceType,
  visibility: item.visibility as ResourceVisibility,
  public_section: item.publicSection as PublicSection,
  audiences: item.audiences,
  compliance_frameworks: item.complianceFrameworks,
  contract_signable: item.contractSignable,
});

/** A public resource by slug in a locale (English when the locale has none). */
export async function publicResource(c: Conn, slug: string, locale: ResourceLocale) {
  const [item] = await c
    .select()
    .from(ri)
    .where(and(eq(ri.slug, slug), publicVisible()))
    .limit(1);
  if (!item) throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  const { versions, pointers } = await loadContent(c, [item.id]);
  const loc = pointers.some((p) => p.locale === locale) ? locale : "en";
  const pointer = pointers.find((p) => p.locale === loc);
  const current = pointer ? versions.find((v) => v.id === pointer.currentVersionId) : undefined;
  if (!current)
    throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  return {
    resource: { ...resourceHead(item), available_locales: pointers.map((p) => p.locale) },
    current_version: readerVersionFull(current, current.id),
    versions: versions.filter((v) => v.locale === loc).map(readerVersionMeta),
  };
}

// ── Staff: publishing ────────────────────────────────────────────────

export interface PublishInput {
  readonly locale: ResourceLocale;
  readonly version?: string | undefined;
  readonly effective_date?: string | null | undefined;
  readonly release_notes?: string | undefined;
  readonly mirror_to_git?: boolean | undefined;
}

/**
 * Publishes the draft of one locale as a new immutable version and points the locale at
 * it. A public resource is mirrored to dembrane-site first, because the version row cannot
 * be changed afterwards to record the commit.
 * ponytail: a commit is left behind if the insert then fails; it carries the same content.
 */
export async function publishResource(
  c: Conn,
  id: string,
  input: PublishInput,
  by: { appUserId: string | null; email: string | null },
  now: Date,
  mirror: (
    i: Parameters<typeof mirrorPublicResourceToGit>[0],
  ) => MirrorResult = mirrorPublicResourceToGit,
) {
  const item = await itemById(c, id);
  const [draft] = await c
    .select()
    .from(rd)
    .where(and(eq(rd.resourceId, id), eq(rd.locale, input.locale)))
    .limit(1);
  if (!draft)
    throw new NotFoundError("request.route_not_found", {
      message: `No ${input.locale} draft to publish`,
    });
  const version = input.version ?? draft.plannedVersion;
  const [taken] = await c
    .select({ id: rv.id })
    .from(rv)
    .where(and(eq(rv.resourceId, id), eq(rv.locale, input.locale), eq(rv.version, version)))
    .limit(1);
  if (taken)
    throw new ConflictError("request.invalid", {
      message: `v${version} (${input.locale}) is published already; versions are immutable`,
    });
  const effectiveDate =
    input.effective_date !== undefined ? input.effective_date : draft.plannedEffectiveDate;
  const releaseNotes = input.release_notes ?? draft.releaseNotes;
  const versionId = newId();
  const sha256 = computeResourceSha256(draft.bodyMarkdown);

  let git: MirrorResult | null = null;
  if (item.visibility === "public" && !item.archived && input.mirror_to_git !== false) {
    const entries = await publicManifestEntries(c);
    const fresh: ManifestLocale = {
      locale: input.locale,
      version,
      version_id: versionId,
      title: draft.title,
      summary: draft.summary,
      effective_date: effectiveDate,
      sha256,
      published_at: now.toISOString(),
      git_commit_sha: null,
    };
    const others = entries.filter((e) => e.id !== id);
    const mine = entries.find((e) => e.id === id);
    const locales = [...(mine?.locales.filter((l) => l.locale !== input.locale) ?? []), fresh];
    git = mirror({
      echoResourceId: id,
      slug: item.slug,
      locale: input.locale,
      resourceType: item.resourceType,
      title: draft.title,
      version,
      effectiveDate,
      summary: draft.summary,
      audiences: item.audiences,
      releaseNotes,
      contractSignable: item.contractSignable,
      publishToTrustPage: item.publishToTrustPage,
      bodyMarkdown: draft.bodyMarkdown,
      publishedByEmail: by.email,
      manifest: {
        generated_at: now.toISOString(),
        source: "echo",
        resources: [...others, manifestEntry(item, locales)].sort(
          (x, y) => x.sort_order - y.sort_order || x.slug.localeCompare(y.slug),
        ),
      },
      now,
    });
  }
  const committed = git?.mirrored ? git : null;
  const [row] = await c.transaction(async (tx) => {
    const inserted = await tx
      .insert(rv)
      .values({
        id: versionId,
        resourceId: id,
        locale: input.locale,
        version,
        title: draft.title,
        summary: draft.summary,
        bodyMarkdown: draft.bodyMarkdown,
        renderedHtml: renderMarkdown(draft.bodyMarkdown),
        sha256,
        effectiveDate,
        releaseNotes,
        publishedBy: by.appUserId,
        publishedByEmail: by.email,
        publishedAt: now,
        gitMirrorRepo: committed?.repo ?? null,
        gitMirrorBranch: committed?.branch ?? null,
        gitMirrorPath: committed?.path ?? null,
        gitCommitSha: committed?.commitSha ?? null,
        gitCommitMessage: committed?.commitMessage ?? null,
      })
      .returning();
    await tx
      .insert(rp)
      .values({ resourceId: id, locale: input.locale, currentVersionId: versionId, updatedAt: now })
      .onConflictDoUpdate({
        target: [rp.resourceId, rp.locale],
        set: { currentVersionId: versionId, updatedAt: now },
      });
    await tx.update(ri).set({ updatedAt: now }).where(eq(ri.id, id));
    return inserted;
  });
  return {
    version: versionFull(row as VersionRow, versionId),
    git_mirror_result: {
      mirrored: git?.mirrored ?? false,
      commit_sha: git?.commitSha ?? null,
      path: git?.path ?? null,
      error: git?.error ?? null,
    },
  };
}

export async function diffResource(
  c: Conn,
  id: string,
  locale: ResourceLocale,
  from: string | undefined,
  to: string | undefined,
) {
  await itemById(c, id);
  const { versions, pointers, drafts } = await loadContent(c, [id]);
  const mine = versions.filter((v) => v.locale === locale);
  const draft = drafts.find((d) => d.locale === locale);
  const currentId = pointers.find((p) => p.locale === locale)?.currentVersionId ?? null;
  const pick = (ref: string) => {
    if (ref === "draft") {
      if (!draft) throw new NotFoundError("request.route_not_found", { message: "No draft" });
      return {
        label: `Draft (planned v${draft.plannedVersion})`,
        text: draft.bodyMarkdown,
        at: null,
      };
    }
    const v = mine.find((x) => x.id === ref || x.version === ref);
    if (!v) throw new NotFoundError("request.route_not_found", { message: "Version not found" });
    return { label: `v${v.version}`, text: v.bodyMarkdown, at: v.publishedAt };
  };
  const toRef = to ?? (draft ? "draft" : currentId);
  if (!toRef) throw new NotFoundError("request.route_not_found", { message: "Nothing to compare" });
  const target = pick(toRef);
  let source: { label: string; text: string };
  if (from) source = pick(from);
  else if (toRef === "draft" && currentId) source = pick(currentId);
  else {
    // The version published just before the target (versions are newest first).
    const earlier = mine.filter((v) => target.at && v.publishedAt < target.at);
    const prev = earlier[0];
    source = prev ? pick(prev.id) : { label: "Empty", text: "" };
  }
  return {
    from_label: source.label,
    to_label: target.label,
    ...computeLineDiff(source.text, target.text),
  };
}

// ── Data room ────────────────────────────────────────────────────────

/** `account`: runs the account; `room`: a member brought in; `staff`: dembrane staff. */
export type RoomAccessKind = "account" | "room" | "staff";

export interface RoomViewer {
  readonly orgId: string;
  readonly access: RoomAccessKind;
  readonly appUserId: string | null;
  readonly directusUserId: string;
  readonly email: string;
  readonly name: string;
}

const readMinutes = (md: string): number =>
  Math.max(1, Math.ceil(md.split(/\s+/).filter(Boolean).length / 200));

/** The organisation's labels for a person, by app user or address. */
async function viewerLabels(c: Conn, orgId: string, appUserId: string | null, email: string) {
  const [row] = await c
    .select({ labels: person.labels })
    .from(person)
    .where(
      and(
        eq(person.orgId, orgId),
        or(
          appUserId ? eq(person.appUserId, appUserId) : undefined,
          eq(person.email, email.toLowerCase()),
        ),
      ),
    )
    .limit(1);
  return row?.labels ?? [];
}

export interface SeenBy {
  readonly email: string;
  readonly name: string | null;
  readonly labels: string[];
  readonly last_opened_at: string;
  readonly open_count: number;
  readonly total_duration_seconds: number;
}

async function seenByOf(c: Conn, orgId: string, now: Date): Promise<Map<string, SeenBy[]>> {
  const rows = await c
    .select()
    .from(ro)
    .where(and(eq(ro.orgId, orgId), gt(ro.firstOpenedAt, roomActivityCutoff(now))))
    .orderBy(desc(ro.lastOpenedAt));
  const out = new Map<string, SeenBy[]>();
  for (const r of rows) {
    const key = r.resourceId ?? r.documentId;
    if (!key) continue;
    const list = out.get(key) ?? [];
    const prior = list.find((s) => s.email === r.viewerEmail);
    if (prior) {
      list[list.indexOf(prior)] = {
        ...prior,
        open_count: prior.open_count + r.openCount,
        total_duration_seconds: prior.total_duration_seconds + r.totalDurationSeconds,
      };
    } else
      list.push({
        email: r.viewerEmail,
        name: r.viewerName,
        labels: r.viewerLabels,
        last_opened_at: isoReq(r.lastOpenedAt),
        open_count: r.openCount,
        total_duration_seconds: r.totalDurationSeconds,
      });
    out.set(key, list);
  }
  return out;
}

/**
 * The SSOT resources an organisation's room shows: visible to it in SQL, not hidden by an
 * override, in the room by default or brought in by an override. `includeHidden` is the
 * staff catalog's view of the same eligible set.
 */
async function roomResources(c: Conn, orgId: string, includeHidden = false) {
  const rows = await c
    .select({ item: ri, override: ov })
    .from(ri)
    .leftJoin(ov, and(eq(ov.resourceId, ri.id), eq(ov.orgId, orgId)))
    .where(orgVisible(orgId))
    .orderBy(asc(ri.sortOrder), asc(ri.slug));
  const shown = includeHidden
    ? rows
    : rows.filter((r) => (r.override ? !r.override.hidden : r.item.defaultInRoom));
  const content = await loadContent(
    c,
    shown.map((r) => r.item.id),
  );
  return shown.map((r) => {
    const versions = content.versions.filter((v) => v.resourceId === r.item.id);
    const pointers = content.pointers.filter((p) => p.resourceId === r.item.id);
    return { ...r, versions, pointers };
  });
}
type RoomResource = Awaited<ReturnType<typeof roomResources>>[number];

/** The version a room shows: staff's pinned version, else the locale's current, else English. */
function roomVersion(r: RoomResource, locale: ResourceLocale): VersionRow | null {
  const pinned = r.override?.pinnedVersionId
    ? r.versions.find((v) => v.id === r.override?.pinnedVersionId)
    : undefined;
  if (pinned) return pinned;
  const pointer =
    r.pointers.find((p) => p.locale === locale) ??
    r.pointers.find((p) => p.locale === "en") ??
    r.pointers[0];
  return pointer ? (r.versions.find((v) => v.id === pointer.currentVersionId) ?? null) : null;
}

const DOC_AUDIENCES: Readonly<Record<string, string[]>> = {
  offer: ["go_ahead", "contract_purchasing"],
  dpa: ["privacy_ai", "contract_purchasing", "it_security"],
};

export interface DataRoomEntry {
  readonly entry_kind: "ssot_resource" | "account_document" | "room_item";
  readonly id: string;
  readonly slug: string | null;
  readonly resource_type: ResourceType;
  readonly title: string;
  readonly summary: string;
  readonly visibility: ResourceVisibility;
  readonly audiences: string[];
  readonly pinned: boolean;
  readonly position: number;
  readonly status: string;
  readonly version: string | null;
  readonly version_id: string | null;
  readonly effective_date: string | null;
  readonly sha256: string | null;
  readonly git_commit_sha: string | null;
  readonly available_locales: ResourceLocale[];
  readonly read_minutes: number | null;
  readonly may_download: boolean;
  readonly may_share_link: boolean;
  readonly requires_signature: boolean;
  readonly sign_url: string | null;
  readonly external_url: string | null;
  readonly staff_note: string | null;
  readonly updated_at: string;
  readonly seen_by: SeenBy[];
}

function ssotEntry(r: RoomResource, v: VersionRow, seen: Map<string, SeenBy[]>): DataRoomEntry {
  const t = r.item.resourceType as ResourceType;
  return {
    entry_kind: "ssot_resource",
    id: r.item.id,
    slug: r.item.slug,
    resource_type: t,
    title: v.title,
    summary: v.summary,
    visibility: r.item.visibility as ResourceVisibility,
    audiences: r.override?.audienceOverride ?? r.item.audiences,
    pinned: r.override?.pinned ?? false,
    position: r.override?.position ?? r.item.sortOrder,
    status: ["legal", "security", "assessment"].includes(t) ? "verified" : "reference",
    version: v.version,
    version_id: v.id,
    effective_date: v.effectiveDate,
    sha256: v.sha256,
    git_commit_sha: v.gitCommitSha,
    available_locales: r.pointers.map((p) => p.locale as ResourceLocale),
    read_minutes: readMinutes(v.bodyMarkdown),
    // D2A: standard resources are downloadable and forwardable.
    may_download: true,
    may_share_link: true,
    requires_signature: r.item.contractSignable,
    sign_url: null,
    external_url: null,
    staff_note: r.override?.staffNote ?? null,
    updated_at: isoReq(v.publishedAt),
    seen_by: seen.get(r.item.id) ?? [],
  };
}

/** Validates an https:// URL with a hostname and no control characters, spaces, or angle brackets. */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional rejection of control characters in URLs
  if (/[\u0000-\u001f\u007f\s<>]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return trimmed;
}

interface ResolvedStaffLeadRow {
  readonly id: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly jobTitle: string | null;
  readonly phoneNumber: string | null;
  readonly calBookingUrl: string | null;
  readonly bio: string | null;
}

async function loadStaffLeadByUserId(
  c: Conn,
  appUserId: string,
): Promise<ResolvedStaffLeadRow | null> {
  const [row] = await c
    .select({
      id: schema.app_user.id,
      displayName: schema.app_user.display_name,
      email: schema.app_user.email,
      jobTitle: schema.staff_member_profile.jobTitle,
      phoneNumber: schema.staff_member_profile.phoneNumber,
      calBookingUrl: schema.staff_member_profile.calBookingUrl,
      bio: schema.staff_member_profile.bio,
    })
    .from(schema.app_user)
    .leftJoin(
      schema.staff_member_profile,
      eq(schema.staff_member_profile.appUserId, schema.app_user.id),
    )
    .where(eq(schema.app_user.id, appUserId))
    .limit(1);
  return row ?? null;
}

async function loadStaffLeadByEmail(c: Conn, email: string): Promise<ResolvedStaffLeadRow | null> {
  const lower = email.trim().toLowerCase();
  if (!lower) return null;
  const [row] = await c
    .select({
      id: schema.app_user.id,
      displayName: schema.app_user.display_name,
      email: schema.app_user.email,
      jobTitle: schema.staff_member_profile.jobTitle,
      phoneNumber: schema.staff_member_profile.phoneNumber,
      calBookingUrl: schema.staff_member_profile.calBookingUrl,
      bio: schema.staff_member_profile.bio,
    })
    .from(schema.app_user)
    .leftJoin(
      schema.staff_member_profile,
      eq(schema.staff_member_profile.appUserId, schema.app_user.id),
    )
    .where(sql`lower(${schema.app_user.email}) = ${lower}`)
    .limit(1);
  return row ?? null;
}

async function resolveRoomAccountLead(
  c: Conn,
  orgId: string,
  config: typeof rc.$inferSelect | undefined,
) {
  let resolved: ResolvedStaffLeadRow | null = null;
  if (config?.accountLeadUserId) {
    resolved = await loadStaffLeadByUserId(c, config.accountLeadUserId);
  }
  if (!resolved && config?.accountLeadEmail) {
    resolved = await loadStaffLeadByEmail(c, config.accountLeadEmail);
  }
  if (!resolved) {
    const [ba] = await c
      .select({ accountManagerId: schema.billing_account.account_manager_id })
      .from(schema.billing_account)
      .where(
        and(
          eq(schema.billing_account.org_id, orgId),
          isNull(schema.billing_account.deleted_at),
          isNotNull(schema.billing_account.account_manager_id),
        ),
      )
      .orderBy(desc(schema.billing_account.updated_at), desc(schema.billing_account.created_at))
      .limit(1);
    if (ba?.accountManagerId) {
      resolved = await loadStaffLeadByUserId(c, ba.accountManagerId);
    }
  }

  const explicitName = config?.accountLeadName?.trim() || null;
  const explicitEmail = config?.accountLeadEmail?.trim() || null;

  return {
    account_lead_user_id: resolved?.id ?? null,
    account_lead_name: explicitName || resolved?.displayName?.trim() || "dembrane team",
    account_lead_title: resolved?.jobTitle ?? null,
    account_lead_email: explicitEmail || resolved?.email?.trim() || "sales@dembrane.com",
    account_lead_phone: resolved?.phoneNumber ?? null,
    account_lead_bio: resolved?.bio ?? null,
    booking_url: safeHttpsUrl(config?.bookingUrl) ?? safeHttpsUrl(resolved?.calBookingUrl) ?? null,
  };
}

export async function getOrgDataRoom(
  c: Conn,
  viewer: RoomViewer,
  locale: ResourceLocale,
  opts: { signUrl: (docId: string) => string; now: Date },
) {
  const orgId = viewer.orgId;
  const [orgRow] = await c.select().from(schema.org).where(eq(schema.org.id, orgId)).limit(1);
  if (!orgRow || orgRow.deleted_at) throw new NotFoundError("organisation.not_found");
  const [config] = await c.select().from(rc).where(eq(rc.orgId, orgId)).limit(1);
  const deals = await c
    .select()
    .from(schema.account_deal)
    .where(eq(schema.account_deal.orgId, orgId))
    .orderBy(desc(schema.account_deal.updatedAt));
  const deal = deals.find((d) => d.id === config?.dealId) ?? deals[0] ?? null;

  const seen = await seenByOf(c, orgId, opts.now);
  const resources = await roomResources(c, orgId);
  const entries: DataRoomEntry[] = [];
  for (const r of resources) {
    const v = roomVersion(r, locale);
    if (v) entries.push(ssotEntry(r, v, seen));
  }

  // Bespoke documents: the offer and the DPA, never drafts or withdrawn ones. D2A: an
  // unsigned offer is read in the room only.
  const docs = await c
    .select()
    .from(schema.account_document)
    .where(eq(schema.account_document.orgId, orgId))
    .orderBy(desc(schema.account_document.createdAt));
  let offerValidUntil: string | null = null;
  for (const d of docs) {
    if (!inRoom(d) || d.status === "void") continue;
    if (d.kind === "offer" && !offerValidUntil) offerValidUntil = d.validUntil;
    const signed = d.status === "signed";
    entries.push({
      entry_kind: "account_document",
      id: d.id,
      slug: null,
      resource_type: d.kind === "offer" ? "commercial" : "legal",
      title: d.title,
      summary: d.reference ? `Reference ${d.reference}` : "",
      visibility: "org_specific",
      audiences: DOC_AUDIENCES[d.kind] ?? ["contract_purchasing"],
      pinned: !signed,
      position: 0,
      status: signed ? "signed" : d.requiresSignature ? "ready_to_sign" : "in_review",
      version: String(d.version),
      version_id: null,
      effective_date: d.signedAt ? isoReq(d.signedAt).slice(0, 10) : null,
      sha256: d.sha256,
      git_commit_sha: null,
      available_locales: isLocale(d.language) ? [d.language] : ["en"],
      read_minutes: d.pageCount ? Math.max(1, d.pageCount * 2) : null,
      may_download: signed,
      may_share_link: false,
      requires_signature: d.requiresSignature && !signed,
      sign_url: d.requiresSignature && !signed ? opts.signUrl(d.id) : null,
      external_url: null,
      staff_note: null,
      updated_at: isoReq(d.updatedAt),
      seen_by: seen.get(d.id) ?? [],
    });
  }

  const items = await c
    .select()
    .from(schema.account_room_item)
    .where(
      and(
        eq(schema.account_room_item.orgId, orgId),
        eq(schema.account_room_item.visibleToClient, true),
      ),
    )
    .orderBy(asc(schema.account_room_item.position));
  const viewerEmail = sql<string | null>`lower(${schema.account_room_view_event.viewerEmail})`;
  const itemViews = items.length
    ? await c
        .select({
          itemId: schema.account_room_view_event.roomItemId,
          email: viewerEmail,
          count: sql<number>`count(*)::int`,
          seconds: sql<number>`coalesce(sum(${schema.account_room_view_event.durationSeconds}), 0)::int`,
          last: sql<Date>`max(${schema.account_room_view_event.viewedAt})`,
        })
        .from(schema.account_room_view_event)
        .where(
          and(
            eq(schema.account_room_view_event.orgId, orgId),
            gt(schema.account_room_view_event.viewedAt, roomActivityCutoff(opts.now)),
          ),
        )
        .groupBy(schema.account_room_view_event.roomItemId, viewerEmail)
    : [];
  // A view event keeps only the address: the room's people give it a name and labels, as an
  // open of a resource carries them, and an account's own name stands in for the rest.
  const peopleRows = await c
    .select()
    .from(person)
    .where(eq(person.orgId, orgId))
    .orderBy(asc(person.createdAt));
  const roomPeople = new Map(peopleRows.map((p) => [p.email.toLowerCase(), p]));
  const unnamed = [
    ...new Set(
      itemViews.flatMap((x) => (x.email && !roomPeople.get(x.email)?.name ? [x.email] : [])),
    ),
  ];
  const accountEmail = sql<string>`lower(${schema.app_user.email})`;
  const accountNames = new Map(
    unnamed.length
      ? (
          await c
            .select({ email: accountEmail, name: schema.app_user.display_name })
            .from(schema.app_user)
            .where(inArray(accountEmail, unnamed))
        ).map((u) => [u.email, u.name] as const)
      : [],
  );
  for (const it of items) {
    entries.push({
      entry_kind: "room_item",
      id: it.id,
      slug: null,
      resource_type: it.kind === "checklist" ? "checklist" : "template",
      title: it.title,
      summary: it.description ?? "",
      visibility: "org_specific",
      audiences: ["all"],
      pinned: it.pinned,
      position: it.position,
      status: "reference",
      version: null,
      version_id: null,
      effective_date: null,
      sha256: null,
      git_commit_sha: null,
      available_locales: [],
      read_minutes: null,
      may_download: false,
      may_share_link: false,
      requires_signature: false,
      sign_url: null,
      external_url: it.externalUrl,
      staff_note: null,
      updated_at: isoReq(it.createdAt),
      seen_by: itemViews
        .filter((x) => x.itemId === it.id && x.email)
        .map((x) => ({
          email: x.email as string,
          name:
            roomPeople.get(x.email as string)?.name || accountNames.get(x.email as string) || null,
          labels: roomPeople.get(x.email as string)?.labels ?? [],
          last_opened_at: isoReq(x.last),
          open_count: x.count,
          total_duration_seconds: x.seconds,
        })),
    });
  }
  entries.sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      a.position - b.position ||
      a.title.localeCompare(b.title),
  );

  const openedBy = new Map<string, number>();
  for (const list of seen.values())
    for (const s of list) openedBy.set(s.email, (openedBy.get(s.email) ?? 0) + s.open_count);

  const labels = await viewerLabels(c, orgId, viewer.appUserId, viewer.email);
  const tasks = await c
    .select()
    .from(schema.account_task)
    .where(eq(schema.account_task.orgId, orgId))
    .orderBy(asc(schema.account_task.createdAt));
  const compliance = await c
    .select({ rec: schema.account_compliance_record, slug: ri.slug, version: rv.version })
    .from(schema.account_compliance_record)
    .leftJoin(ri, eq(ri.id, schema.account_compliance_record.resourceId))
    .leftJoin(rv, eq(rv.id, schema.account_compliance_record.pinnedVersionId))
    .where(eq(schema.account_compliance_record.orgId, orgId))
    .orderBy(asc(schema.account_compliance_record.framework));
  const shared = await sharedWorkspaceSummary(c, orgId);
  const language = languageOf(locale);
  const accountLead = await resolveRoomAccountLead(c, orgId, config);

  return {
    org: {
      id: orgRow.id,
      name: orgRow.name,
      stage: orgRow.account_stage,
      deal_name: deal?.name ?? null,
      valid_until: offerValidUntil,
    },
    config: {
      headline: config?.headline ?? null,
      welcome_note: config?.welcomeNote ?? null,
      show_compliance_strip: config?.showComplianceStrip ?? true,
      ...accountLead,
    },
    viewer: {
      user_id: viewer.appUserId ?? viewer.directusUserId,
      email: viewer.email,
      name: viewer.name,
      access: viewer.access,
      labels,
      default_persona: labels[0] ?? "all",
    },
    people: peopleRows.map((p) => ({
      id: p.id,
      name: p.name || null,
      email: p.email,
      labels: p.labels,
      status: (p.accessGrantedAt ? (p.appUserId ? "active" : "invited") : "pending") as
        | "active"
        | "invited"
        | "pending",
      opened_count: openedBy.get(p.email) ?? 0,
    })),
    resources: entries,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: taskTitle(t, language),
      kind: t.kind,
      status: t.status,
      due_at: t.dueOn,
      owner_side: (t.status === "submitted" ? "dembrane" : "client") as "client" | "dembrane",
    })),
    compliance: compliance.map((r) => ({
      framework: r.rec.framework,
      status: r.rec.status,
      resource_slug: r.slug,
      pinned_version: r.version,
      pinned_sha256: r.rec.pinnedSha256,
      pinned_git_commit_sha: r.rec.pinnedGitCommitSha,
      effective_at: iso(r.rec.effectiveAt),
      expires_at: iso(r.rec.expiresAt),
    })),
    shared_workspace: shared,
    retention_notice_months: ROOM_ACTIVITY_MONTHS,
  };
}
export type OrgDataRoom = Awaited<ReturnType<typeof getOrgDataRoom>>;

async function sharedWorkspaceSummary(c: Conn, orgId: string) {
  const [row] = await c
    .select({
      workspaceId: schema.account_shared_workspace.workspaceId,
      name: schema.workspace.name,
    })
    .from(schema.account_shared_workspace)
    .leftJoin(
      schema.workspace,
      eq(schema.workspace.id, schema.account_shared_workspace.workspaceId),
    )
    .where(eq(schema.account_shared_workspace.orgId, orgId))
    .limit(1);
  if (!row)
    return {
      provisioned: false,
      workspace_id: null,
      workspace_name: null,
      project_count: 0,
      conversation_count: 0,
    };
  const counts = await c.execute<{ projects: number; conversations: number }>(sql`
    select
      (select count(*)::int from project p where p.workspace_id = ${row.workspaceId} and p.deleted_at is null) as projects,
      (select count(*)::int from conversation cv join project p on p.id = cv.project_id
        where p.workspace_id = ${row.workspaceId} and p.deleted_at is null and cv.deleted_at is null) as conversations`);
  const n = [...counts][0];
  return {
    provisioned: true,
    workspace_id: row.workspaceId,
    workspace_name: row.name ?? null,
    project_count: n?.projects ?? 0,
    conversation_count: n?.conversations ?? 0,
  };
}

/** One resource as the room shows it, by slug; hidden, archived or foreign ones are 404. */
async function roomResourceBySlug(c: Conn, orgId: string, slug: string): Promise<RoomResource> {
  const r = (await roomResources(c, orgId)).find((x) => x.item.slug === slug);
  if (!r) throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  return r;
}

async function roomResourceById(c: Conn, orgId: string, id: string): Promise<RoomResource> {
  const r = (await roomResources(c, orgId)).find((x) => x.item.id === id);
  if (!r) throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  return r;
}

function chooseVersion(
  r: RoomResource,
  locale: ResourceLocale,
  want: string | undefined,
): VersionRow {
  const v = want
    ? (r.versions.find((x) => x.id === want || (x.version === want && x.locale === locale)) ??
      r.versions.find((x) => x.version === want))
    : roomVersion(r, locale);
  if (!v) throw new NotFoundError("request.route_not_found", { message: "Version not found" });
  return v;
}

export async function getOrgDataRoomResource(
  c: Conn,
  viewer: RoomViewer,
  slug: string,
  locale: ResourceLocale,
  want: string | undefined,
  now: Date,
) {
  const r = await roomResourceBySlug(c, viewer.orgId, slug);
  const v = chooseVersion(r, locale, want);
  await recordOpen(c, viewer, { resourceId: r.item.id, versionId: v.id, durationSeconds: 0 }, now);
  const seen = await seenByOf(c, viewer.orgId, now);
  return {
    resource: {
      ...resourceHead(r.item),
      available_locales: r.pointers.map((p) => p.locale),
      staff_note: r.override?.staffNote ?? null,
    },
    version: readerVersionFull(
      v,
      r.pointers.some((p) => p.currentVersionId === v.id) ? v.id : null,
    ),
    versions: r.versions.filter((x) => x.locale === v.locale).map(readerVersionMeta),
    seen_by: seen.get(r.item.id) ?? [],
    may_download: true,
    may_share_link: true,
  };
}

/** The resource and version for a printable page, with the same visibility as the room. */
export async function getPrintableRoomResource(
  c: Conn,
  orgId: string,
  slug: string,
  locale: ResourceLocale,
  want: string | undefined,
) {
  const r = await roomResourceBySlug(c, orgId, slug);
  return { item: r.item, version: chooseVersion(r, locale, want) };
}

/** How long after an open its reading time may still arrive and count as that open. */
const DWELL_WINDOW_MS = 30 * 60_000;

/**
 * Counts an open of a resource or a document for the viewer: one row per viewer and
 * item per UTC day. Reading time reported within half an
 * hour of the open it belongs to adds to that open. Staff opens are not counted.
 * ponytail: select-then-write, so two simultaneous first opens can make two rows; the
 * seen-by list sums them. A unique index makes it an upsert if that ever matters.
 */
export async function recordOpen(
  c: Conn,
  viewer: RoomViewer,
  what: {
    resourceId?: string | null;
    documentId?: string | null;
    versionId?: string | null;
    durationSeconds?: number | null;
    shareLinkId?: string | null;
  },
  now: Date,
): Promise<void> {
  if (viewer.access === "staff") return;
  const resourceId = what.resourceId ?? null;
  const documentId = what.documentId ?? null;
  if (!resourceId && !documentId) return;
  if (resourceId) await roomResourceById(c, viewer.orgId, resourceId);
  if (documentId) {
    const [d] = await c
      .select()
      .from(schema.account_document)
      .where(
        and(
          eq(schema.account_document.id, documentId),
          eq(schema.account_document.orgId, viewer.orgId),
        ),
      )
      .limit(1);
    if (!d || !inRoom(d)) throw new NotFoundError("document.not_found");
  }
  const labels = await viewerLabels(c, viewer.orgId, viewer.appUserId, viewer.email);
  const email = viewer.email.toLowerCase();
  const seconds = Math.max(0, Math.min(86_400, Math.round(what.durationSeconds ?? 0)));
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  // Reading time can arrive after midnight. Attach it to the most recent
  // matching open, but start a new daily row for every later visit.
  const readingSince = new Date(now.getTime() - DWELL_WINDOW_MS - seconds * 1000);
  const [existing] = await c
    .select({ id: ro.id, lastOpenedAt: ro.lastOpenedAt })
    .from(ro)
    .where(
      and(
        eq(ro.orgId, viewer.orgId),
        resourceId ? eq(ro.resourceId, resourceId) : isNull(ro.resourceId),
        documentId ? eq(ro.documentId, documentId) : isNull(ro.documentId),
        eq(ro.viewerEmail, email),
        gt(ro.firstOpenedAt, roomActivityCutoff(now)),
        or(
          gte(ro.firstOpenedAt, today),
          seconds > 0 ? gte(ro.lastOpenedAt, readingSince) : undefined,
        ),
      ),
    )
    .orderBy(desc(ro.lastOpenedAt))
    .limit(1);
  if (existing) {
    // Closing the reader reports how long it was open: time on the open already counted,
    // not another open. That open began `seconds` ago, so the window starts there.
    const sinceOpened = now.getTime() - existing.lastOpenedAt.getTime();
    const sameOpen = seconds > 0 && sinceOpened <= DWELL_WINDOW_MS + seconds * 1000;
    await c
      .update(ro)
      .set({
        ...(!sameOpen && { openCount: sql`${ro.openCount} + 1`, lastOpenedAt: now }),
        totalDurationSeconds: sql`${ro.totalDurationSeconds} + ${seconds}`,
        viewerLabels: labels,
        viewerName: viewer.name,
        ...(what.versionId && { versionId: what.versionId }),
      })
      .where(eq(ro.id, existing.id));
    return;
  }
  await c.insert(ro).values({
    id: newId(),
    orgId: viewer.orgId,
    resourceId,
    documentId,
    versionId: what.versionId ?? null,
    viewerUserId: viewer.appUserId,
    viewerEmail: email,
    viewerName: viewer.name,
    viewerLabels: labels,
    shareLinkId: what.shareLinkId ?? null,
    openCount: 1,
    totalDurationSeconds: seconds,
    firstOpenedAt: now,
    lastOpenedAt: now,
  });
}

// ── Printable pages ──────────────────────────────────────────────────

const PRINT_CSS = `
body{font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d1d1b;max-width:780px;margin:40px auto;padding:0 24px}
h1{font-size:28px;line-height:1.2;margin:0 0 8px}h2{font-size:20px;margin-top:32px}h3{font-size:17px}
.meta{border:1px solid #d9d6cf;border-radius:8px;padding:12px 16px;margin:16px 0 32px;font-size:13px}
.meta dt{font-weight:600;float:left;clear:left;width:150px}.meta dd{margin:0 0 4px 160px;word-break:break-all}
table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border:1px solid #d9d6cf;padding:6px 8px;text-align:left;vertical-align:top}
blockquote{border-left:3px solid #d9d6cf;margin:16px 0;padding:0 16px;color:#555}
code{background:#f3f1ec;padding:1px 4px;border-radius:4px}
.sign{margin-top:48px;page-break-inside:avoid}.sign div{display:inline-block;width:45%;margin-right:4%;vertical-align:top}
.line{border-bottom:1px solid #1d1d1b;height:40px;margin-bottom:4px}
.toc li{margin:4px 0}section.doc{page-break-before:always}
footer{margin-top:48px;font-size:12px;color:#777}
@media print{body{margin:0}a{color:inherit}}`;

function provenance(item: ItemRow, v: VersionRow): string {
  const rows: [string, string][] = [
    ["Version", v.version],
    ["Effective date", v.effectiveDate ?? "On publication"],
    ["Published", isoReq(v.publishedAt).slice(0, 10)],
    ["Language", v.locale],
    ["SHA-256", v.sha256],
    ["Git commit", v.gitCommitSha ?? "Not mirrored"],
    ["Identifier", item.slug],
  ];
  return `<dl class="meta">${rows.map(([k, x]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(x)}</dd>`).join("")}</dl>`;
}

const SIGNATURE_BLOCK = `<div class="sign"><h2>Signatures</h2>
<div><p><strong>For the organisation</strong></p><div class="line"></div><p>Name, role and date</p></div>
<div><p><strong>For dembrane B.V.</strong></p><div class="line"></div><p>Name, role and date</p></div></div>`;

const page = (title: string, body: string, lang: string) =>
  `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${PRINT_CSS}</style></head><body>${body}</body></html>`;

/** A standalone printable page: provenance block, the text, a signature block when signable. */
export function renderPrintableResourceHtml(
  item: ItemRow,
  v: VersionRow,
  opts: { orgName?: string | null; sharedBy?: string | null } = {},
): string {
  const header = opts.orgName ? `<p>Prepared for ${escapeHtml(opts.orgName)}</p>` : "";
  const shared = opts.sharedBy ? `<p>Shared by ${escapeHtml(opts.sharedBy)}</p>` : "";
  const body = `<h1>${escapeHtml(v.title)}</h1>${header}${shared}${provenance(item, v)}${v.renderedHtml}${
    item.contractSignable ? SIGNATURE_BLOCK : ""
  }<footer>dembrane B.V. · ${escapeHtml(item.slug)} v${escapeHtml(v.version)} · SHA-256 ${escapeHtml(v.sha256)}</footer>`;
  return page(`${v.title} v${v.version}`, body, v.locale);
}

const matchesPersona = (audiences: readonly string[], persona: string) =>
  persona === "all" || audiences.includes("all") || audiences.includes(persona);

/**
 * The buyer pack: every downloadable standard resource for a persona, with a table of
 * contents and a manifest. D2A: only SSOT resources go in; bespoke documents (an unsigned
 * offer above all) never do.
 */
export async function renderBuyerPackHtml(
  c: Conn,
  viewer: RoomViewer,
  persona: string,
  locale: ResourceLocale,
  now: Date,
): Promise<{ html: string; included: string[] }> {
  const [orgRow] = await c
    .select()
    .from(schema.org)
    .where(eq(schema.org.id, viewer.orgId))
    .limit(1);
  if (!orgRow || orgRow.deleted_at) throw new NotFoundError("organisation.not_found");
  const picked: { item: ItemRow; v: VersionRow }[] = [];
  for (const r of await roomResources(c, viewer.orgId)) {
    const audiences = r.override?.audienceOverride ?? r.item.audiences;
    const v = roomVersion(r, locale);
    if (v && matchesPersona(audiences, persona)) picked.push({ item: r.item, v });
  }
  const toc = picked
    .map(
      ({ item, v }) =>
        `<li><a href="#${escapeHtml(item.slug)}">${escapeHtml(v.title)}</a> (v${escapeHtml(v.version)})</li>`,
    )
    .join("");
  const manifest = picked
    .map(
      ({ item, v }) =>
        `<tr><td>${escapeHtml(v.title)}</td><td>${escapeHtml(v.version)}</td><td>${escapeHtml(v.effectiveDate ?? "")}</td><td><code>${escapeHtml(v.sha256.slice(0, 16))}</code></td><td>${escapeHtml(v.gitCommitSha?.slice(0, 10) ?? "")}</td><td>${escapeHtml(item.slug)}</td></tr>`,
    )
    .join("");
  const sections = picked
    .map(
      ({ item, v }) =>
        `<section class="doc" id="${escapeHtml(item.slug)}"><h1>${escapeHtml(v.title)}</h1>${provenance(item, v)}${v.renderedHtml}${
          item.contractSignable ? SIGNATURE_BLOCK : ""
        }</section>`,
    )
    .join("");
  const label = persona === "all" ? "everyone" : persona.replace(/_/g, " ");
  const body = `<h1>dembrane buyer pack</h1><p>Prepared for ${escapeHtml(orgRow.name)}, for ${escapeHtml(label)}, on ${now.toISOString().slice(0, 10)}.</p>
<h2>Contents</h2><ol class="toc">${toc}</ol>
<h2>Manifest</h2><table><thead><tr><th>Document</th><th>Version</th><th>Effective</th><th>SHA-256</th><th>Git</th><th>Identifier</th></tr></thead><tbody>${manifest}</tbody></table>${sections}`;
  return {
    html: page(`dembrane buyer pack, ${orgRow.name}`, body, locale),
    included: picked.map((p) => p.item.slug),
  };
}

// ── Share links ──────────────────────────────────────────────────────

export const MAX_SHARE_LINK_DAYS = 90;
const DAY_MS = 86_400_000;

/** Older links had an optional expiry. Cap these at the same age on every read. */
function shareExpiry(link: { createdAt: Date; expiresAt: Date | null }) {
  const limit = new Date(link.createdAt.getTime() + MAX_SHARE_LINK_DAYS * DAY_MS);
  return link.expiresAt && link.expiresAt < limit ? link.expiresAt : limit;
}

export async function createShareLink(
  c: Conn,
  viewer: RoomViewer,
  input: {
    resource_id: string;
    locale?: ResourceLocale | undefined;
    recipient_hint_email?: string | undefined;
    expires_in_days?: number | undefined;
    pin_current_version?: boolean | undefined;
  },
  opts: { baseUrl: string; now: Date },
) {
  // Visible to the organisation and shown in its room; staff_only never passes orgVisible.
  const r = await roomResourceById(c, viewer.orgId, input.resource_id);
  const locale = input.locale ?? "en";
  const pinned = input.pin_current_version ? roomVersion(r, locale) : null;
  const token = randomBytes(32).toString("base64url");
  const id = newId();
  const expiresAt = new Date(
    opts.now.getTime() + Math.min(input.expires_in_days ?? 30, MAX_SHARE_LINK_DAYS) * DAY_MS,
  );
  await c.insert(sl).values({
    id,
    orgId: viewer.orgId,
    resourceId: r.item.id,
    pinnedVersionId: pinned?.id ?? null,
    locale,
    tokenHash: sha256Hex(token),
    recipientHintEmail: input.recipient_hint_email?.toLowerCase() ?? null,
    createdBy: viewer.appUserId,
    createdByEmail: viewer.email,
    allowDownload: true,
    expiresAt,
    createdAt: opts.now,
  });
  return {
    id,
    token,
    url: `${opts.baseUrl.replace(/\/$/, "")}/r/${token}`,
    expires_at: iso(expiresAt),
    pinned_version_id: pinned?.id ?? null,
  };
}

export async function listShareLinks(c: Conn, orgId: string, now: Date) {
  const rows = await c
    .select({ link: sl, slug: ri.slug })
    .from(sl)
    .innerJoin(ri, eq(ri.id, sl.resourceId))
    .where(eq(sl.orgId, orgId))
    .orderBy(desc(sl.createdAt));
  return rows.map(({ link, slug }) => {
    const expiresAt = shareExpiry(link);
    const retainViews = link.createdAt > roomActivityCutoff(now);
    return {
      id: link.id,
      resource_id: link.resourceId,
      resource_slug: slug,
      locale: link.locale,
      pinned_version_id: link.pinnedVersionId,
      recipient_hint_email: link.recipientHintEmail,
      created_by_email: link.createdByEmail,
      expires_at: isoReq(expiresAt),
      revoked_at: iso(link.revokedAt),
      view_count: retainViews ? link.viewCount : 0,
      last_viewed_at: retainViews ? iso(link.lastViewedAt) : null,
      created_at: isoReq(link.createdAt),
      status: link.revokedAt ? "revoked" : expiresAt <= now ? "expired" : "active",
    };
  });
}

/**
 * Ends a forwarded link. Staff and whoever runs the account end any of the organisation's
 * links; a member brought into the room ends only the ones they made (403 otherwise).
 */
export async function revokeShareLink(c: Conn, viewer: RoomViewer, id: string, now: Date) {
  const [link] = await c
    .select({ createdBy: sl.createdBy })
    .from(sl)
    .where(and(eq(sl.id, id), eq(sl.orgId, viewer.orgId)))
    .limit(1);
  if (!link)
    throw new NotFoundError("request.route_not_found", { message: "Share link not found" });
  const own = viewer.appUserId !== null && link.createdBy === viewer.appUserId;
  if (viewer.access === "room" && !own)
    throw new ForbiddenError("access.forbidden", {
      message: "Only the person who made this link, an admin or Billing can end it",
    });
  await c
    .update(sl)
    .set({ revokedAt: now })
    .where(and(eq(sl.id, id), eq(sl.orgId, viewer.orgId), isNull(sl.revokedAt)));
}

/**
 * A forwarded link, unauthenticated: 404 for an unknown token or a resource the room no
 * longer shows, 410 once revoked or expired. Each read counts a view.
 *
 * The link follows the room it was made in. A resource staff have since hidden from the
 * room, or that is not in it by default, is gone for the link too. The version is the one
 * the link was pinned to when it was made; a link that was not pinned shows what the room
 * shows now, staff's pinned version included. Nobody is named to a stranger: the sharer is
 * a masked address, and who the link was meant for is not answered at all.
 */
export async function readShareLink(c: Conn, token: string, now: Date) {
  const hash = sha256Hex(token);
  const [row] = await c
    .select({
      link: sl,
      item: ri,
      override: ov,
      orgName: schema.org.name,
      orgDeleted: schema.org.deleted_at,
    })
    .from(sl)
    .innerJoin(ri, eq(ri.id, sl.resourceId))
    .innerJoin(schema.org, eq(schema.org.id, sl.orgId))
    .leftJoin(ov, and(eq(ov.resourceId, sl.resourceId), eq(ov.orgId, sl.orgId)))
    .where(eq(sl.tokenHash, hash))
    .limit(1);
  const notFound = () =>
    new NotFoundError("request.route_not_found", { message: "This link does not exist" });
  if (!row || row.orgDeleted) throw notFound();
  const expiresAt = shareExpiry(row.link);
  if (row.link.revokedAt || expiresAt <= now)
    throw new StatusError(410, "request.route_not_found", {
      message: "This link has been revoked or has expired",
    });
  // The same predicate as the room: staff_only, archived or another org's never pass.
  const [visible] = await c
    .select({ id: ri.id })
    .from(ri)
    .where(and(eq(ri.id, row.item.id), orgVisible(row.link.orgId)))
    .limit(1);
  if (!visible) throw notFound();
  // And the room's own rule (roomResources): not hidden, in the room by default or brought in.
  if (row.override ? row.override.hidden : !row.item.defaultInRoom) throw notFound();
  const { versions, pointers } = await loadContent(c, [row.item.id]);
  const inRoom: RoomResource = { item: row.item, override: row.override, versions, pointers };
  const v = row.link.pinnedVersionId
    ? versions.find((x) => x.id === row.link.pinnedVersionId)
    : roomVersion(inRoom, isLocale(row.link.locale) ? row.link.locale : "en");
  if (!v) throw notFound();
  const [opened] = await c
    .update(sl)
    .set({ viewCount: sql`${sl.viewCount} + 1`, lastViewedAt: now })
    .where(
      and(
        eq(sl.id, row.link.id),
        isNull(sl.revokedAt),
        or(isNull(sl.expiresAt), gt(sl.expiresAt, now)),
      ),
    )
    .returning({ id: sl.id });
  if (!opened)
    throw new StatusError(410, "request.route_not_found", {
      message: "This link has been revoked or has expired",
    });
  return {
    item: row.item,
    versionRow: v,
    payload: {
      org_name: row.orgName,
      // The key the page reads, holding a masked address: a link is forwarded to strangers.
      shared_by_email: maskEmail(row.link.createdByEmail),
      recipient_hint_email: null,
      allow_download: row.link.allowDownload,
      expires_at: isoReq(expiresAt),
      resource: { ...resourceHead(row.item), available_locales: pointers.map((p) => p.locale) },
      version: readerVersionFull(
        v,
        pointers.some((p) => p.currentVersionId === v.id) ? v.id : null,
      ),
      // The history up to the version shown, never one published after it.
      versions: versions
        .filter((x) => x.locale === v.locale && x.publishedAt <= v.publishedAt)
        .map(readerVersionMeta),
    },
  };
}

// ── Staff: an organisation's room ────────────────────────────────────

export async function getStaffCatalog(c: Conn, orgId: string, now: Date) {
  const [orgRow] = await c.select().from(schema.org).where(eq(schema.org.id, orgId)).limit(1);
  if (!orgRow || orgRow.deleted_at) throw new NotFoundError("organisation.not_found");
  const [config] = await c.select().from(rc).where(eq(rc.orgId, orgId)).limit(1);
  const seen = await seenByOf(c, orgId, now);
  const eligible = await roomResources(c, orgId, true);
  const people = await c
    .select()
    .from(person)
    .where(eq(person.orgId, orgId))
    .orderBy(asc(person.createdAt));
  const opens = await c
    .select()
    .from(ro)
    .where(and(eq(ro.orgId, orgId), gt(ro.firstOpenedAt, roomActivityCutoff(now))));
  const dwell = new Map<string, { opens: number; seconds: number; people: Set<string> }>();
  for (const o of opens)
    for (const label of o.viewerLabels.length ? o.viewerLabels : ["unlabelled"]) {
      const d = dwell.get(label) ?? { opens: 0, seconds: 0, people: new Set<string>() };
      d.opens += o.openCount;
      d.seconds += o.totalDurationSeconds;
      d.people.add(o.viewerEmail);
      dwell.set(label, d);
    }
  const accountLead = await resolveRoomAccountLead(c, orgId, config);
  return {
    org: { id: orgRow.id, name: orgRow.name, stage: orgRow.account_stage },
    config: {
      headline: config?.headline ?? null,
      welcome_note: config?.welcomeNote ?? null,
      deal_id: config?.dealId ?? null,
      show_compliance_strip: config?.showComplianceStrip ?? true,
      ...accountLead,
      updated_at: config ? isoReq(config.updatedAt) : null,
    },
    resources: eligible.map((r) => {
      const current = roomVersion({ ...r, override: null }, "en");
      return {
        id: r.item.id,
        slug: r.item.slug,
        resource_type: r.item.resourceType as ResourceType,
        visibility: r.item.visibility as ResourceVisibility,
        title: current?.title ?? r.item.slug,
        audiences: r.item.audiences,
        default_in_room: r.item.defaultInRoom,
        in_room: r.override ? !r.override.hidden : r.item.defaultInRoom,
        current_version: current ? versionMeta(current) : null,
        versions: r.versions.map((v) => ({ id: v.id, locale: v.locale, version: v.version })),
        override: r.override
          ? {
              hidden: r.override.hidden,
              pinned: r.override.pinned,
              position: r.override.position,
              pinned_version_id: r.override.pinnedVersionId,
              audience_override: r.override.audienceOverride,
              staff_note: r.override.staffNote,
            }
          : null,
        seen_by: seen.get(r.item.id) ?? [],
      };
    }),
    people: people.map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email,
      labels: p.labels,
      access_granted_at: iso(p.accessGrantedAt),
      app_user_id: p.appUserId,
    })),
    share_links: await listShareLinks(c, orgId, now),
    engagement: {
      total_opens: opens.reduce((s, o) => s + o.openCount, 0),
      unique_viewers: new Set(opens.map((o) => o.viewerEmail)).size,
      by_persona: [...dwell.entries()].map(([label, d]) => ({
        label,
        opens: d.opens,
        dwell_seconds: d.seconds,
        viewers: d.people.size,
      })),
    },
  };
}

export async function upsertRoomConfig(
  c: Conn,
  orgId: string,
  input: {
    headline?: string | null | undefined;
    welcome_note?: string | null | undefined;
    deal_id?: string | null | undefined;
    show_compliance_strip?: boolean | undefined;
    account_lead_user_id?: string | null | undefined;
    account_lead_name?: string | null | undefined;
    account_lead_email?: string | null | undefined;
    booking_url?: string | null | undefined;
  },
  by: string | null,
  now: Date,
) {
  // The room names one of the organisation's own deals, never another organisation's.
  if (input.deal_id) {
    const [deal] = await c
      .select({ id: schema.account_deal.id })
      .from(schema.account_deal)
      .where(and(eq(schema.account_deal.id, input.deal_id), eq(schema.account_deal.orgId, orgId)))
      .limit(1);
    if (!deal) throw new NotFoundError("request.route_not_found", { message: "Deal not found" });
  }
  if (input.account_lead_user_id) {
    const [lead] = await c
      .select({ id: schema.app_user.id })
      .from(schema.app_user)
      .where(eq(schema.app_user.id, input.account_lead_user_id))
      .limit(1);
    if (!lead)
      throw new NotFoundError("account.user_not_found", { message: "Account lead user not found" });
  }
  const set = {
    ...(input.headline !== undefined && { headline: input.headline }),
    ...(input.welcome_note !== undefined && { welcomeNote: input.welcome_note }),
    ...(input.deal_id !== undefined && { dealId: input.deal_id }),
    ...(input.show_compliance_strip !== undefined && {
      showComplianceStrip: input.show_compliance_strip,
    }),
    ...(input.account_lead_user_id !== undefined && {
      accountLeadUserId: input.account_lead_user_id,
    }),
    ...(input.account_lead_name !== undefined && { accountLeadName: input.account_lead_name }),
    ...(input.account_lead_email !== undefined && { accountLeadEmail: input.account_lead_email }),
    ...(input.booking_url !== undefined && { bookingUrl: input.booking_url }),
    updatedBy: by,
    updatedAt: now,
  };
  const [row] = await c
    .insert(rc)
    .values({ orgId, ...set })
    .onConflictDoUpdate({ target: rc.orgId, set })
    .returning();
  return row;
}

export async function upsertResourceOverride(
  c: Conn,
  orgId: string,
  resourceId: string,
  input: {
    hidden?: boolean | undefined;
    pinned?: boolean | undefined;
    position?: number | null | undefined;
    pinned_version_id?: string | null | undefined;
    audience_override?: string[] | null | undefined;
    staff_note?: string | null | undefined;
  },
  by: string | null,
  now: Date,
) {
  const [eligible] = await c
    .select({ id: ri.id })
    .from(ri)
    .where(and(eq(ri.id, resourceId), orgVisible(orgId)))
    .limit(1);
  if (!eligible)
    throw new NotFoundError("request.route_not_found", { message: "Resource not found" });
  if (input.pinned_version_id) {
    const [v] = await c
      .select({ id: rv.id })
      .from(rv)
      .where(and(eq(rv.id, input.pinned_version_id), eq(rv.resourceId, resourceId)))
      .limit(1);
    if (!v) throw new NotFoundError("request.route_not_found", { message: "Version not found" });
  }
  const set = {
    ...(input.hidden !== undefined && { hidden: input.hidden }),
    ...(input.pinned !== undefined && { pinned: input.pinned }),
    ...(input.position !== undefined && { position: input.position }),
    ...(input.pinned_version_id !== undefined && { pinnedVersionId: input.pinned_version_id }),
    ...(input.audience_override !== undefined && { audienceOverride: input.audience_override }),
    ...(input.staff_note !== undefined && { staffNote: input.staff_note }),
    updatedBy: by,
    updatedAt: now,
  };
  const [row] = await c
    .insert(ov)
    .values({ id: newId(), orgId, resourceId, ...set })
    .onConflictDoUpdate({ target: [ov.orgId, ov.resourceId], set })
    .returning();
  return row;
}

export async function upsertRoomPersonByStaff(
  c: Conn,
  orgId: string,
  input: {
    email: string;
    name?: string | undefined;
    labels: string[];
    grant_access?: boolean | undefined;
  },
  by: string | null,
  now: Date,
) {
  const email = input.email.toLowerCase();
  const [user] = await c
    .select({ id: schema.app_user.id })
    .from(schema.app_user)
    .innerJoin(schema.auth_user, eq(schema.auth_user.id, schema.app_user.directus_user_id))
    .where(sql`lower(${schema.auth_user.email}) = ${email}`)
    .limit(1);
  const set = {
    labels: input.labels,
    ...(input.name !== undefined && { name: input.name }),
    ...(input.grant_access !== undefined && { accessGrantedAt: input.grant_access ? now : null }),
    ...(user && { appUserId: user.id }),
    updatedAt: now,
  };
  const [row] = await c
    .insert(person)
    .values({
      id: newId(),
      orgId,
      email,
      name: input.name ?? email,
      invitedBy: by,
      createdAt: now,
      ...set,
    })
    .onConflictDoUpdate({ target: [person.orgId, person.email], set })
    .returning();
  return row;
}

export async function patchRoomPerson(
  c: Conn,
  orgId: string,
  personId: string,
  input: { name?: string | undefined; labels?: string[] | undefined },
  now: Date,
) {
  const rows = await c
    .update(person)
    .set({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.labels !== undefined && { labels: input.labels }),
      updatedAt: now,
    })
    .where(and(eq(person.id, personId), eq(person.orgId, orgId)))
    .returning();
  if (!rows[0]) throw new NotFoundError("room.person_not_found");
  return rows[0];
}

export async function deleteRoomPerson(c: Conn, orgId: string, personId: string) {
  const rows = await c
    .delete(person)
    .where(and(eq(person.id, personId), eq(person.orgId, orgId)))
    .returning({ id: person.id });
  if (!rows[0]) throw new NotFoundError("room.person_not_found");
}

export type { GitHistoryEntry };
