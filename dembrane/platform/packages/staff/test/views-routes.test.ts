import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES, type StaffPolicy } from "@dembrane/access";
import { ConflictError, newId, PlatformError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { createStaffViewsRoutes, normalizeFieldSlug } from "../src/views-routes";
import {
  escapeIlike,
  LEGACY_MOULD_FIELDS,
  type StaffFieldDef,
  type StaffSavedView,
  type StaffSearchItem,
  type StaffSearchKind,
  type StaffViewsStorage,
  searchGlobal,
  staffViewsStorage,
} from "../src/views-storage";

const STAFF_A: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const STAFF_B: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

// A full staff member's permissions, for the search calls that are not about gating.
const EVERY_POLICY: ReadonlySet<StaffPolicy> = new Set(STAFF_POLICIES);

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: false,
};

interface StoredValue {
  field_id: string;
  entity_id: string;
  value: unknown;
  external_ref: string | null;
  updated_by: string | null;
  updated_at: string;
}

function createMemoryStorage(seedSearch: StaffSearchItem[] = []): StaffViewsStorage & {
  views: Map<string, StaffSavedView>;
  fields: Map<string, StaffFieldDef>;
  values: Map<string, StoredValue>;
  batchCalls: number;
} {
  const views = new Map<string, StaffSavedView>();
  const fields = new Map<string, StaffFieldDef>();
  const values = new Map<string, StoredValue>();
  const store = {
    views,
    fields,
    values,
    batchCalls: 0,

    async listSavedViews(ownerStaffUserId: string, objectKey?: string) {
      return [...views.values()]
        .filter(
          (v) =>
            (v.owner_staff_user_id === ownerStaffUserId || v.is_shared) &&
            (!objectKey || v.object_key === objectKey),
        )
        .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
    },

    async getSavedView(viewId: string) {
      return views.get(viewId) ?? null;
    },

    async createSavedView(input: Parameters<StaffViewsStorage["createSavedView"]>[0]) {
      const row: StaffSavedView = {
        id: input.id,
        object_key: input.object_key,
        name: input.name,
        owner_staff_user_id: input.owner_staff_user_id,
        is_shared: input.is_shared,
        is_default: input.is_default,
        position: input.position,
        layout: input.layout,
        state: input.state,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      views.set(row.id, row);
      return row;
    },

    async updateSavedView(
      viewId: string,
      patch: Parameters<StaffViewsStorage["updateSavedView"]>[1],
      nowIso: string,
    ) {
      const existing = views.get(viewId);
      if (!existing) return null;
      const updated: StaffSavedView = {
        ...existing,
        ...(patch.name !== undefined && { name: patch.name }),
        ...(patch.is_shared !== undefined && { is_shared: patch.is_shared }),
        ...(patch.is_default !== undefined && { is_default: patch.is_default }),
        ...(patch.position !== undefined && { position: patch.position }),
        ...(patch.layout !== undefined && { layout: patch.layout }),
        ...(patch.state !== undefined && { state: patch.state }),
        updated_at: nowIso,
      };
      views.set(viewId, updated);
      return updated;
    },

    async deleteSavedView(viewId: string) {
      return views.delete(viewId);
    },

    async listFieldDefs({
      objectKey,
      includeArchived = false,
    }: {
      objectKey?: string;
      includeArchived?: boolean;
    }) {
      return [...fields.values()]
        .filter(
          (f) =>
            (!objectKey || f.object_key === objectKey) &&
            (includeArchived || f.archived_at === null),
        )
        .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
    },

    async getFieldDef(fieldId: string) {
      return fields.get(fieldId) ?? null;
    },

    async createFieldDef(input: Parameters<StaffViewsStorage["createFieldDef"]>[0]) {
      const dup = [...fields.values()].find(
        (f) => f.object_key === input.object_key && f.slug === input.slug,
      );
      if (dup) {
        throw new ConflictError("request.invalid", {
          message: `Field '${input.slug}' already exists on '${input.object_key}'`,
        });
      }
      const row: StaffFieldDef = {
        id: input.id,
        object_key: input.object_key,
        slug: input.slug,
        label: input.label,
        field_type: input.field_type,
        options: input.options,
        legacy_source: input.legacy_source,
        legacy_property_name: input.legacy_property_name,
        position: input.position,
        archived_at: null,
        created_at: input.nowIso,
      };
      fields.set(row.id, row);
      return row;
    },

    async updateFieldDef(
      fieldId: string,
      patch: Parameters<StaffViewsStorage["updateFieldDef"]>[1],
    ) {
      const existing = fields.get(fieldId);
      if (!existing) return null;
      const updated: StaffFieldDef = {
        ...existing,
        ...(patch.label !== undefined && { label: patch.label }),
        ...(patch.options !== undefined && { options: patch.options }),
        ...(patch.position !== undefined && { position: patch.position }),
        ...(patch.archived_at !== undefined && { archived_at: patch.archived_at }),
      };
      fields.set(fieldId, updated);
      return updated;
    },

    async upsertLegacyFieldDefs(
      specs: Parameters<StaffViewsStorage["upsertLegacyFieldDefs"]>[0],
      nowIso: string,
    ) {
      let seededCount = 0;
      const out: StaffFieldDef[] = [];
      for (const spec of specs) {
        const existing = [...fields.values()].find(
          (f) => f.object_key === spec.object_key && f.slug === spec.slug,
        );
        if (existing) {
          const updated: StaffFieldDef = {
            ...existing,
            legacy_source: existing.legacy_source ?? spec.legacy_source,
            legacy_property_name: existing.legacy_property_name ?? spec.legacy_property_name,
          };
          fields.set(updated.id, updated);
          out.push(updated);
        } else {
          const created: StaffFieldDef = {
            id: newId(),
            object_key: spec.object_key,
            slug: spec.slug,
            label: spec.label,
            field_type: spec.field_type,
            options: spec.options,
            legacy_source: spec.legacy_source,
            legacy_property_name: spec.legacy_property_name,
            position: spec.position,
            archived_at: null,
            created_at: nowIso,
          };
          fields.set(created.id, created);
          out.push(created);
          seededCount++;
        }
      }
      return { fields: out, seededCount };
    },

    async getFieldValuesBatch(objectKey: string, entityIds: readonly string[]) {
      store.batchCalls++;
      const idSet = new Set(entityIds);
      const out = [];
      for (const row of values.values()) {
        if (!idSet.has(row.entity_id)) continue;
        const field = fields.get(row.field_id);
        if (!field || field.object_key !== objectKey || field.archived_at !== null) continue;
        out.push({
          ...row,
          slug: field.slug,
          field_type: field.field_type,
        });
      }
      return out.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
    },

    async upsertFieldValue(input: Parameters<StaffViewsStorage["upsertFieldValue"]>[0]) {
      const key = `${input.field_id}:${input.entity_id}`;
      const prev = values.get(key);
      const row: StoredValue = {
        field_id: input.field_id,
        entity_id: input.entity_id,
        value: input.value,
        external_ref:
          input.external_ref !== undefined ? input.external_ref : (prev?.external_ref ?? null),
        updated_by: input.updated_by,
        updated_at: input.updated_at,
      };
      values.set(key, row);
      return row;
    },

    async batchUpsertFieldValues(
      inputs: Parameters<StaffViewsStorage["batchUpsertFieldValues"]>[0],
    ) {
      for (const input of inputs) {
        await store.upsertFieldValue(input);
      }
      return inputs.length;
    },

    async search(query: string, limit: number) {
      const needle = query.toLowerCase();
      return seedSearch
        .filter(
          (item) =>
            item.title.toLowerCase().includes(needle) ||
            (item.subtitle ?? "").toLowerCase().includes(needle),
        )
        .slice(0, limit);
    },
  };
  return store;
}

function makeHarness(seedSearch: StaffSearchItem[] = []) {
  const storage = createMemoryStorage(seedSearch);
  const staffAudit = new MemoryStaffAudit();
  let tick = 0;
  const clock = () => new Date(Date.UTC(2026, 11, 7, 10, 0, tick++));

  const app = new Hono<Env>();
  app.use(async (c, next) => {
    const who = c.req.header("x-as");
    c.set("requestId", "req-views-1");
    c.set(
      "principal",
      who === "accounts"
        ? { ...STAFF_A, staffPolicies: ["staff:accounts"] }
        : who === "support"
          ? { ...STAFF_B, staffPolicies: ["staff:support"] }
          : who === "staffA"
            ? STAFF_A
            : who === "staffB"
              ? STAFF_B
              : who === "customer"
                ? CUSTOMER
                : null,
    );
    await next();
  });
  app.route("/", createStaffViewsRoutes({ staffAudit, storage, clock }));
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ code: err.code, detail: err.details ?? err.message }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );

  const call = (as: string, method: string, path: string, payload?: unknown) =>
    app.request(path, {
      method,
      headers: {
        ...(as && { "x-as": as }),
        ...(payload !== undefined && { "content-type": "application/json" }),
      },
      ...(payload !== undefined && { body: JSON.stringify(payload) }),
    });

  return { app, storage, staffAudit, call };
}

