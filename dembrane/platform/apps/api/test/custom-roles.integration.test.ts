import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type postgres from "postgres";
import { countAccountSeats } from "../../../packages/account/src/seats";
import { type Harness, startHarness, U, type Who } from "./security/harness";

// An organisation's own roles and its access report, through the whole API: real sign-in,
// the real access resolver and every route, on a migrated database with fictional people.
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;

const n = (prefix: string, k: number) =>
  `${prefix}000000-0000-4000-8000-${String(k).padStart(12, "0")}`;
const ORG_A = n("0a", 1);
const ORG_B = n("0b", 1);
const BA = n("ba", 1);
const BB = n("ba", 2);
/** Org A: `open` follows the organisation's admins, `closed` is invite only. */
const WS = { open: n("c1", 1), closed: n("c1", 2), b: n("c1", 3) };
const P = { open: n("f0", 1), private: n("f0", 2), b: n("f0", 3) };
const CONVERSATION = n("c2", 1);
const CHAT = n("c3", 1);
/**
 * alice owns org A, erin is its admin, rita and the parity admin user are members with a
 * seat in `open`. bob owns org B, which is on the free tier.
 */
const M = { alice: n("e1", 1), rita: n("e1", 2), mo: n("e1", 3), bob: n("e1", 4) };

const PEOPLE = {
  alice: "Alice Owner",
  erin: "Erin Admin",
  rita: "Rita Member",
  admin: "Mo Member",
  bob: "Bob Other",
  dave: "Dave Nowhere",
} as const;

async function seed(sql: postgres.Sql) {
  for (const [key, name] of Object.entries(PEOPLE)) {
    const u = U[key as keyof typeof U];
    await sql`insert into directus_users (id, email) values (${u.directus}, ${u.email})`;
    await sql`insert into auth_user (id, email, email_verified, name) values (${u.directus}, ${u.email}, true, ${name})`;
    if (u.app)
      await sql`insert into app_user (id, directus_user_id, email, display_name, terms_accepted_at)
        values (${u.app}, ${u.directus}, ${u.email}, ${name}, now())`;
  }
  await sql`insert into org (id, name) values (${ORG_A}, 'Gemeente Voorbeeld'), (${ORG_B}, 'Other Org')`;
  await sql`insert into billing_account (id, org_id, tier, status) values
    (${BA}, ${ORG_A}, 'changemaker', 'active'), (${BB}, ${ORG_B}, 'free', 'active')`;
  await sql`insert into workspace (id, name, org_id, billing_account_id, visibility) values
    (${WS.open}, 'Participation', ${ORG_A}, ${BA}, 'open_to_organisation'),
    (${WS.closed}, 'Council', ${ORG_A}, ${BA}, 'invite_only'),
    (${WS.b}, 'Elsewhere', ${ORG_B}, ${BB}, 'open_to_organisation')`;
  let k = 0;
  for (const [org, who, role] of [
    [ORG_A, "alice", "owner"],
    [ORG_A, "erin", "admin"],
    [ORG_A, "rita", "member"],
    [ORG_A, "admin", "member"],
    [ORG_B, "bob", "owner"],
  ] as const)
    await sql`insert into org_membership (id, org_id, user_id, role) values (${n("e0", ++k)}, ${org}, ${U[who].app}, ${role})`;
  for (const [id, ws, who, role] of [
    [M.alice, WS.open, "alice", "owner"],
    [n("e1", 5), WS.closed, "alice", "owner"],
    [M.rita, WS.open, "rita", "member"],
    [M.mo, WS.open, "admin", "member"],
    [M.bob, WS.b, "bob", "owner"],
  ] as const)
    await sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${id}, ${ws}, ${U[who].app}, ${role}, 'direct')`;
  await sql`insert into project (id, name, language, workspace_id, visibility, is_conversation_allowed) values
    (${P.open}, 'Heat in the city', 'en', ${WS.open}, 'workspace', true),
    (${P.private}, 'Closed interviews', 'en', ${WS.open}, 'private', true),
    (${P.b}, 'Theirs', 'en', ${WS.b}, 'workspace', true)`;
  await sql`insert into conversation (id, project_id, participant_name, summary, created_at)
    values (${CONVERSATION}, ${P.open}, 'Resident heatpump', 'Heatpump waiting list.', now())`;
  await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript, created_at)
    values (${n("c4", 1)}, ${CONVERSATION}, now(), 'The heatpump waiting list is long.', now())`;
  await sql`insert into project_chat (id, project_id, name, user_created) values
    (${CHAT}, ${P.open}, 'Heatpump questions', ${U.rita.directus})`;
}

type Body = Record<string, unknown>;
type Role = {
  id: string;
  name: string;
  policies: string[];
  member_count: number;
  can_manage: boolean;
};

