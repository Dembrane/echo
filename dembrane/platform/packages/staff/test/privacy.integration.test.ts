import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Writable } from "node:stream";
import { DrizzleStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { PlatformError, unzip } from "@dembrane/core";
import { createDb, createTestDatabase, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { createLogger } from "@dembrane/observability";
import { FilesystemStorage } from "@dembrane/storage";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";
import { AUTHOR_COLUMNS, GrantError, privacyRoutes, staffGrants } from "../src";

// A scratch database per run: TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_privacy_${process.pid}`;

const n = (prefix: string, i: number) =>
  `${prefix}000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const ROLE_ADMIN = n("e0", 1);
const ROLE_BASIC = n("e0", 2);
const STAFF = { id: n("d0", 1), app: n("a0", 1), email: "staff@dembrane.com" };
const ALICE = { id: n("d0", 2), app: n("a0", 2), email: "alice@example.com" };
const BOB = { id: n("d0", 3), app: n("a0", 3), email: "bob@example.com" };
const CAROL = { id: n("d0", 4), app: n("a0", 4), email: "carol@dembrane.com" };
// Left Org B: what he made there is that organisation's, not his to be handed.
const DAVE = { id: n("d0", 5), app: n("a0", 5), email: "dave@example.com" };
// Added to a data room and never made an account: known by that row alone.
const BUYER = { room: n("f1", 3), email: "buyer@prospect.test" };
const ORG_A = n("b0", 1);
const ORG_B = n("b0", 2);
const WS_A = n("c0", 1);
const WS_B = n("c0", 2);
const P_ALICE = n("f0", 1);
const P_BOB = n("f0", 2);
const C_OWN = n("c1", 1);
const C_PART = n("c1", 2);
const P_DAVE = n("f0", 3);
const P_DAVE_OWN = n("f0", 4);
const C_DAVE_PROJECT = n("c1", 3);
const C_DAVE_PART = n("c1", 4);
const ROOM_ALICE_BY_EMAIL = n("f1", 1);
const ROOM_ALICE_BY_ACCOUNT = n("f1", 2);
const ROOM_BOB = n("f1", 4);
const RESOURCE = n("f2", 1);
const LINK_TO_ALICE = n("f3", 1);
const LINK_BY_ALICE = n("f3", 2);
const FIELD_PERSON = n("f4", 1);
const FIELD_ORG = n("f4", 2);
const CHAT_PRIVATE = n("c3", 1);
const CHAT_SHARED = n("c3", 2);
const DOC = n("d1", 1);
const SIG = n("d2", 1);
const AVATAR = n("d3", 1);
const ANN = n("d4", 1);
const T_ALICE = n("e1", 1);
// The page, browser, pages visited before and what the ticket is about: all hers.
const ALICE_CONTEXT = {
  page_url: "https://dashboard.test/en-US/settings",
  client: { locale: "en-US" },
  trail: {
    pages: [{ path: "/settings/account", at: "2026-09-05T09:58:00.000Z" }],
    errors: [{ code: "auth.invite_failed", at: "2026-09-05T09:59:00.000Z", path: "/settings" }],
  },
  about: { kind: "project", id: "0199a1bd-0000-7000-8000-0000000000e1", path: "/w/x/projects/y" },
};
const T_BOB = n("e1", 2);
// A question Alice raised before tickets named a requester: no requester, opened by her.
const T_ALICE_ALONE = n("e1", 3);
const shot = (ticket: string, message: string, name: string) => ({
  key: `support/${ticket}/${message}/0-${name}`,
  filename: name,
  content_type: "image/png",
  size: 3,
});
// Alice's own, staff's on her ticket, hers on Bob's ticket: erased. Bob's own: kept.
const SHOTS = {
  aliceOwn: shot(T_ALICE, n("e2", 1), "invite.png"),
  staffOnAlice: shot(T_ALICE, n("e2", 2), "resent.png"),
  aliceOnBob: shot(T_BOB, n("e2", 5), "same.png"),
  bobOwn: shot(T_BOB, n("e2", 4), "slow.png"),
  staffOnAliceAlone: shot(T_ALICE_ALONE, n("e2", 7), "answer.png"),
};
// Staff notices with Alice as actor: the two onboarding ones quote her answers.
const N_FOLLOWUP = n("d6", 1);
const N_PROBLEM = n("d6", 2);
const N_OTHER = n("d6", 3);
const N_BOB_PROBLEM = n("d6", 4);
const N_PARTNER = n("d6", 5);

const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

run("data subject export and erasure against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;
  let files: FilesystemStorage;
  let as: Signed = {
    appUserId: STAFF.app,
    directusUserId: STAFF.id,
    isStaff: true,
    staffConfirmed: true,
    staffPolicies: STAFF_POLICIES,
  };
  const db = () => database.db;

  const call = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 4 });
    const root = mkdtempSync(join(tmpdir(), "privacy-"));
    files = new FilesystemStorage(join(root, "files"), "http://files.test");
    const audio = new FilesystemStorage(join(root, "audio"), "http://audio.test", "/_audio");
    await seed(db(), files, audio);

    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("principal", as);
      c.set("requestId", "req-1");
      await next();
    });
    app.route(
      "/",
      privacyRoutes({
        db: db(),
        staffAudit: new DrizzleStaffAudit(db()),
        files,
        audio,
        audioKeyOf: (path) => path.replace("https://audio.test/bucket/", ""),
        logger,
      }),
    );
    app.onError((err, c) =>
      c.json({ detail: err.message }, (err instanceof PlatformError ? err.status : 500) as 400),
    );
  });

  afterAll(async () => {
    await database?.close();
    const a = postgres(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("the author columns list is every no-action reference to directus_users", async () => {
    const rows = await db().execute<{ t: string; c: string }>(sql`
      select c.conrelid::regclass::text as t, a.attname as c
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where c.contype = 'f' and c.confrelid = 'directus_users'::regclass
        and c.confdeltype in ('a', 'r') and c.conrelid <> 'directus_users'::regclass
      order by 1, 2`);
    const key = (t: string, c: string) => `${t}.${c}`;
    expect([...rows].map((r) => key(r.t, r.c)).sort()).toEqual(
      AUTHOR_COLUMNS.map(([t, c]) => key(t, c)).sort(),
    );
  });

  test("only staff: a non-staff caller learns nothing about the address", async () => {
    as = { appUserId: BOB.app, directusUserId: BOB.id, isStaff: false };
    expect((await call("/api/v2/admin/people/export", { email: ALICE.email })).status).toBe(403);
    expect((await call("/api/v2/admin/people/export", { email: "no@one.test" })).status).toBe(403);
    as = {
      appUserId: STAFF.app,
      directusUserId: STAFF.id,
      isStaff: true,
      staffConfirmed: true,
      staffPolicies: STAFF_POLICIES,
    };
    expect((await call("/api/v2/admin/people/export", { email: "no@one.test" })).status).toBe(404);
  });

  test("export: one zip in the file bucket with every section, no secrets, audited by id", async () => {
    const res = await call("/api/v2/admin/people/export", { email: "Alice@Example.com" });
    expect(res.status).toBe(201);
    const out = (await res.json()) as {
      key: string;
      files: string[];
      counts: Record<string, number>;
      download_url: string;
    };
    expect(out.key).toStartWith(`exports/people/${ALICE.id}/`);
    expect(out.files).toEqual([
      "README.md",
      "manifest.json",
      "account.json",
      "memberships.json",
      "projects.json",
      "conversations.json",
      `transcripts/${C_PART}.txt`,
      "chats.json",
      "data_room.json",
      "documents.json",
      `documents/${DOC}-signed.pdf`,
      "activity.json",
      "assistant.json",
      "invites.json",
    ]);
    const blob = await files.get(out.key);
    const entries = new Map(
      unzip(new Uint8Array(await (blob as Blob).arrayBuffer())).map((e) => [
        e.name,
        new TextDecoder().decode(e.data),
      ]),
    );
    const account = JSON.parse(entries.get("account.json") as string);
    expect(account.user.email).toBe(ALICE.email);
    expect(account.user.password).toBeUndefined();
    expect(account.user.tfa_secret).toBeUndefined();
    expect(JSON.stringify(account)).not.toContain("secret-session-token");
    // Only the conversation she took part in: her words and her voice.
    const conversations = JSON.parse(entries.get("conversations.json") as string);
    expect(conversations.map((c: { id: string }) => c.id)).toEqual([C_PART]);
    expect(conversations[0].merged_transcript).toBeUndefined();
    expect(conversations[0].audio_download_url).toContain("audio-conversations/alice-voice.mp3");
    expect(entries.get(`transcripts/${C_PART}.txt`)).toBe("Alice answered.\n");
    // What someone else recorded in her project is theirs: no name, transcript or audio link.
    const everything = [...entries.values()].join("\n");
    for (const theirs of ["Someone", "First words.", "Second words.", "own.mp3", C_OWN])
      expect([theirs, everything.includes(theirs)]).toEqual([theirs, false]);
    // She still belongs to Org A, so the project she created there is listed.
    const projects = JSON.parse(entries.get("projects.json") as string);
    expect(projects.map((x: { id: string }) => x.id)).toEqual([P_ALICE]);
    const documents = JSON.parse(entries.get("documents.json") as string);
    expect(documents.signatures[0].typedName).toBe("Alice Owner");
    expect(documents.signatures[0].signedPdfKey).toBeUndefined();
    expect(entries.get(`documents/${DOC}-signed.pdf`)).toBe("%PDF-signed");
    expect(documents.support_tickets).toEqual([
      {
        number: 101,
        subject: "Invites never arrive",
        status: "waiting_on_customer",
        created_at: "2026-09-05T10:00:00.000Z",
        context: ALICE_CONTEXT,
      },
      {
        number: 103,
        subject: "Old question from Alice",
        status: "waiting_on_customer",
        created_at: "2026-09-07T10:00:00.000Z",
        context: {},
      },
    ]);
    expect(documents.support_ticket_messages).toEqual([
      {
        id: n("e2", 1),
        ticket_number: 101,
        body: "The invite never arrives.",
        created_at: "2026-09-05T10:00:00.000Z",
        attachments: [{ filename: "invite.png", content_type: "image/png", size: 3 }],
      },
      {
        id: n("e2", 5),
        ticket_number: 102,
        body: "Same here.",
        created_at: "2026-09-06T11:00:00.000Z",
        attachments: [{ filename: "same.png", content_type: "image/png", size: 3 }],
      },
      {
        id: n("e2", 12),
        ticket_number: 103,
        body: "How do I add a seat?",
        created_at: "2026-09-07T10:00:00.000Z",
        attachments: [],
      },
    ]);
    expect(documents.account_ticket_messages).toBeUndefined();
    // Her private chat with its messages; the shared one listed without what colleagues wrote.
    const chats = JSON.parse(entries.get("chats.json") as string);
    expect(
      chats.map((c: { id: string; messages: { text: string }[] | null }) => [
        c.id,
        c.messages?.map((m) => m.text) ?? null,
      ]),
    ).toEqual([
      [CHAT_PRIVATE, ["mine"]],
      [CHAT_SHARED, null],
    ]);
    expect(everything).not.toContain("ours");
    // The data rooms she was added to, what she opened, and the link she forwarded, without
    // the address she sent it to.
    const room = JSON.parse(entries.get("data_room.json") as string);
    expect(room.people.map((x: { org_name: string }) => x.org_name).sort()).toEqual([
      "Org A",
      "Org B",
    ]);
    expect(room.opens).toHaveLength(1);
    expect(room.opens[0]).toMatchObject({ open_count: 3, total_duration_seconds: 120 });
    expect(room.share_links).toHaveLength(1);
    expect(everything).not.toContain("legal@lawfirm.test");
    expect(out.counts.signatures).toBe(1);
    expect(out.counts.data_room_contacts).toBe(2);

    const [row] = await db()
      .select()
      .from(schema.staff_audit_event)
      .where(eq(schema.staff_audit_event.action, "person.export"));
    expect(row?.targetId).toBe(ALICE.id);
    expect(JSON.stringify(row?.detail)).not.toContain(ALICE.email);
  });

  test("export: what a person made in an organisation they left stays with that organisation", async () => {
    const res = await call("/api/v2/admin/people/export", { email: DAVE.email });
    expect(res.status).toBe(201);
    const out = (await res.json()) as { key: string; files: string[] };
    const blob = await files.get(out.key);
    const entries = new Map(
      unzip(new Uint8Array(await (blob as Blob).arrayBuffer())).map((e) => [
        e.name,
        new TextDecoder().decode(e.data),
      ]),
    );
    // That he was a member, and until when, is his own history.
    const memberships = JSON.parse(entries.get("memberships.json") as string);
    expect(memberships.orgs).toHaveLength(1);
    expect(memberships.orgs[0].deleted_at).not.toBeNull();
    // Of the two projects he created, only the one outside any organisation is his.
    const projects = JSON.parse(entries.get("projects.json") as string);
    expect(projects.map((x: { id: string }) => x.id)).toEqual([P_DAVE_OWN]);
    // The conversation he took part in, not the one a citizen recorded in his old project.
    const conversations = JSON.parse(entries.get("conversations.json") as string);
    expect(conversations.map((c: { id: string }) => c.id)).toEqual([C_DAVE_PART]);
    expect(out.files.filter((f) => f.startsWith("transcripts/"))).toEqual([
      `transcripts/${C_DAVE_PART}.txt`,
    ]);
    // No chat from the organisation he left, private or shared.
    expect(out.files).not.toContain("chats.json");
    // His thumbs-down and what he wrote about it are his; the AI answer he rated quoted the
    // project, and stays with it. In his own project the answer comes along.
    const assistant = JSON.parse(entries.get("assistant.json") as string);
    expect(
      assistant.feedback.map(
        (f: { comment: string; response_snapshot: string | null; context: unknown }) => [
          f.comment,
          f.response_snapshot,
          f.context,
        ],
      ),
    ).toEqual([
      ["Dave: this quote is wrong", null, null],
      ["Dave: good summary", "A summary of my own notes.", { chat: "own" }],
    ]);
    const everything = [...entries.values()].join("\n");
    for (const theirs of [
      "citizen@example.test",
      "Citizen Jansen",
      "The citizen spoke.",
      "citizen.mp3",
      "Org B listening",
      "what the citizen said",
      "a colleague wrote this",
      "the citizen told us",
      C_DAVE_PROJECT,
    ])
      expect([theirs, everything.includes(theirs)]).toEqual([theirs, false]);
  });

  test("a buyer known only from a data room is found, exported and erased", async () => {
    expect(
      (await call("/api/v2/admin/people/export", { email: "nobody@prospect.test" })).status,
    ).toBe(404);
    const exported = await call("/api/v2/admin/people/export", { email: "Buyer@Prospect.test" });
    expect(exported.status).toBe(201);
    const out = (await exported.json()) as { key: string; files: string[] };
    // The room row's id stands in for a user id, in the path and on the audit trail.
    expect(out.key).toStartWith(`exports/people/${BUYER.room}/`);
    // The room's data, and the staff trail of this very request.
    expect(out.files).toEqual(["README.md", "manifest.json", "data_room.json", "activity.json"]);
    const zip = unzip(new Uint8Array(await ((await files.get(out.key)) as Blob).arrayBuffer()));
    const room = JSON.parse(
      new TextDecoder().decode(zip.find((e) => e.name === "data_room.json")?.data),
    );
    expect(room.people).toHaveLength(1);
    expect(room.people[0]).toMatchObject({ name: "Bea Buyer", labels: ["contract_purchasing"] });
    expect(room.opens).toHaveLength(1);
    expect(room.item_views).toHaveLength(1);

    const plan = (await (
      await call("/api/v2/admin/people/erase", { email: BUYER.email })
    ).json()) as { status: string; user_id: string; removes: { data_room_contacts: number } };
    expect(plan).toMatchObject({ status: "dry_run", user_id: BUYER.room });
    expect(plan.removes.data_room_contacts).toBe(1);

    const res = await call("/api/v2/admin/people/erase", {
      email: BUYER.email,
      dry_run: false,
      confirm_email: BUYER.email,
    });
    expect(res.status).toBe(200);
    const db0 = database.client;
    const left = async (table: string, where: string) =>
      Number((await db0.unsafe(`select count(*)::int as n from ${table} where ${where}`))[0]?.n);
    expect(await left("account_room_person", `id = '${BUYER.room}'`)).toBe(0);
    expect(await left("account_resource_open", `viewer_email = '${BUYER.email}'`)).toBe(0);
    expect(await left("account_room_view_event", `viewer_email = '${BUYER.email}'`)).toBe(0);
    expect(await left("staff_field_value", `entity_id = '${BUYER.room}'`)).toBe(0);
    expect(await files.exists(out.key)).toBe(false);
    // Gone, so not found any more; and someone else's room row was not touched.
    expect((await call("/api/v2/admin/people/export", { email: BUYER.email })).status).toBe(404);
    expect(await left("account_room_person", `id = '${ROOM_BOB}'`)).toBe(1);
    const trail = await db()
      .select({ action: schema.staff_audit_event.action })
      .from(schema.staff_audit_event)
      .where(eq(schema.staff_audit_event.targetId, BUYER.room));
    expect(trail.map((t) => t.action).sort()).toEqual([
      "person.erase",
      "person.erase.plan",
      "person.export",
    ]);
  });

  test("someone known only by an address is found for their request, and erased", async () => {
    // None of them has an account or a place in a data room: an attendee of a training, the
    // address an organisation's invoices go to, a workspace's data owner, and a reader the
    // email ledgers name. Each used to be answered "no such person".
    const ATTENDEE = { id: n("f5", 1), email: "attendee@extern.test" };
    const FINANCE = { email: "finance@klant.test" };
    const OWNER = { email: "fg@klant.test" };
    const READER = { id: n("f5", 4), email: "lezer@klant.test" };
    const s = schema;
    await db()
      .insert(s.training_offering)
      .values({ id: n("f5", 9), name: "Facilitation basics", slug: "facilitation-basics" });
    await db()
      .insert(s.training_session)
      .values({
        id: n("f5", 8),
        offering_id: n("f5", 9),
        title: "Facilitation basics, December",
        starts_at: "2026-12-15T09:00:00.000Z",
        ends_at: "2026-12-15T11:00:00.000Z",
      });
    await db()
      .insert(s.training_attendance)
      .values({
        id: ATTENDEE.id,
        session_id: n("f5", 8),
        email: "Attendee@Extern.test",
        name: "Ann Tendee",
      });
    await db()
      .update(s.billing_account)
      .set({ billing_email: FINANCE.email })
      .where(eq(s.billing_account.id, n("ba", 2)));
    await db()
      .update(s.workspace)
      .set({ data_owner_email: OWNER.email })
      .where(eq(s.workspace.id, WS_B));
    await db()
      .insert(s.email_consent_event)
      .values({
        id: READER.id,
        emailHash: "h".repeat(64),
        email: READER.email,
        topic: "product_updates",
        action: "opt_out",
        legalBasis: "explicit_consent",
        source: "unsubscribe_page",
      });
    const db0 = database.client;
    const left = async (table: string, where: string) =>
      Number((await db0.unsafe(`select count(*)::int as n from ${table} where ${where}`))[0]?.n);

    // Found, under the id of the row that names them.
    const planOf = async (email: string) =>
      (await (await call("/api/v2/admin/people/erase", { email })).json()) as {
        status: string;
        user_id: string;
      };
    expect(await planOf(ATTENDEE.email)).toMatchObject({ status: "dry_run", user_id: ATTENDEE.id });
    expect(await planOf(FINANCE.email)).toMatchObject({ status: "dry_run", user_id: n("ba", 2) });
    expect(await planOf(OWNER.email)).toMatchObject({ status: "dry_run", user_id: WS_B });
    expect(await planOf(READER.email)).toMatchObject({ status: "dry_run", user_id: READER.id });
    expect((await call("/api/v2/admin/people/export", { email: ATTENDEE.email })).status).toBe(201);

    // Erased: the row or the address goes, and what it stood beside stays.
    for (const email of [ATTENDEE.email, FINANCE.email, OWNER.email, READER.email]) {
      const res = await call("/api/v2/admin/people/erase", {
        email,
        dry_run: false,
        confirm_email: email,
      });
      expect([email, res.status]).toEqual([email, 200]);
      expect([email, (await call("/api/v2/admin/people/export", { email })).status]).toEqual([
        email,
        404,
      ]);
    }
    expect(await left("training_attendance", `id = '${ATTENDEE.id}'`)).toBe(0);
    expect(await left("training_session", `id = '${n("f5", 8)}'`)).toBe(1);
    expect(await left("billing_account", `id = '${n("ba", 2)}' and billing_email is null`)).toBe(1);
    expect(await left("workspace", `id = '${WS_B}' and data_owner_email is null`)).toBe(1);
    expect(await left("email_consent_event", `id = '${READER.id}' and email is null`)).toBe(1);
    // An address nobody holds is still not found.
    expect(
      (await call("/api/v2/admin/people/export", { email: "nobody@nowhere.test" })).status,
    ).toBe(404);
  });

  test("erase: a dry run by default; refuses staff and the last admin of an organisation", async () => {
    const plan = (await (
      await call("/api/v2/admin/people/erase", { email: ALICE.email })
    ).json()) as {
      status: string;
      removes: {
        support_tickets: number;
        support_ticket_messages: number;
        data_room_contacts: number;
      };
      keeps: { signatures: number };
      sole_admin_orgs: unknown[];
    };
    expect(plan.status).toBe("dry_run");
    expect(plan.removes.data_room_contacts).toBe(2);
    expect(plan.keeps.signatures).toBe(1);
    expect(plan.removes.support_tickets).toBe(2);
    expect(plan.removes.support_ticket_messages).toBe(7);
    expect(plan.sole_admin_orgs).toEqual([]);
    expect(
      await db().select().from(schema.auth_user).where(eq(schema.auth_user.id, ALICE.id)),
    ).toHaveLength(1);

    const staff = await call("/api/v2/admin/people/erase", {
      email: STAFF.email,
      dry_run: false,
      confirm_email: STAFF.email,
    });
    expect(staff.status).toBe(409);
    const bob = await call("/api/v2/admin/people/erase", {
      email: BOB.email,
      dry_run: false,
      confirm_email: BOB.email,
    });
    expect(bob.status).toBe(409);
    expect(((await bob.json()) as { detail: string }).detail).toContain("Org B");
    const unconfirmed = await call("/api/v2/admin/people/erase", {
      email: ALICE.email,
      dry_run: false,
    });
    expect(unconfirmed.status).toBe(400);
  });

  test("erase: the account goes; signatures, shared work and audit rows stay", async () => {
    const exportKey = (
      await db()
        .select({ detail: schema.staff_audit_event.detail })
        .from(schema.staff_audit_event)
        .where(eq(schema.staff_audit_event.action, "person.export"))
    )[0]?.detail as { key: string };
    const res = await call("/api/v2/admin/people/erase", {
      email: ALICE.email,
      dry_run: false,
      confirm_email: ALICE.email.toUpperCase(),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { files_deleted: number }).files_deleted).toBe(6);

    const count = async (q: string) =>
      Number(([...(await db().execute<{ n: number }>(sql.raw(q)))][0] as { n: number }).n);
    const gone = [
      `select count(*) n from directus_users where id = '${ALICE.id}'`,
      `select count(*) n from auth_user where id = '${ALICE.id}'`,
      `select count(*) n from auth_session where user_id = '${ALICE.id}'`,
      `select count(*) n from app_user where id = '${ALICE.app}'`,
      `select count(*) n from org_membership where user_id = '${ALICE.app}'`,
      `select count(*) n from project_chat where id = '${CHAT_PRIVATE}'`,
      `select count(*) n from agent_grant where app_user_id = '${ALICE.app}'`,
      `select count(*) n from agent_token`,
      `select count(*) n from announcement_activity where user_id = '${ALICE.id}'`,
      `select count(*) n from directus_files where id = '${AVATAR}'`,
      `select count(*) n from org_invite where email = '${ALICE.email}'`,
      `select count(*) n from support_ticket where requester_user_id = '${ALICE.id}'`,
      `select count(*) n from support_ticket where '${ALICE.id}' in (opened_by, assignee_user_id)`,
      `select count(*) n from support_ticket_message where author_user_id = '${ALICE.id}'`,
      `select count(*) n from support_ticket_message where id = '${n("e2", 6)}'`,
      `select count(*) n from support_ticket_message where ticket_id = '${T_ALICE}'`,
      `select count(*) n from support_ticket where id = '${T_ALICE_ALONE}'`,
      `select count(*) n from support_ticket where subject like '%Alice%'`,
      `select count(*) n from support_ticket_message where ticket_id = '${T_ALICE_ALONE}'`,
      // The data rooms' copy of her: the rows she was added with, by address and by account,
      // what she opened, the custom fields staff kept on her, and her address on links.
      `select count(*) n from account_room_person where id in ('${ROOM_ALICE_BY_EMAIL}', '${ROOM_ALICE_BY_ACCOUNT}')`,
      `select count(*) n from account_room_person where lower(email) = '${ALICE.email}'`,
      `select count(*) n from account_resource_open where lower(viewer_email) = '${ALICE.email}'`,
      `select count(*) n from staff_field_value where entity_id in ('${ALICE.app}', '${ROOM_ALICE_BY_EMAIL}')`,
      `select count(*) n from account_resource_share_link where lower(recipient_hint_email) = '${ALICE.email}' or lower(created_by_email) = '${ALICE.email}'`,
      `select count(*) n from account_room_config where lower(account_lead_email) = '${ALICE.email}' or account_lead_name = 'Alice Owner'`,
    ];
    for (const q of gone) expect([q, await count(q)]).toEqual([q, 0]);
    const kept = [
      `select count(*) n from account_signature where id = '${SIG}'`,
      `select count(*) n from account_document where id = '${DOC}'`,
      `select count(*) n from project_chat where id = '${CHAT_SHARED}' and user_created is null`,
      `select count(*) n from project where id = '${P_ALICE}' and directus_user_id is null`,
      `select count(*) n from conversation where id = '${C_PART}'`,
      `select count(*) n from announcement where id = '${ANN}' and user_created is null`,
      `select count(*) n from staff_audit_event where target_id = '${ALICE.id}'`,
      `select count(*) n from support_ticket where id = '${T_BOB}' and requester_user_id = '${BOB.id}'`,
      `select count(*) n from support_ticket_message where ticket_id = '${T_BOB}' and author_user_id = '${BOB.id}'`,
      // A ticket the erase changed moves on, so a staff tab opened before cannot write over it.
      `select count(*) n from support_ticket where id = '${T_BOB}' and version > 0 and not (context ? 'staff_translation')`,
      // The links themselves stay, and so does everything the rooms hold about other people.
      `select count(*) n from account_resource_share_link where id = '${LINK_TO_ALICE}' and recipient_hint_email is null and created_by_email = '${BOB.email}'`,
      `select count(*) n from account_resource_share_link where id = '${LINK_BY_ALICE}' and created_by_email is null and recipient_hint_email = 'legal@lawfirm.test'`,
      `select count(*) n from account_room_person where id = '${ROOM_BOB}'`,
      `select count(*) n from account_resource_open where viewer_email = '${BOB.email}'`,
      `select count(*) n from staff_field_value where entity_id = '${BOB.app}'`,
      `select count(*) n from staff_field_value where field_id = '${FIELD_ORG}' and entity_id = '${ORG_A}'`,
      `select count(*) n from account_room_config where org_id = '${ORG_A}' and account_lead_email = '${BOB.email}' and account_lead_name = 'Bob'`,
      `select count(*) n from account_room_config where org_id = '${ORG_B}' and account_lead_email is null and account_lead_name is null and headline = 'Welcome'`,
    ];
    for (const q of kept) expect([q, (await count(q)) > 0]).toEqual([q, true]);
    expect(await files.exists(exportKey.key)).toBe(false);
    expect(await files.exists("avatar.png")).toBe(false);
    expect(await files.exists("signed/doc.pdf")).toBe(true);
    for (const [who, a] of Object.entries(SHOTS))
      expect([who, await files.exists(a.key)]).toEqual([who, who === "bobOwn"]);
  });

  test("erase: a former staff member's questions to customers and internal tickets stay; only their messages go", async () => {
    const former = { id: n("d0", 7), email: "former@dembrane.com" };
    const toBob = n("e1", 4);
    const internal = n("e1", 5);
    await db()
      .insert(schema.directus_users)
      .values({ id: former.id, email: former.email, role: ROLE_BASIC });
    await db()
      .insert(schema.support_ticket)
      .values([
        {
          id: toBob,
          orgId: ORG_B,
          subject: "About your invoice",
          source: "staff",
          openedBy: former.id,
        },
        {
          id: internal,
          kind: "internal",
          scope: "internal",
          subject: "Check the exports",
          source: "staff",
          openedBy: former.id,
        },
      ]);
    const mine = { authorUserId: former.id, fromStaff: true };
    await db()
      .insert(schema.support_ticket_message)
      .values([
        { id: n("e2", 8), ticketId: toBob, ...mine, body: "We noticed your invoice." },
        { id: n("e2", 9), ticketId: toBob, authorUserId: BOB.id, body: "Here are my details." },
        { id: n("e2", 10), ticketId: internal, ...mine, body: "The exports look stuck." },
        {
          id: n("e2", 11),
          ticketId: internal,
          authorUserId: STAFF.id,
          fromStaff: true,
          body: "On it.",
        },
      ]);
    const exported = (await (
      await call("/api/v2/admin/people/export", { email: former.email })
    ).json()) as { key: string };
    const zip = unzip(
      new Uint8Array(await ((await files.get(exported.key)) as Blob).arrayBuffer()),
    );
    const documents = JSON.parse(
      new TextDecoder().decode(zip.find((e) => e.name === "documents.json")?.data),
    );
    expect(documents.support_tickets).toEqual([]);
    const plan = (await (
      await call("/api/v2/admin/people/erase", { email: former.email })
    ).json()) as {
      removes: { support_tickets: number; support_ticket_messages: number };
    };
    expect(plan.removes).toMatchObject({ support_tickets: 0, support_ticket_messages: 2 });
    const res = await call("/api/v2/admin/people/erase", {
      email: former.email,
      dry_run: false,
      confirm_email: former.email,
    });
    expect(res.status).toBe(200);
    const db0 = database.client;
    const tickets =
      await db0`select id, opened_by from support_ticket where id in ${db0([toBob, internal])} order by id`;
    expect(tickets.map((t) => [t.id, t.opened_by])).toEqual([
      [toBob, null],
      [internal, null],
    ]);
    const left =
      await db0`select id from support_ticket_message where ticket_id in ${db0([toBob, internal])} order by id`;
    expect(left.map((m) => m.id)).toEqual([n("e2", 9), n("e2", 11)]);
  });

  test("while support_request lives, a person's rows there are exported and erased", async () => {
    const eve = { id: n("d0", 6), app: n("a0", 6), email: "eve@example.com" };
    await db()
      .insert(schema.directus_users)
      .values({ id: eve.id, email: eve.email, role: ROLE_BASIC });
    await db().insert(schema.auth_user).values({ id: eve.id, name: "Eve", email: eve.email });
    await db()
      .insert(schema.app_user)
      .values({ id: eve.app, directus_user_id: eve.id, email: eve.email });
    const db0 = database.client;
    try {
      await db0`insert into support_request (id, directus_user_id, app_user_id, message, created_at) values
        (${n("5e", 1)}, ${eve.id}, null, 'by directus id', '2026-08-01T10:00:00Z'),
        (${n("5e", 2)}, null, ${eve.app}, 'by app id', '2026-08-02T10:00:00Z'),
        (${n("5e", 3)}, ${BOB.id}, null, 'someone else', '2026-08-03T10:00:00Z')`;
      const exported = (await (
        await call("/api/v2/admin/people/export", { email: eve.email })
      ).json()) as { key: string };
      const zip = unzip(
        new Uint8Array(await ((await files.get(exported.key)) as Blob).arrayBuffer()),
      );
      const assistant = JSON.parse(
        new TextDecoder().decode(zip.find((e) => e.name === "assistant.json")?.data),
      );
      expect(assistant.support_requests.map((r: { message: string }) => r.message)).toEqual([
        "by directus id",
        "by app id",
      ]);
      const res = await call("/api/v2/admin/people/erase", {
        email: eve.email,
        dry_run: false,
        confirm_email: eve.email,
      });
      expect(res.status).toBe(200);
      expect((await db0`select message from support_request`).map((r) => r.message)).toEqual([
        "someone else",
      ]);
    } finally {
      await db0`delete from support_request`;
    }
  });

  test("erase: staff notices with onboarding answers or partner relationships go, other notices stay", async () => {
    // Runs after the erase above.
    const rows = await db()
      .select({ id: schema.notification.id, actor: schema.notification.actor_user_id })
      .from(schema.notification)
      .where(eq(schema.notification.audience_user_id, STAFF.app));
    const byId = new Map(rows.map((r) => [r.id, r.actor]));
    expect(byId.has(N_FOLLOWUP)).toBe(false);
    expect(byId.has(N_PROBLEM)).toBe(false);
    expect(byId.has(N_PARTNER)).toBe(false);
    // Other codes keep today's behaviour: the row stays, the actor link is cleared.
    expect(byId.has(N_OTHER)).toBe(true);
    expect(byId.get(N_OTHER)).toBeNull();
    // Someone else's answer is not touched.
    expect(byId.get(N_BOB_PROBLEM)).toBe(BOB.app);
  });

  test("staff grants: dembrane addresses only, audited, and revoke returns the signup role", async () => {
    await db()
      .insert(schema.staff_policy_grant)
      .values({
        id: n("bf", 1),
        appUserId: STAFF.app,
        policy: "staff:grant",
        reason: "Test role administrator",
      });
    const grants = staffGrants(db());
    await expect(grants.grant(BOB.email, STAFF.email)).rejects.toBeInstanceOf(GrantError);
    await expect(grants.grant(CAROL.email, BOB.email)).rejects.toThrow("is not staff");
    expect(await grants.grant(CAROL.email, STAFF.email)).toEqual({
      changed: true,
      userId: CAROL.id,
    });
    expect(await grants.grant(CAROL.email, STAFF.email)).toEqual({
      changed: false,
      userId: CAROL.id,
    });
    expect((await grants.list()).staff.map((s) => s.email)).toEqual([CAROL.email, STAFF.email]);
    expect(await grants.revoke(CAROL.email, STAFF.email)).toEqual({
      changed: true,
      userId: CAROL.id,
    });
    const [carol] = await db()
      .select({ role: schema.directus_users.role })
      .from(schema.directus_users)
      .where(eq(schema.directus_users.id, CAROL.id));
    expect(carol?.role).toBe(ROLE_BASIC);
    await expect(grants.revoke(STAFF.email, STAFF.email)).rejects.toThrow("themselves");
    const trail = await db()
      .select({ action: schema.staff_audit_event.action })
      .from(schema.staff_audit_event)
      .where(eq(schema.staff_audit_event.permission, "staff:grant"));
    expect(trail.map((t) => t.action)).toEqual(["staff.grant", "staff.revoke"]);
  });
});

async function seed(
  db: ReturnType<typeof createDb>["db"],
  files: FilesystemStorage,
  audio: FilesystemStorage,
) {
  const s = schema;
  const now = new Date();
  await db.insert(s.directus_roles).values([
    { id: ROLE_ADMIN, name: "Administrator" },
    { id: ROLE_BASIC, name: "Basic User" },
  ]);
  await db.insert(s.directus_settings).values({ public_registration_role: ROLE_BASIC });
  await db.insert(s.directus_files).values({
    id: AVATAR,
    storage: "s3",
    filename_disk: "avatar.png",
    filename_download: "me.png",
    uploaded_by: null,
  });
  await files.put("avatar.png", "png", "image/png");
  await files.put("signed/doc.pdf", "%PDF-signed", "application/pdf");
  for (const a of Object.values(SHOTS)) await files.put(a.key, "png", "image/png");
  await audio.put("audio-conversations/own.mp3", "mp3", "audio/mpeg");
  await db.insert(s.directus_users).values([
    { id: STAFF.id, email: STAFF.email, role: ROLE_ADMIN },
    {
      id: ALICE.id,
      email: ALICE.email,
      first_name: "Alice",
      role: ROLE_BASIC,
      password: "$argon2-secret",
      tfa_secret: "totp-secret",
      avatar: AVATAR,
    },
    { id: BOB.id, email: BOB.email, role: ROLE_BASIC },
    { id: CAROL.id, email: CAROL.email, role: ROLE_BASIC },
    { id: DAVE.id, email: DAVE.email, role: ROLE_BASIC },
  ]);
  await db
    .update(s.directus_files)
    .set({ uploaded_by: ALICE.id })
    .where(eq(s.directus_files.id, AVATAR));
  await db.insert(s.auth_user).values([
    { id: ALICE.id, name: "Alice", email: ALICE.email },
    { id: BOB.id, name: "Bob", email: BOB.email },
    { id: DAVE.id, name: "Dave", email: DAVE.email },
  ]);
  await db.insert(s.auth_session).values({
    id: n("a1", 1),
    userId: ALICE.id,
    token: "secret-session-token",
    expiresAt: new Date(now.getTime() + 86_400_000),
    ipAddress: "192.0.2.1",
  });
  await db.insert(s.app_user).values([
    { id: STAFF.app, directus_user_id: STAFF.id, email: STAFF.email },
    { id: ALICE.app, directus_user_id: ALICE.id, email: ALICE.email, display_name: "Alice" },
    { id: BOB.app, directus_user_id: BOB.id, email: BOB.email },
    { id: CAROL.app, directus_user_id: CAROL.id, email: CAROL.email },
    { id: DAVE.app, directus_user_id: DAVE.id, email: DAVE.email },
  ]);
  await db.insert(s.org).values([
    { id: ORG_A, name: "Org A" },
    { id: ORG_B, name: "Org B" },
  ]);
  await db.insert(s.org_membership).values([
    { id: n("b1", 1), org_id: ORG_A, user_id: ALICE.app, role: "owner" },
    { id: n("b1", 2), org_id: ORG_A, user_id: CAROL.app, role: "admin" },
    { id: n("b1", 3), org_id: ORG_B, user_id: BOB.app, role: "owner" },
    // Dave left Org B in October.
    {
      id: n("b1", 4),
      org_id: ORG_B,
      user_id: DAVE.app,
      role: "member",
      deleted_at: "2026-10-01T00:00:00Z",
    },
  ]);
  await db.insert(s.billing_account).values([{ id: n("ba", 1) }, { id: n("ba", 2) }]);
  await db.insert(s.workspace).values([
    { id: WS_A, org_id: ORG_A, billing_account_id: n("ba", 1), name: "A" },
    { id: WS_B, org_id: ORG_B, billing_account_id: n("ba", 2), name: "B" },
  ]);
  await db.insert(s.workspace_membership).values([
    { id: n("b2", 1), workspace_id: WS_A, user_id: ALICE.app, role: "admin" },
    // Dave's own membership of the workspace ended with the organisation's.
    {
      id: n("b2", 2),
      workspace_id: WS_B,
      user_id: DAVE.app,
      role: "member",
      deleted_at: "2026-10-01T00:00:00Z",
    },
    // A support visit to a workspace is not belonging to it, live as it may be.
    {
      id: n("b2", 3),
      workspace_id: WS_B,
      user_id: DAVE.app,
      role: "admin",
      source: "staff_support",
      expires_at: new Date(now.getTime() + 86_400_000).toISOString(),
    },
  ]);
  await db.insert(s.project).values([
    {
      id: P_ALICE,
      name: "Alice's listening",
      workspace_id: WS_A,
      directus_user_id: ALICE.id,
      is_conversation_allowed: true,
    },
    {
      id: P_BOB,
      name: "Bob's",
      workspace_id: WS_B,
      directus_user_id: BOB.id,
      is_conversation_allowed: true,
    },
    // Created by Dave while he was at Org B.
    {
      id: P_DAVE,
      name: "Org B listening",
      workspace_id: WS_B,
      directus_user_id: DAVE.id,
      is_conversation_allowed: true,
    },
    // And one from before workspaces: in no organisation, his alone.
    {
      id: P_DAVE_OWN,
      name: "Dave's first",
      directus_user_id: DAVE.id,
      is_conversation_allowed: true,
    },
  ]);
  await db.insert(s.conversation).values([
    {
      id: C_OWN,
      project_id: P_ALICE,
      participant_name: "Someone",
      merged_transcript: "First words. Second words.",
      merged_audio_path: "https://audio.test/bucket/audio-conversations/own.mp3",
      created_at: "2026-09-01T10:00:00Z",
    },
    {
      id: C_PART,
      project_id: P_BOB,
      participant_email: "ALICE@example.com",
      merged_audio_path: "https://audio.test/bucket/audio-conversations/alice-voice.mp3",
      created_at: "2026-09-02T10:00:00Z",
    },
    // A citizen's recording in the project Dave created at Org B.
    {
      id: C_DAVE_PROJECT,
      project_id: P_DAVE,
      participant_name: "Citizen Jansen",
      participant_email: "citizen@example.test",
      merged_audio_path: "https://audio.test/bucket/audio-conversations/citizen.mp3",
      created_at: "2026-09-03T10:00:00Z",
    },
    {
      id: C_DAVE_PART,
      project_id: P_BOB,
      participant_email: DAVE.email,
      created_at: "2026-09-04T10:00:00Z",
    },
  ]);
  await db.insert(s.conversation_chunk).values([
    {
      id: n("c2", 2),
      conversation_id: C_OWN,
      timestamp: "2026-09-01T10:01:00Z",
      transcript: "Second words.",
    },
    {
      id: n("c2", 1),
      conversation_id: C_OWN,
      timestamp: "2026-09-01T10:00:00Z",
      transcript: "First words.",
    },
    {
      id: n("c2", 3),
      conversation_id: C_PART,
      timestamp: "2026-09-02T10:00:00Z",
      transcript: "Alice answered.",
    },
    {
      id: n("c2", 4),
      conversation_id: C_DAVE_PROJECT,
      timestamp: "2026-09-03T10:00:00Z",
      transcript: "The citizen spoke.",
    },
    {
      id: n("c2", 5),
      conversation_id: C_DAVE_PART,
      timestamp: "2026-09-04T10:00:00Z",
      transcript: "Dave spoke.",
    },
  ]);
  await db.insert(s.project_chat).values([
    {
      id: CHAT_PRIVATE,
      project_id: P_ALICE,
      user_created: ALICE.id,
      is_private: true,
      date_created: "2026-09-03T10:00:00Z",
    },
    {
      id: CHAT_SHARED,
      project_id: P_ALICE,
      user_created: ALICE.id,
      is_private: false,
      date_created: "2026-09-04T10:00:00Z",
    },
    // Dave's chats in the project at Org B: about its conversations, so Org B's.
    {
      id: n("c3", 3),
      project_id: P_DAVE,
      user_created: DAVE.id,
      is_private: true,
      date_created: "2026-09-05T10:00:00Z",
    },
    {
      id: n("c3", 4),
      project_id: P_DAVE,
      user_created: DAVE.id,
      is_private: false,
      date_created: "2026-09-06T10:00:00Z",
    },
  ]);
  await db.insert(s.project_chat_message).values([
    { id: n("c4", 1), project_chat_id: CHAT_PRIVATE, message_from: "user", text: "mine" },
    { id: n("c4", 2), project_chat_id: CHAT_SHARED, message_from: "user", text: "ours" },
    {
      id: n("c4", 3),
      project_chat_id: n("c3", 3),
      message_from: "assistant",
      text: "Here is what the citizen said about the dike.",
    },
    {
      id: n("c4", 4),
      project_chat_id: n("c3", 4),
      message_from: "user",
      text: "a colleague wrote this",
    },
  ]);
  const rated = (
    i: number,
    project_id: string,
    comment: string,
    snapshot: string,
    chat: string,
  ) => ({
    id: n("c5", i),
    user_id: DAVE.id,
    project_id,
    rating: "negative",
    target_type: "chat_response",
    target_id: `msg-${i}`,
    comment,
    response_snapshot: snapshot,
    context: { chat },
    date_created: `2026-09-0${i}T12:00:00Z`,
  });
  await db
    .insert(s.model_response_feedback)
    .values([
      rated(1, P_DAVE, "Dave: this quote is wrong", "This is what the citizen told us.", "org-b"),
      rated(2, P_DAVE_OWN, "Dave: good summary", "A summary of my own notes.", "own"),
    ]);
  await audio.put("audio-conversations/alice-voice.mp3", "mp3", "audio/mpeg");
  await audio.put("audio-conversations/citizen.mp3", "mp3", "audio/mpeg");

  // The data rooms: Alice by her address in Org B's and by her account in Org A's, a buyer
  // without an account, and Bob, whose rows an erasure of someone else must leave alone.
  await db.insert(s.account_room_person).values([
    { id: ROOM_ALICE_BY_EMAIL, orgId: ORG_B, email: ALICE.email, name: "Alice Owner" },
    {
      id: ROOM_ALICE_BY_ACCOUNT,
      orgId: ORG_A,
      // An older address on the row: found by her account.
      email: "alice.old@example.com",
      name: "Alice",
      appUserId: ALICE.app,
      accessGrantedAt: now,
    },
    {
      id: BUYER.room,
      orgId: ORG_B,
      email: BUYER.email,
      name: "Bea Buyer",
      labels: ["contract_purchasing"],
    },
    { id: ROOM_BOB, orgId: ORG_A, email: BOB.email, name: "Bob", appUserId: BOB.app },
  ]);
  await db.insert(s.resource_item).values({
    id: RESOURCE,
    slug: "dpia-template",
    resourceType: "assessment",
    ownerEmail: STAFF.email,
  });
  const opened = (id: string, orgId: string, viewerEmail: string) => ({
    id,
    orgId,
    resourceId: RESOURCE,
    viewerEmail,
    openCount: 3,
    totalDurationSeconds: 120,
  });
  await db
    .insert(s.account_resource_open)
    .values([
      opened(n("f5", 1), ORG_B, ALICE.email),
      opened(n("f5", 2), ORG_B, BUYER.email),
      opened(n("f5", 3), ORG_A, BOB.email),
    ]);
  await db.insert(s.account_resource_share_link).values([
    {
      id: LINK_TO_ALICE,
      orgId: ORG_B,
      resourceId: RESOURCE,
      tokenHash: "hash-1",
      recipientHintEmail: ALICE.email,
      createdBy: BOB.app,
      createdByEmail: BOB.email,
    },
    {
      id: LINK_BY_ALICE,
      orgId: ORG_A,
      resourceId: RESOURCE,
      tokenHash: "hash-2",
      recipientHintEmail: "legal@lawfirm.test",
      createdBy: ALICE.app,
      createdByEmail: "Alice@Example.com",
    },
  ]);
  await db.insert(s.account_room_config).values([
    { orgId: ORG_A, accountLeadName: "Bob", accountLeadEmail: BOB.email },
    {
      orgId: ORG_B,
      headline: "Welcome",
      accountLeadName: "Alice Owner",
      accountLeadEmail: "ALICE@example.com",
    },
  ]);
  const itemId = n("f6", 1);
  await db
    .insert(s.account_room_item)
    .values({ id: itemId, orgId: ORG_B, kind: "link", title: "Offer" });
  await db
    .insert(s.account_room_view_event)
    .values({ id: n("f6", 2), roomItemId: itemId, orgId: ORG_B, viewerEmail: BUYER.email });
  await db.insert(s.staff_field_def).values([
    { id: FIELD_PERSON, objectKey: "person", slug: "phone", label: "Phone", fieldType: "text" },
    {
      id: FIELD_ORG,
      objectKey: "organisation",
      slug: "sector",
      label: "Sector",
      fieldType: "text",
    },
  ]);
  await db.insert(s.staff_field_value).values([
    { fieldId: FIELD_PERSON, entityId: ALICE.app, value: "+31 6 1111 1111" },
    { fieldId: FIELD_PERSON, entityId: ROOM_ALICE_BY_EMAIL, value: "+31 6 2222 2222" },
    { fieldId: FIELD_PERSON, entityId: BUYER.room, value: "+31 6 3333 3333" },
    { fieldId: FIELD_PERSON, entityId: BOB.app, value: "+31 6 4444 4444" },
    { fieldId: FIELD_ORG, entityId: ORG_A, value: "Municipality" },
  ]);
  await db.insert(s.announcement).values({ id: ANN, level: "info", user_created: ALICE.id });
  await db.insert(s.announcement_activity).values({
    id: n("d5", 1),
    announcement_activity: ANN,
    user_id: ALICE.id,
    user_created: ALICE.id,
    read: true,
  });
  await db.insert(s.agent_client).values({ id: n("ac", 1), created_at: now.toISOString() });
  await db.insert(s.agent_grant).values({
    id: n("ad", 1),
    client_id: n("ac", 1),
    client_name: "Claude",
    app_user_id: ALICE.app,
    directus_user_id: ALICE.id,
    consent_accepted_at: now.toISOString(),
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 86_400_000).toISOString(),
  });
  await db.insert(s.agent_token).values({
    id: n("ae", 1),
    grant_id: n("ad", 1),
    pair_id: n("af", 1),
    kind: "access",
    token_hash: "hash",
    created_at: now.toISOString(),
    expires_at: new Date(now.getTime() + 3_600_000).toISOString(),
  });
  await db.insert(s.org_invite).values({
    id: n("b3", 1),
    org_id: ORG_B,
    email: ALICE.email,
    expires_at: new Date(now.getTime() + 86_400_000).toISOString(),
  });
  await db.insert(s.account_document).values({
    id: DOC,
    orgId: ORG_A,
    kind: "offer",
    title: "Offer",
    body: "Offer text",
    status: "signed",
    requiresSignature: true,
  });
  await db.insert(s.account_signature).values({
    id: SIG,
    documentId: DOC,
    orgId: ORG_A,
    documentVersion: 1,
    signerUserId: ALICE.id,
    typedName: "Alice Owner",
    email: ALICE.email,
    organisation: "Org A",
    dpaAuthorised: true,
    sha256: "abc",
    fieldValues: {},
    method: "typed",
    imageKey: "signed/sig.png",
    imageSha256: "def",
    signedAt: now,
    confirmationText: "I agree",
    signedPdfKey: "signed/doc.pdf",
    signedPdfSha256: "ghi",
  });
  await db.insert(s.support_ticket).values([
    {
      id: T_ALICE,
      number: 101,
      orgId: ORG_A,
      subject: "Invites never arrive",
      status: "waiting_on_customer",
      context: {
        ...ALICE_CONTEXT,
        staff_translation: { messages_en: { note: "confidential staff note" } },
        staff_annotation: "private",
      },
      openedBy: ALICE.id,
      requesterUserId: ALICE.id,
      createdAt: new Date("2026-09-05T10:00:00Z"),
    },
    {
      id: T_BOB,
      number: 102,
      orgId: ORG_B,
      subject: "Exports are slow",
      context: { staff_translation: { messages_en: { private: "a cached contribution" } } },
      openedBy: ALICE.id,
      requesterUserId: BOB.id,
      assigneeUserId: ALICE.id,
      createdAt: new Date("2026-09-06T10:00:00Z"),
    },
    {
      id: T_ALICE_ALONE,
      number: 103,
      orgId: ORG_A,
      subject: "Old question from Alice",
      status: "waiting_on_customer",
      openedBy: ALICE.id,
      requesterUserId: null,
      createdAt: new Date("2026-09-07T10:00:00Z"),
    },
  ]);
  await db.insert(s.support_ticket_message).values([
    {
      id: n("e2", 1),
      ticketId: T_ALICE,
      authorUserId: ALICE.id,
      body: "The invite never arrives.",
      attachments: [SHOTS.aliceOwn],
      createdAt: new Date("2026-09-05T10:00:00Z"),
    },
    {
      id: n("e2", 2),
      ticketId: T_ALICE,
      authorUserId: STAFF.id,
      fromStaff: true,
      body: "Resent it.",
      attachments: [SHOTS.staffOnAlice],
      createdAt: new Date("2026-09-05T11:00:00Z"),
    },
    {
      id: n("e2", 3),
      ticketId: T_ALICE,
      authorUserId: STAFF.id,
      fromStaff: true,
      visibility: "internal_note",
      body: "Alice is on the free tier.",
      createdAt: new Date("2026-09-05T12:00:00Z"),
    },
    {
      id: n("e2", 4),
      ticketId: T_BOB,
      authorUserId: BOB.id,
      body: "Exports take an hour.",
      attachments: [SHOTS.bobOwn],
      createdAt: new Date("2026-09-06T10:00:00Z"),
    },
    {
      id: n("e2", 5),
      ticketId: T_BOB,
      authorUserId: ALICE.id,
      body: "Same here.",
      attachments: [SHOTS.aliceOnBob],
      createdAt: new Date("2026-09-06T11:00:00Z"),
    },
    {
      id: n("e2", 6),
      ticketId: T_BOB,
      authorUserId: ALICE.id,
      fromStaff: true,
      visibility: "internal_note",
      body: "Bob is on the old plan.",
      createdAt: new Date("2026-09-06T12:00:00Z"),
    },
    {
      id: n("e2", 12),
      ticketId: T_ALICE_ALONE,
      authorUserId: ALICE.id,
      body: "How do I add a seat?",
      createdAt: new Date("2026-09-07T10:00:00Z"),
    },
    {
      id: n("e2", 7),
      ticketId: T_ALICE_ALONE,
      authorUserId: STAFF.id,
      fromStaff: true,
      body: "Here is how.",
      attachments: [SHOTS.staffOnAliceAlone],
      createdAt: new Date("2026-09-07T11:00:00Z"),
    },
  ]);
  const notice = (id: string, actor: string, code: string, title: string) => ({
    id,
    audience_user_id: STAFF.app,
    actor_user_id: actor,
    event_code: code,
    title,
    message: `${code} message`,
    action: "NONE",
    severity: "info",
  });
  await db
    .insert(s.notification)
    .values([
      notice(N_FOLLOWUP, ALICE.app, "ONBOARDING_FOLLOWUP", "Onboarding follow-up: Alice"),
      notice(N_PROBLEM, ALICE.app, "ONBOARDING_PROBLEM_SHARED", "Problem to solve: Alice"),
      notice(N_PARTNER, ALICE.app, "EXTERNAL_CREATED_ORG", "A partner gained a customer"),
      notice(N_OTHER, ALICE.app, "WORKSPACE_MEMBER_JOINED", "Alice joined"),
      notice(N_BOB_PROBLEM, BOB.app, "ONBOARDING_PROBLEM_SHARED", "Problem to solve: Bob"),
    ]);
}