describe("helpers", () => {
  test("normalizeFieldSlug converts labels, camelCase and punctuation to snake_case", () => {
    expect(normalizeFieldSlug("Renewal Notice Days")).toBe("renewal_notice_days");
    expect(normalizeFieldSlug("renewalNoticeDays")).toBe("renewal_notice_days");
    expect(normalizeFieldSlug("KvK Number")).toBe("kvk_number");
    expect(normalizeFieldSlug("LinkedIn URL")).toBe("linkedin_url");
    expect(normalizeFieldSlug("  my--custom__field!  ")).toBe("my_custom_field");
    expect(normalizeFieldSlug("HTTPServerID")).toBe("http_server_id");
    expect(normalizeFieldSlug("____sales___2026____")).toBe("sales_2026");
    expect(normalizeFieldSlug("---__!")).toBe("");
  });

  test("escapeIlike escapes wildcard and escape characters", () => {
    expect(escapeIlike("100%_test!ok")).toBe("100!%!_test!!ok");
  });
});

describe("auth and auditing", () => {
  test("views and custom fields follow the table's permission even if the viewer knows a row ID", async () => {
    const { call, staffAudit } = makeHarness();
    const A = "/api/v2/admin";
    const view = await call("support", "POST", A + "/views", {
      object_key: "ticket",
      name: "Restricted filter",
      state: { q: "Private search" },
      is_shared: true,
    });
    const field = await call("support", "POST", A + "/fields", {
      object_key: "ticket",
      label: "Restricted label",
      field_type: "text",
    });
    expect([view.status, field.status]).toEqual([201, 201]);
    const v = ((await view.json()) as StaffSavedView).id;
    const f = ((await field.json()) as StaffFieldDef).id;
    const entity = newId();
    expect(
      (
        await call("support", "PUT", A + "/field-values/" + f + "/" + entity, {
          value: "Only for Support",
        })
      ).status,
    ).toBe(200);
    expect(staffAudit.entries.every((e) => e.permission === "staff:support")).toBe(true);
    for (const result of [
      await call("accounts", "GET", A + "/views?object_key=ticket"),
      await call("accounts", "GET", A + "/fields?object_key=ticket"),
      await call("accounts", "GET", A + "/field-values?object_key=ticket&entity_ids=" + entity),
      await call("accounts", "PATCH", A + "/views/" + v, { name: "edit", object_key: "deal" }),
      await call("accounts", "DELETE", A + "/views/" + v),
      await call("accounts", "PATCH", A + "/fields/" + f, { label: "edit", object_key: "deal" }),
      await call("accounts", "PUT", A + "/field-values/" + f + "/" + entity, {
        value: "edit",
        object_key: "deal",
      }),
      await call("accounts", "POST", A + "/fields/import", {
        object_key: "ticket",
        source: "attio",
        rows: [],
      }),
      await call("support", "GET", A + "/views?object_key=organisation"),
      await call("staffA", "GET", A + "/views?object_key=unregistered"),
      await call("staffA", "GET", A + "/fields?object_key=constructor"),
    ])
      expect(result.status).toBe(403);
    const all = await call("accounts", "GET", A + "/views");
    expect(await all.json()).toEqual({ views: [] });
    expect(await (await call("accounts", "GET", A + "/fields")).json()).toEqual({ fields: [] });
    const kept = await call(
      "support",
      "GET",
      A + "/field-values?object_key=ticket&entity_ids=" + entity,
    );
    expect(await kept.text()).toContain("Only for Support");
    const legacy = await call("accounts", "POST", A + "/fields/seed-legacy");
    expect(legacy.status).toBe(200);
    expect(
      ((await legacy.json()) as { fields: StaffFieldDef[] }).fields.some(
        (field) => field.object_key === "partner",
      ),
    ).toBe(false);
  });
  test("search needs at least two characters and returns at most a page", async () => {
    const { call } = makeHarness([
      { kind: "person", id: "person", title: "A", subtitle: null, href: "/staff/people/person" },
    ]);
    expect(await (await call("staffA", "GET", "/api/v2/admin/search?q=a")).json()).toEqual({
      items: [],
    });
    expect((await call("staffA", "GET", "/api/v2/admin/search?q=person&limit=21")).status).toBe(
      422,
    );
  });
  test("rejects unauthenticated (401) and non-staff (403) callers, audits staff calls", async () => {
    const { call, staffAudit } = makeHarness();

    expect((await call("", "GET", "/api/v2/admin/views")).status).toBe(401);
    expect((await call("customer", "GET", "/api/v2/admin/views")).status).toBe(403);
    expect((await call("customer", "POST", "/api/v2/admin/fields/seed-legacy")).status).toBe(403);
    expect((await call("customer", "GET", "/api/v2/admin/search?q=test")).status).toBe(403);

    const ok = await call("staffA", "GET", "/api/v2/admin/views?object_key=organisation");
    expect(ok.status).toBe(200);
    expect(staffAudit.entries).toHaveLength(1);
    expect(staffAudit.entries[0]).toMatchObject({
      staffUserId: STAFF_A.directusUserId,
      permission: "staff:accounts",
      action: "staff.views.list",
    });
  });
});

