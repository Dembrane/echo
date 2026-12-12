import { hasStaffPolicy, requireStaff, type StaffPolicy } from "@dembrane/access";
import { BadRequestError, ForbiddenError, NotFoundError } from "@dembrane/core";
import { type Ctx, clientIp, type Env, requireUser, type Signed } from "@dembrane/http";
import { body, parse } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import { roomOrg } from "./access";
import { insertQuestion } from "./customer";
import { type AccountsDeps, isUuid } from "./deps";
import { customerSignUrl } from "./invoice";
import {
  getGitHistoryForSlug,
  getGitMirrorInfo,
  isCalendarDate,
  type OnGitError,
} from "./resources-git-mirror";
import {
  createResource,
  createShareLink,
  deleteRoomPerson,
  diffResource,
  getAdminResource,
  getOrgDataRoom,
  getOrgDataRoomResource,
  getPrintableRoomResource,
  getStaffCatalog,
  listAdminResources,
  listShareLinks,
  MAX_SHARE_LINK_DAYS,
  PUBLIC_SECTIONS,
  patchRoomPerson,
  publicManifest,
  publicResource,
  publishResource,
  RESOURCE_LOCALES,
  RESOURCE_TYPES,
  RESOURCE_VISIBILITIES,
  ROOM_LABELS,
  type RoomViewer,
  readShareLink,
  recordOpen,
  renderBuyerPackHtml,
  renderPrintableResourceHtml,
  resourcePublishingChanges,
  revokeShareLink,
  safeHttpsUrl,
  saveDraft,
  sha256Hex,
  updateResourceMetadata,
  upsertResourceOverride,
  upsertRoomConfig,
  upsertRoomPersonByStaff,
} from "./resources-storage";
import { store } from "./storage";

const Slug = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "kebab-case");
const Version = z
  .string()
  .trim()
  .regex(/^\d+(?:\.\d+){0,3}$/, "a dotted version such as 1.0");
// A real day, not only the shape of one: "2026-99-99" is refused here (422), before it can
// reach the mirror's commit or Postgres.
const DateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD")
  .refine(isCalendarDate, "a real calendar date");
const Locale = z.enum(RESOURCE_LOCALES);
const Tags = z.array(z.string().trim().min(1).max(64)).max(24);
const Labels = z.array(z.enum(ROOM_LABELS)).max(ROOM_LABELS.length);
const Persona = z.enum([...ROOM_LABELS, "all"]);

const DraftBody = z.object({
  title: z.string().trim().min(1).max(300),
  summary: z.string().trim().max(2000).optional(),
  body_markdown: z.string().min(1).max(500_000),
  planned_version: Version.optional(),
  planned_effective_date: DateOnly.nullable().optional(),
  release_notes: z.string().max(10_000).optional(),
});

const Metadata = z.object({
  resource_type: z.enum(RESOURCE_TYPES).optional(),
  visibility: z.enum(RESOURCE_VISIBILITIES).optional(),
  org_id: z.string().uuid().nullable().optional(),
  audiences: Tags.optional(),
  compliance_frameworks: Tags.optional(),
  owner_email: z.string().trim().email().max(255).optional(),
  contract_signable: z.boolean().optional(),
  default_in_room: z.boolean().optional(),
  publish_to_trust_page: z.boolean().optional(),
  public_section: z.enum(PUBLIC_SECTIONS).optional(),
  sort_order: z.number().int().min(0).max(100_000).optional(),
  archived: z.boolean().optional(),
});

const CreateBody = Metadata.extend({
  slug: Slug,
  resource_type: z.enum(RESOURCE_TYPES),
  visibility: z.enum(RESOURCE_VISIBILITIES),
  audiences: Tags,
  initial_draft: DraftBody.extend({ locale: Locale }),
});

