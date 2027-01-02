import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { newId } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import type { Env } from "@dembrane/http";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { Hono } from "hono";
import postgres from "postgres";
import type { ConversationsDeps } from "../src/deps";
import { ParticipantTokens } from "../src/participant-token";
import { portalRoutes } from "../src/portal/routes";
import { admin, freshDatabase, PROJECT, quiet, seed } from "./pipeline-harness";

// What the portal is told about tags, with the host's grouping off, on, and off again.
const run = admin ? describe : describe.skip;

run("portal tags and tag categories", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let close: () => Promise<void>;
  let app: Hono<Env>;
  // Ids that sort the other way round from the host's order.
  const [young, middle, older] = [
    "c3000000-0000-4000-8000-000000000001",
    "b2000000-0000-4000-8000-000000000001",
    "a1000000-0000-4000-8000-000000000001",
  ];
  const [unsorted, age, level, beginner] = [newId(), newId(), newId(), newId()];

  beforeAll(async () => {
    const url = await freshDatabase("conv_portal_tags_test");
    const database = createDb({ url, poolMax: 3 });
    close = () => database.close();
    sql = postgres(url, { max: 2, onnotice: () => {} });
    await seed(sql, newId());
    await sql`insert into project_tag_category (id, project_id, name, sort) values
      (${level}, ${PROJECT}, 'Level', 2), (${age}, ${PROJECT}, 'Age group', 1)`;
    await sql`insert into project_tag (id, project_id, text, sort, category_id) values
      (${young}, ${PROJECT}, 'Under 30', 1, ${age}),
      (${middle}, ${PROJECT}, '30 to 50', 2, ${age}),
      (${older}, ${PROJECT}, 'Over 50', 3, ${age}),
      (${beginner}, ${PROJECT}, 'Beginner', 4, ${level}),
      (${unsorted}, ${PROJECT}, 'Morning', null, null)`;
    const d = {
      db: database.db,
      jobs: { enqueue: async () => "run" },
      limiter: new RateLimiter(new MemoryRateCounter()),
      logger: quiet,
      tokens: new ParticipantTokens("t".repeat(48), false),
      settings: {
        participantTokenRequired: false,
        monitorEnabled: false,
        webhooksEnabled: false,
        dashboardUrl: "http://dashboard.test",
      },
      now: () => new Date(),
    } as unknown as ConversationsDeps;
    app = new Hono<Env>();
    app.route("/", portalRoutes(d));
  });
  afterAll(async () => {
    await sql.end();
    await close();
  });

  const portalProject = async () => {
    const res = await app.request(`/api/participant/projects/${PROJECT}`);
    expect(res.status).toBe(200);
    return (await res.json()) as {
      tags: { id: string; text: string; category_id?: string | null }[];
      tag_categories?: { id: string; name: string }[];
    };
  };
  const grouping = (on: boolean) =>
    sql`update project set tag_categories_enabled = ${on} where id = ${PROJECT}`;
  const start = async (tag_id_list: string[]) => {
    const res = await app.request(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "P", pin: "", source: "PORTAL_TEXT", tag_id_list }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  };
  const stored = async () => ({
    links: [
      ...(await sql`select conversation_id, project_tag_id from conversation_project_tag order by id`),
    ],
    mapping: [...(await sql`select id, category_id from project_tag order by id`)],
    categories: [...(await sql`select id, name from project_tag_category order by id`)],
  });
  const hostOrder = ["Under 30", "30 to 50", "Over 50", "Beginner", "Morning"];

  test("off: one list in the host's order, and nothing about categories", async () => {
    await grouping(false);
    const project = await portalProject();
    expect(project.tags.map((t) => t.text)).toEqual(hostOrder);
    expect(Object.keys(project.tags[0] ?? {})).toEqual(["id", "text"]);
    expect("tag_categories" in project).toBe(false);
  });

  test("on: categories in the host's order, each tag naming its own", async () => {
    await grouping(true);
    const project = await portalProject();
    expect(project.tag_categories).toEqual([
      { id: age, name: "Age group" },
      { id: level, name: "Level" },
    ]);
    expect(project.tags.map((t) => [t.text, t.category_id])).toEqual([
      ["Under 30", age],
      ["30 to 50", age],
      ["Over 50", age],
      ["Beginner", level],
      ["Morning", null],
    ]);
  });

  test("used, off, on again: links, mapping and categories are unchanged", async () => {
    await grouping(true);
    // The payload is the flat list older portals and the app send.
    const id = await start([young, beginner, unsorted]);
    const used = await stored();
    expect(used.links.filter((l) => l.conversation_id === id).map((l) => l.project_tag_id)).toEqual(
      [young, beginner, unsorted],
    );
    await grouping(false);
    expect("tag_categories" in (await portalProject())).toBe(false);
    expect(await stored()).toEqual(used);
    await start([middle]);
    await grouping(true);
    const after = await stored();
    expect(after.mapping).toEqual(used.mapping);
    expect(after.categories).toEqual(used.categories);
    expect(after.links.slice(0, used.links.length)).toEqual(used.links);
    expect((await portalProject()).tag_categories).toHaveLength(2);
  });
});