describe("saved views CRUD", () => {
  test("creates, lists with visibility + ordering, updates with ownership rules, and deletes views", async () => {
    const { call } = makeHarness();

    const r1 = await call("staffA", "POST", "/api/v2/admin/views", {
      object_key: "organisation",
      name: "My Prospects",
      is_shared: false,
      position: 20,
      layout: "table",
      state: { filters: [{ field: "stage", op: "eq", value: "prospect" }] },
    });
    expect(r1.status).toBe(201);
    const personalA = (await r1.json()) as StaffSavedView;
    expect(personalA.owner_staff_user_id).toBe(STAFF_A.directusUserId);

    const r2 = await call("staffA", "POST", "/api/v2/admin/views", {
      object_key: "organisation",
      name: "Shared Pipeline",
      is_shared: true,
      is_default: true,
      position: 10,
      layout: "board",
      state: { groupBy: "account_stage" },
    });
    expect(r2.status).toBe(201);
    const shared = (await r2.json()) as StaffSavedView;

    await call("staffB", "POST", "/api/v2/admin/views", {
      object_key: "deal",
      name: "B's Deals",
      is_shared: false,
      position: 5,
    });

    // Staff A sees shared (pos 10) then personalA (pos 20) for organisation.
    const listA = (await (
      await call("staffA", "GET", "/api/v2/admin/views?object_key=organisation")
    ).json()) as { views: StaffSavedView[] };
    expect(listA.views.map((v) => v.name)).toEqual(["Shared Pipeline", "My Prospects"]);

    // Staff B sees only the shared view for organisation, NOT Staff A's personal view.
    const listB = (await (
      await call("staffB", "GET", "/api/v2/admin/views?object_key=organisation")
    ).json()) as { views: StaffSavedView[] };
    expect(listB.views.map((v) => v.name)).toEqual(["Shared Pipeline"]);

    // Staff B cannot edit or delete Staff A's personal view.
    expect(
      (
        await call("staffB", "PATCH", `/api/v2/admin/views/${personalA.id}`, {
          name: "Hijacked",
        })
      ).status,
    ).toBe(403);
    expect((await call("staffB", "DELETE", `/api/v2/admin/views/${personalA.id}`)).status).toBe(
      403,
    );

    // Staff B CAN edit a shared view.
    const patchShared = await call("staffB", "PATCH", `/api/v2/admin/views/${shared.id}`, {
      name: "Team Pipeline",
      position: 1,
    });
    expect(patchShared.status).toBe(200);
    expect(((await patchShared.json()) as StaffSavedView).name).toBe("Team Pipeline");

    // Empty patch rejected with 400.
    expect((await call("staffA", "PATCH", `/api/v2/admin/views/${personalA.id}`, {})).status).toBe(
      400,
    );

    // Owner deletes personal view.
    const del = await call("staffA", "DELETE", `/api/v2/admin/views/${personalA.id}`);
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ status: "ok", id: personalA.id });
    expect((await call("staffA", "DELETE", `/api/v2/admin/views/${personalA.id}`)).status).toBe(
      404,
    );
  });
});

describe("custom field definitions and seed-legacy", () => {
  test("creates with slug normalization, validates field_type, patches and archives", async () => {
    const { call } = makeHarness();

    // Invalid field_type rejected with 422.
    const bad = await call("staffA", "POST", "/api/v2/admin/fields", {
      object_key: "organisation",
      slug: "foo",
      label: "Foo",
      field_type: "invalid_type",
    });
    expect(bad.status).toBe(422);

    const create = await call("staffA", "POST", "/api/v2/admin/fields", {
      object_key: "organisation",
      slug: "Annual Budget EUR",
      label: "Annual Budget",
      field_type: "currency_eur",
      position: 15,
    });
    expect(create.status).toBe(201);
    const created = (await create.json()) as StaffFieldDef;
    expect(created.slug).toBe("annual_budget_eur");
    expect(created.archived_at).toBeNull();

    // Duplicate slug on same object_key returns 409.
    const dup = await call("staffA", "POST", "/api/v2/admin/fields", {
      object_key: "organisation",
      slug: "annual_budget_eur",
      label: "Duplicate",
      field_type: "currency_eur",
    });
    expect(dup.status).toBe(409);

    // Patch label & archive timestamp.
    const archivedAt = "2026-12-07T12:00:00.000Z";
    const patch = await call("staffA", "PATCH", `/api/v2/admin/fields/${created.id}`, {
      label: "Yearly Budget",
      archived_at: archivedAt,
      position: 25,
    });
    expect(patch.status).toBe(200);
    const patched = (await patch.json()) as StaffFieldDef;
    expect(patched.label).toBe("Yearly Budget");
    expect(patched.archived_at).toBe(archivedAt);

    // Active-only listing hides archived fields; include_archived=true returns them.
    const active = (await (
      await call("staffA", "GET", "/api/v2/admin/fields?object_key=organisation")
    ).json()) as { fields: StaffFieldDef[] };
    expect(active.fields).toHaveLength(0);

    const all = (await (
      await call(
        "staffA",
        "GET",
        "/api/v2/admin/fields?object_key=organisation&include_archived=true",
      )
    ).json()) as { fields: StaffFieldDef[] };
    expect(all.fields).toHaveLength(1);
    expect(all.fields[0]?.id).toBe(created.id);
  });

  test("POST /fields/seed-legacy idempotently upserts all 20 Notion & Attio mould fields", async () => {
    const { call } = makeHarness();

    const first = await call("staffA", "POST", "/api/v2/admin/fields/seed-legacy");
    expect(first.status).toBe(200);
    const body1 = (await first.json()) as {
      fields: StaffFieldDef[];
      seeded_count: number;
      total_count: number;
    };
    expect(body1.total_count).toBe(LEGACY_MOULD_FIELDS.length);
    expect(body1.total_count).toBe(20);
    expect(body1.seeded_count).toBe(20);

    const byObject = (key: string) =>
      body1.fields.filter((f) => f.object_key === key).map((f) => f.slug);

    expect(byObject("organisation")).toEqual([
      "sector",
      "kvk_number",
      "procurement_framework",
      "renewal_notice_days",
      "attio_record_id",
      "notion_page_id",
    ]);
    expect(byObject("person")).toEqual([
      "job_title",
      "department",
      "stakeholder_role",
      "linkedin_url",
      "preferred_language",
      "attio_person_id",
    ]);
    expect(byObject("deal")).toEqual([
      "lead_source",
      "budget_confirmed",
      "decision_criteria",
      "notion_offer_id",
      "attio_deal_id",
    ]);
    expect(byObject("partner")).toEqual(["regions", "specialisations", "website_url"]);

    // Second run is idempotent: 0 newly seeded, still 20 total.
    const second = await call("staffA", "POST", "/api/v2/admin/fields/seed-legacy");
    expect(second.status).toBe(200);
    const body2 = (await second.json()) as { seeded_count: number; total_count: number };
    expect(body2.seeded_count).toBe(0);
    expect(body2.total_count).toBe(20);
  });
});

