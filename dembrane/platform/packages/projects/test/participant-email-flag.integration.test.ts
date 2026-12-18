import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, createTestDatabase } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import type postgres from "postgres";
import { DEFAULT_RECEIPT_TEMPLATE } from "../src/receipt-template";
import { projectRoutes } from "../src/routes";

// ECHO-1052: asking participants for their email (and the report notifications it feeds)
// sits behind ENABLE_PARTICIPANT_EMAIL. Off, the PATCH cannot switch either on; a project
// that already has one on keeps it and can switch it off. And the cross-pollination switch
// is a project setting the PATCH accepts, off for every project until a host turns it on.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `projects_email_flag_${process.pid}`;
const NOW = new Date("2026-11-10T00:00:00Z");

run("participant email flag and cross-pollination", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let sql: postgres.Sql;
  const apps: Record<"off" | "on", Hono<Env>> = {} as never;
  let owner: Signed & { appUserId: string; directusUserId: string };
  let ws: string;

  beforeAll(async () => {
    const url = await createTestDatabase(admin as string, dbName);
    database = createDb({ url, poolMax: 4 });
    sql = connect(url, { max: 2, onnotice: () => {} });
    const access = new Access(new DrizzleAccessStore(database.db));
    const jobs = { enqueue: async () => "job" };
    for (const flag of ["off", "on"] as const) {
      const app = new Hono<Env>();
      app.use(async (c, next) => {
        const id = c.req.header("x-app");
        if (id)
          c.set("principal", {
            appUserId: id,
            directusUserId: c.req.header("x-directus") ?? null,
            isStaff: false,
          } as Signed);
        await next();
      });
      app.route(
        "/",
        projectRoutes({
          db: database.db,
          access,
          queue: jobs,
          now: () => NOW,
          participantEmail: flag === "on",
        }),
      );
      app.onError((err, c) =>
        err instanceof PlatformError
          ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
          : c.json({ detail: String(err) }, 500),
      );
      apps[flag] = app;
    }
    owner = { appUserId: newId(), directusUserId: newId(), isStaff: false };
    await sql`insert into directus_users (id) values (${owner.directusUserId})`;
    await sql`insert into app_user (id, directus_user_id) values (${owner.appUserId}, ${owner.directusUserId})`;
    const org = newId();
    await sql`insert into org (id, name) values (${org}, 'Org')`;
    const ba = newId();
    await sql`insert into billing_account (id, tier, org_id) values (${ba}, 'pioneer', ${org})`;
    ws = newId();
    await sql`insert into workspace (id, name, org_id, billing_account_id) values (${ws}, 'W', ${org}, ${ba})`;
    await sql`insert into workspace_membership (id, workspace_id, user_id, role) values (${newId()}, ${ws}, ${owner.appUserId}, 'owner')`;
  });

  afterAll(async () => {
    await sql?.end();
    await database?.close();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  async function project(fields: { email?: boolean; notify?: boolean } = {}) {
    const id = newId();
    await sql`insert into project (id, name, workspace_id, is_conversation_allowed, directus_user_id,
        default_conversation_ask_for_participant_email, is_project_notification_subscription_allowed)
      values (${id}, 'P', ${ws}, true, ${owner.directusUserId}, ${fields.email ?? false}, ${fields.notify ?? false})`;
    return id;
  }

  const patch = (flag: "off" | "on", id: string, body: Record<string, unknown>) =>
    apps[flag].request(`/api/v2/bff/projects/${id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "x-app": owner.appUserId,
        "x-directus": owner.directusUserId,
      },
      body: JSON.stringify(body),
    });

  const stored = async (id: string) => {
    const [r] = await sql<
      {
        email: boolean;
        notify: boolean;
        cross: boolean;
      }[]
    >`select default_conversation_ask_for_participant_email as email,
        is_project_notification_subscription_allowed as notify,
        is_get_reply_cross_pollination_enabled as cross
      from project where id = ${id}`;
    return r;
  };

  test("new projects start on cards, upgrading an existing project keeps its prompts", async () => {
    const id = await project();
    const read = async () =>
      (
        await sql`select is_card_portal_enabled, is_project_invite_enabled, anonymize_transcripts, get_reply_mode, get_reply_prompt, default_conversation_description, explore_card_positions from project where id = ${id}`
      )[0];
    expect(await read()).toMatchObject({
      is_card_portal_enabled: true,
      anonymize_transcripts: true,
      is_project_invite_enabled: false,
    });
    await sql`update project set is_card_portal_enabled = false, anonymize_transcripts = false, get_reply_mode = 'custom', get_reply_prompt = 'Preserve exactly.', default_conversation_description = 'Our guide' where id = ${id}`;
    const before = await read();
    expect((await patch("off", id, { is_card_portal_enabled: true })).status).toBe(200);
    expect(await read()).toEqual({ ...before, is_card_portal_enabled: true });
    expect(
      (
        await patch("off", id, {
          explore_card_positions: [0, 1, 1],
          is_project_invite_enabled: true,
        })
      ).status,
    ).toBe(200);
    for (const input of [[], [-1], [1, 0], [1, 2, 3, 4, 5, 6], [2147483648]]) {
      expect((await patch("off", id, { explore_card_positions: input })).status).toBe(422);
    }
    expect(await read()).toMatchObject({
      explore_card_positions: [0, 1, 1],
      is_project_invite_enabled: true,
    });
  });

  test("flag off: asking for email cannot be switched on, with a proper code", async () => {
    const id = await project();
    const res = await patch("off", id, { default_conversation_ask_for_participant_email: true });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe("project.participant_email_off");
    expect(await stored(id)).toMatchObject({ email: false });
  });

  test("flag off: report notifications cannot be switched on either", async () => {
    const id = await project();
    const res = await patch("off", id, { is_project_notification_subscription_allowed: true });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe("project.participant_email_off");
    expect(await stored(id)).toMatchObject({ notify: false });
  });

  test("receipt copy is optional, bounded and preserved with its navigation settings", async () => {
    const id = await project();
    const journey = { receipt: true, map: false, order: ["title", "summary"] };
    const save = (changes: Record<string, unknown>) =>
      patch("off", id, {
        portal_card_settings: { explore: [], hostImages: [], journey: { ...journey, ...changes } },
      });
    const copy = { thankYouTitle: "Thank you", thankYouSubtitle: "Your response was recorded." };
    const legacy = await save({ receipt: false });
    expect(legacy.status).toBe(200);
    expect(await legacy.json()).toMatchObject({ portal_card_settings: { journey } });
    expect((await save({})).status).toBe(200);
    const saved = await save(copy);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      portal_card_settings: { journey: { ...journey, ...copy } },
    });
    for (const bad of [
      { thankYouTitle: "a".repeat(181) },
      { thankYouSubtitle: "a".repeat(1001) },
      { thankYouTitle: false },
    ]) {
      expect((await save(bad)).status).toBe(422);
    }
    const [row] = await sql`select portal_card_settings from project where id = ${id}`;
    expect(row?.portal_card_settings.journey).toEqual({ ...journey, ...copy });
  });

  test("Explore slots keep their own instructions, bounds and timing on save", async () => {
    const id = await project();
    const card = {
      id: newId(),
      mode: "custom",
      prompt: "Ask about rent.",
      rounds: 3,
      endsAt: null,
      crossPollination: false,
    };
    const timed = {
      ...card,
      id: newId(),
      mode: "brainstorm",
      prompt: "",
      rounds: 1,
      crossPollination: true,
      endsAt: "2027-03-19T13:00:00.000Z",
    };
    const settings = { explore: [card, timed], hostImages: [] };
    const result = await patch("off", id, {
      is_get_reply_enabled: true,
      explore_card_positions: [0, 0],
      portal_card_settings: settings,
    });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ portal_card_settings: settings });
    for (const bad of [
      { ...card, id: timed.id },
      { ...card, mode: "unknown" },
      { ...card, rounds: 0 },
      { ...card, rounds: 6 },
      { ...card, rounds: 1.5 },
      { ...card, endsAt: "12:00" },
      { ...card, prompt: "a".repeat(20001) },
      { ...card, crossPollination: "true" },
    ]) {
      expect(
        (await patch("off", id, { portal_card_settings: { ...settings, explore: [bad, timed] } }))
          .status,
      ).toBe(422);
    }
    expect((await patch("off", id, { explore_card_positions: [0] })).status).toBe(422);
    expect(
      (await sql`select portal_card_settings from project where id=${id}`)[0]?.portal_card_settings,
    ).toEqual(settings);
  });

  test("card pictures are scoped to a project's open portal, survive a copy and leave on removal", async () => {
    const id = await project();
    const other = await project();
    const pixel = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvWmAAAAABJRU5ErkJggg==",
      "base64",
    );
    const data = await new Bun.Image(pixel).jpeg().dataurl();
    const image = { id: newId(), alt: "Bus stop" };
    const explore = {
      id: newId(),
      mode: "summarize",
      prompt: "",
      rounds: 1,
      endsAt: null,
      crossPollination: false,
      image: { id: newId(), alt: "Shelter" },
    };
    const settings = { hostImages: [{ index: 0, imageOnly: true, image }], explore: [explore] };
    const payload = {
      portal_card_settings: settings,
      explore_card_positions: [1],
      is_get_reply_enabled: true,
    };
    const withBytes = (data: string) => ({
      ...payload,
      portal_card_settings: {
        explore: [{ ...explore, image: { ...explore.image, data } }],
        hostImages: [{ index: 0, imageOnly: true, image: { ...image, data } }],
      },
    });
    for (const bad of [
      "https://example.org/a",
      "data:image/svg+xml;base64,QQ==",
      "data:image/jpeg;base64,AA==",
      `data:image/jpeg;base64,${"b".repeat(450000)}`,
    ]) {
      expect((await patch("off", id, withBytes(bad))).status).toBe(422);
    }
    const saved = await patch("off", id, withBytes(data));
    expect(saved.status).toBe(200);
    expect(
      ((await saved.json()) as { portal_card_settings: unknown }).portal_card_settings,
    ).toEqual(settings);
    expect((await patch("off", id, payload)).status).toBe(200);
    const get = (p: string, i = image.id) =>
      apps.off.request(`/api/participant/projects/${p}/card-images/${i}`);
    const pic = await get(id);
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/webp");
    expect(await new Bun.Image(await pic.arrayBuffer()).metadata()).toEqual({
      format: "webp",
      width: 1,
      height: 1,
    });
    expect((await get(id, explore.image.id)).status).toBe(200);
    expect((await get(other)).status).toBe(404);
    expect((await patch("off", other, payload)).status).toBe(422);
    expect(
      (await sql`select portal_card_settings from project where id=${other}`)[0]
        ?.portal_card_settings,
    ).toBeNull();
    const headers = { "x-app": owner.appUserId, "x-directus": owner.directusUserId };
    const copy = await apps.off.request(`/api/projects/${id}/clone`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ name: "Copy" }),
    });
    expect(copy.status).toBe(200);
    const cid = (await copy.json()) as string;
    await sql`update project set is_share_gate_pending=true where id=${id}`;
    expect((await get(id)).status).toBe(404);
    await sql`update project set is_conversation_allowed=false,is_share_gate_pending=false where id=${id}`;
    expect((await get(id)).status).toBe(404);
    expect(
      (await apps.off.request(`/api/v2/projects/${id}/card-images/${image.id}`, { headers }))
        .status,
    ).toBe(200);
    expect((await patch("off", id, { portal_card_settings: null })).status).toBe(200);
    expect(await sql`select id from project_card_image where project_id=${id}`).toHaveLength(0);
    expect(await sql`select id from project_card_image where project_id=${cid}`).toHaveLength(2);
  });

  test("flag off: the editor's save of everything else still works with both settings off", async () => {
    const id = await project();
    const res = await patch("off", id, {
      default_conversation_ask_for_participant_email: false,
      is_project_notification_subscription_allowed: false,
      default_conversation_title: "Hello",
    });
    expect(res.status).toBe(200);
  });

  test("flag off: a project that already asks for email keeps it and can switch it off", async () => {
    const id = await project({ email: true, notify: true });
    const keep = await patch("off", id, {
      default_conversation_ask_for_participant_email: true,
      is_project_notification_subscription_allowed: true,
      default_conversation_title: "Still on",
    });
    expect(keep.status).toBe(200);
    expect(await stored(id)).toMatchObject({ email: true, notify: true });
    const off = await patch("off", id, {
      default_conversation_ask_for_participant_email: false,
      is_project_notification_subscription_allowed: false,
    });
    expect(off.status).toBe(200);
    expect(await stored(id)).toMatchObject({ email: false, notify: false });
    // Once off, it stays off while the flag is.
    const again = await patch("off", id, { default_conversation_ask_for_participant_email: true });
    expect(again.status).toBe(422);
  });

  test("flag off: duplicating a project that asks for email keeps both settings", async () => {
    for (const fields of [{ email: true, notify: true }, { email: true }, {}]) {
      const id = await project(fields);
      const res = await apps.off.request(`/api/projects/${id}/clone`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-app": owner.appUserId,
          "x-directus": owner.directusUserId,
        },
        body: JSON.stringify({ name: "Copy" }),
      });
      expect(res.status).toBe(200);
      const copy = (await res.json()) as string;
      expect(copy).not.toBe(id);
      expect(await stored(copy)).toMatchObject({
        email: fields.email ?? false,
        notify: fields.notify ?? false,
      });
    }
  });

  test("flag on: both settings switch on as before", async () => {
    const id = await project();
    const res = await patch("on", id, {
      default_conversation_ask_for_participant_email: true,
      is_project_notification_subscription_allowed: true,
    });
    expect(res.status).toBe(200);
    expect(await stored(id)).toMatchObject({ email: true, notify: true });
  });

  test("cross-pollination is on for a new project and the PATCH switches it", async () => {
    const id = await project();
    expect(await stored(id)).toMatchObject({ cross: true });
    const off = await patch("off", id, { is_get_reply_cross_pollination_enabled: false });
    expect(off.status).toBe(200);
    expect(await stored(id)).toMatchObject({ cross: false });
    const on = await patch("off", id, { is_get_reply_cross_pollination_enabled: true });
    expect(on.status).toBe(200);
    expect(await stored(id)).toMatchObject({ cross: true });
  });

  // ECHO-1053: the name box label is a project setting the PATCH accepts, held to one line.
  test("the name box label saves trimmed, clears when blank, and is capped", async () => {
    const id = await project();
    const label = async () =>
      (
        await sql`select conversation_ask_for_participant_name_label as l from project where id = ${id}`
      )[0]?.l ?? null;
    const set = await patch("off", id, {
      conversation_ask_for_participant_name_label: "  Tafel  ",
    });
    expect(set.status).toBe(200);
    expect(await label()).toBe("Tafel");
    const blank = await patch("off", id, { conversation_ask_for_participant_name_label: "   " });
    expect(blank.status).toBe(200);
    expect(await label()).toBeNull();
    const long = await patch("off", id, {
      conversation_ask_for_participant_name_label: "x".repeat(81),
    });
    expect(long.status).toBe(422);
    expect(await label()).toBeNull();
  });

  // Spec 3.13: the receipt template is saved whole through the same PATCH, and validated.
  test("the PATCH saves a valid receipt template, refuses an invalid one, and null clears", async () => {
    const id = await project();
    const template = {
      ...DEFAULT_RECEIPT_TEMPLATE,
      demographics: { on: true, fields: [{ key: "age", label: " Age " }] },
    };
    const ok = await patch("off", id, { receipt_template: template });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { receipt_template: unknown }).receipt_template).toMatchObject({
      demographics: { fields: [{ key: "age", label: "Age" }] },
    });
    // The portal editor reads it back through its narrow field list.
    const read = await apps.off.request(
      `/api/v2/projects/${id}/bff?include_tags=false&fields=is_verify_enabled,receipt_template`,
      { headers: { "x-app": owner.appUserId, "x-directus": owner.directusUserId } },
    );
    expect(read.status).toBe(200);
    expect(((await read.json()) as { receipt_template: unknown }).receipt_template).toMatchObject({
      demographics: { on: true },
    });
    const stored = async () =>
      (await sql`select receipt_template from project where id = ${id}`)[0]?.receipt_template;
    // Stored as parsed: the label trimmed.
    expect(await stored()).toEqual({
      ...template,
      demographics: { on: true, fields: [{ key: "age", label: "Age" }] },
    });

    const allOff = {
      v: 1,
      title: { on: false, prompt: null },
      summary: { on: false },
      demographics: { on: false, fields: [] },
      popcorns: { on: false, prompt: null, kinds: ["need"] },
    };
    const bad = await patch("off", id, { receipt_template: allOff });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { code: string }).code).toBe("project.receipt_template_invalid");
    expect((await stored()) as unknown).toMatchObject({ demographics: { on: true } });

    const cleared = await patch("off", id, { receipt_template: null });
    expect(cleared.status).toBe(200);
    expect(await stored()).toBeNull();
  });
});
