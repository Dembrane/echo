import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { createStaffViewsRoutes, type StaffViewsStorage, staffViewsStorage } from "../src";
import { LEGACY_MOULD_FIELDS } from "../src/views-storage";

// Saved views, custom fields and staff search on a freshly migrated database (0068):
// TEST_DATABASE_ADMIN_URL=postgres://u:p@host:5432/postgres
const admin = process.env.TEST_DATABASE_ADMIN_URL;
const run = admin ? describe : describe.skip;
const dbName = `staff_views_${process.pid}`;

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};
const ORG = "0a000000-0000-4000-8000-000000000001";

run("staff views against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let storage: StaffViewsStorage;
  let app: Hono<Env>;
  const now = "2026-12-07T10:00:00.000Z";

  beforeAll(async () => {
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.unsafe(`create database ${dbName}`);
    await a.end();
    const url = `${(admin as string).slice(0, (admin as string).lastIndexOf("/"))}/${dbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });
    const sql = connect(url, { max: 1, onnotice: () => {} });
    await sql`insert into org (id, name) values (${ORG}, 'Searchable Gemeente')`;
    await sql.end();
    storage = staffViewsStorage(database.db);
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("requestId", "req-views-int");
      c.set("principal", STAFF);
      await next();
    });
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ code: err.code }, err.status as 400)
        : c.json({ detail: String(err) }, 500),
    );
    app.route("/", createStaffViewsRoutes({ db: database.db, staffAudit: new MemoryStaffAudit() }));
  });

  afterAll(async () => {
    await database?.close?.();
    const a = connect(admin as string, { max: 1, onnotice: () => {} });
    await a.unsafe(`drop database if exists ${dbName} with (force)`);
    await a.end();
  });

  test("saved views round trip", async () => {
    const id = newId();
    const created = await storage.createSavedView({
      id,
      object_key: "organisation",
      name: "Pilots",
      owner_staff_user_id: STAFF.directusUserId,
      is_shared: true,
      is_default: false,
      position: 0,
      layout: "table",
      state: { filters: [] },
      nowIso: now,
    });
    expect(created.name).toBe("Pilots");
    expect((await storage.listSavedViews(STAFF.directusUserId, "organisation")).length).toBe(1);
    expect((await storage.getSavedView(id))?.id).toBe(id);
    // A stale request for a previously shared view cannot modify or delete it after it becomes private.
    expect(
      (await storage.updateSavedView(id, { is_shared: false }, now, STAFF.directusUserId))
        ?.is_shared,
    ).toBe(false);
    const another = newId();
    expect(await storage.updateSavedView(id, { name: "not the owner" }, now, another)).toBeNull();
    expect(await storage.deleteSavedView(id, another)).toBe(false);
    expect(
      (await storage.updateSavedView(id, { name: "Pilots 2026" }, now, STAFF.directusUserId))?.name,
    ).toBe("Pilots 2026");
    expect(await storage.deleteSavedView(id, STAFF.directusUserId)).toBe(true);
    expect(await storage.getSavedView(id)).toBeNull();
  });

  test("field definitions and values round trip", async () => {
    const id = newId();
    await storage.createFieldDef({
      id,
      object_key: "organisation",
      slug: "region",
      label: "Region",
      field_type: "text",
      options: [],
      legacy_source: null,
      legacy_property_name: null,
      position: 0,
      nowIso: now,
    });
    expect((await storage.getFieldDef(id))?.slug).toBe("region");
    expect((await storage.updateFieldDef(id, { label: "Province" }))?.label).toBe("Province");
    const seeded = await storage.upsertLegacyFieldDefs(LEGACY_MOULD_FIELDS, now);
    expect(seeded.seededCount).toBe(LEGACY_MOULD_FIELDS.length);
    expect((await storage.upsertLegacyFieldDefs(LEGACY_MOULD_FIELDS, now)).seededCount).toBe(0);
    expect((await storage.listFieldDefs({ objectKey: "organisation" })).length).toBeGreaterThan(1);

    await storage.upsertFieldValue({
      field_id: id,
      entity_id: ORG,
      value: "Utrecht",
      updated_by: STAFF.directusUserId,
      updated_at: now,
    });
    expect(
      await storage.batchUpsertFieldValues([
        {
          field_id: id,
          entity_id: ORG,
          value: "Gelderland",
          updated_by: STAFF.directusUserId,
          updated_at: now,
        },
      ]),
    ).toBe(1);
    const values = await storage.getFieldValuesBatch("organisation", [ORG]);
    expect(values.find((v) => v.field_id === id)?.value).toBe("Gelderland");
  });

  test("the mounted routes answer, search included", async () => {
    for (const path of [
      "/api/v2/admin/views?object_key=organisation",
      "/api/v2/admin/fields?object_key=organisation",
      `/api/v2/admin/field-values?object_key=organisation&entity_ids=${ORG}`,
    ]) {
      const res = await app.request(path);
      expect({ path, status: res.status }).toEqual({ path, status: 200 });
    }
    const res = await app.request("/api/v2/admin/search?q=Searchable");
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain(ORG);
  });
});