describe("field values batch read, upsert, and import", () => {
  test("upserts values and batch-reads up to 500 entities in a single storage call", async () => {
    const { call, storage } = makeHarness();

    await call("staffA", "POST", "/api/v2/admin/fields/seed-legacy");
    const fieldsRes = (await (
      await call("staffA", "GET", "/api/v2/admin/fields?object_key=organisation")
    ).json()) as { fields: StaffFieldDef[] };
    const sector = fieldsRes.fields.find((f) => f.slug === "sector")!;
    const kvk = fieldsRes.fields.find((f) => f.slug === "kvk_number")!;

    const org1 = newId();
    const org2 = newId();

    const put1 = await call("staffA", "PUT", `/api/v2/admin/field-values/${sector.id}/${org1}`, {
      value: "Municipality",
      external_ref: "attio:rec_001",
    });
    expect(put1.status).toBe(200);
    expect(await put1.json()).toMatchObject({
      field_id: sector.id,
      entity_id: org1,
      slug: "sector",
      value: "Municipality",
      external_ref: "attio:rec_001",
      updated_by: STAFF_A.directusUserId,
    });

    // Updating value without external_ref preserves existing external_ref.
    const put1Update = await call(
      "staffB",
      "PUT",
      `/api/v2/admin/field-values/${sector.id}/${org1}`,
      { value: "Province" },
    );
    expect(put1Update.status).toBe(200);
    expect(await put1Update.json()).toMatchObject({
      value: "Province",
      external_ref: "attio:rec_001",
      updated_by: STAFF_B.directusUserId,
    });

    await call("staffA", "PUT", `/api/v2/admin/field-values/${kvk.id}/${org2}`, {
      value: "12345678",
    });

    storage.batchCalls = 0;
    const batch = await call(
      "staffA",
      "GET",
      `/api/v2/admin/field-values?object_key=organisation&entity_ids=${org1},${org2},${org1}`,
    );
    expect(batch.status).toBe(200);
    expect(storage.batchCalls).toBe(1);
    const body = (await batch.json()) as {
      values: Record<string, Record<string, unknown>>;
      items: Array<{ slug: string; entity_id: string; value: unknown }>;
    };
    expect(body.values).toEqual({
      [org1]: { sector: "Province" },
      [org2]: { kvk_number: "12345678" },
    });
    expect(body.items).toHaveLength(2);

    // Rejects > 500 entity_ids.
    const tooMany = Array.from({ length: 501 }, () => newId()).join(",");
    const over = await call(
      "staffA",
      "GET",
      `/api/v2/admin/field-values?object_key=organisation&entity_ids=${tooMany}`,
    );
    expect(over.status).toBe(400);
  });

  test("POST /fields/import auto-creates missing fields when enabled and writes external_ref provenance", async () => {
    const { call } = makeHarness();
    await call("staffA", "POST", "/api/v2/admin/fields/seed-legacy");

    const org1 = newId();
    const org2 = newId();

    // First import with auto_create_fields: false skips unknown slugs.
    const res1 = await call("staffA", "POST", "/api/v2/admin/fields/import", {
      object_key: "organisation",
      source: "notion",
      auto_create_fields: false,
      rows: [
        {
          entity_id: org1,
          external_id: "page_abc",
          values: {
            Sector: "Healthcare",
            "Pilot Cohort": "2026-Q4",
          },
        },
      ],
    });
    expect(res1.status).toBe(200);
    expect(await res1.json()).toMatchObject({
      rows_processed: 1,
      values_upserted: 1,
      fields_created: [],
      skipped_slugs: ["pilot_cohort"],
    });

    // Second import with auto_create_fields: true creates fields with inferred types and upserts all values.
    const res2 = await call("staffA", "POST", "/api/v2/admin/fields/import", {
      object_key: "organisation",
      source: "attio",
      auto_create_fields: true,
      rows: [
        {
          entity_id: org1,
          external_id: "rec_1",
          values: {
            "Strategic Account": true,
            "Portal URL": "https://example.org",
            Tags: ["eu", "public"],
          },
        },
        {
          entity_id: org2,
          external_id: "rec_2",
          values: {
            "Strategic Account": false,
            "Renewal Notice Days": 90,
          },
        },
      ],
    });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as {
      values_upserted: number;
      fields_created: StaffFieldDef[];
      skipped_slugs: string[];
    };
    expect(body2.skipped_slugs).toEqual([]);
    expect(body2.values_upserted).toBe(5);
    expect(
      body2.fields_created.map((f) => ({
        slug: f.slug,
        field_type: f.field_type,
        legacy_source: f.legacy_source,
      })),
    ).toEqual([
      { slug: "strategic_account", field_type: "boolean", legacy_source: "attio" },
      { slug: "portal_url", field_type: "url", legacy_source: "attio" },
      { slug: "tags", field_type: "multiselect", legacy_source: "attio" },
    ]);

    const readBack = (await (
      await call(
        "staffA",
        "GET",
        `/api/v2/admin/field-values?object_key=organisation&entity_ids=${org1},${org2}`,
      )
    ).json()) as {
      values: Record<string, Record<string, unknown>>;
      items: Array<{ entity_id: string; slug: string; external_ref: string | null }>;
    };
    expect(readBack.values[org1]).toEqual({
      sector: "Healthcare",
      strategic_account: true,
      portal_url: "https://example.org",
      tags: ["eu", "public"],
    });
    expect(readBack.values[org2]).toEqual({
      strategic_account: false,
      renewal_notice_days: 90,
    });
    expect(
      readBack.items.find((i) => i.entity_id === org1 && i.slug === "sector")?.external_ref,
    ).toBe("notion:page_abc");
    expect(
      readBack.items.find((i) => i.entity_id === org1 && i.slug === "strategic_account")
        ?.external_ref,
    ).toBe("attio:rec_1");
  });
});