const ListQuery = z.object({
  resource_type: z.enum(RESOURCE_TYPES).optional(),
  visibility: z.enum(RESOURCE_VISIBILITIES).optional(),
  audience: z.string().trim().min(1).max(64).optional(),
  org_id: z.string().uuid().optional(),
  include_archived: z.enum(["true", "false", "1", "0"]).optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

const PublishBody = z.object({
  locale: Locale,
  version: Version.optional(),
  effective_date: DateOnly.nullable().optional(),
  release_notes: z.string().max(10_000).optional(),
  mirror_to_git: z.boolean().optional(),
});

const DiffQuery = z.object({
  locale: Locale.default("en"),
  from: z.string().trim().min(1).max(64).optional(),
  to: z.string().trim().min(1).max(64).optional(),
});

const LocaleQuery = z.object({
  locale: Locale.default("en"),
  version: z.string().trim().min(1).max(64).optional(),
});

const OpenBody = z.object({
  resource_id: z.string().uuid().optional(),
  document_id: z.string().uuid().optional(),
  version_id: z.string().uuid().optional(),
  duration_seconds: z.number().int().min(0).max(86_400).optional(),
});

const ShareLinkBody = z.object({
  resource_id: z.string().uuid(),
  locale: Locale.optional(),
  recipient_hint_email: z.string().trim().email().max(255).optional(),
  expires_in_days: z.number().int().min(1).max(MAX_SHARE_LINK_DAYS).optional(),
  pin_current_version: z.boolean().optional(),
});

const BuyerPackQuery = z.object({
  persona: Persona.default("all"),
  locale: Locale.default("en"),
  download: z.enum(["1", "0", "true", "false"]).optional(),
});

const QuestionBody = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(10_000),
  resource_slug: Slug.optional(),
  resource_title: z.string().trim().max(300).optional(),
  document_id: z.string().uuid().optional(),
});

const ConfigBody = z.object({
  headline: z.string().trim().max(300).nullable().optional(),
  welcome_note: z.string().trim().max(5000).nullable().optional(),
  deal_id: z.string().uuid().nullable().optional(),
  show_compliance_strip: z.boolean().optional(),
  account_lead_user_id: z.string().uuid().nullable().optional(),
  account_lead_name: z.string().trim().max(200).nullable().optional(),
  account_lead_email: z.string().trim().email().max(255).nullable().optional(),
  booking_url: z
    .string()
    .trim()
    .max(2048)
    .transform((v) => (v.length > 0 ? v : null))
    .refine((u) => u === null || safeHttpsUrl(u) !== null, "Must be a valid https:// URL")
    .nullable()
    .optional(),
});

const OverrideBody = z.object({
  hidden: z.boolean().optional(),
  pinned: z.boolean().optional(),
  position: z.number().int().min(0).max(100_000).nullable().optional(),
  pinned_version_id: z.string().uuid().nullable().optional(),
  audience_override: z
    .array(z.enum([...ROOM_LABELS, "all"]))
    .nullable()
    .optional(),
  staff_note: z.string().trim().max(2000).nullable().optional(),
});

const PersonBody = z.object({
  email: z.string().trim().email().max(255),
  name: z.string().trim().min(1).max(200).optional(),
  labels: Labels.default([]),
  grant_access: z.boolean().optional(),
});

const PersonPatch = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  labels: Labels.optional(),
});

const p = (c: Ctx, name: string) => c.req.param(name) as string;
const truthy = (v: string | undefined) => v === "true" || v === "1";

