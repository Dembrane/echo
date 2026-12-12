import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { markdownHeader, markdownRow, newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { elements, readFragment, textOf } from "@dembrane/html";
import { and, eq, type SQL, sql } from "drizzle-orm";
import {
  computeLineDiff,
  DIFF_MAX_CELLS,
  DIFF_MAX_LINES,
  renderMarkdown,
} from "../src/resources-storage";
import { purgeRoomActivity, roomActivityCutoff } from "../src/room-activity";
import { accountsRoutes } from "../src/routes";
import { admin, call, dropDatabase, type World, world } from "./helpers";

type Json = Record<string, unknown>;
const ok = (r: { status: number; data: unknown }, status = 200) => {
  if (r.status !== status) throw new Error(`${r.status}: ${JSON.stringify(r.data)}`);
  return r.data as Json;
};
const html = (r: { status: number; data: unknown }) => {
  if (r.status !== 200) throw new Error(`${r.status}`);
  return new TextDecoder().decode(r.data as Uint8Array);
};

describe("markdown and diff (no database)", () => {
  test("raw HTML and unsafe links never pass through", () => {
    const out = renderMarkdown(
      "# Title <img src=x onerror=alert(1)>\n\n<script>alert(1)</script> [bad](javascript:alert(1)) [good](https://dembrane.com) **bold** `<b>`\n\n| a | b |\n|---|---|\n| <i>1</i> | 2 |",
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("<i>");
    expect(out).toContain('<a href="https://dembrane.com"');
    expect(out).toContain("<strong>bold</strong>");
    expect(out).toContain("<code>&lt;b&gt;</code>");
    expect(out).toContain("<table>");
  });

  test("an escaped pipe after a backslash stays inside the same table cell", () => {
    const out = renderMarkdown("| Name | Amount |\n| :--- | ---: |\n| West \\\\\\| East | €50 |");
    expect(out).toContain("<tr><td>West \\| East</td><td>€50</td></tr>");
  });

  test("table values round trip as data, and only the writer can request emphasis", () => {
    const values = [
      "__proto__",
      "_work_",
      "R&D &amp; &#124;",
      "[read](https://example.test/)",
      "`code` <br> **bold**",
      "West \\| East",
      "end\\",
      "~~~",
    ];
    const md = [
      ...markdownHeader(["Item", "Section"]),
      ...values.map((name) => markdownRow([name, { bold: name }])),
    ].join("\n");
    const doc = readFragment(renderMarkdown(md));
    const cells = [...elements(doc)].filter((element) => element.tagName === "td");
    expect(cells.map((cell) => textOf(cell))).toEqual(values.flatMap((name) => [name, name]));
    for (const [i, cell] of cells.entries()) {
      expect([...elements(cell)].map((e) => e.tagName)).toEqual(i % 2 ? ["strong"] : []);
    }
  });

  test("the line diff counts what changed", () => {
    const d = computeLineDiff("a\nb\nc", "a\nB\nc\nd");
    expect(d.added_lines).toBe(2);
    expect(d.removed_lines).toBe(1);
    expect(d.lines.map((l) => l.type)).toEqual(["context", "remove", "add", "context", "add"]);
    expect(d.truncated).toBe(false);
  });

  test("a quote inside a quote stops at eight deep, and a line of brackets is read once", () => {
    // 15,000 ">" on one line used to recurse 15,000 times and overflow the stack.
    const deep = renderMarkdown(">".repeat(15_000));
    expect(deep.match(/<blockquote>/g)).toHaveLength(8);
    expect(deep).toContain("&gt;&gt;&gt;");
    expect(renderMarkdown("> > > three deep")).toBe(
      "<blockquote><blockquote><blockquote><p>three deep</p></blockquote></blockquote></blockquote>",
    );
    // 150,000 "[" with no "]" was scanned to its end once for every "[": minutes of it.
    // Read once, it is done long before this test's time is up.
    const brackets = "[".repeat(150_000);
    expect(renderMarkdown(brackets)).toBe(`<p>${brackets}</p>`);
    expect(renderMarkdown(`${"[a](x".repeat(40_000)}`)).toContain("[a](x");
    expect(renderMarkdown("[docs](https://dembrane.com/docs)")).toContain(
      '<a href="https://dembrane.com/docs"',
    );
  });

  test("the diff's table has a ceiling, whatever is compared", () => {
    // Two 40 KB texts of short lines: 20,000 by 20,000 cells was 1.6 GB in one request.
    const lines = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, k) => `${prefix}${k}`).join("\n");
    expect(20_001 * 20_001).toBeGreaterThan(DIFF_MAX_CELLS);
    const huge = computeLineDiff(lines("a", 20_000), lines("b", 20_000));
    expect(huge).toMatchObject({ added_lines: 20_000, removed_lines: 20_000, truncated: true });
    // The answer is cut too, and its last line says so: a cut-off diff is never the whole.
    expect(huge.lines).toHaveLength(DIFF_MAX_LINES + 1);
    expect(huge.lines.at(-1)).toMatchObject({ type: "context", old_line: null, new_line: null });
    expect(huge.lines.at(-1)?.text).toContain("35000 more lines are not shown");
    // The schema's largest body, all short lines, answers at once as well.
    const largest = computeLineDiff("a\n".repeat(250_000), "b\n".repeat(250_000));
    expect(largest).toMatchObject({ added_lines: 250_000, removed_lines: 250_000 });

    // What two long texts share is not compared: one changed line in 4,000 is exact.
    const before = lines("line ", 4_000);
    const after = before.replace("line 2000\n", "line two thousand\n");
    const small = computeLineDiff(before, after);
    expect(small).toMatchObject({ added_lines: 1, removed_lines: 1, truncated: false });
    expect(small.lines).toHaveLength(4_001);
    expect(small.lines.filter((l) => l.type !== "context")).toEqual([
      { type: "remove", text: "line 2000", old_line: 2001, new_line: null },
      { type: "add", text: "line two thousand", old_line: null, new_line: 2001 },
    ]);
  });
});

const run = admin ? describe : describe.skip;
const DB = `accounts_resources_${process.pid}`;