run("custom roles and the access report", () => {
  setDefaultTimeout(60_000);
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness("custom_roles", {}, { seed, adminUrl: admin as string });
  });
  afterAll(async () => {
    await h?.close();
  });

  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const res = await h.req(who, method, path, body);
    const text = await res.text();
    let data: Body = {};
    try {
      data = JSON.parse(text) as Body;
    } catch {
      // CSV and plain answers are read from `text`.
    }
    return { status: res.status, data, text, headers: res.headers };
  };
  const status = async (who: Who, method: string, path: string, body?: unknown) =>
    (await call(who, method, path, body)).status;
  const roles = (org = ORG_A) => `/api/v2/orgs/${org}/roles`;
  const member = (membership: string, ws = WS.open) =>
    `/api/v2/workspaces/${ws}/members/${membership}`;
  const save = (who: Who, name: string, policies: string[], org = ORG_A) =>
    call(who, "POST", roles(org), { name, policies });
  const created = async (name: string, policies: string[], who: Who = "alice", org = ORG_A) => {
    const res = await save(who, name, policies, org);
    expect([res.status, res.data]).toMatchObject([200, { name }]);
    return res.data.id as string;
  };
  const assign = (who: Who, membership: string, body: Body, ws = WS.open) =>
    call(who, "PATCH", member(membership, ws), body);
  const stored = async (membership: string) =>
    (
      await h.sql`select role, custom_role_id, custom_role_standing, custom_policies, granted_by,
          granted_at, deleted_at
        from workspace_membership where id = ${membership}`
    )[0] as {
      role: string;
      custom_role_id: string | null;
      custom_role_standing: string | null;
      granted_by: string | null;
      granted_at: Date | null;
      deleted_at: Date | null;
    };

  const READ = ["project:read", "report:view"];
  /** What an observer may do. */
  const SEEN = ["project:read", "conversation:read", "report:view"];
  const edit = (id: string, name: string, policies: string[]) =>
    call("alice", "PUT", `${roles()}/${id}`, { name, policies });
  const usage = async () =>
    (await call("alice", "GET", `/api/v2/workspaces/${WS.open}/usage`)).data;
  const orgMember = async (user: string) =>
    ((await call("alice", "GET", `/api/v2/orgs/${ORG_A}/members`)).data as unknown as Body[]).find(
      (m) => m.user_id === user,
    );
  /** Every way to what was said in the open project. */
  const conversationRoutes = [
    ["GET", `/api/v2/bff/conversations?project_id=${P.open}`],
    ["GET", `/api/v2/bff/conversations/${CONVERSATION}`],
    ["GET", `/api/v2/bff/conversations/${CONVERSATION}/chunks`],
    ["GET", `/api/projects/${P.open}/transcripts`],
    ["GET", `/api/v2/bff/chats?project_id=${P.open}`],
    ["GET", `/api/v2/bff/chats/${CHAT}`],
    ["GET", `/api/v2/projects/${P.open}/conversation-usage`],
  ] as const;
  const statuses = async (who: Who) =>
    Promise.all(conversationRoutes.map(([m, path]) => status(who, m, path)));

  let reader: string;
  let theirs: string;

  test("an owner sees the built-in roles with their permissions and creates one", async () => {
    reader = await created("Report reader", READ);
    const list = (await call("alice", "GET", roles())).data as unknown as {
      built_in: { role: string; policies: string[] }[];
      roles: Role[];
      grantable: string[];
    };
    expect(list.built_in.map((r) => r.role)).toEqual([
      "observer",
      "external",
      "member",
      "billing",
      "admin",
      "owner",
    ]);
    expect(list.built_in[0]?.policies).toEqual([
      "project:read",
      "conversation:read",
      "report:view",
    ]);
    expect(list.roles).toMatchObject([
      { id: reader, name: "Report reader", policies: READ, member_count: 0, can_manage: true },
    ]);
    expect(list.grantable).toHaveLength(25);
  });

  test("only the organisation's owners and admins manage its roles", async () => {
    for (const who of ["rita", "bob", "dave"] as const) {
      expect(await status(who, "GET", roles())).toBe(403);
      expect((await save(who, "Mine", READ)).status).toBe(403);
      expect(await status(who, "PUT", `${roles()}/${reader}`, { name: "x", policies: READ })).toBe(
        403,
      );
      expect(await status(who, "DELETE", `${roles()}/${reader}`)).toBe(403);
    }
    expect(await status("anonymous", "GET", roles())).toBe(401);
    expect(await status("erin", "GET", roles())).toBe(200);
  });

  test("a role needs a free name, known permissions and what they depend on", async () => {
    const refused = async (name: string, policies: string[]) => {
      const res = await save("alice", name, policies);
      return [res.status, JSON.stringify(res.data)];
    };
    expect(await refused("Admin", READ)).toEqual([409, expect.stringContaining("role.name_taken")]);
    expect(await refused("report READER", READ)).toEqual([
      409,
      expect.stringContaining("role.name_taken"),
    ]);
    expect(await refused("   ", READ)).toEqual([
      400,
      expect.stringContaining("role.name_required"),
    ]);
    expect(await refused("Empty", [])).toEqual([
      400,
      expect.stringContaining("role.permissions_required"),
    ]);
    expect(await refused("Odd", ["project:read", "*"])).toEqual([
      400,
      expect.stringContaining("role.unknown_permission"),
    ]);
    expect(await refused("Chat only", ["chat:use"])).toEqual([
      400,
      expect.stringContaining("role.missing_prerequisite"),
    ]);
    const [row] = await h.sql`select count(*)::int as n from org_custom_role`;
    expect(row?.n).toBe(1);
  });

  test("a member starts with access to conversations", async () => {
    expect(await statuses("rita")).toEqual([200, 200, 200, 200, 200, 200, 200]);
  });

  test("a role without conversation:read is refused on every conversation route", async () => {
    expect((await assign("alice", M.rita, { custom_role_id: reader })).status).toBe(200);
    expect(await stored(M.rita)).toMatchObject({
      role: "member",
      custom_role_id: reader,
      granted_by: U.alice.app,
    });
    expect(await statuses("rita")).toEqual([403, 403, 403, 403, 403, 403, 403]);
    // The project and its reports stay open: the role lists those.
    expect(await status("rita", "GET", `/api/v2/projects/${P.open}/bff`)).toBe(200);
    expect(await status("rita", "GET", `/api/projects/${P.open}/reports`)).toBe(200);
    expect(
      await status("rita", "PATCH", `/api/v2/bff/projects/${P.open}`, { name: "Renamed" }),
    ).toBe(403);
    // Search finds the project, and nothing of what was said in it.
    const found = (await call("rita", "GET", "/api/home/search?query=heat")).data as Record<
      string,
      unknown[]
    >;
    expect(found.projects).toHaveLength(1);
    expect([found.conversations, found.transcripts, found.chats]).toEqual([[], [], []]);
  });

  test("the member list names the role and the dashboard is told what it allows", async () => {
    const mine = (await call("rita", "GET", `/api/v2/workspaces/${WS.open}/settings`)).data;
    expect(mine).toMatchObject({
      my_role: "member",
      my_custom_role: { id: reader, name: "Report reader" },
      my_policies: READ,
      custom_roles: [],
    });
    const all = (await call("alice", "GET", `/api/v2/workspaces/${WS.open}/settings`)).data;
    expect(all.custom_roles).toMatchObject([
      { id: reader, name: "Report reader", assignable: true, for_externals: true },
    ]);
    expect((all.members as Body[]).find((m) => m.user_id === U.rita.app)?.custom_role).toEqual({
      id: reader,
      name: "Report reader",
    });
  });

  test("editing a role changes access for its holders at once, both ways", async () => {
    const change = (policies: string[]) => edit(reader, "Report reader", policies);
    expect((await change([...READ, "conversation:read"])).data.member_count).toBe(1);
    expect(await statuses("rita")).toEqual([200, 200, 200, 200, 403, 403, 200]);
    expect((await change(READ)).status).toBe(200);
    expect(await statuses("rita")).toEqual([403, 403, 403, 403, 403, 403, 403]);
  });

  test("a role id of another organisation is not found anywhere", async () => {
    theirs = await created("Theirs", READ, "bob", ORG_B);
    const assigned = await assign("alice", M.mo, { custom_role_id: theirs });
    expect([assigned.status, assigned.text]).toEqual([
      404,
      expect.stringContaining("role.not_found"),
    ]);
    expect(
      await status("alice", "PUT", `${roles()}/${theirs}`, { name: "x", policies: READ }),
    ).toBe(404);
    expect(await status("alice", "DELETE", `${roles()}/${theirs}`)).toBe(404);
    for (const bad of ["not-an-id", n("99", 9)])
      expect((await assign("alice", M.mo, { custom_role_id: bad })).status).toBe(404);
    expect(await stored(M.mo)).toMatchObject({ role: "member", custom_role_id: null });
    // Even a row pointed at it by hand grants nothing.
    await h.sql`update workspace_membership set custom_role_id = ${theirs} where id = ${M.mo}`;
    expect(await status("admin", "GET", `/api/v2/projects/${P.open}/bff`)).toBe(404);
    await h.sql`update workspace_membership set custom_role_id = null where id = ${M.mo}`;
  });

  test("a role in use cannot be deleted", async () => {
    const res = await call("alice", "DELETE", `${roles()}/${reader}`);
    expect([res.status, res.text]).toEqual([409, expect.stringContaining("role.in_use")]);
    expect(await statuses("rita")).toEqual([403, 403, 403, 403, 403, 403, 403]);
  });

  test("a narrow member manager assigns and changes only within their own permissions", async () => {
    const lead = await created("Team lead", [...READ, "member:manage", "member:invite"]);
    const bigger = await created("Chatter", [...READ, "conversation:read", "chat:use"]);
    expect((await assign("alice", M.mo, { custom_role_id: lead })).status).toBe(200);

    // More than they hold, as a custom role or a built-in one.
    for (const body of [
      { custom_role_id: bigger },
      { role: "member" },
      { role: "admin" },
      { role: "owner" },
    ]) {
      expect((await assign("admin", M.rita, body)).status).toBe(403);
      expect((await assign("admin", M.mo, body)).status).toBe(403);
    }
    // Nor may they change or remove someone who holds more than they do.
    expect((await assign("admin", M.alice, { custom_role_id: reader })).status).toBe(403);
    expect(await status("admin", "DELETE", member(M.alice))).toBe(403);
    expect(await stored(M.alice)).toMatchObject({ role: "owner", custom_role_id: null });
    // Nor invite with a role beyond their own.
    for (const role of ["member", "admin", "external"])
      expect(
        await status("admin", "POST", `/api/v2/workspaces/${WS.open}/invite`, {
          email: "new.person@example.com",
          role,
        }),
      ).toBe(403);
    // Within their own it works, the role list tells the picker which those are.
    const settings = (await call("admin", "GET", `/api/v2/workspaces/${WS.open}/settings`)).data;
    expect(
      Object.fromEntries(
        (settings.custom_roles as { name: string; assignable: boolean }[]).map((r) => [
          r.name,
          r.assignable,
        ]),
      ),
    ).toEqual({ Chatter: false, "Report reader": true, "Team lead": true });
    expect((await assign("admin", M.rita, { custom_role_id: lead })).status).toBe(200);
    expect((await assign("admin", M.rita, { custom_role_id: reader })).status).toBe(200);
    // They are no organisation manager, whatever their workspace role lists.
    expect((await save("admin", "Mine", READ)).status).toBe(403);
    expect((await assign("alice", M.mo, { role: "member" })).status).toBe(200);
    expect(await stored(M.mo)).toMatchObject({ role: "member", custom_role_id: null });
  });

  test("a built-in member with no member:manage cannot assign anything", async () => {
    expect((await assign("admin", M.rita, { role: "member" })).status).toBe(403);
    expect((await assign("rita", M.rita, { role: "member" })).status).toBe(403);
  });

  test("an admin narrowed by a custom role cannot create, widen or assign beyond it", async () => {
    const narrow = await created("Coordinator", [...READ, "member:manage"]);
    // erin is an organisation admin; alice gives them a seat in `open` under the narrow role.
    await h.sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${n("e1", 9)}, ${WS.open}, ${U.erin.app}, 'member', 'direct')`;
    expect((await assign("alice", n("e1", 9), { custom_role_id: narrow })).status).toBe(200);

    const make = await save("erin", "Wider", [...READ, "conversation:read"]);
    expect([make.status, make.text]).toEqual([
      403,
      expect.stringContaining("role.permission_not_held"),
    ]);
    // Their own role is no way round it.
    expect(
      await status("erin", "PUT", `${roles()}/${narrow}`, {
        name: "Coordinator",
        policies: [...READ, "member:manage", "conversation:read"],
      }),
    ).toBe(403);
    const list = (await call("erin", "GET", roles())).data as unknown as {
      roles: Role[];
      grantable: string[];
    };
    expect(list.grantable).toEqual([...READ, "member:manage"]);
    const chatter = list.roles.find((r) => r.name === "Chatter") as Role;
    expect(chatter.can_manage).toBe(false);
    // A role beyond them is not theirs to rewrite, delete or assign.
    expect(
      await status("erin", "PUT", `${roles()}/${chatter.id}`, { name: "Chatter", policies: READ }),
    ).toBe(403);
    expect(await status("erin", "DELETE", `${roles()}/${chatter.id}`)).toBe(403);
    expect((await assign("erin", M.rita, { custom_role_id: chatter.id })).status).toBe(403);
    // Within it they still do their job.
    expect((await save("erin", "Small", ["project:read"])).status).toBe(200);
    await h.sql`delete from workspace_membership where id = ${n("e1", 9)}`;
    // Without the narrow role the organisation admin holds everything again.
    expect((await save("erin", "Wider", [...READ, "conversation:read"])).status).toBe(200);
  });

  test("visibility and moves never widen what a custom role's holder reaches", async () => {
    const mover = await created("Mover", [
      "project:read",
      "project:set_private",
      "project:move",
      "project:share",
    ]);
    // rita owns the closed workspace and holds only `mover` in the open one.
    await h.sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${n("e1", 7)}, ${WS.closed}, ${U.rita.app}, 'owner', 'direct')`;
    expect((await assign("alice", M.rita, { custom_role_id: mover })).status).toBe(200);
    const visibility = (project: string, to: string) =>
      status("rita", "PATCH", `/api/v2/projects/${project}/visibility`, { visibility: to });
    // The private project is not shared with them: they cannot open it to themselves.
    expect(await visibility(P.private, "workspace")).toBe(404);
    expect(
      await status("rita", "POST", `/api/v2/projects/${P.private}/members`, {
        email: U.rita.email,
      }),
    ).toBe(404);
    expect(
      await status("rita", "POST", `/api/v2/projects/${P.private}/move`, {
        target_workspace_id: WS.closed,
      }),
    ).toBe(404);
    // Nor move an open one to where they would do more with it.
    const move = await call("rita", "POST", `/api/v2/projects/${P.open}/move`, {
      target_workspace_id: WS.closed,
    });
    expect([move.status, move.text]).toEqual([
      403,
      expect.stringContaining("project.move_beyond_role"),
    ]);
    const kept = await h.sql`select workspace_id, visibility from project
      where id in (${P.open}, ${P.private}) order by id`;
    expect(kept.map((p) => [p.workspace_id, p.visibility])).toEqual([
      [WS.open, "workspace"],
      [WS.open, "private"],
    ]);
    // A project they can open, they may change; once private it is out of their reach.
    expect(await visibility(P.open, "private")).toBe(200);
    expect(await visibility(P.open, "workspace")).toBe(404);
    await h.sql`update project set visibility = 'workspace' where id = ${P.open}`;
    await h.sql`delete from workspace_membership where id = ${n("e1", 7)}`;
  });

  test("changing back to a built-in role restores it", async () => {
    expect((await assign("alice", M.rita, { role: "member" })).status).toBe(200);
    expect(await statuses("rita")).toEqual([200, 200, 200, 200, 200, 200, 200]);
    expect((await assign("alice", M.rita, {})).status).toBe(400);
    expect((await assign("alice", M.rita, { role: "member", custom_role_id: reader })).status).toBe(
      400,
    );
    expect((await assign("alice", M.rita, { role: "external" })).status).toBe(400);
  });

  test("the last admin rule holds when the new role is a custom one", async () => {
    const res = await assign("alice", M.alice, { custom_role_id: reader });
    expect([res.status, res.text]).toEqual([400, expect.stringContaining("member.last_")]);
  });

  test("tier gates apply on top of a custom role", async () => {
    const hooks = await created(
      "Integrator",
      ["project:read", "conversation:read", "workspace:webhooks"],
      "bob",
      ORG_B,
    );
    await h.sql`insert into workspace_membership (id, workspace_id, user_id, role, source, custom_role_id)
      values (${n("e1", 8)}, ${WS.b}, ${U.erin.app}, 'external', 'direct', ${hooks})`;
    const res = await call("erin", "GET", `/api/projects/${P.b}/webhooks`);
    expect([res.status, res.text]).toEqual([403, expect.stringContaining("changemaker")]);
  });

  test("an unused role is deleted, and its name is free again", async () => {
    const id = await created("Temporary", ["project:read"]);
    expect(await status("alice", "DELETE", `${roles()}/${id}`)).toBe(200);
    expect(await status("alice", "DELETE", `${roles()}/${id}`)).toBe(404);
    expect((await assign("alice", M.rita, { custom_role_id: id })).status).toBe(404);
    await created("Temporary", ["project:read"]);
  });

  test("a read-only role is stored as observer while its holder stays a member", async () => {
    const before = await usage();
    const seats = await countAccountSeats(h.deps.db, BA);
    const looker = await created("Looker", SEEN);
    expect((await assign("alice", M.rita, { custom_role_id: looker })).status).toBe(200);
    // The stored role is what a release without custom roles reads.
    expect(await stored(M.rita)).toMatchObject({ role: "observer", custom_role_id: looker });
    // Seats, member lists and the dashboard still count a member.
    expect(await usage()).toMatchObject({
      seat_count: before.seat_count,
      member_count: before.member_count,
      observer_count: 0,
    });
    expect(await countAccountSeats(h.deps.db, BA)).toBe(seats);
    expect(await orgMember(U.rita.app)).toMatchObject({
      is_external: false,
      direct_workspace_roles: { [WS.open]: "member" },
    });
    const settings = await call("rita", "GET", `/api/v2/workspaces/${WS.open}/settings`);
    expect(settings.data).toMatchObject({ my_role: "member", my_policies: SEEN });

    // The stored role follows the role's permissions.
    for (const [policies, under] of [
      [[...SEEN, "chat:use"], "observer"],
      [READ, "member"],
      [["upgrade:request", "workspace:view_usage"], "member"],
      [
        [
          "workspace:view_usage",
          "workspace:view_invoices",
          "workspace:update_payment",
          "upgrade:request",
        ],
        "billing",
      ],
      [SEEN, "observer"],
    ] as const) {
      expect((await edit(looker, "Looker", [...policies])).status).toBe(200);
      expect((await stored(M.rita)).role).toBe(under);
    }
    expect((await assign("alice", M.rita, { role: "member" })).status).toBe(200);
    expect(await stored(M.rita)).toMatchObject({ role: "member", custom_role_id: null });
  });

  test("a role an external holds is never edited past what a member may do", async () => {
    const guest = n("e1", 20);
    await h.sql`insert into workspace_membership (id, workspace_id, user_id, role, source)
      values (${guest}, ${WS.open}, ${U.bob.app}, 'external', 'direct')`;
    const id = await created("Guest reader", SEEN);
    expect((await assign("alice", guest, { custom_role_id: id })).status).toBe(200);
    expect(await stored(guest)).toMatchObject({ role: "observer" });
    expect(await usage()).toMatchObject({ external_count: 1, observer_count: 0 });
    expect(await orgMember(U.bob.app)).toMatchObject({
      is_external: true,
      direct_workspace_roles: { [WS.open]: "external" },
    });

    for (const wider of ["member:manage", "workspace:view_invoices"]) {
      const res = await edit(id, "Guest reader", [...SEEN, wider]);
      expect([res.status, res.text]).toEqual([
        400,
        expect.stringContaining("role.not_for_externals"),
      ]);
    }
    const [kept] = await h.sql`select policies from org_custom_role where id = ${id}`;
    expect(kept?.policies).toEqual(SEEN);
    // Within a member's permissions the edit goes through.
    expect((await edit(id, "Guest reader", [...SEEN, "chat:use"])).status).toBe(200);

    // Back to the plain role they are an external again, and no longer hold up an edit.
    expect((await assign("alice", guest, { role: "external" })).status).toBe(200);
    expect(await stored(guest)).toMatchObject({ role: "external", custom_role_id: null });
    expect((await assign("alice", guest, { custom_role_id: id })).status).toBe(200);
    expect(await status("alice", "DELETE", member(guest))).toBe(200);
    expect((await edit(id, "Guest reader", [...SEEN, "member:manage"])).status).toBe(200);
    await h.sql`delete from workspace_membership where id = ${guest}`;
  });

  describe("the access report", () => {
    const base = `/api/v2/orgs/${ORG_A}/access-report`;
    type Row = {
      user_id: string;
      name: string;
      email: string;
      dembrane_support: boolean;
      workspace_id: string | null;
      project_id: string | null;
      role: string;
      custom_role: string | null;
      covers_open_projects: boolean;
      access: string;
      since: string | null;
      granted_by: string | null;
      invitation_accepted_at: string | null;
      invited_by: string | null;
      last_sign_in_at: string | null;
      two_step_sign_in: "app" | "provider" | "skipping" | "not_set_up" | null;
      two_step_skips_left: number | null;
    };
    const rows = async () => (await call("alice", "GET", base)).data.people as unknown as Row[];
    const of = (all: Row[], who: keyof typeof U, ws: string | null, project: string | null) =>
      all.filter(
        (r) => r.user_id === U[who].app && r.workspace_id === ws && r.project_id === project,
      );

    beforeAll(async () => {
      // bob is invited into the closed workspace as an external and accepts.
      const sent = await call("alice", "POST", `/api/v2/workspaces/${WS.closed}/invite`, {
        email: U.bob.email,
        role: "external",
      });
      expect(sent.status).toBe(200);
      const [invite] = await h.sql`select id from workspace_invite where email = ${U.bob.email}`;
      expect(await status("bob", "POST", `/api/v2/me/invites/${invite?.id}/accept`)).toBe(200);
      expect((await assign("alice", M.rita, { custom_role_id: reader })).status).toBe(200);
      await h.sql`insert into project_membership (id, project_id, user_id, granted_by)
        values (${n("e5", 1)}, ${P.private}, ${U.rita.app}, ${U.alice.app})`;
      await h.sql`update auth_user set two_factor_enabled = true where id = ${U.rita.directus}`;
    });

    test("is for the organisation's owners and admins", async () => {
      for (const path of [base, `${base}/people.csv`, `${base}/permissions.csv`]) {
        expect(await status("alice", "GET", path)).toBe(200);
        expect(await status("erin", "GET", path)).toBe(200);
        for (const who of ["rita", "bob", "dave"] as const)
          expect(await status(who, "GET", path)).toBe(403);
        expect(await status("anonymous", "GET", path)).toBe(401);
      }
    });

    test("shows each person's role, how they got it and their sign-in", async () => {
      const all = await rows();
      expect(of(all, "rita", WS.open, null)).toMatchObject([
        {
          role: "member",
          custom_role: "Report reader",
          access: "direct",
          granted_by: "Alice Owner",
          two_step_sign_in: "app",
        },
      ]);
      expect(of(all, "rita", WS.open, null)[0]?.last_sign_in_at).not.toBeNull();
      // The workspace row stands for the projects that are not private.
      expect(of(all, "rita", WS.open, null)[0]?.covers_open_projects).toBe(true);
      expect(of(all, "rita", WS.open, P.open)).toEqual([]);
      expect(of(all, "rita", WS.open, P.private)).toMatchObject([
        { access: "project_share", granted_by: "Alice Owner", custom_role: "Report reader" },
      ]);
      // erin reaches the open workspace through the organisation, and not the closed one.
      expect(of(all, "erin", WS.open, null)).toMatchObject([
        { role: "admin", access: "inherited", granted_by: null, two_step_sign_in: "not_set_up" },
      ]);
      expect(of(all, "erin", WS.open, P.private)).toMatchObject([{ access: "inherited" }]);
      expect(of(all, "erin", WS.closed, null)).toEqual([]);
      expect(of(all, "erin", null, null)).toMatchObject([
        { role: "admin", access: "organisation" },
      ]);
      // A member without a share does not appear on the private project.
      expect(of(all, "admin", WS.open, P.private)).toEqual([]);
      const [guest] = of(all, "bob", WS.closed, null);
      expect(guest).toMatchObject({
        role: "external",
        access: "direct",
        invited_by: "Alice Owner",
        granted_by: "Alice Owner",
      });
      expect(guest?.invitation_accepted_at).not.toBeNull();
      // Nothing of another organisation.
      expect(all.filter((r) => r.workspace_id === WS.b)).toEqual([]);
    });

    test("lists only private projects one by one, however many projects there are", async () => {
      const before = await rows();
      const add = async (from: number, count: number, visibility: string) => {
        for (let k = from; k < from + count; k++)
          await h.sql`insert into project (id, name, language, workspace_id, visibility,
              is_conversation_allowed)
            values (${n("f1", k)}, ${`Bulk ${k}`}, 'en', ${WS.open}, ${visibility}, true)`;
      };
      await add(1, 60, "workspace");
      const open = await rows();
      expect(open).toHaveLength(before.length);
      expect(open.filter((r) => r.project_id).map((r) => r.project_id)).toEqual(
        before.filter((r) => r.project_id).map(() => P.private),
      );
      // A private project adds a row for each person who may open it: alice and erin as
      // admins of the workspace, and nobody for the members it is not shared with.
      await add(61, 3, "private");
      const exceptions = (await rows()).filter((r) => r.project_id);
      expect(exceptions).toHaveLength(before.filter((r) => r.project_id).length + 3 * 2);
      const places = new Set(open.map((r) => r.workspace_id)).size;
      const everyone = new Set(open.map((r) => r.user_id)).size;
      expect((await rows()).length).toBeLessThanOrEqual(everyone * places + exceptions.length);
      await h.sql`delete from project where name like 'Bulk %'`;
    });

    test("shows an admin every workspace, the same as an owner", async () => {
      const seen = async (who: Who) =>
        ((await call(who, "GET", base)).data.people as unknown as Row[]).map((r) => [
          r.user_id,
          r.workspace_id,
          r.project_id,
        ]);
      expect(await seen("erin")).toEqual(await seen("alice"));
      expect(new Set((await seen("erin")).map(([, ws]) => ws))).toEqual(
        new Set([null, WS.open, WS.closed]),
      );
      // erin has no role in the closed workspace.
      expect((await call("erin", "GET", `${base}/people.csv`)).text).toContain("Council");
    });

    test("shows an organisation's admins dembrane staff by name, with no address", async () => {
      const staffRole = n("d0", 1);
      await h.sql`insert into directus_roles (id, name) values (${staffRole}, 'Administrator')`;
      await h.sql`update directus_users set role = ${staffRole} where id = ${U.bob.directus}`;
      // bob also gave rita the private project, so their name shows as a giver.
      await h.sql`update project_membership set granted_by = ${U.bob.app} where id = ${n("e5", 1)}`;
      try {
        const all = await rows();
        const theirs = all.filter((r) => r.user_id === U.bob.app);
        expect(theirs.length).toBeGreaterThan(0);
        for (const r of theirs)
          expect(r).toMatchObject({ name: "Bob Other", email: "", dembrane_support: true });
        expect(of(all, "rita", WS.open, P.private)).toMatchObject([
          { granted_by: "dembrane support, Bob Other", dembrane_support: false },
        ]);
        for (const path of [base, `${base}/people.csv`, `${base}/people.csv?language=nl-NL`]) {
          const { text } = await call("erin", "GET", path);
          expect([path, text.includes(U.bob.email)]).toEqual([path, false]);
        }
        expect((await call("erin", "GET", `${base}/people.csv`)).text).toContain(
          '"dembrane support, Bob Other",,',
        );
        // Staff who run the organisation see the person whole.
        await h.sql`update directus_users set role = ${staffRole} where id = ${U.alice.directus}`;
        const whole = (await rows()).filter((r) => r.user_id === U.bob.app);
        for (const r of whole)
          expect(r).toMatchObject({ email: U.bob.email, dembrane_support: false });
      } finally {
        await h.sql`update project_membership set granted_by = ${U.alice.app}
          where id = ${n("e5", 1)}`;
        await h.sql`update directus_users set role = null
          where id in (${U.alice.directus}, ${U.bob.directus})`;
        await h.sql`delete from directus_roles where id = ${staffRole}`;
      }
    });

    test("leaves a support visitor's sign-in and two-step status blank", async () => {
      const visit = n("e1", 22);
      await h.sql`insert into workspace_membership (id, workspace_id, user_id, role, source, expires_at)
        values (${visit}, ${WS.open}, ${U.bob.app}, 'admin', 'staff_support',
          now() + interval '1 hour')`;
      await h.sql`update auth_user set two_factor_enabled = true where id = ${U.bob.directus}`;
      const all = await rows();
      const visits = all.filter((r) => r.access === "support");
      expect(visits.map((r) => r.project_id)).toEqual([null, P.private]);
      for (const r of visits)
        expect(r).toMatchObject({
          name: "Bob Other",
          email: "",
          dembrane_support: true,
          last_sign_in_at: null,
          two_step_sign_in: null,
        });
      // Their own membership elsewhere in the organisation reads as anyone's does.
      const [own] = of(all, "bob", WS.closed, null);
      expect(own?.two_step_sign_in).toBe("app");
      expect(own?.last_sign_in_at).not.toBeNull();
      await h.sql`delete from workspace_membership where id = ${visit}`;
      await h.sql`update auth_user set two_factor_enabled = false where id = ${U.bob.directus}`;
    });

    test("shows two-step sign-in as the Sign-in page does", async () => {
      const erin = async () => of(await rows(), "erin", WS.open, null)[0];
      const csv = async (language = "") =>
        (await call("alice", "GET", `${base}/people.csv${language}`)).text
          .split("\r\n")
          .filter((line) => line.includes("Erin"));
      // The reader has met the requirement themselves.
      await h.sql`update auth_user set two_factor_enabled = true where id = ${U.alice.directus}`;
      await h.sql`update auth_session set second_step_at = now()
        where user_id = ${U.alice.directus}`;
      await h.sql`insert into org_two_step_policy (org_id, required, skips_allowed, required_since)
        values (${ORG_A}, true, 2, now())
        on conflict (org_id) do update set required = true, skips_allowed = 2, required_since = now()`;
      try {
        expect(await erin()).toMatchObject({
          two_step_sign_in: "skipping",
          two_step_skips_left: 2,
        });
        expect((await csv())[0]).toContain("2 skips left");
        // Met through the organisation's Microsoft, which an admin vouches for.
        const tenant = "11111111-1111-4111-8111-111111111111";
        await h.sql`insert into org_sso_connection
            (org_id, tenant_id, client_id, client_secret_enc, secret_last4, status)
          values (${ORG_A}, ${tenant}, ${tenant}, 'x', '0001', 'ok')`;
        await h.sql`insert into org_two_step_provider (org_id, provider, tenant_id, confirmed_at)
          values (${ORG_A}, 'microsoft', ${tenant}, now())`;
        await h.sql`insert into auth_account (id, user_id, account_id, provider_id)
          values (${n("e6", 1)}, ${U.erin.directus}, ${`${tenant}:erin`}, 'entra')`;
        expect(await erin()).toMatchObject({
          two_step_sign_in: "provider",
          two_step_skips_left: null,
        });
        expect((await csv())[0]).toContain("Set up with Microsoft");
        expect((await csv("?language=nl-NL"))[0]).toContain("Ingesteld via Microsoft");
      } finally {
        await h.sql`delete from auth_account where id = ${n("e6", 1)}`;
        await h.sql`delete from org_two_step_provider where org_id = ${ORG_A}`;
        await h.sql`delete from org_sso_connection where org_id = ${ORG_A}`;
        await h.sql`delete from org_two_step_policy where org_id = ${ORG_A}`;
        await h.sql`update auth_user set two_factor_enabled = false
          where id = ${U.alice.directus}`;
        await h.sql`update auth_session set second_step_at = null
          where user_id = ${U.alice.directus}`;
      }
    });

    test("leaves history blank where none was recorded", async () => {
      expect(of(await rows(), "admin", null, null)).toMatchObject([
        { granted_by: null, invitation_accepted_at: null, invited_by: null },
      ]);
    });

    test("sets every role against every permission", async () => {
      const { matrix } = (await call("alice", "GET", base)).data as unknown as {
        matrix: {
          permissions: { key: string; scope: string }[];
          roles: { name: string; kind: string; permissions: string[] }[];
        };
      };
      expect(matrix.permissions).toHaveLength(32);
      expect(matrix.roles.filter((r) => r.kind === "workspace")).toHaveLength(6);
      expect(matrix.roles.filter((r) => r.kind === "organisation")).toHaveLength(4);
      expect(matrix.roles.find((r) => r.name === "Report reader")).toEqual({
        name: "Report reader",
        kind: "custom",
        permissions: READ,
      });
    });

    test("exports both as CSV, in English or Dutch, with typed names kept inert", async () => {
      await created("=1+1", ["project:read"]);
      const people = await call("alice", "GET", `${base}/people.csv`);
      expect(people.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(people.headers.get("content-disposition")).toContain("access-people.csv");
      expect(people.headers.get("cache-control")).toBe("no-store");
      expect(people.text.startsWith("Name,Email,Workspace,Project,Role,")).toBe(true);
      expect(people.text).toContain("Report reader,custom");
      expect(people.text).toContain("Organisation role");
      expect(people.text).toContain("All projects that are not private");
      const words = await call("alice", "GET", `${base}/people.csv?language=nl-NL`);
      expect(words.text).toContain("Alle projecten die niet privé zijn");
      const dutch = await call("alice", "GET", `${base}/permissions.csv?language=nl-NL`);
      expect(dutch.text.startsWith("Recht,Code,Geldt voor,")).toBe(true);
      expect(dutch.text).toContain("Gesprekken lezen,conversation:read,werkruimte");
      expect(dutch.text).toContain("'=1+1 (eigen)");
      expect(dutch.text).not.toContain(",=1+1");
    });

    test("shows open invitations, connected agents and webhooks, in the report and its files", async () => {
      await h.sql`insert into org_invite (id, org_id, email, role, invited_by, expires_at)
        values (${n("e6", 1)}, ${ORG_A}, 'new.colleague@example.test', 'member', ${U.alice.app},
          now() + interval '7 days'),
        (${n("e6", 2)}, ${ORG_A}, 'too.late@example.test', 'member', ${U.alice.app},
          now() - interval '1 day')`;
      await h.sql`insert into workspace_invite (id, workspace_id, email, role, invited_by, expires_at)
        values (${n("e6", 3)}, ${WS.open}, 'guest@example.test', 'external', ${U.alice.app},
          now() + interval '7 days')`;
      await h.sql`insert into agent_grant (id, app_user_id, directus_user_id, client_id, client_name,
          org_ids, consent_accepted_at, created_at, expires_at)
        values (${n("e7", 1)}, ${U.rita.app}, ${U.rita.directus}, ${n("e7", 9)}, 'Research helper',
          ${`["${ORG_A}"]`}::text::json, now(), now(), now() + interval '30 days')`;
      await h.sql`insert into agent_grant (id, app_user_id, directus_user_id, client_id, client_name,
          org_ids, consent_accepted_at, created_at, expires_at, revoked_at)
        values (${n("e7", 2)}, ${U.rita.app}, ${U.rita.directus}, ${n("e7", 9)}, 'Gone helper',
          ${`["${ORG_A}"]`}::text::json, now(), now(), now() + interval '30 days', now())`;
      await h.sql`insert into project_webhook (id, project_id, name, url, secret, status, user_created)
        values (${n("e8", 1)}, ${P.open}, 'Send to archive',
          'https://hooks.example.test/in/SECRET-PATH?key=SECRET-KEY', 'SECRET', 'published',
          ${U.alice.directus})`;

      const data = (await call("alice", "GET", base)).data as unknown as {
        invitations: Body[];
        agents: Body[];
        webhooks: Body[];
      };
      expect(
        data.invitations.map((i) => [i.email, i.workspace_name, i.role, i.invited_by]),
      ).toEqual([
        ["guest@example.test", "Participation", "external", "Alice Owner"],
        ["new.colleague@example.test", null, "member", "Alice Owner"],
      ]);
      expect(data.agents).toMatchObject([{ agent: "Research helper", email: U.rita.email }]);
      expect(data.webhooks).toMatchObject([
        { name: "Send to archive", host: "hooks.example.test", project_name: "Heat in the city" },
      ]);
      expect(JSON.stringify(data)).not.toContain("SECRET");

      for (const [file, holds] of [
        ["invitations.csv", "new.colleague@example.test"],
        ["agents.csv", "Research helper"],
        ["webhooks.csv", "hooks.example.test"],
      ] as const) {
        const got = await call("alice", "GET", `${base}/${file}`);
        expect([file, got.status, got.text.includes(holds)]).toEqual([file, 200, true]);
        expect(got.text).not.toContain("SECRET");
        expect(await status("rita", "GET", `${base}/${file}`)).toBe(403);
      }
    });

    test("keeps who reviewed it last and when", async () => {
      expect((await call("alice", "GET", base)).data.last_review).toBeNull();
      expect(await status("rita", "POST", `${base}/reviews`)).toBe(403);
      const first = await call("alice", "POST", `${base}/reviews`);
      expect([first.status, first.data.by]).toEqual([200, "Alice Owner"]);
      expect(await status("erin", "POST", `${base}/reviews`)).toBe(200);
      const last = (await call("alice", "GET", base)).data.last_review as Body;
      expect(last.by).toBe("Erin Admin");
      expect(Date.parse(last.at as string)).toBeGreaterThanOrEqual(
        Date.parse(first.data.at as string),
      );
      // The name stays as it was, whatever the account does later.
      await h.sql`update app_user set display_name = 'Somebody else' where id = ${U.erin.app}`;
      expect(((await call("alice", "GET", base)).data.last_review as Body).by).toBe("Erin Admin");
      await h.sql`update app_user set display_name = 'Erin Admin' where id = ${U.erin.app}`;
    });
  });
});