// Reading without sign-in: a forwarded link is opened a few times by the people it was sent
// to, so both the address asking and the link itself have a ceiling. Every read of a link
// writes its view count, and every read loads the resource's versions.
const SHARE_READ_IP_LIMIT = { name: "resource_share_read_ip", capacity: 60, windowSeconds: 60 };
const SHARE_READ_LINK_LIMIT = { name: "resource_share_read", capacity: 120, windowSeconds: 60 };
const PUBLIC_READ_LIMIT = { name: "resource_public_read", capacity: 120, windowSeconds: 60 };
// A question is a support ticket, an email to support and a line in Slack.
const QUESTION_USER_LIMIT = { name: "data_room_question", capacity: 10, windowSeconds: 3600 };
const QUESTION_ORG_LIMIT = { name: "data_room_question_org", capacity: 30, windowSeconds: 3600 };
/** A share token as createShareLink makes one: 32 random bytes, base64url. */
const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
  "x-content-type-options": "nosniff",
  "cache-control": "private, no-store",
};

/**
 * The resources library (staff), its public manifest and reader, the organisation's sales
 * data room, forwardable share links and staff curation of a room. Full /api/v2 paths, so
 * accountsRoutes mounts them at the root. Visibility is enforced in resources-storage.ts;
 * these routes decide who is asking.
 */