run("resources SSOT and the sales data room", () => {
  setDefaultTimeout(60_000);
  let w: World;
  let mirrorDir: string;
  const ids: Record<string, string> = {};
  const priorMirrorEnv = process.env.RESOURCE_GIT_MIRROR_DIR;

  const git = (...args: string[]) =>
    execFileSync("git", ["-C", mirrorDir, ...args], { encoding: "utf8" }).trim();

  async function make(
    slug: string,
    visibility: string,
    extra: Json = {},
    body = `# ${slug}\n\nFirst line.\nSecond line.\nThird line.`,
  ) {
    const created = ok(
      await call(w, "POST", "/api/v2/admin/resources", "staff", {
        slug,
        resource_type: "assessment",
        visibility,
        audiences: ["privacy_ai"],
        initial_draft: {
          locale: "en",
          title: `Title ${slug}`,
          summary: `Summary ${slug}`,
          body_markdown: body,
          planned_version: "1.0",
          planned_effective_date: "2026-10-01",
        },
        ...extra,
      }),
      201,
    );
    const id = (created.resource as Json).id as string;
    ids[slug] = id;
    return id;
  }
  const publish = async (slug: string, extra: Json = {}) =>
    ok(
      await call(w, "POST", `/api/v2/admin/resources/${ids[slug]}/publish`, "staff", {
        locale: "en",
        ...extra,
      }),
      201,
    );

  beforeAll(async () => {
    mirrorDir = mkdtempSync(join(tmpdir(), "resources-mirror-"));
    execFileSync("git", ["init", "-q", "-b", "main", mirrorDir]);
    git("config", "user.email", "test@example.test");
    git("config", "user.name", "Mirror Test");
    git("commit", "-q", "--allow-empty", "-m", "init");
    process.env.RESOURCE_GIT_MIRROR_DIR = mirrorDir;

    w = await world(DB, accountsRoutes);
    await make("pub-doc", "public", { public_section: "assessments" });
    await make("room-doc", "room_member");
    await make("secret-doc", "staff_only");
    await make("org-a-doc", "org_specific", { org_id: w.orgId });
    await make("org-b-doc", "org_specific", { org_id: w.otherOrgId });
    for (const slug of Object.keys(ids)) await publish(slug);
  });
  afterAll(async () => {
    if (priorMirrorEnv === undefined) delete process.env.RESOURCE_GIT_MIRROR_DIR;
    else process.env.RESOURCE_GIT_MIRROR_DIR = priorMirrorEnv;
    rmSync(mirrorDir, { recursive: true, force: true });
    await w?.close();
    await dropDatabase(DB);
  });

  test("a published version refuses UPDATE and DELETE in Postgres", async () => {
    const [v] = await w.db
      .select({ id: schema.resource_version.id })
      .from(schema.resource_version)
      .where(eq(schema.resource_version.resourceId, ids["room-doc"] as string));
    expect(v).toBeDefined();
    const id = v?.id as string;
    // A drizzle query is a thenable, not a Promise: wrap it so `rejects` can await it.
    const attempt = (q: SQL) => (async () => w.db.execute(q))();
    await expect(
      attempt(sql`update resource_version set title = 'changed' where id = ${id}`),
    ).rejects.toThrow();
    await expect(attempt(sql`delete from resource_version where id = ${id}`)).rejects.toThrow();
    const [still] = await w.db
      .select({ title: schema.resource_version.title })
      .from(schema.resource_version)
      .where(eq(schema.resource_version.id, id));
    expect(still?.title).toBe("Title room-doc");
  });

  test("visibility is enforced in the queries: staff_only and other organisations never leak", async () => {
    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    const slugs = (room.resources as Json[]).map((r) => r.slug).filter(Boolean);
    expect(slugs).toContain("pub-doc");
    expect(slugs).toContain("room-doc");
    expect(slugs).toContain("org-a-doc");
    expect(slugs).not.toContain("secret-doc");
    expect(slugs).not.toContain("org-b-doc");

    const other = ok(await call(w, "GET", `/api/v2/orgs/${w.otherOrgId}/data-room`, "outsider"));
    const otherSlugs = (other.resources as Json[]).map((r) => r.slug).filter(Boolean);
    expect(otherSlugs).toContain("org-b-doc");
    expect(otherSlugs).not.toContain("org-a-doc");
    expect(otherSlugs).not.toContain("secret-doc");

    for (const slug of ["secret-doc", "org-b-doc"])
      expect(
        (await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/resources/${slug}`, "admin"))
          .status,
      ).toBe(404);
    // Someone outside the organisation does not find its room.
    expect((await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "outsider")).status).toBe(
      404,
    );

    const manifest = ok(await call(w, "GET", "/api/v2/public/resources/index.json", null));
    expect((manifest.resources as Json[]).map((r) => r.slug)).toEqual(["pub-doc"]);
    expect(
      ok(await call(w, "GET", "/api/v2/public/resources/pub-doc", null)).current_version,
    ).toBeDefined();
    for (const slug of ["room-doc", "secret-doc", "org-a-doc"])
      expect((await call(w, "GET", `/api/v2/public/resources/${slug}`, null)).status).toBe(404);
  });

  test("publishing needs staff:resources_publish, is audited, and mirrors public resources to git", async () => {
    await call(w, "PUT", `/api/v2/admin/resources/${ids["pub-doc"]}/draft/en`, "staff", {
      title: "Title pub-doc",
      body_markdown: "# pub-doc\n\nFirst line.\nSecond line, revised.\nThird line.",
      planned_version: "1.1",
      release_notes: "Clarified the second line.",
    });
    const denied = await call(
      w,
      "POST",
      `/api/v2/admin/resources/${ids["pub-doc"]}/publish`,
      "key",
      {
        locale: "en",
      },
    );
    expect(denied.status).toBe(403);

    const published = await publish("pub-doc");
    expect((published.version as Json).version).toBe("1.1");
    const mirror = published.git_mirror_result as Json;
    expect(mirror.mirrored).toBe(true);
    expect(git("log", "-1", "--format=%s")).toBe("resources(pub-doc): publish v1.1 (en)");
    const current = readFileSync(join(mirrorDir, "src/content/legal/en/pub-doc.md"), "utf8");
    expect(current).toContain('version: "1.1"');
    expect(current).toContain('status: "Current"');
    const archived = readFileSync(join(mirrorDir, "src/content/legal/en/pub-doc-v1-0.md"), "utf8");
    expect(archived).toContain('status: "Superseded"');
    expect(archived).toContain('slug: "pub-doc-v1-0"');
    expect(existsSync(join(mirrorDir, "public/resources/echo-manifest.json"))).toBe(true);

    const audit = await w.db
      .select()
      .from(schema.staff_audit_event)
      .where(
        and(
          eq(schema.staff_audit_event.permission, "staff:resources_publish"),
          eq(schema.staff_audit_event.targetId, ids["pub-doc"] as string),
        ),
      );
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(audit.every((a) => a.action === "staff.resources.publish")).toBe(true);

    const detail = ok(await call(w, "GET", `/api/v2/admin/resources/${ids["pub-doc"]}`, "staff"));
    expect((detail.git_history as Json[]).length).toBe(2);
    expect(((detail.resource as Json).versions as Json[]).length).toBe(2);

    // The same version again is refused: versions are immutable.
    expect(
      (
        await call(w, "POST", `/api/v2/admin/resources/${ids["pub-doc"]}/publish`, "staff", {
          locale: "en",
        })
      ).status,
    ).toBe(409);
  });

  test("D2A: standard resources print, share and pack; an unsigned offer does none of that", async () => {
    const offerId = newId();
    await w.db.insert(schema.account_document).values({
      id: offerId,
      orgId: w.orgId,
      kind: "offer",
      title: "Offer 2026-099 Testdorp",
      body: "Yearly plan",
      status: "sent",
      requiresSignature: true,
      sentAt: w.clock.now,
    });
    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    const entries = room.resources as Json[];
    const offer = entries.find((e) => e.id === offerId);
    expect(offer?.entry_kind).toBe("account_document");
    expect(offer?.may_download).toBe(false);
    expect(offer?.may_share_link).toBe(false);
    expect(offer?.requires_signature).toBe(true);
    const standard = entries.find((e) => e.slug === "room-doc");
    expect(standard?.may_download).toBe(true);
    expect(standard?.may_share_link).toBe(true);

    // Billing runs the account, so reads the room with the offer in it.
    const billingRoom = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "billing"));
    expect((billingRoom.viewer as Json).access).toBe("account");
    expect((billingRoom.resources as Json[]).some((e) => e.id === offerId)).toBe(true);

    const printed = html(
      await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/resources/room-doc/print`, "admin"),
    );
    expect(printed).toContain("Title room-doc");
    expect(printed).toContain(standard?.sha256 as string);

    const pack = html(
      await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/buyer-pack?persona=all`, "admin"),
    );
    expect(pack).toContain("Title room-doc");
    expect(pack).not.toContain("Offer 2026-099");
    expect(pack).not.toContain("Title secret-doc");

    // Share links are for SSOT resources only.
    const refused = await call(
      w,
      "POST",
      `/api/v2/orgs/${w.orgId}/data-room/share-links`,
      "admin",
      {
        resource_id: offerId,
      },
    );
    expect(refused.status).toBe(404);
  });

  test("a stale staff session cannot publish, share a link or give access to a room", async () => {
    const staff = w.people.staff;
    const at = `/api/v2/admin/resources/${ids["pub-doc"]}`;
    const links = `/api/v2/orgs/${w.orgId}/data-room/share-links`;
    const people = `/api/v2/admin/orgs/${w.orgId}/data-room/people`;
    const invite = { email: "restricted@example.test", grant_access: true };
    const resource = { resource_id: ids["room-doc"] };
    w.people.staff = { ...staff, staffConfirmed: false };
    try {
      for (const result of [
        await call(w, "POST", `${at}/publish`, "staff", { locale: "en" }),
        await call(w, "PATCH", at, "staff", { visibility: "staff_only" }),
        await call(w, "POST", links, "staff", resource),
        await call(w, "POST", people, "staff", invite),
      ])
        expect(result).toMatchObject({
          status: 403,
          data: { code: "staff.confirmation_required" },
        });
      expect((await call(w, "POST", links, "key", resource)).status).toBe(403);
      expect((await call(w, "POST", people, "key", invite)).status).toBe(403);
      expect(ok(await call(w, "GET", links, "staff")).share_links).toEqual([]);
      expect(
        await w.db
          .select()
          .from(schema.account_room_person)
          .where(eq(schema.account_room_person.email, invite.email)),
      ).toHaveLength(0);
    } finally {
      w.people.staff = staff;
    }
    const granted = ok(await call(w, "POST", people, "staff", invite), 201).person as Json;
    expect(granted.accessGrantedAt).toBeTruthy();
    ok(await call(w, "DELETE", `${people}/${granted.id}`, "staff"));
  });

  test("a forwarded link works without sign-in, counts views, and ends on revoke or expiry", async () => {
    const created = ok(
      await call(w, "POST", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin", {
        resource_id: ids["room-doc"],
        recipient_hint_email: "Colleague@Example.test",
        pin_current_version: true,
      }),
      201,
    );
    const link = created.share_link as Json;
    const token = link.token as string;
    expect(link.pinned_version_id).toBeTruthy();
    expect(link.expires_at).toBe(new Date(w.clock.now.getTime() + 30 * 86_400_000).toISOString());
    expect(
      (
        await call(w, "POST", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin", {
          resource_id: ids["pub-doc"],
          expires_in_days: 91,
        })
      ).status,
    ).toBe(422);

    const read = ok(await call(w, "GET", `/api/v2/r/${token}`, null));
    expect(read.org_name).toBe("Gemeente Testdorp");
    // A link is forwarded to strangers: the sharer is masked, who it was meant for is not
    // said, and nothing of dembrane's own (who published, where the mirror is) comes along.
    expect(read.shared_by_email).toBe("a***@example.test");
    expect(read.recipient_hint_email).toBeNull();
    const printed = html(await call(w, "GET", `/api/v2/r/${token}/print`, null));
    expect(printed).toContain("Title room-doc");
    expect(printed).toContain("Shared by a***@example.test");
    for (const wire of [JSON.stringify(read), printed]) {
      for (const address of ["colleague@example.test", "admin@example.test", "staff@example.test"])
        expect(wire).not.toContain(address);
      for (const internal of ["published_by_email", "git_mirror", "git_commit_message"])
        expect(wire).not.toContain(internal);
    }
    expect((read.version as Json).rendered_html).toContain("First line.");
    const [row] = await w.db
      .select()
      .from(schema.account_resource_share_link)
      .where(eq(schema.account_resource_share_link.id, link.id as string));
    expect(row?.viewCount).toBe(2);
    expect(row?.tokenHash).not.toBe(token);

    ok(
      await call(w, "DELETE", `/api/v2/orgs/${w.orgId}/data-room/share-links/${link.id}`, "admin"),
    );
    expect((await call(w, "GET", `/api/v2/r/${token}`, null)).status).toBe(410);

    const expiring = ok(
      await call(w, "POST", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin", {
        resource_id: ids["pub-doc"],
        expires_in_days: 1,
      }),
      201,
    ).share_link as Json;
    expect((await call(w, "GET", `/api/v2/r/${expiring.token}`, null)).status).toBe(200);
    const was = w.clock.now;
    w.clock.now = new Date(was.getTime() + 2 * 86_400_000);
    expect((await call(w, "GET", `/api/v2/r/${expiring.token}`, null)).status).toBe(410);
    w.clock.now = was;

    expect((await call(w, "GET", `/api/v2/r/${"x".repeat(43)}`, null)).status).toBe(404);
    expect(
      (
        await call(w, "POST", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin", {
          resource_id: ids["secret-doc"],
        })
      ).status,
    ).toBe(404);

    const list = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin"));
    expect((list.share_links as Json[]).map((l) => l.status).sort()).toEqual(["active", "revoked"]);

    // Rows from older releases without an expiry cannot survive the same cap.
    const links = schema.account_resource_share_link;
    const at = eq(links.id, expiring.id as string);
    try {
      const ninetyDays = new Date(was.getTime() + 90 * 86_400_000);
      for (const expiresAt of [null, new Date(was.getTime() + 365 * 86_400_000)]) {
        await w.db.update(links).set({ expiresAt }).where(at);
        w.clock.now = new Date(ninetyDays.getTime() - 1);
        expect(ok(await call(w, "GET", `/api/v2/r/${expiring.token}`, null)).expires_at).toBe(
          ninetyDays.toISOString(),
        );
        w.clock.now = ninetyDays;
        expect((await call(w, "GET", `/api/v2/r/${expiring.token}/print`, null)).status).toBe(410);
        const data = ok(
          await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/share-links`, "admin"),
        );
        expect((data.share_links as Json[]).find((l) => l.id === expiring.id)).toMatchObject({
          status: "expired",
          expires_at: ninetyDays.toISOString(),
        });
      }
    } finally {
      w.clock.now = was;
      await w.db
        .update(links)
        .set({ expiresAt: new Date(expiring.expires_at as string) })
        .where(at);
    }
  });

  test("the diff endpoint reports added and removed lines", async () => {
    await call(w, "PUT", `/api/v2/admin/resources/${ids["room-doc"]}/draft/en`, "staff", {
      title: "Title room-doc",
      body_markdown: "# room-doc\n\nFirst line.\nSecond line changed.\nThird line.\nFourth line.",
      planned_version: "1.1",
    });
    const toDraft = ok(
      await call(
        w,
        "GET",
        `/api/v2/admin/resources/${ids["room-doc"]}/diff?locale=en&to=draft`,
        "staff",
      ),
    );
    expect(toDraft.added_lines).toBe(2);
    expect(toDraft.removed_lines).toBe(1);
    expect(toDraft.from_label).toBe("v1.0");

    const published = await publish("room-doc");
    const v11 = (published.version as Json).id as string;
    const detail = ok(await call(w, "GET", `/api/v2/admin/resources/${ids["room-doc"]}`, "staff"));
    const v10 = ((detail.resource as Json).versions as Json[]).find((v) => v.version === "1.0")?.id;
    const between = ok(
      await call(
        w,
        "GET",
        `/api/v2/admin/resources/${ids["room-doc"]}/diff?locale=en&from=${v10}&to=${v11}`,
        "staff",
      ),
    );
    expect(between.added_lines).toBe(2);
    expect(between.removed_lines).toBe(1);
    const removed = (between.lines as Json[]).filter((l) => l.type === "remove").map((l) => l.text);
    expect(removed).toEqual(["Second line."]);
  });

  test("a plain member of the organisation is refused the room and everything in it", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const link = ok(
      await call(w, "POST", `${R}/share-links`, "admin", { resource_id: ids["room-doc"] }),
      201,
    ).share_link as Json;
    const tickets = async () =>
      (await w.db.select({ id: schema.support_ticket.id }).from(schema.support_ticket)).length;
    const before = await tickets();
    const question = { subject: "Pricing?", body: "What did the others get?" };
    const attempts: [string, string, unknown?][] = [
      ["GET", R],
      ["GET", `${R}/resources/room-doc`],
      ["GET", `${R}/resources/room-doc/print`],
      ["POST", `${R}/open`, { resource_id: ids["room-doc"] }],
      ["GET", `${R}/share-links`],
      ["POST", `${R}/share-links`, { resource_id: ids["room-doc"] }],
      ["DELETE", `${R}/share-links/${link.id}`],
      ["GET", `${R}/buyer-pack?persona=all`],
      ["POST", `${R}/questions`, question],
    ];
    for (const [method, path, body] of attempts) {
      // A member without the room is told no; someone outside the organisation finds nothing.
      expect([method, path, (await call(w, method, path, "member", body)).status]).toEqual([
        method,
        path,
        403,
      ]);
      expect([method, path, (await call(w, method, path, "outsider", body)).status]).toEqual([
        method,
        path,
        404,
      ]);
    }
    // Nothing was written on the way: the link lives, no ticket was opened, no open counted.
    expect((await call(w, "GET", `/api/v2/r/${link.token}`, null)).status).toBe(200);
    expect(await tickets()).toBe(before);
    const opens = await w.db
      .select({ email: schema.account_resource_open.viewerEmail })
      .from(schema.account_resource_open);
    expect(opens.map((o) => o.email)).not.toContain("member@example.test");
    ok(await call(w, "DELETE", `${R}/share-links/${link.id}`, "admin"));
  });

  test("opens are recorded as seen by, and a room question becomes a support ticket", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const seenBy = async () => {
      const room = ok(await call(w, "GET", R, "admin"));
      const entry = (room.resources as Json[]).find((e) => e.slug === "room-doc");
      return entry?.seen_by as Json[];
    };
    const started = w.clock.now;
    ok(await call(w, "GET", `${R}/resources/room-doc`, "billing"));
    // Closing the reader reports the reading time of the open the GET already counted.
    ok(
      await call(w, "POST", `${R}/open`, "billing", {
        resource_id: ids["room-doc"],
        duration_seconds: 30,
      }),
    );
    // Staff opens are not counted.
    ok(await call(w, "GET", `${R}/resources/room-doc`, "staff"));
    let seen = await seenBy();
    expect(seen.map((s) => s.email)).toEqual(["billing@example.test"]);
    expect(seen[0]).toMatchObject({ open_count: 1, total_duration_seconds: 30 });
    expect(seen[0]?.last_opened_at).toBe(started.toISOString());

    // A long read still belongs to its open: 45 minutes later, reporting 45 minutes.
    w.clock.now = new Date(started.getTime() + 3_600_000);
    ok(await call(w, "GET", `${R}/resources/room-doc`, "billing"));
    w.clock.now = new Date(w.clock.now.getTime() + 45 * 60_000);
    ok(
      await call(w, "POST", `${R}/open`, "billing", {
        resource_id: ids["room-doc"],
        duration_seconds: 2700,
      }),
    );
    seen = await seenBy();
    expect(seen[0]).toMatchObject({ open_count: 2, total_duration_seconds: 2730 });

    // Reading time with no open near it is an open of its own, as before.
    w.clock.now = new Date(w.clock.now.getTime() + 3 * 3_600_000);
    ok(
      await call(w, "POST", `${R}/open`, "billing", {
        resource_id: ids["room-doc"],
        duration_seconds: 20,
      }),
    );
    seen = await seenBy();
    expect(seen[0]).toMatchObject({ open_count: 3, total_duration_seconds: 2750 });
    expect(seen[0]?.last_opened_at).toBe(w.clock.now.toISOString());
    w.clock.now = started;

    const asked = ok(
      await call(w, "POST", `${R}/questions`, "billing", {
        subject: "Where is data stored?",
        body: "Does the pentest summary cover the EU region?",
        resource_slug: "room-doc",
        resource_title: "Title room-doc",
      }),
      201,
    );
    const [ticket] = await w.db
      .select()
      .from(schema.support_ticket)
      .where(eq(schema.support_ticket.id, asked.ticket_id as string));
    expect(ticket?.orgId).toBe(w.orgId);
    expect(ticket?.scope).toBe("account");
    expect(ticket?.subject).toBe("Where is data stored?");
    const context = ticket?.context as { data_room?: { resource_slug?: string } };
    expect(context.data_room?.resource_slug).toBe("room-doc");
  });

  test("staff curate the room: hide a resource, pin a version, add a buyer-committee person", async () => {
    const roomId = ids["room-doc"] as string;
    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/overrides/${roomId}`, "staff", {
        hidden: true,
      }),
    );
    let room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    expect((room.resources as Json[]).some((e) => e.slug === "room-doc")).toBe(false);
    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/overrides/${roomId}`, "staff", {
        hidden: false,
        pinned: true,
        staff_note: "Read this one first",
      }),
    );
    // Another organisation's org_specific resource cannot be curated into this room.
    expect(
      (
        await call(
          w,
          "PUT",
          `/api/v2/admin/orgs/${w.orgId}/data-room/overrides/${ids["org-b-doc"]}`,
          "staff",
          {
            pinned: true,
          },
        )
      ).status,
    ).toBe(404);

    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
        headline: "Your dembrane data room",
        account_lead_name: "Jamie",
        account_lead_email: "jamie@example.test",
      }),
    );
    const person = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/data-room/people`, "staff", {
        email: "admin@example.test",
        name: "Admin",
        labels: ["privacy_ai"],
      }),
      201,
    ).person as Json;
    room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    expect((room.config as Json).headline).toBe("Your dembrane data room");
    expect((room.viewer as Json).default_persona).toBe("privacy_ai");
    // The unsigned offer stays pinned on top; room-doc leads the standard resources.
    const first = (room.resources as Json[]).find((e) => e.entry_kind === "ssot_resource");
    expect(first?.slug).toBe("room-doc");
    expect(first?.staff_note).toBe("Read this one first");

    const catalog = ok(
      await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room/catalog`, "staff"),
    );
    expect((catalog.resources as Json[]).map((r) => r.slug)).not.toContain("secret-doc");
    expect((catalog.engagement as Json).total_opens).toBe(3);

    ok(
      await call(
        w,
        "PATCH",
        `/api/v2/admin/orgs/${w.orgId}/data-room/people/${person.id}`,
        "staff",
        {
          labels: ["it_security"],
        },
      ),
    );
    ok(
      await call(
        w,
        "DELETE",
        `/api/v2/admin/orgs/${w.orgId}/data-room/people/${person.id}`,
        "staff",
      ),
    );
    expect(
      (await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room/catalog`, "member")).status,
    ).toBe(403);
  });

  test("a member brought into the room reads the offers on the shared room page", async () => {
    const before = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "member"));
    expect((before.documents as Json[]).length).toBe(0);
    await w.db.insert(schema.account_room_person).values({
      id: newId(),
      orgId: w.orgId,
      email: "member@example.test",
      name: "member",
      appUserId: w.people.member.appUserId as string,
      labels: ["contract_purchasing"],
      accessGrantedAt: w.clock.now,
    });
    const after = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "member"));
    expect((after.documents as Json[]).length).toBeGreaterThan(0);
    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "member"));
    expect((room.viewer as Json).access).toBe("room");
  });

  test("a member brought into the room ends only the links they made", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const link = async (as: "admin" | "member" | "staff") =>
      (
        ok(await call(w, "POST", `${R}/share-links`, as, { resource_id: ids["room-doc"] }), 201)
          .share_link as Json
      ).id as string;
    const status = async (id: string) =>
      (ok(await call(w, "GET", `${R}/share-links`, "admin")).share_links as Json[]).find(
        (l) => l.id === id,
      )?.status;

    const byAdmin = await link("admin");
    const byStaff = await link("staff");
    const own = await link("member");
    // The links of the admin and of dembrane are not the room member's to end.
    for (const id of [byAdmin, byStaff]) {
      const refused = await call(w, "DELETE", `${R}/share-links/${id}`, "member");
      expect(refused.status).toBe(403);
      expect((refused.data as Json).code).toBe("access.forbidden");
      expect(await status(id)).toBe("active");
    }
    ok(await call(w, "DELETE", `${R}/share-links/${own}`, "member"));
    expect(await status(own)).toBe("revoked");
    // Whoever runs the account, and staff, end any of them.
    ok(await call(w, "DELETE", `${R}/share-links/${byStaff}`, "billing"));
    ok(await call(w, "DELETE", `${R}/share-links/${byAdmin}`, "staff"));
    expect(await status(byStaff)).toBe("revoked");
    expect(await status(byAdmin)).toBe("revoked");
    // Another organisation's link is not found, whoever asks.
    expect((await call(w, "DELETE", `${R}/share-links/${byAdmin}`, "outsider")).status).toBe(404);
    expect((await call(w, "DELETE", `${R}/share-links/${newId()}`, "admin")).status).toBe(404);
  });

  test("who saw a room item is named and labelled like who opened a resource", async () => {
    const itemId = newId();
    await w.db.insert(schema.account_room_item).values({
      id: itemId,
      orgId: w.orgId,
      kind: "link",
      title: "Offerte Q-2026-089",
      externalUrl: "https://example.test/offerte",
    });
    await w.db.insert(schema.account_room_person).values({
      id: newId(),
      orgId: w.orgId,
      email: "inkoop@example.test",
      name: "Fatima El Amrani (Inkoop)",
      labels: ["contract_purchasing", "go_ahead"],
    });
    const view = (viewerEmail: string, durationSeconds: number) => ({
      id: newId(),
      roomItemId: itemId,
      orgId: w.orgId,
      viewerEmail,
      durationSeconds,
      viewedAt: w.clock.now,
    });
    await w.db.insert(schema.account_room_view_event).values([
      // In the room under her address, typed with capitals once.
      view("inkoop@example.test", 40),
      view("Inkoop@Example.test", 20),
      // Not a room person: named by the account.
      view("admin@example.test", 5),
      // Known to nobody.
      view("stranger@elsewhere.test", 1),
    ]);
    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    const entry = (room.resources as Json[]).find((e) => e.id === itemId);
    const seen = ((entry?.seen_by ?? []) as Json[])
      .map((s) => ({
        email: s.email,
        name: s.name,
        labels: s.labels,
        open_count: s.open_count,
        total_duration_seconds: s.total_duration_seconds,
      }))
      .sort((a, b) => String(a.email).localeCompare(String(b.email)));
    expect(seen).toEqual([
      {
        email: "admin@example.test",
        name: "admin",
        labels: [],
        open_count: 1,
        total_duration_seconds: 5,
      },
      {
        email: "inkoop@example.test",
        name: "Fatima El Amrani (Inkoop)",
        labels: ["contract_purchasing", "go_ahead"],
        open_count: 2,
        total_duration_seconds: 60,
      },
      {
        email: "stranger@elsewhere.test",
        name: null,
        labels: [],
        open_count: 1,
        total_duration_seconds: 1,
      },
    ]);
  });

  test("nothing a stranger reads names dembrane's people or where the mirror is kept", async () => {
    const pub = JSON.stringify(ok(await call(w, "GET", "/api/v2/public/resources/pub-doc", null)));
    const room = JSON.stringify(
      ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room/resources/pub-doc`, "admin")),
    );
    for (const wire of [pub, room]) {
      expect(wire).toContain("sha256");
      for (const internal of ["published_by_email", "staff@example.test", "git_mirror", mirrorDir])
        expect(wire).not.toContain(internal);
    }
    // Staff see the mirror's branch and state, never the folder it is in on the server.
    for (const path of ["/api/v2/admin/resources", `/api/v2/admin/resources/${ids["pub-doc"]}`]) {
      const answer = ok(await call(w, "GET", path, "staff"));
      expect(answer.git_mirror).toMatchObject({ enabled: true, repo_dir: null, branch: "main" });
      expect(JSON.stringify(answer)).not.toContain(mirrorDir);
    }
  });

  test("a forwarded link follows the room: what staff hide or pin there holds for the link", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const S = `/api/v2/admin/orgs/${w.orgId}/data-room`;
    const id = await make("link-doc", "room_member");
    const v10 = (await publish("link-doc")).version as Json;
    const share = async (extra: Json = {}) =>
      (
        ok(await call(w, "POST", `${R}/share-links`, "admin", { resource_id: id, ...extra }), 201)
          .share_link as Json
      ).token as string;
    const read = (token: string) => call(w, "GET", `/api/v2/r/${token}`, null);
    const shown = async (token: string) => {
      const data = ok(await read(token));
      return {
        version: (data.version as Json).version,
        history: (data.versions as Json[]).map((v) => v.version),
      };
    };
    const override = async (body: Json) =>
      ok(await call(w, "PUT", `${S}/overrides/${id}`, "staff", body));

    const following = await share();
    expect(await shown(following)).toEqual({ version: "1.0", history: ["1.0"] });
    await call(w, "PUT", `/api/v2/admin/resources/${id}/draft/en`, "staff", {
      title: "Title link-doc",
      body_markdown: "# link-doc\n\nA newer text.",
      planned_version: "1.1",
    });
    w.clock.now = new Date(w.clock.now.getTime() + 60_000);
    await publish("link-doc");
    expect(await shown(following)).toEqual({ version: "1.1", history: ["1.1", "1.0"] });

    // Staff keep this room on 1.0: the link shows 1.0, and says nothing of what came after.
    await override({ pinned_version_id: v10.id });
    expect(await shown(following)).toEqual({ version: "1.0", history: ["1.0"] });
    // A link pinned when it was made keeps its version, whatever the room moves to.
    const pinned = await share({ pin_current_version: true });
    await override({ pinned_version_id: null });
    expect(await shown(following)).toEqual({ version: "1.1", history: ["1.1", "1.0"] });
    expect(await shown(pinned)).toEqual({ version: "1.0", history: ["1.0"] });

    // Hidden from the room is gone for every link to it, the printable page included.
    await override({ hidden: true });
    for (const token of [following, pinned]) {
      expect((await read(token)).status).toBe(404);
      expect((await call(w, "GET", `/api/v2/r/${token}/print`, null)).status).toBe(404);
    }
    await override({ hidden: false });
    expect((await read(following)).status).toBe(200);

    // And so is a resource that is no longer in rooms by default, where staff brought
    // nothing in by hand.
    const optional = await make("optional-doc", "room_member");
    await publish("optional-doc");
    const optionalLink = (
      ok(await call(w, "POST", `${R}/share-links`, "admin", { resource_id: optional }), 201)
        .share_link as Json
    ).token as string;
    expect((await read(optionalLink)).status).toBe(200);
    ok(
      await call(w, "PATCH", `/api/v2/admin/resources/${optional}`, "staff", {
        default_in_room: false,
      }),
    );
    expect((await read(optionalLink)).status).toBe(404);
    ok(await call(w, "PUT", `${S}/overrides/${optional}`, "staff", { hidden: false }));
    expect((await read(optionalLink)).status).toBe(200);
  });

  test("who can read a resource, and where it is published, is a publisher's to change", async () => {
    const published = await make("gate-doc", "staff_only");
    await publish("gate-doc");
    const draft = await make("gate-draft", "staff_only");
    const patch = (as: "key" | "staff", id: string, body: Json) =>
      call(w, "PATCH", `/api/v2/admin/resources/${id}`, as, body);
    const stored = async (id: string) =>
      (await w.db.select().from(schema.resource_item).where(eq(schema.resource_item.id, id)))[0];

    // A key that may edit resources and not publish them, as every staff key is by default.
    const refused: Json[] = [
      { visibility: "public" },
      { visibility: "room_member" },
      { visibility: "org_specific", org_id: w.orgId },
      { org_id: w.otherOrgId },
      { publish_to_trust_page: true },
      { public_section: "legal" },
      { default_in_room: false },
      { contract_signable: true },
      { archived: true },
      // One such change among harmless ones refuses all of them.
      { sort_order: 5, visibility: "public" },
    ];
    for (const body of refused)
      expect([body, (await patch("key", published, body)).status]).toEqual([body, 403]);
    expect(await stored(published)).toMatchObject({
      visibility: "staff_only",
      orgId: null,
      publishToTrustPage: false,
      publicSection: "assessments",
      defaultInRoom: true,
      contractSignable: false,
      archived: false,
      sortOrder: 100,
    });
    expect((await call(w, "GET", "/api/v2/public/resources/gate-doc", null)).status).toBe(404);

    // Sending what a field already holds changes nothing, so it asks for nothing more.
    ok(
      await patch("key", published, {
        visibility: "staff_only",
        archived: false,
        audiences: ["it_security"],
        sort_order: 7,
      }),
    );
    expect(await stored(published)).toMatchObject({ audiences: ["it_security"], sortOrder: 7 });
    // Before anything is published, a resource's room and signing settings are drafting.
    ok(await patch("key", draft, { default_in_room: false, contract_signable: true }));
    // Its visibility is not.
    expect((await patch("key", draft, { visibility: "public" })).status).toBe(403);

    // A publisher changes it, and the audit trail says what changed, from what to what.
    ok(await patch("staff", published, { visibility: "room_member", public_section: "security" }));
    const audit = await w.db
      .select()
      .from(schema.staff_audit_event)
      .where(
        and(
          eq(schema.staff_audit_event.action, "staff.resources.publishing_change"),
          eq(schema.staff_audit_event.targetId, published),
        ),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      permission: "staff:resources_publish",
      staffUserId: w.people.staff.directusUserId,
      detail: {
        changes: [
          { field: "visibility", from: "staff_only", to: "room_member" },
          { field: "public_section", from: "assessments", to: "security" },
        ],
      },
    });
    // The refusals above left no such row: nothing is audited as done that was not done.
    expect(await stored(published)).toMatchObject({ visibility: "room_member" });

    // An organisation that does not exist is not found, on a change and on a new resource.
    expect(
      (await patch("staff", published, { visibility: "org_specific", org_id: newId() })).status,
    ).toBe(404);
    const orphan = await call(w, "POST", "/api/v2/admin/resources", "staff", {
      slug: "orphan-doc",
      resource_type: "assessment",
      visibility: "org_specific",
      org_id: newId(),
      audiences: [],
      initial_draft: { locale: "en", title: "Orphan", body_markdown: "# Orphan" },
    });
    expect(orphan.status).toBe(404);
    expect(await stored(published)).toMatchObject({ visibility: "room_member", orgId: null });
  });

  test("a day that does not exist is refused before a commit or a row is made", async () => {
    const id = await make("dated-doc", "public", { public_section: "assessments" });
    const head = git("rev-parse", "HEAD");
    for (const effective_date of ["2026-99-99", "2026-02-31"]) {
      const refused = await call(w, "POST", `/api/v2/admin/resources/${id}/publish`, "staff", {
        locale: "en",
        effective_date,
      });
      expect([effective_date, refused.status]).toEqual([effective_date, 422]);
    }
    const draft = await call(w, "PUT", `/api/v2/admin/resources/${id}/draft/en`, "staff", {
      title: "Title dated-doc",
      body_markdown: "# dated-doc",
      planned_effective_date: "2026-02-30",
    });
    expect(draft.status).toBe(422);
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(existsSync(join(mirrorDir, "src/content/legal/en/dated-doc.md"))).toBe(false);
    const versions = await w.db
      .select({ id: schema.resource_version.id })
      .from(schema.resource_version)
      .where(eq(schema.resource_version.resourceId, id));
    expect(versions).toHaveLength(0);
    // The same version with a real day is then published and mirrored.
    const published = await publish("dated-doc", { effective_date: "2026-02-28" });
    expect((published.git_mirror_result as Json).mirrored).toBe(true);
    expect(readFileSync(join(mirrorDir, "src/content/legal/en/dated-doc.md"), "utf8")).toContain(
      "effectiveDate: '2026-02-28'",
    );
  });

  test("a published text reaches the site with its tags as text and its links checked", async () => {
    await make(
      "embed-doc",
      "public",
      { public_section: "security" },
      [
        "# Embed",
        "",
        "<script>alert(document.domain)</script> <img src=x onerror=alert(1)>",
        "",
        "[a link](javascript:alert(1)) and [docs](https://dembrane.com/docs)",
        "",
        "```html",
        '<iframe src="https://portal.dembrane.com"></iframe>',
        "```",
      ].join("\n"),
    );
    const published = await publish("embed-doc");
    expect((published.git_mirror_result as Json).mirrored).toBe(true);
    const file = readFileSync(join(mirrorDir, "src/content/legal/en/embed-doc.md"), "utf8");
    expect(file).not.toContain("<script");
    expect(file).not.toContain("<img");
    expect(file).toContain("&lt;script>alert(document.domain)&lt;/script>");
    expect(file).toContain("[a link]\\(javascript:alert(1))");
    expect(file).toContain("[docs](https://dembrane.com/docs)");
    expect(file).toContain('```html\n<iframe src="https://portal.dembrane.com"></iframe>\n```');
    // What echo keeps, and proves with its hash, is the text as it was written.
    const [version] = await w.db
      .select({ body: schema.resource_version.bodyMarkdown })
      .from(schema.resource_version)
      .where(eq(schema.resource_version.resourceId, ids["embed-doc"] as string));
    expect(version?.body).toContain("<script>alert(document.domain)</script>");
  });

  test("a room names one of its own organisation's deals, in an organisation that exists", async () => {
    const S = "/api/v2/admin/orgs";
    const own = newId();
    const foreign = newId();
    await w.db.insert(schema.account_deal).values([
      { id: own, orgId: w.orgId, name: "Testdorp 2027" },
      { id: foreign, orgId: w.otherOrgId, name: "Elders 2027" },
    ]);
    const config = (orgId: string, deal_id: string | null) =>
      call(w, "PUT", `${S}/${orgId}/data-room/config`, "staff", { deal_id });
    expect((await config(w.orgId, foreign)).status).toBe(404);
    expect((await config(w.orgId, newId())).status).toBe(404);
    const [kept] = await w.db
      .select({ dealId: schema.account_room_config.dealId })
      .from(schema.account_room_config)
      .where(eq(schema.account_room_config.orgId, w.orgId));
    expect(kept?.dealId ?? null).toBeNull();
    expect((ok(await config(w.orgId, own)).config as Json).dealId).toBe(own);
    ok(await config(w.orgId, null));
    // An organisation that does not exist is not found, where it was a server error.
    const nowhere = newId();
    expect((await config(nowhere, null)).status).toBe(404);
    expect(
      (
        await call(w, "PUT", `${S}/${nowhere}/data-room/overrides/${ids["room-doc"]}`, "staff", {
          pinned: true,
        })
      ).status,
    ).toBe(404);
  });

  test("reading without sign-in has a ceiling, for an address and for a link", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const link = ok(
      await call(w, "POST", `${R}/share-links`, "admin", { resource_id: ids["pub-doc"] }),
      201,
    ).share_link as Json;
    const from = async (ip: string, path: string) =>
      (await w.app.request(path, { headers: { "x-forwarded-for": ip } })).status;
    const read = (ip: string, rest = "") => from(ip, `/api/v2/r/${link.token}${rest}`);
    const views = async () =>
      (
        await w.db
          .select({ n: schema.account_resource_share_link.viewCount })
          .from(schema.account_resource_share_link)
          .where(eq(schema.account_resource_share_link.id, link.id as string))
      )[0]?.n;

    // One address: 60 reads a minute, the page and its printable copy counted together.
    for (let n = 0; n < 59; n++) expect(await read("198.51.100.1")).toBe(200);
    expect(await read("198.51.100.1", "/print")).toBe(200);
    expect(await read("198.51.100.1")).toBe(429);
    expect(await read("198.51.100.1", "/print")).toBe(429);
    // A refused read is no view, and a token that is none is refused without a lookup.
    expect(await views()).toBe(60);
    expect(await from("198.51.100.9", "/api/v2/r/not-a-token")).toBe(404);
    expect(await from("198.51.100.9", `/api/v2/r/${"x".repeat(44)}`)).toBe(404);

    // One link: 120 a minute, wherever the reads come from.
    for (let n = 0; n < 60; n++) expect(await read("198.51.100.2")).toBe(200);
    expect(await read("198.51.100.3")).toBe(429);
    expect(await views()).toBe(120);

    // The public reader: 120 a minute for one address, and other addresses read on.
    const page = "/api/v2/public/resources/pub-doc";
    for (let n = 0; n < 120; n++) expect(await from("198.51.100.4", page)).toBe(200);
    expect(await from("198.51.100.4", page)).toBe(429);
    expect(await from("198.51.100.5", page)).toBe(200);
  });

  test("a question is the customer's to ask, a few an hour", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const ask = (as: "staff" | "admin" | "billing") =>
      call(w, "POST", `${R}/questions`, as, { subject: "A question", body: "About the room." });
    const tickets = async () =>
      (await w.db.select({ id: schema.support_ticket.id }).from(schema.support_ticket)).length;
    const before = await tickets();
    // Staff looking at the room do not open a ticket in the customer's name.
    const byStaff = await ask("staff");
    expect(byStaff.status).toBe(403);
    expect((byStaff.data as Json).code).toBe("access.forbidden");
    expect(await tickets()).toBe(before);

    for (let n = 0; n < 10; n++) expect((await ask("admin")).status).toBe(201);
    const over = await ask("admin");
    expect(over.status).toBe(429);
    expect((over.data as Json).code).toBe("rate_limit.exceeded");
    // The refused question opened no ticket, and a colleague still asks theirs.
    expect(await tickets()).toBe(before + 10);
    expect((await ask("billing")).status).toBe(201);
  });

  test("data room and admin catalog automatically pull phone, title, bio, and booking link from staff_member_profile", async () => {
    const staffId = w.people.staff.appUserId as string;
    await w.db
      .insert(schema.staff_member_profile)
      .values({
        appUserId: staffId,
        jobTitle: "Co-founder & Account Lead",
        phoneNumber: "+31 6 4120 8891",
        calBookingUrl: "https://cal.com/jorim-dembrane/30min",
        bio: "Helps European public-sector teams run inclusive deliberations with dembrane.",
        activeAccountManager: true,
        updatedBy: staffId,
      })
      .onConflictDoUpdate({
        target: schema.staff_member_profile.appUserId,
        set: {
          jobTitle: "Co-founder & Account Lead",
          phoneNumber: "+31 6 4120 8891",
          calBookingUrl: "https://cal.com/jorim-dembrane/30min",
          bio: "Helps European public-sector teams run inclusive deliberations with dembrane.",
        },
      });

    // Nonexistent account_lead_user_id returns 404; non-https booking_url returns 422.
    expect(
      (
        await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
          account_lead_user_id: newId(),
        })
      ).status,
    ).toBe(404);
    for (const badBookingUrl of ["http://cal.com/insecure", "javascript:alert(1)"]) {
      expect(
        (
          await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
            booking_url: badBookingUrl,
          })
        ).status,
      ).toBe(422);
    }

    // Priority 1: explicit account_lead_user_id pulls full profile automatically.
    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
        account_lead_user_id: staffId,
        account_lead_name: null,
        account_lead_email: null,
        booking_url: null,
      }),
    );

    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    expect(room.config).toMatchObject({
      account_lead_user_id: staffId,
      account_lead_name: "staff",
      account_lead_title: "Co-founder & Account Lead",
      account_lead_email: "staff@example.test",
      account_lead_phone: "+31 6 4120 8891",
      account_lead_bio:
        "Helps European public-sector teams run inclusive deliberations with dembrane.",
      booking_url: "https://cal.com/jorim-dembrane/30min",
    });

    const catalog = ok(
      await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room/catalog`, "staff"),
    );
    expect(catalog.config).toMatchObject({
      account_lead_user_id: staffId,
      account_lead_name: "staff",
      account_lead_title: "Co-founder & Account Lead",
      account_lead_email: "staff@example.test",
      account_lead_phone: "+31 6 4120 8891",
      account_lead_bio:
        "Helps European public-sector teams run inclusive deliberations with dembrane.",
      booking_url: "https://cal.com/jorim-dembrane/30min",
    });

    // Priority 2: clearing account_lead_user_id and matching by case-insensitive email still pulls profile.
    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
        account_lead_user_id: null,
        account_lead_name: null,
        account_lead_email: "STAFF@example.test",
        booking_url: "https://cal.com/custom-override/45min",
      }),
    );
    const byEmail = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    expect(byEmail.config).toMatchObject({
      account_lead_user_id: staffId,
      account_lead_title: "Co-founder & Account Lead",
      account_lead_phone: "+31 6 4120 8891",
      booking_url: "https://cal.com/custom-override/45min",
    });

    // Priority 3: clearing room lead falls back to billing_account.account_manager_id.
    ok(
      await call(w, "PUT", `/api/v2/admin/orgs/${w.orgId}/data-room/config`, "staff", {
        account_lead_user_id: null,
        account_lead_name: null,
        account_lead_email: null,
        booking_url: null,
      }),
    );
    await w.db.insert(schema.billing_account).values({
      id: newId(),
      org_id: w.orgId,
      account_manager_id: staffId,
      tier: "enterprise",
      payment_mode: "invoice",
    });
    const byBillingManager = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/data-room`, "admin"));
    expect(byBillingManager.config).toMatchObject({
      account_lead_user_id: staffId,
      account_lead_title: "Co-founder & Account Lead",
      account_lead_phone: "+31 6 4120 8891",
      booking_url: "https://cal.com/jorim-dembrane/30min",
    });
  });
  test("room readers forget old events and daily totals even before a purge", async () => {
    const R = `/api/v2/orgs/${w.orgId}/data-room`;
    const now = w.clock.now;
    const cutoff = roomActivityCutoff(now);
    expect(roomActivityCutoff(new Date("2028-02-29T11:22:33Z")).toISOString()).toBe(
      "2027-02-28T11:22:33.000Z",
    );
    const email = "admin@example.test";
    const itemId = newId();
    const resourceId = await make("retention-doc", "room_member");
    await publish("retention-doc");
    const oldId = newId();
    await w.db.insert(schema.account_resource_open).values({
      id: oldId,
      orgId: w.orgId,
      resourceId,
      viewerEmail: email,
      openCount: 55,
      firstOpenedAt: cutoff,
      lastOpenedAt: now,
    });
    await w.db.insert(schema.account_room_item).values({
      id: itemId,
      orgId: w.orgId,
      kind: "link",
      title: "Old resource",
      externalUrl: "https://example.test/guide",
      visibleToClient: true,
      viewCount: 1,
      lastViewedAt: cutoff,
      lastViewedByEmail: email,
    });
    await w.db.insert(schema.account_room_view_event).values({
      id: newId(),
      orgId: w.orgId,
      roomItemId: itemId,
      viewerEmail: email,
      viewedAt: cutoff,
    });
    const readers = async (id: string) => {
      const room = ok(await call(w, "GET", R, "admin"));
      const entry = (room.resources as Json[]).find((e) => e.id === id);
      if (!entry) throw new Error("Missing test document");
      return (entry.seen_by as Json[]).filter((s) => s.email === email);
    };
    expect(await readers(itemId)).toEqual([]);
    expect(await readers(resourceId)).toEqual([]);
    const open = () => call(w, "GET", `${R}/resources/retention-doc`, "admin");
    try {
      w.clock.now = new Date("2027-05-01T23:59:30.000Z");
      ok(await open());
      w.clock.now = new Date("2027-05-02T00:00:30.000Z");
      ok(
        await call(w, "POST", `${R}/open`, "admin", {
          resource_id: resourceId,
          duration_seconds: 60,
        }),
      );
      expect(await readers(resourceId)).toMatchObject([
        { open_count: 1, total_duration_seconds: 60 },
      ]);
      ok(await open());
      expect(await readers(resourceId)).toMatchObject([
        { open_count: 2, total_duration_seconds: 60 },
      ]);
      w.clock.now = new Date("2028-05-01T23:59:30.000Z");
      expect(await readers(resourceId)).toMatchObject([
        { open_count: 1, total_duration_seconds: 0 },
      ]);
      await purgeRoomActivity(w.db, w.clock.now);
      await purgeRoomActivity(w.db, w.clock.now);
      expect(await readers(resourceId)).toMatchObject([{ open_count: 1 }]);
      const {
        account_resource_open: ro,
        account_room_item: items,
        account_room_view_event: ev,
      } = schema;
      expect(await w.db.select().from(ro).where(eq(ro.id, oldId))).toHaveLength(0);
      expect(await w.db.select().from(ev).where(eq(ev.roomItemId, itemId))).toHaveLength(0);
      expect((await w.db.select().from(items).where(eq(items.id, itemId)))[0]).toMatchObject({
        viewCount: 0,
        lastViewedAt: null,
        lastViewedByEmail: null,
      });
    } finally {
      w.clock.now = now;
    }
  });
});
