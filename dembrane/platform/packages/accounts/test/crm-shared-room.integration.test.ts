import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { Access, DrizzleAccessStore, resolveWorkspace } from "@dembrane/access";
import { newId } from "@dembrane/core";
import { schema } from "@dembrane/db";
import { and, eq } from "drizzle-orm";
import { crmDealsStorage, DEAL_WON_EVENT } from "../src/crm-deals-storage";
import { accountsRoutes } from "../src/routes";
import { admin, call, dropDatabase, type World, world } from "./helpers";

// The CRM, Person 360, compliance and shared-room routes against the real schema,
// mounted the way the API mounts them: inside accountsRoutes.
const run = admin ? describe : describe.skip;
const DB = `accounts_crm_room_${process.pid}`;

type Json = Record<string, unknown>;
const ok = (r: { status: number; data: unknown }, status = 200) => {
  if (r.status !== status) throw new Error(`${r.status}: ${JSON.stringify(r.data)}`);
  return r.data as Json;
};

run("CRM deals, Person 360, compliance and the shared room", () => {
  setDefaultTimeout(60_000);
  let w: World;
  let dealId: string;
  let roomPersonId: string;
  let itemId: string;
  let decoyOrgId: string;
  beforeAll(async () => {
    w = await world(DB, accountsRoutes);
    await w.db.insert(schema.staff_policy_grant).values({
      id: newId(),
      appUserId: w.people.staff.appUserId as string,
      policy: "staff:accounts",
      reason: "Fixture for shared workspace access",
    });
    roomPersonId = newId();
    await w.db.insert(schema.account_room_person).values({
      id: roomPersonId,
      orgId: w.orgId,
      email: "advisor@example.test",
      name: "Outside Advisor",
      labels: ["it_security"],
    });
    // A customer organisation that took the internal staff organisation's name first.
    decoyOrgId = newId();
    await w.db.insert(schema.org).values({ id: decoyOrgId, name: "dembrane (staff shared)" });
    await w.db.insert(schema.org_membership).values({
      id: newId(),
      org_id: decoyOrgId,
      user_id: w.people.outsider.appUserId as string,
      role: "owner",
    });
  });
  afterAll(async () => {
    await w?.close();
    await dropDatabase(DB);
  });

  test("staff create a deal and see it on the organisation and in the deal list", async () => {
    const created = ok(
      await call(w, "POST", "/api/v2/admin/crm/deals", "staff", {
        org_id: w.orgId,
        name: "Testdorp yearly plan",
        kind: "plan",
        stage: "proposal",
        expected_value_cents: 1_200_000,
        expected_close_date: "2027-01-31",
        partner_org_id: w.otherOrgId,
      }),
      201,
    );
    dealId = (created.deal as Json).id as string;

    const orgs = ok(await call(w, "GET", "/api/v2/admin/crm/organisations?q=Testdorp", "staff"));
    const org = (orgs.organisations as Json[]).find((o) => o.id === w.orgId);
    expect(org).toBeDefined();

    const deals = ok(await call(w, "GET", `/api/v2/admin/crm/deals?org_id=${w.orgId}`, "staff"));
    expect((deals.deals as Json[]).map((d) => d.id)).toContain(dealId);

    const detail = ok(await call(w, "GET", `/api/v2/admin/crm/deals/${dealId}`, "staff"));
    expect(detail.deal).toBeDefined();

    const updated = ok(
      await call(w, "PATCH", `/api/v2/admin/crm/deals/${dealId}`, "staff", {
        stage: "negotiation",
        expected_close_date: null,
      }),
    );
    expect((updated.deal as Json).stage).toBe("negotiation");

    const quotes = ok(await call(w, "GET", `/api/v2/admin/crm/quotes?org_id=${w.orgId}`, "staff"));
    expect(Array.isArray(quotes.quotes)).toBe(true);
  });

  test("an offer shows as a quote, attaches to the deal, and a signed DPA counts", async () => {
    const offerId = newId();
    const at = new Date("2026-09-20T10:00:00.000Z");
    await w.db.insert(schema.account_document).values([
      {
        id: offerId,
        orgId: w.orgId,
        kind: "offer",
        title: "Offer 2026-014",
        body: "Yearly plan",
        status: "sent",
        sentAt: at,
      },
      {
        id: newId(),
        orgId: w.orgId,
        kind: "dpa",
        title: "Data processing agreement",
        body: "DPA",
        status: "signed",
        sentAt: at,
        signedAt: at,
      },
    ]);
    const quotes = ok(await call(w, "GET", `/api/v2/admin/crm/quotes?org_id=${w.orgId}`, "staff"));
    expect((quotes.quotes as Json[]).map((q) => q.id)).toEqual([offerId]);

    const attached = ok(
      await call(w, "POST", `/api/v2/admin/crm/documents/${offerId}/attach-deal`, "staff", {
        deal_id: dealId,
      }),
    );
    expect((attached.document as Json).deal_id).toBe(dealId);

    const detail = ok(await call(w, "GET", `/api/v2/admin/crm/deals/${dealId}`, "staff"));
    expect((detail.deal as Json).quotes_count).toBe(1);
    expect((detail.deal as Json).dpa_signed).toBe(true);
    const byDeal = ok(await call(w, "GET", `/api/v2/admin/crm/quotes?deal_id=${dealId}`, "staff"));
    expect((byDeal.quotes as Json[]).length).toBe(1);

    const orgs = ok(await call(w, "GET", "/api/v2/admin/crm/organisations?q=Testdorp", "staff"));
    expect((orgs.organisations as Json[]).find((o) => o.id === w.orgId)?.dpa_signed).toBe(true);

    const register = ok(
      await call(w, "GET", `/api/v2/admin/crm/orgs/${w.orgId}/compliance`, "staff"),
    );
    const dpa = (register.records as Json[]).find((r) => r.framework === "dpa");
    expect(dpa?.status).toBe("active");
    expect(dpa?.auto_detected).toBe(true);
    expect(dpa?.effective_at).toBe(at.toISOString());
  });

  test("dates come back as ISO 8601", async () => {
    const list = ok(await call(w, "GET", "/api/v2/admin/crm/people", "staff"));
    for (const p of list.people as Json[])
      expect(p.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const one = ok(
      await call(w, "GET", `/api/v2/admin/crm/people/${w.people.admin.appUserId}`, "staff"),
    );
    expect((one.person as Json).created_at).toMatch(/T.*Z$/);
  });

  test("a customer cannot reach the CRM", async () => {
    expect((await call(w, "GET", "/api/v2/admin/crm/deals", "admin")).status).toBe(403);
  });

  test("Person 360 opens for an app user and for a room contact", async () => {
    const list = ok(await call(w, "GET", "/api/v2/admin/crm/people?q=example.test", "staff"));
    expect((list.people as Json[]).length).toBeGreaterThan(0);

    const user = ok(
      await call(w, "GET", `/api/v2/admin/crm/people/${w.people.admin.appUserId}`, "staff"),
    );
    expect(JSON.stringify(user)).toContain("admin@example.test");

    const contact = ok(
      await call(w, "GET", `/api/v2/admin/crm/people/room:${roomPersonId}`, "staff"),
    );
    expect(JSON.stringify(contact)).toContain("advisor@example.test");
  });

  test("staff record compliance and it shows in the register", async () => {
    const saved = ok(
      await call(w, "PUT", `/api/v2/admin/crm/orgs/${w.orgId}/compliance/ai_act`, "staff", {
        status: "active",
        external_url: "https://example.test/ai_act",
        effective_at: "2026-09-01T00:00:00.000Z",
        expires_at: null,
        notes: "Checked by legal",
      }),
    );
    expect(saved.status).toBe("active");
    // Saving again updates the same record.
    ok(
      await call(w, "PUT", `/api/v2/admin/crm/orgs/${w.orgId}/compliance/ai_act`, "staff", {
        status: "in_review",
      }),
    );

    const org = ok(await call(w, "GET", `/api/v2/admin/crm/orgs/${w.orgId}/compliance`, "staff"));
    const ai_act = (org.records as Json[]).filter((r) => r.framework === "ai_act");
    expect(ai_act.length).toBe(1);
    expect(ai_act[0]?.status).toBe("in_review");

    const all = ok(await call(w, "GET", `/api/v2/admin/compliance?org_id=${w.orgId}`, "staff"));
    expect((all.records as Json[]).some((r) => r.framework === "ai_act")).toBe(true);
  });

  test("staff provision a shared workspace and share items the client sees and opens", async () => {
    const ws = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/shared-workspace`, "staff", {
        auto_invite_org_admins: true,
      }),
    );
    expect(JSON.stringify(ws)).toContain("dembrane x Gemeente Testdorp");
    expect(ws.staff_org_id).not.toBe(decoyOrgId);
    // Provisioning twice keeps one workspace.
    const again = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/shared-workspace`, "staff", {}),
    );
    expect(JSON.stringify(again)).toContain("dembrane x Gemeente Testdorp");

    const list = ok(await call(w, "GET", "/api/v2/admin/shared-workspaces", "staff"));
    expect(JSON.stringify(list)).toContain(w.orgId);

    const item = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/room-items`, "staff", {
        deal_id: dealId,
        kind: "link",
        title: "Proposal deck",
        external_url: "https://example.test/deck",
      }),
      201,
    );
    itemId = ((item.item as Json | undefined)?.id ?? item.id) as string;
    expect(itemId).toBeString();

    const hidden = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/room-items`, "staff", {
        kind: "link",
        title: "Internal notes",
        external_url: "https://example.test/internal",
        visible_to_client: false,
      }),
      201,
    );
    const hiddenId = ((hidden.item as Json | undefined)?.id ?? hidden.id) as string;

    ok(
      await call(w, "PATCH", `/api/v2/admin/orgs/${w.orgId}/room-items/${itemId}`, "staff", {
        pinned: true,
      }),
    );

    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "member"));
    const text = JSON.stringify(room);
    expect(text).toContain("Proposal deck");
    expect(text).not.toContain("Internal notes");
    expect(text).not.toContain(hiddenId);

    ok(
      await call(w, "POST", `/api/v2/orgs/${w.orgId}/shared-room/items/${itemId}/view`, "admin", {
        duration_seconds: 42,
      }),
    );
    // A hidden item cannot be opened by the client.
    expect(
      (
        await call(
          w,
          "POST",
          `/api/v2/orgs/${w.orgId}/shared-room/items/${hiddenId}/view`,
          "admin",
          {},
        )
      ).status,
    ).toBe(404);

    const staffRoom = ok(await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room`, "staff"));
    expect(JSON.stringify(staffRoom)).toContain("admin@example.test");
    const viewed = (staffRoom.room_items as Json[]).find((i) => i.id === itemId);
    expect(viewed?.view_count).toBe(1);
    expect(viewed?.last_viewed_by_email).toBe("admin@example.test");
    for (const m of staffRoom.members as Json[]) expect(m.joined_at).toMatch(/T.*Z$/);

    ok(await call(w, "DELETE", `/api/v2/admin/orgs/${w.orgId}/room-items/${hiddenId}`, "staff"));
  });

  test("a plain member sees shared items but not the offers and DPA", async () => {
    const asMember = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "member"));
    expect(asMember.documents).toEqual([]);
    expect(JSON.stringify(asMember)).toContain("Proposal deck");
    const asAdmin = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "admin"));
    expect((asAdmin.documents as Json[]).map((d) => d.kind).sort()).toEqual(["dpa", "offer"]);
  });

  test("a shared visit is personal, limited to its room and cannot survive expiry or a replacement grant", async () => {
    const join = `/api/v2/admin/orgs/${w.orgId}/shared-workspace/join-staff`;
    expect((await call(w, "POST", join, "key", {})).status).toBe(403);
    const staff = w.people.staff;
    w.people.staff = { ...staff, staffConfirmed: false };
    try {
      expect(await call(w, "POST", join, "staff", {})).toMatchObject({
        status: 403,
        data: { code: "staff.confirmation_required" },
      });
    } finally {
      w.people.staff = staff;
    }
    const joined = ok(await call(w, "POST", join, "staff", {}));
    const workspaceId = joined.workspace_id as string;
    const host = joined.staff_org_id as string;
    const who = w.people.staff;
    const store = new DrizzleAccessStore(w.db);
    const access = new Access(store);
    const now = w.clock.now;
    expect(await store.orgRole(host, who.appUserId as string)).toBeNull();
    expect(await store.workspaceMembership(workspaceId, who.appUserId as string, now)).toBeNull();
    expect(await resolveWorkspace(store, workspaceId, who, now)).toMatchObject({
      source: "staff_shared",
      role: "member",
    });
    for (const policy of [
      "workspace:export",
      "member:manage",
      "project:delete",
      "workspace:update_payment",
    ] as const)
      await expect(access.workspace(who, workspaceId, policy, now)).rejects.toThrow();
    for (const subject of [
      w.people.key,
      { ...who, isStaff: false },
      { ...who, staffReadOnly: ["staff:accounts"] as const },
    ])
      expect(await resolveWorkspace(store, workspaceId, subject, now)).toBeNull();
    expect(
      await resolveWorkspace(store, workspaceId, who, new Date(now.getTime() + 86_400_000)),
    ).toBeNull();
    await w.db
      .update(schema.staff_policy_grant)
      .set({ revokedAt: now })
      .where(eq(schema.staff_policy_grant.appUserId, who.appUserId as string));
    await w.db.insert(schema.staff_policy_grant).values({
      id: newId(),
      appUserId: who.appUserId as string,
      policy: "staff:accounts",
      reason: "Replacement grant",
    });
    expect(await resolveWorkspace(store, workspaceId, who, now)).toBeNull();
  });

  test("staff add workspace members by email and by user, and clients stay apart", async () => {
    ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/shared-workspace/members`, "staff", {
        email: "billing@example.test",
        role: "member",
      }),
    );
    ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/shared-workspace/members`, "staff", {
        app_user_id: w.people.member.appUserId,
      }),
    );
    const room = ok(await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room`, "staff"));
    const roles = Object.fromEntries(
      (room.members as Json[]).map((m) => [m.email as string, m.role as string]),
    );
    expect(roles).toEqual({
      "admin@example.test": "observer",
      "billing@example.test": "member",
      "member@example.test": "observer",
    });

    const other = ok(
      await call(w, "POST", `/api/v2/admin/orgs/${w.otherOrgId}/shared-workspace`, "staff", {
        auto_invite_org_admins: true,
      }),
    );
    const mine = (room.shared_workspace as Json).workspace_id as string;
    const theirs = other.workspace_id as string;
    expect(theirs).not.toBe(mine);
    const reach = async (who: "admin" | "outsider", workspaceId: string) =>
      w.deps.access
        .workspace(w.people[who], workspaceId, "project:read")
        .then(() => true)
        .catch(() => false);
    expect(await reach("admin", mine)).toBe(true);
    expect(await reach("admin", theirs)).toBe(false);
    expect(await reach("outsider", theirs)).toBe(true);
    expect(await reach("outsider", mine)).toBe(false);

    const all = ok(
      await call(w, "GET", "/api/v2/admin/shared-workspaces?include_unprovisioned=true", "staff"),
    );
    expect((all.workspaces as Json[]).length).toBeGreaterThanOrEqual(2);
  });

  test("a project item points at a project in the shared workspace", async () => {
    const room = ok(await call(w, "GET", `/api/v2/admin/orgs/${w.orgId}/data-room`, "staff"));
    const target = newId();
    await w.db.insert(schema.project).values({
      id: target,
      workspace_id: (room.shared_workspace as Json).workspace_id as string,
      name: "Pilot project",
      is_conversation_allowed: true,
    });
    const stray = await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/room-items`, "staff", {
      kind: "project",
      title: "Somewhere else",
      target_id: newId(),
    });
    expect(stray.status).toBe(400);
    const r = await call(w, "POST", `/api/v2/admin/orgs/${w.orgId}/room-items`, "staff", {
      kind: "project",
      title: "Pilot project",
      target_id: target,
    });
    expect(r.status).toBe(201);
    expect((r.data as Json).target_id).toBe(target);
  });

  test("every list filter runs against the schema", async () => {
    const paths = [
      "/api/v2/admin/crm/organisations?stage=prospect",
      "/api/v2/admin/crm/organisations?is_partner=true",
      "/api/v2/admin/crm/organisations?is_partner=false&q=50%25_off",
      "/api/v2/admin/crm/deals?stage=won",
      "/api/v2/admin/crm/deals?kind=event",
      `/api/v2/admin/crm/deals?partner_org_id=${w.otherOrgId}`,
      "/api/v2/admin/crm/deals?q=yearly",
      "/api/v2/admin/crm/quotes?status=sent",
      "/api/v2/admin/crm/quotes?q=Offer",
      "/api/v2/admin/crm/people?kind=crm_contact",
      `/api/v2/admin/crm/people?org_id=${w.orgId}`,
      "/api/v2/admin/compliance?framework=dpa",
      "/api/v2/admin/compliance?status=in_review",
    ];
    for (const path of paths) ok(await call(w, "GET", path, "staff"));
    const byPartner = ok(
      await call(w, "GET", `/api/v2/admin/crm/deals?partner_org_id=${w.otherOrgId}`, "staff"),
    );
    expect((byPartner.deals as Json[]).map((d) => d.id)).toEqual([dealId]);
    const contacts = ok(await call(w, "GET", "/api/v2/admin/crm/people?kind=crm_contact", "staff"));
    expect((contacts.people as Json[]).map((p) => p.email)).toEqual(["advisor@example.test"]);
    const sent = ok(await call(w, "GET", "/api/v2/admin/crm/quotes?status=sent", "staff"));
    expect((sent.quotes as Json[]).length).toBe(1);
  });

  test("someone outside the organisation cannot read its shared room", async () => {
    const r = await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "outsider");
    expect(r.status).toBe(404);
    const v = await call(
      w,
      "POST",
      `/api/v2/orgs/${w.orgId}/shared-room/items/${itemId}/view`,
      "outsider",
      {},
    );
    expect(v.status).toBe(404);
  });

  test("deleting the deal keeps the room item and clears its deal", async () => {
    ok(await call(w, "DELETE", `/api/v2/admin/crm/deals/${dealId}`, "staff"));
    const room = ok(await call(w, "GET", `/api/v2/orgs/${w.orgId}/shared-room`, "admin"));
    expect(JSON.stringify(room)).toContain("Proposal deck");
  });

  test("a parked consultancy deal is created, updated and listed, and winning it is noted once", async () => {
    const DEALS = "/api/v2/admin/crm/deals";
    const open = async () => {
      const orgs = ok(await call(w, "GET", "/api/v2/admin/crm/organisations?q=Testdorp", "staff"));
      const org = (orgs.organisations as Json[]).find((o) => o.id === w.orgId);
      return [org?.open_deals_count, org?.open_deals_value_cents];
    };
    const ids = async (query: string) =>
      (ok(await call(w, "GET", `${DEALS}?${query}`, "staff")).deals as Json[]).map((d) => d.id);
    const before = await open();
    expect(before).toEqual([0, 0]);

    const created = ok(
      await call(w, "POST", DEALS, "staff", {
        org_id: w.orgId,
        name: "Advies participatiebeleid",
        kind: "consultancy",
        stage: "parked",
        expected_value_cents: 750_000,
      }),
      201,
    );
    const id = (created.deal as Json).id as string;
    expect(created.deal).toMatchObject({ kind: "consultancy", stage: "parked" });
    expect(await ids("stage=parked")).toEqual([id]);
    expect(await ids("kind=consultancy")).toEqual([id]);
    // Parked is on hold: the organisation has no open deal and no open value.
    expect(await open()).toEqual(before);

    const patch = async (body: Json) =>
      ok(await call(w, "PATCH", `${DEALS}/${id}`, "staff", body)).deal as Json;
    expect(await patch({ stage: "proposal" })).toMatchObject({
      stage: "proposal",
      kind: "consultancy",
    });
    expect(await open()).toEqual([1, 750_000]);
    expect(await patch({ stage: "parked" })).toMatchObject({ stage: "parked" });
    expect(await open()).toEqual(before);
    const detail = ok(await call(w, "GET", `${DEALS}/${id}`, "staff"));
    expect(detail.deal).toMatchObject({ id, stage: "parked", kind: "consultancy" });

    // Won through the route: noted on the timeline once, under the staff member who did it.
    const noted = () =>
      w.db
        .select()
        .from(schema.account_event)
        .where(
          and(
            eq(schema.account_event.type, DEAL_WON_EVENT),
            eq(schema.account_event.subjectId, id),
          ),
        );
    expect(await noted()).toEqual([]);
    expect(await patch({ stage: "won" })).toMatchObject({ stage: "won" });
    expect(await patch({ notes: "Signed on paper", expected_value_cents: 760_000 })).toMatchObject({
      stage: "won",
    });
    const events = await noted();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      orgId: w.orgId,
      actorKind: "staff",
      actorUserId: w.people.staff.directusUserId,
      subjectType: "deal",
      detail: { from: "parked" },
    });
    // The staff card's timeline carries it like any other event.
    const card = ok(await call(w, "GET", `/api/v2/admin/accounts/${w.orgId}`, "staff"));
    expect((card.timeline as Json[]).filter((e) => e.type === DEAL_WON_EVENT)).toHaveLength(1);

    ok(await call(w, "DELETE", `${DEALS}/${id}`, "staff"));
  });
  test("two reviewers cannot take or detach each other's document link", async () => {
    const route = "/api/v2/admin/crm/deals";
    const ids = await Promise.all(
      ["First", "Second"].map(async (name) => {
        const result = ok(
          await call(w, "POST", route, "staff", {
            org_id: w.orgId,
            name,
            kind: "plan",
            stage: "prospect",
          }),
          201,
        );
        return (result.deal as Json).id as string;
      }),
    );
    const doc = newId();
    await w.db.insert(schema.account_document).values({
      id: doc,
      orgId: w.orgId,
      kind: "offer",
      title: "Shared proposal",
      body: "Synthetic evidence",
      status: "draft",
    });
    const attach = (deal: string | null, expected?: string | null) =>
      call(w, "POST", `/api/v2/admin/crm/documents/${doc}/attach-deal`, "staff", {
        deal_id: deal,
        expected_deal_id: expected,
      });
    const claims = await Promise.all(ids.map((id) => attach(id, null)));
    expect(claims.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = ids[claims.findIndex((r) => r.status === 200)]!;
    const other = ids.find((id) => id !== winner)!;
    expect((await attach(other)).status).toBe(409);
    expect((await attach(null, other)).status).toBe(409);
    // A check that happened before either write is not enough. Exercise the SQL guard directly.
    const store = crmDealsStorage(w.db);
    expect(
      await store.attachDocumentToDeal(doc, other, new Date().toISOString(), {
        orgId: w.orgId,
        dealId: null,
      }),
    ).toBeNull();
    expect((await store.getDocumentLookup(doc))?.deal_id).toBe(winner);
    expect((await attach(null, winner)).status).toBe(200);
    expect((await attach(other, null)).status).toBe(200);
    expect((await attach(null, winner)).status).toBe(409);
    expect((await store.getDocumentLookup(doc))?.deal_id).toBe(other);
  });
});