export function createResourcesRoutes(d: AccountsDeps) {
  const app = new Hono<Env>();
  const A = "/api/v2/admin";
  const now = () => d.now();

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    detail?: Record<string, unknown>,
    permission: StaffPolicy = "staff:accounts",
  ): Promise<Signed> {
    const who = requireUser(c);
    await requireStaff(d.staffAudit, who, {
      permission,
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(detail && { detail }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  // A checkout git cannot read is logged, and named in git_mirror.error for the page.
  const onGitError: OnGitError = (err, reading) =>
    d.logger.warn({ err, reading }, "resources git mirror: git failed");
  const gitMirror = () => getGitMirrorInfo(process.env, onGitError);

  async function identity(who: Signed) {
    const me = await store.identity(d.db, who.directusUserId);
    return { email: (me?.email ?? "").toLowerCase(), name: me?.name ?? me?.email ?? "" };
  }

  /**
   * Staff (staff:accounts, audited), whoever runs the account (owner, admin, Billing), or a
   * member brought into the room, the last two through roomOrg. A plain member of the
   * organisation is refused (403): the room holds the deal, the people on it and what they
   * read. Anyone else does not find it (404).
   */
  async function requireRoomViewer(c: Ctx, staffAction: string): Promise<RoomViewer> {
    const who = requireUser(c);
    const orgId = p(c, "orgId");
    if (!isUuid(orgId)) throw new NotFoundError("organisation.not_found");
    const me = await identity(who);
    const base = { orgId, appUserId: who.appUserId, directusUserId: who.directusUserId, ...me };
    if (hasStaffPolicy(who, "staff:accounts")) {
      await staff(c, staffAction, ["organisation", orgId]);
      const org = await store.org(d.db, orgId);
      if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
      return { ...base, access: "staff" };
    }
    const access = await roomOrg(d, who, orgId);
    return { ...base, access: access.via };
  }

  const id = (c: Ctx, name = "id") => {
    const v = p(c, name);
    if (!isUuid(v)) throw new NotFoundError("request.route_not_found", { message: "Not found" });
    return v;
  };

  // ── 1. Staff: the resources library ─────────────────────────────────
  app.get(`${A}/resources`, async (c) => {
    await staff(c, "staff.resources.list");
    const q = parse(ListQuery, c.req.query(), "query");
    const resources = await listAdminResources(d.db, {
      resourceType: q.resource_type,
      visibility: q.visibility,
      audience: q.audience,
      orgId: q.org_id,
      includeArchived: truthy(q.include_archived),
      q: q.q,
    });
    return c.json({ resources, git_mirror: gitMirror() });
  });

  app.post(`${A}/resources`, async (c) => {
    const who = await staff(c, "staff.resources.create");
    const b = await body(c, CreateBody);
    if (b.visibility === "org_specific" && !b.org_id)
      throw new BadRequestError("request.field_required", { params: { field: "org_id" } });
    const owner = b.owner_email ?? (await identity(who)).email;
    if (!owner)
      throw new BadRequestError("request.field_required", { params: { field: "owner_email" } });
    const resource = await createResource(d.db, { ...b, owner_email: owner }, who.appUserId, now());
    return c.json({ resource }, 201);
  });

  app.get(`${A}/resources/:id`, async (c) => {
    const rid = id(c);
    await staff(c, "staff.resources.read", ["resource_item", rid]);
    const resource = await getAdminResource(d.db, rid);
    return c.json({
      resource,
      git_history:
        resource.visibility === "public"
          ? getGitHistoryForSlug(resource.slug, undefined, process.env, onGitError)
          : [],
      git_mirror: gitMirror(),
    });
  });

  app.patch(`${A}/resources/:id`, async (c) => {
    const rid = id(c);
    await staff(c, "staff.resources.update", ["resource_item", rid]);
    const b = await body(c, Metadata);
    if (Object.keys(b).length === 0) throw new BadRequestError("request.nothing_to_update");
    // Who can read a resource and where it is published is a publisher's to change, as
    // publishing is: asked and audited before anything is written.
    const publishing = await resourcePublishingChanges(d.db, rid, b);
    if (publishing.length)
      await staff(
        c,
        "staff.resources.publishing_change",
        ["resource_item", rid],
        { changes: publishing },
        "staff:resources_publish",
      );
    const cleared = publishing.map((change) => change.field);
    return c.json({ resource: await updateResourceMetadata(d.db, rid, b, now(), cleared) });
  });

  app.put(`${A}/resources/:id/draft/:locale`, async (c) => {
    const rid = id(c);
    const who = await staff(c, "staff.resources.draft", ["resource_item", rid]);
    const locale = parse(Locale, p(c, "locale"), "path");
    const b = await body(c, DraftBody);
    return c.json({ draft: await saveDraft(d.db, rid, locale, b, who.appUserId, now()) });
  });

  app.post(`${A}/resources/:id/publish`, async (c) => {
    const rid = id(c);
    // The publish permission, audited before the body is read.
    const who = await staff(
      c,
      "staff.resources.publish",
      ["resource_item", rid],
      undefined,
      "staff:resources_publish",
    );
    const b = await body(c, PublishBody);
    const me = await identity(who);
    const result = await publishResource(
      d.db,
      rid,
      b,
      { appUserId: who.appUserId, email: me.email || null },
      now(),
    );
    return c.json(result, 201);
  });

  app.get(`${A}/resources/:id/diff`, async (c) => {
    const rid = id(c);
    await staff(c, "staff.resources.diff", ["resource_item", rid]);
    const q = parse(DiffQuery, c.req.query(), "query");
    return c.json(await diffResource(d.db, rid, q.locale, q.from, q.to));
  });

  // ── 2. Public manifest and reader (no sign-in) ──────────────────────
  app.get("/api/v2/public/resources/index.json", async (c) => {
    c.header("access-control-allow-origin", "*");
    c.header("cache-control", "public, max-age=60");
    return c.json(await publicManifest(d.db, now()));
  });

  app.get("/api/v2/public/resources/:slug", async (c) => {
    await d.limiter.check(PUBLIC_READ_LIMIT, clientIp(c));
    const slug = parse(Slug, p(c, "slug"), "path");
    const q = parse(LocaleQuery, c.req.query(), "query");
    c.header("access-control-allow-origin", "*");
    return c.json(await publicResource(d.db, slug, q.locale));
  });

  // ── 3. The organisation's data room ─────────────────────────────────
  const R = "/api/v2/orgs/:orgId/data-room";
  app.get(R, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.view");
    const q = parse(LocaleQuery, c.req.query(), "query");
    const signUrl = (docId: string) =>
      customerSignUrl(d.settings.dashboardUrl, viewer.orgId, docId);
    return c.json(await getOrgDataRoom(d.db, viewer, q.locale, { signUrl, now: now() }));
  });

  app.get(`${R}/resources/:slug`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.resource");
    const slug = parse(Slug, p(c, "slug"), "path");
    const q = parse(LocaleQuery, c.req.query(), "query");
    return c.json(await getOrgDataRoomResource(d.db, viewer, slug, q.locale, q.version, now()));
  });

  app.get(`${R}/resources/:slug/print`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.print");
    const slug = parse(Slug, p(c, "slug"), "path");
    const q = parse(LocaleQuery, c.req.query(), "query");
    const { item, version } = await getPrintableRoomResource(
      d.db,
      viewer.orgId,
      slug,
      q.locale,
      q.version,
    );
    const org = await store.org(d.db, viewer.orgId);
    return c.body(
      renderPrintableResourceHtml(item, version, { orgName: org?.name ?? null }),
      200,
      HTML_HEADERS,
    );
  });

  app.post(`${R}/open`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.open");
    const b = await body(c, OpenBody);
    if (!b.resource_id && !b.document_id)
      throw new BadRequestError("request.field_required", {
        params: { field: "resource_id or document_id" },
      });
    await recordOpen(
      d.db,
      viewer,
      {
        resourceId: b.resource_id ?? null,
        documentId: b.document_id ?? null,
        versionId: b.version_id ?? null,
        durationSeconds: b.duration_seconds ?? 0,
      },
      now(),
    );
    return c.json({ ok: true });
  });

  app.post(`${R}/share-links`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.share_link_create");
    const b = await body(c, ShareLinkBody);
    const share_link = await createShareLink(d.db, viewer, b, {
      baseUrl: d.settings.dashboardUrl,
      now: now(),
    });
    return c.json({ share_link }, 201);
  });

  app.get(`${R}/share-links`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.share_link_list");
    return c.json({ share_links: await listShareLinks(d.db, viewer.orgId, now()) });
  });

  app.delete(`${R}/share-links/:id`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.share_link_revoke");
    await revokeShareLink(d.db, viewer, id(c), now());
    return c.json({ ok: true });
  });

  app.get(`${R}/buyer-pack`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.buyer_pack");
    const q = parse(BuyerPackQuery, c.req.query(), "query");
    const { html } = await renderBuyerPackHtml(d.db, viewer, q.persona, q.locale, now());
    const name = `dembrane-buyer-pack-${q.persona}.html`;
    return c.body(html, 200, {
      ...HTML_HEADERS,
      "content-disposition": `${truthy(q.download) ? "attachment" : "inline"}; filename="${name}"`,
    });
  });

  app.post(`${R}/questions`, async (c) => {
    const viewer = await requireRoomViewer(c, "staff.data_room.question");
    const who = requireUser(c);
    // A question is the customer's: asked by staff it would open a ticket in the customer's
    // name. Staff write to the account from its support thread.
    if (viewer.access === "staff")
      throw new ForbiddenError("access.forbidden", {
        message: "A question in a customer's room is asked by the customer.",
      });
    await d.limiter.checkUser(QUESTION_USER_LIMIT, who.directusUserId);
    await d.limiter.check(QUESTION_ORG_LIMIT, viewer.orgId);
    const b = await body(c, QuestionBody);
    const org = await store.org(d.db, viewer.orgId);
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    const ticket = await d.db.transaction((tx) =>
      insertQuestion(d, tx, org, who, viewer.email || null, {
        subject: b.subject,
        body: b.body,
        context: {
          came_from: "data_room",
          requester_email: viewer.email || null,
          data_room: {
            resource_slug: b.resource_slug ?? null,
            resource_title: b.resource_title ?? null,
            document_id: b.document_id ?? null,
            viewer_access: viewer.access,
          },
        },
      }),
    );
    return c.json(
      { ticket_id: ticket.id, subject: ticket.subject, created_at: ticket.createdAt },
      201,
    );
  });

  // ── 4. Forwardable permalinks (no sign-in) ──────────────────────────
  async function sharedByLink(c: Ctx) {
    await d.limiter.check(SHARE_READ_IP_LIMIT, clientIp(c));
    const token = p(c, "token");
    if (!SHARE_TOKEN.test(token))
      throw new NotFoundError("request.route_not_found", { message: "This link does not exist" });
    // Counted under the token's hash, as the link is stored: the token is the secret.
    await d.limiter.check(SHARE_READ_LINK_LIMIT, sha256Hex(token));
    return readShareLink(d.db, token, now());
  }

  app.get("/api/v2/r/:token", async (c) => {
    const { payload } = await sharedByLink(c);
    c.header("cache-control", "private, no-store");
    return c.json(payload);
  });

  app.get("/api/v2/r/:token/print", async (c) => {
    const { item, versionRow, payload } = await sharedByLink(c);
    const html = renderPrintableResourceHtml(item, versionRow, {
      orgName: payload.org_name,
      sharedBy: payload.shared_by_email,
    });
    return c.body(html, 200, HTML_HEADERS);
  });

  // ── 5. Staff curation of an organisation's room ─────────────────────
  const S = `${A}/orgs/:orgId/data-room`;
  const orgOf = (c: Ctx) => {
    const v = p(c, "orgId");
    if (!isUuid(v)) throw new NotFoundError("organisation.not_found");
    return v;
  };

  app.get(`${S}/catalog`, async (c) => {
    const orgId = orgOf(c);
    await staff(c, "staff.data_room.catalog", ["organisation", orgId]);
    return c.json(await getStaffCatalog(d.db, orgId, now()));
  });

  app.put(`${S}/config`, async (c) => {
    const orgId = orgOf(c);
    const who = await staff(c, "staff.data_room.config", ["organisation", orgId]);
    const b = await body(c, ConfigBody);
    const org = await store.org(d.db, orgId);
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    return c.json({ config: await upsertRoomConfig(d.db, orgId, b, who.appUserId, now()) });
  });

  app.put(`${S}/overrides/:resourceId`, async (c) => {
    const orgId = orgOf(c);
    const resourceId = id(c, "resourceId");
    const who = await staff(c, "staff.data_room.override", ["organisation", orgId], {
      resource_id: resourceId,
    });
    const b = await body(c, OverrideBody);
    const org = await store.org(d.db, orgId);
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    return c.json({
      override: await upsertResourceOverride(d.db, orgId, resourceId, b, who.appUserId, now()),
    });
  });

  app.post(`${S}/people`, async (c) => {
    const orgId = orgOf(c);
    const who = await staff(c, "staff.data_room.person_upsert", ["organisation", orgId]);
    const b = await body(c, PersonBody);
    if (b.grant_access) await staff(c, "staff.data_room.grant_access", ["organisation", orgId]);
    const org = await store.org(d.db, orgId);
    if (!org || org.deleted_at) throw new NotFoundError("organisation.not_found");
    return c.json(
      { person: await upsertRoomPersonByStaff(d.db, orgId, b, who.appUserId, now()) },
      201,
    );
  });

  app.patch(`${S}/people/:personId`, async (c) => {
    const orgId = orgOf(c);
    const personId = id(c, "personId");
    await staff(c, "staff.data_room.person_update", ["account_room_person", personId], {
      org_id: orgId,
    });
    const b = await body(c, PersonPatch);
    if (Object.keys(b).length === 0) throw new BadRequestError("request.nothing_to_update");
    return c.json({ person: await patchRoomPerson(d.db, orgId, personId, b, now()) });
  });

  app.delete(`${S}/people/:personId`, async (c) => {
    const orgId = orgOf(c);
    const personId = id(c, "personId");
    await staff(c, "staff.data_room.person_delete", ["account_room_person", personId], {
      org_id: orgId,
    });
    await deleteRoomPerson(d.db, orgId, personId);
    return c.json({ ok: true });
  });

  return app;
}