describe("unified staff search", () => {
  test("searches across organisations, people, tickets, deals, trainings, and quotes with limit and empty-query handling", async () => {
    const seed: StaffSearchItem[] = [
      {
        kind: "organisation",
        id: newId(),
        title: "Gemeente Eindhoven",
        subtitle: "customer",
        href: "/staff/accounts/org-1",
      },
      {
        kind: "person",
        id: newId(),
        title: "Eindhoven Contact",
        subtitle: "contact@eindhoven.nl",
        href: "/staff/people/u-1",
      },
      {
        kind: "ticket",
        id: newId(),
        title: "#42 Eindhoven SSO setup",
        subtitle: "waiting_on_dembrane",
        href: "/staff/support/t-1",
      },
      {
        kind: "deal",
        id: newId(),
        title: "Eindhoven 2027 Renewal",
        subtitle: "Gemeente Eindhoven · negotiation",
        href: "/staff/deals/d-1",
      },
      {
        kind: "training",
        id: newId(),
        title: "Eindhoven Facilitator Certification",
        subtitle: "foundational · remote",
        href: "/staff/training",
      },
      {
        kind: "quote",
        id: "doc-offer-1",
        title: "OFF-2026-09 · Eindhoven Annual Offer",
        subtitle: "Gemeente Eindhoven · sent",
        href: "/staff/accounts/org-1/documents/doc-offer-1",
      },
    ];
    const { call } = makeHarness(seed);

    // Blank query returns empty list without hitting storage.
    const empty = await call("staffA", "GET", "/api/v2/admin/search?q=   ");
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ items: [] });

    // Full match across all 6 kinds.
    const res = await call("staffA", "GET", "/api/v2/admin/search?q=eindhoven");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: StaffSearchItem[] };
    expect(body.items).toHaveLength(6);
    expect(body.items.map((i) => i.kind)).toEqual([
      "organisation",
      "person",
      "ticket",
      "deal",
      "training",
      "quote",
    ]);

    // Limit parameter caps results.
    const capped = await call("staffA", "GET", "/api/v2/admin/search?q=eindhoven&limit=2");
    expect(capped.status).toBe(200);
    expect(((await capped.json()) as { items: StaffSearchItem[] }).items).toHaveLength(2);
  });

  test("searchGlobal queries all 13 staff record types with /staff/ hrefs and safely falls back on missing tables/columns", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const partnerId = "55555555-5555-4555-8555-555555555555";
    const userId = "66666666-6666-4666-8666-666666666666";
    const roomPersonId = "77777777-7777-4777-8777-777777777777";
    const dealId = "88888888-8888-4888-8888-888888888888";
    const quoteId = "22222222-2222-4222-8222-222222222222";
    const invoiceId = "99999999-9999-4999-8999-999999999999";
    const subId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const wsId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const certId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const offeringId = "33333333-3333-4333-8333-333333333333";
    const trainingId = "44444444-4444-4444-8444-444444444444";
    const ticketId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const feedbackId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const complianceId = "ffffffff-ffff-4fff-8fff-ffffffffffff";

    const sqlTextOf = (q: unknown): string => {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((c) => {
          if (typeof c === "string") return c;
          if (c && typeof c === "object" && "value" in c) {
            const v = (c as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return "";
        })
        .join(" ");
    };

    const mockDb = {
      async execute(q: unknown) {
        const text = sqlTextOf(q);
        if (text.includes("FROM org")) {
          return [
            { id: orgId, name: "Gemeente Utrecht", account_stage: "active", is_partner: false },
            {
              id: partnerId,
              name: "Utrecht Consulting",
              account_stage: "active",
              is_partner: true,
            },
          ];
        }
        if (text.includes("FROM app_user")) {
          return [{ id: userId, display_name: "Ada Utrecht", email: "ada@utrecht.nl" }];
        }
        if (text.includes("FROM account_room_person")) {
          return [
            {
              id: roomPersonId,
              name: "Wethouder Utrecht",
              email: "wethouder@utrecht.nl",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM account_deal")) {
          return [
            {
              id: dealId,
              name: "Utrecht Civic Renewal",
              stage: "negotiation",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM account_document d") && text.includes("d.kind = 'offer'")) {
          return [
            {
              id: quoteId,
              org_id: orgId,
              title: "Deliberation Enterprise Quote",
              reference: "Q-2026-44",
              status: "sent",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM account_document d") && text.includes("d.kind = 'invoice'")) {
          return [
            {
              id: invoiceId,
              org_id: orgId,
              title: "Annual Civic Invoice",
              reference: "INV-2026-12",
              status: "sent",
              invoice_status: "overdue",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM billing_account ba")) {
          return [
            {
              id: subId,
              org_id: orgId,
              tier: "civic",
              status: "active",
              billing_legal_name: "Gemeente Utrecht Finance",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM account_shared_workspace sw")) {
          return [
            {
              org_id: orgId,
              workspace_id: wsId,
              workspace_name: "Utrecht Onboarding Room",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM training_license tl")) {
          return [
            {
              id: certId,
              certificate_code: "CERT-UTR-01",
              status: "active",
              user_name: "Ada Utrecht",
              user_email: "ada@utrecht.nl",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM training_offering")) {
          return [
            {
              id: offeringId,
              name: "Deliberation Foundations",
              slug: "deliberation-foundations",
              level: "foundational",
              format: "remote",
            },
          ];
        }
        if (text.includes("FROM training t")) {
          return [
            {
              id: trainingId,
              type: "onsite",
              status: "scheduled",
              org_name: "Gemeente Utrecht",
            },
          ];
        }
        if (text.includes("FROM support_ticket")) {
          return [
            {
              id: ticketId,
              number: 88,
              subject: "Probleme de connexion Utrecht",
              subject_en: "Utrecht login issue",
              detected_language_code: "fr",
              status: "waiting_on_dembrane",
            },
          ];
        }
        if (text.includes("FROM model_response_feedback")) {
          return [
            {
              id: feedbackId,
              rating: "negative",
              reason: "hallucination",
              comment: "Utrecht summary missed speaker attribution",
              response_snapshot: null,
              triage_status: "untriaged",
            },
          ];
        }
        if (text.includes("FROM account_compliance_record c")) {
          return [
            {
              id: complianceId,
              framework: "BIO",
              status: "in_progress",
              owner_email: "privacy@utrecht.nl",
              org_name: "Gemeente Utrecht",
              document_title: "DPA 2026",
            },
          ];
        }
        return [];
      },
    } as unknown as Db;

    const results = await searchGlobal(mockDb, "utrecht", 25, EVERY_POLICY);
    expect(results).toEqual([
      {
        kind: "organisation",
        id: orgId,
        title: "Gemeente Utrecht",
        subtitle: "active",
        href: `/staff/accounts/${orgId}`,
      },
      {
        kind: "partner",
        id: partnerId,
        title: "Utrecht Consulting",
        subtitle: "Partner",
        href: `/staff/partners/${partnerId}`,
      },
      {
        kind: "person",
        id: userId,
        title: "Ada Utrecht",
        subtitle: "ada@utrecht.nl",
        href: `/staff/people/${userId}`,
      },
      {
        kind: "person",
        id: `room:${roomPersonId}`,
        title: "Wethouder Utrecht",
        subtitle: "wethouder@utrecht.nl · Gemeente Utrecht",
        href: `/staff/people/room%3A${roomPersonId}`,
      },
      {
        kind: "deal",
        id: dealId,
        title: "Utrecht Civic Renewal",
        subtitle: "Gemeente Utrecht · negotiation",
        href: `/staff/deals/${dealId}`,
      },
      {
        kind: "quote",
        id: quoteId,
        title: "Q-2026-44 · Deliberation Enterprise Quote",
        subtitle: "Gemeente Utrecht · sent",
        href: `/staff/accounts/${orgId}/documents/${quoteId}`,
      },
      {
        kind: "invoice",
        id: invoiceId,
        title: "INV-2026-12 · Annual Civic Invoice",
        subtitle: "Gemeente Utrecht · overdue",
        href: `/staff/accounts/${orgId}/documents/${invoiceId}`,
      },
      {
        kind: "subscription",
        id: subId,
        title: "Gemeente Utrecht",
        subtitle: "civic · active · Gemeente Utrecht Finance",
        href: `/staff/accounts/${orgId}`,
      },
      {
        kind: "shared_workspace",
        id: wsId,
        title: "Utrecht Onboarding Room",
        subtitle: "Gemeente Utrecht",
        href: "/staff/shared-workspaces",
      },
      {
        kind: "certificate",
        id: certId,
        title: "CERT-UTR-01 · Ada Utrecht",
        subtitle: "Gemeente Utrecht · active",
        href: "/staff/training",
      },
      {
        kind: "training",
        id: offeringId,
        title: "Deliberation Foundations",
        subtitle: "foundational · remote",
        href: "/staff/training",
      },
      {
        kind: "ticket",
        id: ticketId,
        title: "#88 Utrecht login issue",
        subtitle: "FR · waiting_on_dembrane",
        href: `/staff/support/${ticketId}`,
      },
      {
        kind: "feedback",
        id: feedbackId,
        title: "Utrecht summary missed speaker attribution",
        subtitle: "negative · hallucination · untriaged",
        href: "/staff/response-feedback",
      },
      {
        kind: "compliance",
        id: complianceId,
        title: "Gemeente Utrecht · BIO",
        subtitle: "in_progress · DPA 2026 · privacy@utrecht.nl",
        href: "/staff/compliance",
      },
      {
        kind: "training",
        id: trainingId,
        title: "Gemeente Utrecht (onsite)",
        subtitle: "scheduled",
        href: "/staff/training",
      },
    ]);

    // Every emitted href uses the canonical /staff/* prefix.
    expect(results.every((item) => item.href.startsWith("/staff/"))).toBe(true);

    // Missing optional tables (42P01) or columns (42703) degrade gracefully to empty buckets.
    const fallbackDb = {
      async execute() {
        throw Object.assign(new Error("relation does not exist"), { code: "42P01" });
      },
    } as unknown as Db;

    await expect(searchGlobal(fallbackDb, "utrecht", 10, EVERY_POLICY)).resolves.toEqual([]);
  });

  // One row in every table the search reads, and a record of which tables were asked.
  function everyTableDb() {
    const asked: string[] = [];
    const tables: [marker: string, name: string, row: Record<string, unknown>][] = [
      ["FROM org", "org", { id: "o-1", name: "Utrecht", account_stage: "customer" }],
      ["FROM app_user", "app_user", { id: "u-1", display_name: "Ada", email: "a@u.test" }],
      ["FROM account_room_person", "room_person", { id: "r-1", name: "Bram", email: "b@u.test" }],
      ["FROM account_deal", "deal", { id: "d-1", name: "Renewal", stage: "won" }],
      ["d.kind = 'offer'", "offer", { id: "q-1", org_id: "o-1", title: "Offer" }],
      ["d.kind = 'invoice'", "invoice", { id: "i-1", org_id: "o-1", title: "Invoice" }],
      [
        "FROM billing_account ba",
        "billing_account",
        { id: "s-1", org_id: "o-1", tier: "guardian" },
      ],
      [
        "FROM account_shared_workspace sw",
        "shared_workspace",
        { org_id: "o-1", workspace_id: "w-1" },
      ],
      ["FROM training_license tl", "training_license", { id: "c-1", certificate_code: "DEM-1" }],
      ["FROM training_offering", "training_offering", { id: "t-1", name: "Foundations" }],
      ["FROM training t", "training", { id: "t-2", type: "onsite", notes: "internal note" }],
      ["FROM support_ticket", "support_ticket", { id: "k-1", number: 7, subject: "Login broken" }],
      [
        "FROM model_response_feedback",
        "feedback",
        {
          id: "f-1",
          rating: "negative",
          comment: "Wrong quote",
          response_snapshot: "The mayor said",
        },
      ],
      ["FROM account_compliance_record c", "compliance", { id: "p-1", framework: "BIO" }],
    ];
    const textOf = (q: unknown): string =>
      ((q as { queryChunks?: unknown[] })?.queryChunks ?? [])
        .map((c) => {
          if (typeof c === "string") return c;
          if (c && typeof c === "object" && "value" in c) {
            const v = (c as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return "";
        })
        .join(" ");
    const db = {
      async execute(q: unknown) {
        const text = textOf(q);
        // The organisation query also reads partner_profile; it is matched last.
        const hit =
          tables.find(([marker]) => marker !== "FROM org" && text.includes(marker)) ??
          tables.find(([marker]) => text.includes(marker));
        if (!hit) return [];
        asked.push(hit[1]);
        return hit[1] === "org"
          ? [
              hit[2],
              { id: "o-2", name: "Utrecht Consulting", account_stage: null, is_partner: true },
            ]
          : [hit[2]];
      },
    } as unknown as Db;
    return { db, asked };
  }
  const kindsFor = async (...policies: StaffPolicy[]) => {
    const { db, asked } = everyTableDb();
    const items = await searchGlobal(db, "utrecht", 50, new Set(policies));
    return { items, asked, kinds: [...new Set(items.map((i) => i.kind))].sort() };
  };
  const ACCOUNT_KINDS: StaffSearchKind[] = [
    "compliance",
    "deal",
    "invoice",
    "organisation",
    "person",
    "quote",
    "shared_workspace",
  ];
  const GUARDED_TABLES = [
    "billing_account",
    "feedback",
    "support_ticket",
    "training",
    "training_license",
    "training_offering",
  ];

  test("staff:accounts alone finds account data, and reads nothing of another staff permission", async () => {
    // sam's key: staff:support_open opens a ticket and reads nothing.
    const sam = await kindsFor("staff:accounts", "staff:support_open");
    expect(sam.kinds).toEqual(ACCOUNT_KINDS);
    // Not filtered afterwards: the guarded tables are never asked.
    for (const table of GUARDED_TABLES)
      expect([table, sam.asked.includes(table)]).toEqual([table, false]);
    const text = JSON.stringify(sam.items);
    for (const leak of [
      "Login broken",
      "Wrong quote",
      "The mayor said",
      "DEM-1",
      "guardian",
      "Partner",
    ])
      expect([leak, text.includes(leak)]).toEqual([leak, false]);
    // A partner is still found as the organisation it also is, with no word of the partnership.
    expect(sam.items.filter((i) => i.kind === "organisation").map((i) => i.href)).toEqual([
      "/staff/accounts/o-1",
      "/staff/accounts/o-2",
    ]);
  });

  test("each staff permission opens its own kind of search result, and only that", async () => {
    const opened = async (policy: StaffPolicy) =>
      (await kindsFor("staff:accounts", policy)).kinds.filter((k) => !ACCOUNT_KINDS.includes(k));
    expect(await opened("staff:support")).toEqual(["ticket"]);
    expect(await opened("staff:feedback")).toEqual(["feedback"]);
    expect(await opened("staff:training")).toEqual(["certificate", "training"]);
    expect(await opened("staff:billing")).toEqual(["subscription"]);
    expect(await opened("staff:partners")).toEqual(["partner"]);
    // Permissions that guard no kind of record open nothing more.
    for (const policy of ["staff:audit", "staff:support_join", "staff:privacy"] as const)
      expect([policy, await opened(policy)]).toEqual([policy, []]);
    const guarded: StaffSearchKind[] = [
      "certificate",
      "feedback",
      "partner",
      "subscription",
      "ticket",
      "training",
    ];
    expect((await kindsFor(...STAFF_POLICIES)).kinds).toEqual(
      [...ACCOUNT_KINDS, ...guarded].sort(),
    );
  });

  test("the search route passes the caller's own permissions, not the route's", async () => {
    const seen: string[][] = [];
    const storage: StaffViewsStorage = {
      ...createMemoryStorage(),
      async search(_query, _limit, policies) {
        seen.push([...policies].sort());
        return [];
      },
    };
    const callers: Record<string, Signed> = {
      staff: STAFF_A,
      key: { ...STAFF_B, isStaff: false, staffPolicies: ["staff:accounts", "staff:support_open"] },
      supportOnly: { ...STAFF_B, isStaff: false, staffPolicies: ["staff:support"] },
    };
    const app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-search");
      c.set("principal", callers[c.req.header("x-as") ?? ""] ?? null);
      await next();
    });
    app.route("/", createStaffViewsRoutes({ staffAudit: new MemoryStaffAudit(), storage }));
    app.onError((err, c) =>
      c.json({ detail: String(err) }, (err instanceof PlatformError ? err.status : 500) as 400),
    );
    const search = (as: string) =>
      app.request("/api/v2/admin/search?q=utrecht", { headers: { "x-as": as } });
    expect((await search("key")).status).toBe(200);
    expect((await search("staff")).status).toBe(200);
    // staff:accounts still opens the search: support alone does not.
    expect((await search("supportOnly")).status).toBe(403);
    expect(seen).toEqual([["staff:accounts", "staff:support_open"], [...STAFF_POLICIES].sort()]);
  });

  test("searchGlobal emits partner orgs under kind 'partner' alongside organisations", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const partnerId = "55555555-5555-4555-8555-555555555555";

    const sqlTextOf = (q: unknown): string => {
      const chunks = (q as { queryChunks?: unknown[] })?.queryChunks ?? [];
      return chunks
        .map((c) => {
          if (typeof c === "string") return c;
          if (c && typeof c === "object" && "value" in c) {
            const v = (c as { value: unknown }).value;
            return Array.isArray(v) ? v.join("") : String(v ?? "");
          }
          return "";
        })
        .join(" ");
    };

    const mockDb = {
      async execute(q: unknown) {
        const text = sqlTextOf(q);
        if (text.includes("FROM org")) {
          return [
            { id: orgId, name: "Gemeente Utrecht", account_stage: "active", is_partner: false },
            {
              id: partnerId,
              name: "Utrecht Consulting",
              account_stage: "active",
              is_partner: true,
            },
          ];
        }
        return [];
      },
    } as unknown as Db;

    const results = await searchGlobal(mockDb, "utrecht", 10, EVERY_POLICY);
    expect(results).toEqual([
      {
        kind: "organisation",
        id: orgId,
        title: "Gemeente Utrecht",
        subtitle: "active",
        href: `/staff/accounts/${orgId}`,
      },
      {
        kind: "partner",
        id: partnerId,
        title: "Utrecht Consulting",
        subtitle: "Partner",
        href: `/staff/partners/${partnerId}`,
      },
    ]);
  });
});

describe("external_ref JSONB binding and custom field coercion/validation", () => {
  test("upsertFieldValue and batchUpsertFieldValues serialize non-null external_ref as JSONB", async () => {
    const executed: Array<{ sqlText: string; params: unknown[] }> = [];

    const flattenSql = (node: unknown, parts: string[], params: unknown[]): void => {
      if (node == null) {
        params.push(node);
        return;
      }
      if (typeof node === "object" && "queryChunks" in node) {
        const chunks = (node as { queryChunks?: unknown[] }).queryChunks ?? [];
        for (const chunk of chunks) {
          flattenSql(chunk, parts, params);
        }
        return;
      }
      if (
        typeof node === "object" &&
        "value" in node &&
        Array.isArray((node as { value: unknown }).value)
      ) {
        parts.push((node as { value: string[] }).value.join(""));
        return;
      }
      params.push(node);
    };

    const fieldId = "11111111-1111-4111-8111-111111111111";
    const entityId = "22222222-2222-4222-8222-222222222222";
    const staffId = STAFF_A.directusUserId;
    const nowIso = "2026-12-08T10:00:00.000Z";

    const mockDb = {
      async execute(q: unknown) {
        const parts: string[] = [];
        const params: unknown[] = [];
        flattenSql(q, parts, params);
        executed.push({ sqlText: parts.join(" "), params });
        return [
          {
            field_id: fieldId,
            entity_id: entityId,
            value: '"water_board"',
            external_ref: '"attio:rec_001"',
            updated_by: staffId,
            updated_at: nowIso,
          },
        ];
      },
    } as unknown as Db;

    const storage = staffViewsStorage(mockDb);

    const row = await storage.upsertFieldValue({
      field_id: fieldId,
      entity_id: entityId,
      value: "water_board",
      external_ref: "attio:rec_001",
      updated_by: staffId,
      updated_at: nowIso,
    });
    expect(row.external_ref).toBe("attio:rec_001");
    expect(executed[0]?.params).toContain('"attio:rec_001"');
    expect(executed[0]?.sqlText.match(/::jsonb/g)?.length).toBe(2);

    await storage.batchUpsertFieldValues([
      {
        field_id: fieldId,
        entity_id: entityId,
        value: "water_board",
        external_ref: "notion:page_42",
        updated_by: staffId,
        updated_at: nowIso,
      },
      {
        field_id: fieldId,
        entity_id: "33333333-3333-4333-8333-333333333333",
        value: "municipality",
        external_ref: null,
        updated_by: staffId,
        updated_at: nowIso,
      },
    ]);
    expect(executed[1]?.params).toContain('"notion:page_42"');
    expect(executed[1]?.sqlText).toContain("NULL::jsonb");
    expect(executed[1]?.sqlText.match(/::jsonb/g)?.length).toBe(4);
  });

  test("PUT /field-values and POST /fields/import coerce select labels, EUR, booleans, numbers, URLs and reject invalid values", async () => {
    const { call } = makeHarness();
    const orgId = "66666666-6666-4666-8666-666666666666";

    const createField = async (payload: Record<string, unknown>) => {
      const res = await call("staffA", "POST", "/api/v2/admin/fields", {
        object_key: "organisation",
        ...payload,
      });
      expect(res.status).toBe(201);
      return (await res.json()) as StaffFieldDef;
    };

    const sectorField = await createField({
      slug: "sector",
      label: "Sector",
      field_type: "select",
      options: [
        { value: "municipality", label: "Municipality" },
        { value: "water_board", label: "Water board" },
      ],
    });
    const arrField = await createField({
      slug: "contract_value_eur",
      label: "Contract Value",
      field_type: "currency_eur",
    });
    const priorityField = await createField({
      slug: "is_priority",
      label: "Priority",
      field_type: "boolean",
    });
    const noticeField = await createField({
      slug: "notice_days",
      label: "Notice Days",
      field_type: "number",
    });
    const siteField = await createField({
      slug: "website_url",
      label: "Website",
      field_type: "url",
    });

    // Coercion on PUT /field-values/:field_id/:entity_id.
    const putSelect = await call(
      "staffA",
      "PUT",
      `/api/v2/admin/field-values/${sectorField.id}/${orgId}`,
      {
        value: "Water board",
      },
    );
    expect(putSelect.status).toBe(200);
    expect(((await putSelect.json()) as { value: unknown }).value).toBe("water_board");

    const putEur = await call(
      "staffA",
      "PUT",
      `/api/v2/admin/field-values/${arrField.id}/${orgId}`,
      {
        value: "€ 12.500,50",
      },
    );
    expect(putEur.status).toBe(200);
    expect(((await putEur.json()) as { value: unknown }).value).toBe(12500.5);

    const putBool = await call(
      "staffA",
      "PUT",
      `/api/v2/admin/field-values/${priorityField.id}/${orgId}`,
      {
        value: "yes",
      },
    );
    expect(putBool.status).toBe(200);
    expect(((await putBool.json()) as { value: unknown }).value).toBe(true);

    const putNum = await call(
      "staffA",
      "PUT",
      `/api/v2/admin/field-values/${noticeField.id}/${orgId}`,
      {
        value: "90",
      },
    );
    expect(putNum.status).toBe(200);
    expect(((await putNum.json()) as { value: unknown }).value).toBe(90);

    const putUrl = await call(
      "staffA",
      "PUT",
      `/api/v2/admin/field-values/${siteField.id}/${orgId}`,
      {
        value: "dembrane.com/about",
      },
    );
    expect(putUrl.status).toBe(200);
    expect(((await putUrl.json()) as { value: unknown }).value).toBe("https://dembrane.com/about");

    // Validation rejections on PUT.
    expect(
      (
        await call("staffA", "PUT", `/api/v2/admin/field-values/${sectorField.id}/${orgId}`, {
          value: "Unknown Sector",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("staffA", "PUT", `/api/v2/admin/field-values/${siteField.id}/${orgId}`, {
          value: "javascript:alert(1)",
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("staffA", "PUT", `/api/v2/admin/field-values/${priorityField.id}/${orgId}`, {
          value: "maybe",
        })
      ).status,
    ).toBe(400);

    // Coercion on POST /fields/import.
    const imp = await call("staffA", "POST", "/api/v2/admin/fields/import", {
      object_key: "organisation",
      source: "attio",
      auto_create_fields: false,
      rows: [
        {
          entity_id: orgId,
          external_id: "rec_77",
          values: {
            Sector: "Water board",
            "Contract Value Eur": "EUR 1,250.75",
            "Is Priority": "false",
            "Notice Days": "30",
            "Website Url": "https://waterschap.nl",
          },
        },
      ],
    });
    expect(imp.status).toBe(200);

    const fetched = await call(
      "staffA",
      "GET",
      `/api/v2/admin/field-values?object_key=organisation&entity_ids=${orgId}`,
    );
    expect(fetched.status).toBe(200);
    const body = (await fetched.json()) as { values: Record<string, Record<string, unknown>> };
    expect(body.values[orgId]).toEqual({
      sector: "water_board",
      contract_value_eur: 1250.75,
      is_priority: false,
      notice_days: 30,
      website_url: "https://waterschap.nl",
    });

    // Invalid value on import rejected with 400.
    const badImp = await call("staffA", "POST", "/api/v2/admin/fields/import", {
      object_key: "organisation",
      source: "notion",
      auto_create_fields: false,
      rows: [
        {
          entity_id: orgId,
          values: {
            "Website Url": "javascript:alert(1)",
          },
        },
      ],
    });
    expect(badImp.status).toBe(400);
  });
});
