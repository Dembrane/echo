import { describe, expect, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { errorBody, newId, PlatformError } from "@dembrane/core";
import { createDb, type Db, schema } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { createPeopleComplianceRoutes } from "../src/people-compliance-routes";
import {
  assemblePeopleDirectory,
  COMPLIANCE_FRAMEWORKS,
  COMPLIANCE_STATUSES,
  type ComplianceDocumentLink,
  type ComplianceRecordItem,
  type DirectoryFacts,
  mergeCrossOrgComplianceRecords,
  type OrgSummaryRow,
  type ParsedPersonId,
  type PeopleComplianceStorage,
  type Person360,
  parsePersonId,
  peopleComplianceStorage,
  summarizeCompliance,
  type UpsertComplianceInput,
} from "../src/people-compliance-storage";
import { admin, dropDatabase, freshDatabase } from "./helpers";

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const STAFF_KEY_ACCOUNTS: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: true,
  staffPolicies: ["staff:accounts"],
};

const STAFF_KEY_WRONG_SCOPE: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000003",
  directusUserId: "d0000000-0000-4000-8000-000000000003",
  isStaff: true,
  staffPolicies: ["staff:support"],
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000004",
  directusUserId: "d0000000-0000-4000-8000-000000000004",
  isStaff: false,
};

const ORG_A: OrgSummaryRow = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Gemeente Eindhoven",
};

const ORG_B: OrgSummaryRow = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Provincie Noord-Brabant",
};

const USER_1_ID = "33333333-3333-4333-8333-333333333331";
const USER_1_DIRECTUS = "33333333-3333-4333-8333-333333333391";
const ROOM_1_ID = "44444444-4444-4444-8444-444444444441";
const ROOM_2_ID = "44444444-4444-4444-8444-444444444442";
const ROOM_3_ID = "44444444-4444-4444-8444-444444444443";
const DOC_DPA_ID = "55555555-5555-4555-8555-555555555551";
const DOC_OTHER_ID = "55555555-5555-4555-8555-555555555552";

const NOW = new Date("2026-12-08T12:00:00.000Z");

function sampleDirectoryFacts(): DirectoryFacts {
  return {
    appUsers: [
      {
        id: USER_1_ID,
        directus_user_id: USER_1_DIRECTUS,
        display_name: "Ada Lovelace",
        email: "Ada@Eindhoven.nl",
        created_at: "2026-01-15T10:00:00.000Z",
      },
    ],
    roomPeople: [
      // Same email as USER_1 (mixed case) in ORG_B -> must deduplicate into app_user
      {
        id: ROOM_1_ID,
        org_id: ORG_B.id,
        org_name: ORG_B.name,
        app_user_id: null,
        email: "ada@eindhoven.nl",
        name: "Ada L.",
        labels: ["privacy_ai"],
        other: null,
        created_at: "2026-02-01T09:00:00.000Z",
      },
      // CRM-only contact across two orgs -> deduplicated into one crm_contact
      {
        id: ROOM_2_ID,
        org_id: ORG_A.id,
        org_name: ORG_A.name,
        app_user_id: null,
        email: "Bram@Brabant.nl",
        name: "Bram de Vries",
        labels: ["contract_purchasing", "go_ahead"],
        other: null,
        created_at: "2026-03-10T08:00:00.000Z",
      },
      {
        id: ROOM_3_ID,
        org_id: ORG_B.id,
        org_name: ORG_B.name,
        app_user_id: null,
        email: "bram@brabant.nl",
        name: "Bram de Vries",
        labels: [],
        other: "External counsel",
        created_at: "2026-03-12T08:00:00.000Z",
      },
    ],
    orgMemberships: [
      {
        user_id: USER_1_ID,
        org_id: ORG_A.id,
        org_name: ORG_A.name,
        role: "admin",
      },
    ],
    licenses: [
      // Active, future expiry -> counted
      {
        app_user_id: USER_1_ID,
        status: "active",
        expires_at: "2027-06-01T00:00:00.000Z",
      },
      // Active, no expiry -> counted
      {
        app_user_id: USER_1_ID,
        status: "active",
        expires_at: null,
      },
      // Expired -> NOT counted
      {
        app_user_id: USER_1_ID,
        status: "active",
        expires_at: "2026-01-01T00:00:00.000Z",
      },
      // Revoked -> NOT counted
      {
        app_user_id: USER_1_ID,
        status: "revoked",
        expires_at: "2028-01-01T00:00:00.000Z",
      },
    ],
    tickets: [
      // Open ticket matched by directus_user_id AND email -> counted once
      {
        id: "t-1",
        status: "waiting_on_dembrane",
        kind: "request",
        requester_user_id: USER_1_DIRECTUS,
        requester_email: "ada@eindhoven.nl",
      },
      // Resolved ticket -> NOT counted
      {
        id: "t-2",
        status: "resolved",
        kind: "request",
        requester_user_id: USER_1_DIRECTUS,
        requester_email: "ada@eindhoven.nl",
      },
      // Internal ticket -> NOT counted
      {
        id: "t-3",
        status: "waiting_on_dembrane",
        kind: "internal",
        requester_user_id: USER_1_DIRECTUS,
        requester_email: "ada@eindhoven.nl",
      },
      // Open ticket for CRM contact by email -> counted
      {
        id: "t-4",
        status: "waiting_on_customer",
        kind: "request",
        requester_user_id: null,
        requester_email: "bram@brabant.nl",
      },
    ],
    signatures: [
      // Drawn signature by USER_1 -> counted
      {
        document_id: DOC_DPA_ID,
        signer_user_id: USER_1_DIRECTUS,
        email: "ada@eindhoven.nl",
        method: "drawn",
      },
      // Duplicate signature row for same doc -> deduplicated
      {
        document_id: DOC_DPA_ID,
        signer_user_id: USER_1_DIRECTUS,
        email: "ada@eindhoven.nl",
        method: "typed",
      },
      // Presigned by dembrane -> NOT counted
      {
        document_id: DOC_OTHER_ID,
        signer_user_id: USER_1_DIRECTUS,
        email: "ada@eindhoven.nl",
        method: "presigned",
      },
      // Outside signature by CRM contact email -> counted
      {
        document_id: DOC_OTHER_ID,
        signer_user_id: null,
        email: "bram@brabant.nl",
        method: "outside",
      },
    ],
  };
}

function createMemoryStorage() {
  const orgs = new Map<string, OrgSummaryRow>([
    [ORG_A.id, ORG_A],
    [ORG_B.id, ORG_B],
  ]);
  const docs = new Map<
    string,
    ComplianceDocumentLink & { org_id: string; updated_at?: string | null }
  >([
    [
      DOC_DPA_ID,
      {
        id: DOC_DPA_ID,
        org_id: ORG_A.id,
        title: "Standard DPA v2.1",
        kind: "dpa",
        reference: "DPA-2026-01",
        status: "signed",
        signed_at: "2026-09-01T14:30:00.000Z",
        updated_at: "2026-09-01T14:30:00.000Z",
      },
    ],
    [
      DOC_OTHER_ID,
      {
        id: DOC_OTHER_ID,
        org_id: ORG_B.id,
        title: "GIBIT Addendum 2026",
        kind: "other",
        reference: "GIBIT-2026-04",
        status: "signed",
        signed_at: "2026-10-15T10:00:00.000Z",
        updated_at: "2026-10-15T10:00:00.000Z",
      },
    ],
  ]);
  const compliance = new Map<string, ComplianceRecordItem>();
  const orgLocks = new Map<string, Promise<void>>();
  const facts = sampleDirectoryFacts();

  const profiles = new Map<string, Person360>([
    [
      `app_user:${USER_1_ID}`,
      {
        person: {
          person_id: USER_1_ID,
          app_user_id: USER_1_ID,
          display_name: "Ada Lovelace",
          email: "ada@eindhoven.nl",
          kind: "app_user",
          created_at: "2026-01-15T10:00:00.000Z",
        },
        organisations: [
          {
            org_id: ORG_A.id,
            org_name: ORG_A.name,
            account_stage: "customer",
            role: "admin",
            source: "org_membership",
            labels: [],
            other: null,
            access_granted_at: null,
            created_at: "2026-01-16T00:00:00.000Z",
          },
          {
            org_id: ORG_B.id,
            org_name: ORG_B.name,
            account_stage: "prospect",
            role: "privacy_ai",
            source: "room_person",
            labels: ["privacy_ai"],
            other: null,
            access_granted_at: "2026-02-01T09:00:00.000Z",
            created_at: "2026-02-01T09:00:00.000Z",
          },
        ],
        workspaces: [
          {
            workspace_id: "66666666-6666-4666-8666-666666666661",
            workspace_name: "Citizen Panel 2026",
            org_id: ORG_A.id,
            org_name: ORG_A.name,
            role: "facilitator",
            created_at: "2026-01-20T00:00:00.000Z",
          },
        ],
        certifications: {
          licenses: [
            {
              id: "77777777-7777-4777-8777-777777777771",
              status: "active",
              certificate_code: "DEMB-2026-001",
              completed_at: "2026-06-01T12:00:00.000Z",
              expires_at: "2027-06-01T12:00:00.000Z",
              org_id: ORG_A.id,
              org_name: ORG_A.name,
              training_id: null,
              created_at: "2026-06-01T12:00:00.000Z",
            },
          ],
          attendances: [
            {
              id: "77777777-7777-4777-8777-777777777772",
              session_id: "77777777-7777-4777-8777-777777777773",
              session_title: "Facilitation Fundamentals",
              starts_at: "2026-05-20T09:00:00.000Z",
              ends_at: "2026-05-20T12:00:00.000Z",
              status: "attended",
              attended_at: "2026-05-20T09:05:00.000Z",
              org_id: ORG_A.id,
              org_name: ORG_A.name,
              license_id: "77777777-7777-4777-8777-777777777771",
              notes: null,
            },
          ],
        },
        deals_and_documents: {
          deals: [
            {
              id: "88888888-8888-4888-8888-888888888881",
              org_id: ORG_A.id,
              org_name: ORG_A.name,
              name: "Annual Municipal Licence",
              kind: "plan",
              stage: "won",
              expected_value_cents: 1_200_000,
              expected_close_date: "2026-09-01",
              created_at: "2026-07-01T00:00:00.000Z",
              updated_at: "2026-09-01T00:00:00.000Z",
            },
          ],
          signatures: [
            {
              id: "88888888-8888-4888-8888-888888888882",
              document_id: DOC_DPA_ID,
              document_title: "Standard DPA v2.1",
              document_kind: "dpa",
              org_id: ORG_A.id,
              org_name: ORG_A.name,
              typed_name: "Ada Lovelace",
              typed_role: "DPO",
              email: "ada@eindhoven.nl",
              method: "drawn",
              signed_at: "2026-09-01T14:30:00.000Z",
            },
          ],
          tasks: [
            {
              id: "88888888-8888-4888-8888-888888888883",
              org_id: ORG_A.id,
              org_name: ORG_A.name,
              document_id: DOC_DPA_ID,
              code: "sign_dpa",
              title: null,
              kind: "sign",
              status: "approved",
              due_on: "2026-09-10",
              submitted_at: "2026-09-01T14:30:00.000Z",
              created_at: "2026-08-25T10:00:00.000Z",
            },
          ],
        },
        support_tickets: [
          {
            id: "99999999-9999-4999-8999-999999999991",
            number: 42,
            subject: "SSO question",
            status: "waiting_on_dembrane",
            kind: "request",
            scope: "account",
            priority: "normal",
            category: "account_access",
            org_id: ORG_A.id,
            org_name: ORG_A.name,
            workspace_id: null,
            requester_user_id: USER_1_DIRECTUS,
            requester_email: "ada@eindhoven.nl",
            created_at: "2026-12-01T10:00:00.000Z",
            updated_at: "2026-12-01T10:00:00.000Z",
            resolved_at: null,
          },
        ],
        response_feedback: [
          {
            id: "99999999-9999-4999-8999-999999999992",
            project_id: null,
            rating: "positive",
            reason: "accurate",
            comment: "Great synthesis",
            chat_mode: "ask",
            target_type: "chat_message",
            target_id: "msg-1",
            triage_status: "untriaged",
            linked_ticket_id: null,
            date_created: "2026-11-20T15:00:00.000Z",
          },
        ],
      },
    ],
    [
      `room:${ROOM_2_ID}`,
      {
        person: {
          person_id: `room:${ROOM_2_ID}`,
          app_user_id: null,
          display_name: "Bram de Vries",
          email: "bram@brabant.nl",
          kind: "crm_contact",
          created_at: "2026-03-10T08:00:00.000Z",
        },
        organisations: [
          {
            org_id: ORG_A.id,
            org_name: ORG_A.name,
            account_stage: "customer",
            role: "contract_purchasing, go_ahead",
            source: "room_person",
            labels: ["contract_purchasing", "go_ahead"],
            other: null,
            access_granted_at: null,
            created_at: "2026-03-10T08:00:00.000Z",
          },
        ],
        workspaces: [],
        certifications: { licenses: [], attendances: [] },
        deals_and_documents: { deals: [], signatures: [], tasks: [] },
        support_tickets: [],
        response_feedback: [],
      },
    ],
  ]);

  const storage: PeopleComplianceStorage & {
    compliance: Map<string, ComplianceRecordItem>;
    docs: typeof docs;
  } = {
    compliance,
    docs,

    async listPeople(filter, now) {
      return assemblePeopleDirectory(facts, filter, now);
    },

    async getPerson360(target: ParsedPersonId) {
      return profiles.get(`${target.kind}:${target.id}`) ?? null;
    },

    async getLiveOrg(orgId: string) {
      return orgs.get(orgId) ?? null;
    },

    async listComplianceRecords(filter) {
      const signedDpaDocs = [...docs.values()]
        .filter((d) => d.kind === "dpa" && d.signed_at !== null && orgs.has(d.org_id))
        .map((d) => ({
          id: d.id,
          org_id: d.org_id,
          org_name: orgs.get(d.org_id)?.name ?? "",
          title: d.title,
          kind: d.kind,
          reference: d.reference ?? null,
          status: d.status ?? "signed",
          signed_at: d.signed_at,
          updated_at: d.updated_at ?? d.signed_at,
        }));
      return mergeCrossOrgComplianceRecords([...compliance.values()], signedDpaDocs, filter);
    },

    async listOrgComplianceRecords(orgId: string) {
      return [...compliance.values()].filter((r) => r.org_id === orgId);
    },

    async listOrgDocuments(orgId: string) {
      return [...docs.values()]
        .filter((d) => d.org_id === orgId)
        .map((d) => ({
          id: d.id,
          title: d.title,
          kind: d.kind,
          reference: d.reference ?? null,
          status: d.status ?? null,
          signed_at: d.signed_at,
        }));
    },

    async findLatestSignedDpa(orgId: string) {
      const match = [...docs.values()]
        .filter((d) => d.org_id === orgId && d.kind === "dpa" && d.signed_at !== null)
        .sort((a, b) =>
          (b.updated_at ?? b.signed_at ?? "").localeCompare(a.updated_at ?? a.signed_at ?? ""),
        )[0];
      if (!match) return null;
      return {
        id: match.id,
        title: match.title,
        kind: match.kind,
        reference: match.reference ?? null,
        status: match.status ?? "signed",
        signed_at: match.signed_at,
      };
    },

    async upsertComplianceRecord(input: UpsertComplianceInput) {
      const prevLock = orgLocks.get(input.org_id) ?? Promise.resolve();
      let releaseLock!: () => void;
      const nextLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      orgLocks.set(
        input.org_id,
        prevLock.then(() => nextLock),
      );
      await prevLock;

      try {
        const key = `${input.org_id}:${input.framework}`;
        const existing = compliance.get(key);
        await Promise.resolve();
        const orgInfo = orgs.get(input.org_id);
        if (!orgInfo) throw new Error(`Unknown test org ${input.org_id}`);
        const nextDocId =
          input.document_id !== undefined ? input.document_id : (existing?.document_id ?? null);
        const docLink = nextDocId ? (docs.get(nextDocId) ?? null) : null;
        const nextExternalUrl =
          input.external_url !== undefined ? input.external_url : (existing?.external_url ?? null);

        const record: ComplianceRecordItem = {
          id: existing?.id ?? newId(),
          org_id: input.org_id,
          org_name: orgInfo.name,
          framework: input.framework,
          status: input.status,
          document_id: nextDocId,
          document: docLink
            ? {
                id: docLink.id,
                title: docLink.title,
                kind: docLink.kind,
                reference: docLink.reference ?? null,
                status: docLink.status ?? null,
                signed_at: docLink.signed_at,
              }
            : null,
          evidence_document_id: nextDocId,
          evidence_document_title: docLink?.title ?? null,
          evidence_document_reference: docLink?.reference ?? null,
          evidence_document_status: docLink?.status ?? null,
          evidence_url: nextExternalUrl,
          external_url: nextExternalUrl,
          owner_email:
            input.owner_email !== undefined
              ? input.owner_email
                ? input.owner_email.trim().toLowerCase()
                : null
              : (existing?.owner_email ?? null),
          effective_at:
            input.effective_at !== undefined
              ? input.effective_at
              : (existing?.effective_at ?? null),
          expires_at:
            input.expires_at !== undefined ? input.expires_at : (existing?.expires_at ?? null),
          notes: input.notes !== undefined ? input.notes : (existing?.notes ?? null),
          updated_by: input.updated_by,
          updated_at: input.now.toISOString(),
          auto_detected: false,
        };

        compliance.set(key, record);
        return record;
      } finally {
        releaseLock();
      }
    },
  };

  return storage;
}

function buildApp(user: Signed | null, storage = createMemoryStorage()) {
  const staffAudit = new MemoryStaffAudit();
  const app = new Hono<Env>();
  app.onError((err, c) => {
    if (err instanceof PlatformError) {
      return c.json(errorBody(err), err.status as 400);
    }
    throw err;
  });
  app.use("*", async (c, next) => {
    c.set("requestId", "req-test-1");
    c.set("principal", user);
    await next();
  });
  app.route(
    "/",
    createPeopleComplianceRoutes({
      storage,
      staffAudit,
      now: () => NOW,
    }),
  );
  return { app, staffAudit, storage };
}

describe("parsePersonId", () => {
  test("parses UUIDs as app_user and room:<uuid> as room", () => {
    expect(parsePersonId(USER_1_ID)).toEqual({ kind: "app_user", id: USER_1_ID });
    expect(parsePersonId(`room:${ROOM_2_ID}`)).toEqual({ kind: "room", id: ROOM_2_ID });
    expect(parsePersonId("not-a-uuid")).toBeNull();
    expect(parsePersonId("room:not-a-uuid")).toBeNull();
    expect(parsePersonId("room:")).toBeNull();
  });
});

describe("staff:accounts access control", () => {
  test("rejects unauthenticated, non-staff, and wrong-scope keys across all endpoints", async () => {
    const endpoints: Array<[string, string, unknown?]> = [
      ["GET", "/api/v2/admin/crm/people"],
      ["GET", `/api/v2/admin/crm/people/${USER_1_ID}`],
      ["GET", "/api/v2/admin/compliance"],
      ["GET", `/api/v2/admin/crm/orgs/${ORG_A.id}/compliance`],
      ["PUT", `/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpia`, { status: "active" }],
    ];

    const anon = buildApp(null).app;
    const customer = buildApp(CUSTOMER).app;
    const wrongKey = buildApp(STAFF_KEY_WRONG_SCOPE).app;
    const accountsKey = buildApp(STAFF_KEY_ACCOUNTS).app;

    for (const [method, path, payload] of endpoints) {
      const init = (): RequestInit => ({
        method,
        ...(payload !== undefined && {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      });
      expect((await anon.request(path, init())).status).toBe(401);
      expect((await customer.request(path, init())).status).toBe(403);
      expect((await wrongKey.request(path, init())).status).toBe(403);
      expect((await accountsKey.request(path, init())).status).toBe(200);
    }
  });
});

describe("GET /api/v2/admin/crm/people", () => {
  test("deduplicates app_user and account_room_person by lowercase email and aggregates counts", async () => {
    const { app, staffAudit } = buildApp(STAFF);
    const res = await app.request("/api/v2/admin/crm/people");
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      total: number;
      people: Array<{
        person_id: string;
        app_user_id: string | null;
        display_name: string | null;
        email: string;
        kind: string;
        organisations: Array<{ org_id: string; org_name: string; role: string }>;
        active_certifications_count: number;
        open_tickets_count: number;
        signed_documents_count: number;
        created_at: string | null;
      }>;
    };

    expect(json.total).toBe(2);
    expect(staffAudit.entries.at(-1)?.action).toBe("staff.crm.people.list");

    const ada = json.people.find((p) => p.email === "ada@eindhoven.nl");
    expect(ada).toBeDefined();
    expect(ada?.person_id).toBe(USER_1_ID);
    expect(ada?.app_user_id).toBe(USER_1_ID);
    expect(ada?.kind).toBe("app_user");
    expect(ada?.organisations).toEqual([
      { org_id: ORG_A.id, org_name: ORG_A.name, role: "admin" },
      { org_id: ORG_B.id, org_name: ORG_B.name, role: "privacy_ai" },
    ]);
    expect(ada?.active_certifications_count).toBe(2);
    expect(ada?.open_tickets_count).toBe(1);
    expect(ada?.signed_documents_count).toBe(1);

    const bram = json.people.find((p) => p.email === "bram@brabant.nl");
    expect(bram).toBeDefined();
    expect(bram?.person_id).toBe(`room:${ROOM_2_ID}`);
    expect(bram?.app_user_id).toBeNull();
    expect(bram?.kind).toBe("crm_contact");
    expect(bram?.organisations).toEqual([
      { org_id: ORG_A.id, org_name: ORG_A.name, role: "contract_purchasing, go_ahead" },
      { org_id: ORG_B.id, org_name: ORG_B.name, role: "External counsel" },
    ]);
    expect(bram?.active_certifications_count).toBe(0);
    expect(bram?.open_tickets_count).toBe(1);
    expect(bram?.signed_documents_count).toBe(1);
  });

  test("supports filtering by kind, org_id, and search query q", async () => {
    const { app } = buildApp(STAFF);

    const contactsOnly = await app.request("/api/v2/admin/crm/people?kind=crm_contact");
    expect(contactsOnly.status).toBe(200);
    const contactsJson = (await contactsOnly.json()) as {
      total: number;
      people: Array<{ email: string }>;
    };
    expect(contactsJson.total).toBe(1);
    expect(contactsJson.people[0]?.email).toBe("bram@brabant.nl");

    const searched = await app.request("/api/v2/admin/crm/people?q=Lovelace");
    expect(searched.status).toBe(200);
    const searchedJson = (await searched.json()) as {
      total: number;
      people: Array<{ email: string }>;
    };
    expect(searchedJson.total).toBe(1);
    expect(searchedJson.people[0]?.email).toBe("ada@eindhoven.nl");
  });
});

describe("GET /api/v2/admin/crm/people/:person_id", () => {
  test("resolves app_user UUID to complete Person 360 read model", async () => {
    const { app } = buildApp(STAFF);
    const res = await app.request(`/api/v2/admin/crm/people/${USER_1_ID}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Person360;

    expect(body.person.person_id).toBe(USER_1_ID);
    expect(body.person.kind).toBe("app_user");
    expect(body.organisations).toHaveLength(2);
    expect(body.workspaces).toHaveLength(1);
    expect(body.workspaces[0]?.workspace_name).toBe("Citizen Panel 2026");
    expect(body.certifications.licenses).toHaveLength(1);
    expect(body.certifications.licenses[0]?.certificate_code).toBe("DEMB-2026-001");
    expect(body.certifications.attendances).toHaveLength(1);
    expect(body.deals_and_documents.deals).toHaveLength(1);
    expect(body.deals_and_documents.signatures).toHaveLength(1);
    expect(body.deals_and_documents.tasks).toHaveLength(1);
    expect(body.support_tickets).toHaveLength(1);
    expect(body.response_feedback).toHaveLength(1);
  });

  test("staff:accounts alone reads the account side of a person, not training, feedback or support", async () => {
    // The profile as storage holds it: one account question, plus what support alone may see.
    const storage = createMemoryStorage();
    const full = (await storage.getPerson360({ kind: "app_user", id: USER_1_ID })) as Person360;
    const question = full.support_tickets[0] as Person360["support_tickets"][number];
    const stored: Person360 = {
      ...full,
      support_tickets: [
        question,
        { ...question, id: "99999999-9999-4999-8999-9999999999a1", scope: "workspace" },
        {
          ...question,
          id: "99999999-9999-4999-8999-9999999999a2",
          kind: "internal",
          scope: "internal",
          subject: "Internal: this account may churn",
        },
        // Opened by staff about the account: an internal ticket whatever its scope says.
        { ...question, id: "99999999-9999-4999-8999-9999999999a3", kind: "internal" },
      ],
    };
    const profileAs = async (user: Signed) => {
      const { app } = buildApp(user, { ...storage, getPerson360: async () => stored });
      const res = await app.request(`/api/v2/admin/crm/people/${USER_1_ID}`);
      expect(res.status).toBe(200);
      return (await res.json()) as Partial<Person360> & Pick<Person360, "support_tickets">;
    };
    const signed = (...staffPolicies: NonNullable<Signed["staffPolicies"]>): Signed => ({
      ...STAFF_KEY_ACCOUNTS,
      staffPolicies,
    });

    // Keys cannot see question subjects, even with a claimed full support policy.
    for (const policy of ["staff:support_open", "staff:support"] as const) {
      const keyed = await profileAs({
        ...signed("staff:accounts", policy),
        isStaff: false,
        authKind: "staff_api_key",
      });
      expect(keyed.support_tickets).toEqual([]);
      expect(JSON.stringify(keyed)).not.toContain(question.subject);
    }
    const accounts = await profileAs(signed("staff:accounts", "staff:support_open"));
    expect(accounts.person?.person_id).toBe(USER_1_ID);
    expect(accounts.organisations).toHaveLength(2);
    expect(accounts.deals_and_documents?.signatures).toHaveLength(1);
    expect("certifications" in accounts).toBe(false);
    expect("response_feedback" in accounts).toBe(false);
    // The question asked on the customer account is account data; the rest is support's.
    expect(accounts.support_tickets.map((t) => t.id)).toEqual([question.id]);
    const text = JSON.stringify(accounts);
    for (const leak of ["DEMB-2026-001", "may churn", "Great synthesis"])
      expect([leak, text.includes(leak)]).toEqual([leak, false]);

    const support = await profileAs(signed("staff:accounts", "staff:support"));
    expect(support.support_tickets).toHaveLength(4);
    expect("certifications" in support).toBe(false);
    expect("response_feedback" in support).toBe(false);

    const training = await profileAs(signed("staff:accounts", "staff:training"));
    expect(training.certifications?.licenses[0]?.certificate_code).toBe("DEMB-2026-001");
    expect(training.support_tickets).toHaveLength(1);
    expect("response_feedback" in training).toBe(false);

    const feedback = await profileAs(signed("staff:accounts", "staff:feedback"));
    expect(feedback.response_feedback).toHaveLength(1);
    expect("certifications" in feedback).toBe(false);

    // A staff member holds every permission and reads the whole profile.
    const everything = await profileAs(STAFF);
    expect(everything.support_tickets).toHaveLength(4);
    expect(everything.certifications?.attendances).toHaveLength(1);
    expect(everything.response_feedback).toHaveLength(1);
  });

  test("resolves room:<uuid> to CRM contact Person 360", async () => {
    const { app } = buildApp(STAFF);
    const res = await app.request(`/api/v2/admin/crm/people/room:${ROOM_2_ID}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Person360;

    expect(body.person.person_id).toBe(`room:${ROOM_2_ID}`);
    expect(body.person.app_user_id).toBeNull();
    expect(body.person.kind).toBe("crm_contact");
    expect(body.organisations[0]?.labels).toEqual(["contract_purchasing", "go_ahead"]);
  });

  test("returns 404 on invalid or missing person_id", async () => {
    const { app } = buildApp(STAFF);
    expect((await app.request("/api/v2/admin/crm/people/bad-id")).status).toBe(404);
    expect((await app.request("/api/v2/admin/crm/people/room:bad-id")).status).toBe(404);
    expect(
      (await app.request("/api/v2/admin/crm/people/00000000-0000-4000-8000-000000000999")).status,
    ).toBe(404);
  });
});

describe("Organisation Compliance & Trust routes", () => {
  test("GET /crm/orgs/:org_id/compliance merges all 7 frameworks and auto-detects signed DPA", async () => {
    const storage = createMemoryStorage();
    const { app } = buildApp(STAFF, storage);

    const res = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance`);
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      org_id: string;
      org_name: string;
      records: ComplianceRecordItem[];
      documents: ComplianceDocumentLink[];
      summary: {
        total: number;
        by_framework: Record<string, number>;
        by_status: Record<string, number>;
      };
    };

    expect(json.org_id).toBe(ORG_A.id);
    expect(json.org_name).toBe(ORG_A.name);
    expect(json.documents).toHaveLength(1);
    expect(json.documents[0]?.reference).toBe("DPA-2026-01");
    expect(json.records.map((r) => r.framework)).toEqual([...COMPLIANCE_FRAMEWORKS]);

    const dpa = json.records.find((r) => r.framework === "dpa");
    expect(dpa?.status).toBe("active");
    expect(dpa?.auto_detected).toBe(true);
    expect(dpa?.document_id).toBe(DOC_DPA_ID);
    expect(dpa?.document?.title).toBe("Standard DPA v2.1");
    expect(dpa?.evidence_document_id).toBe(DOC_DPA_ID);
    expect(dpa?.evidence_document_title).toBe("Standard DPA v2.1");
    expect(dpa?.evidence_document_reference).toBe("DPA-2026-01");
    expect(dpa?.evidence_document_status).toBe("signed");
    expect(dpa?.evidence_url).toBeNull();
    expect(dpa?.effective_at).toBe("2026-09-01T14:30:00.000Z");

    const dpia = json.records.find((r) => r.framework === "dpia");
    expect(dpia?.status).toBe("not_started");
    expect(dpia?.auto_detected).toBe(false);
    expect(dpia?.evidence_document_id).toBeNull();
    expect(dpia?.evidence_document_title).toBeNull();

    expect(json.summary.total).toBe(7);
    expect(json.summary.by_status.active).toBe(1);
    expect(json.summary.by_status.not_started).toBe(6);

    // Org B has no signed DPA -> all 7 are not_started
    const orgBRes = await app.request(`/api/v2/admin/crm/orgs/${ORG_B.id}/compliance`);
    expect(orgBRes.status).toBe(200);
    const orgBJson = (await orgBRes.json()) as {
      records: ComplianceRecordItem[];
      summary: { by_status: Record<string, number> };
    };
    expect(orgBJson.records.find((r) => r.framework === "dpa")?.status).toBe("not_started");
    expect(orgBJson.summary.by_status.not_started).toBe(7);
  });

  test("PUT /crm/orgs/:org_id/compliance/:framework upserts idempotently and overrides auto-detected DPA", async () => {
    const storage = createMemoryStorage();
    const { app, staffAudit } = buildApp(STAFF, storage);

    // Create manual DPA record overriding auto-detection
    const createRes = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpa`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status: "expiring",
        document_id: DOC_DPA_ID,
        owner_email: "DPO@Eindhoven.nl",
        effective_at: "2026-09-01T14:30:00.000Z",
        expires_at: "2027-01-15T00:00:00.000Z",
        notes: "Renewal scheduled for January",
      }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as ComplianceRecordItem;
    expect(created.id).toBeTruthy();
    expect(created.status).toBe("expiring");
    expect(created.owner_email).toBe("dpo@eindhoven.nl");
    expect(created.updated_by).toBe(STAFF.directusUserId);
    expect(created.auto_detected).toBe(false);
    expect(staffAudit.entries.at(-1)?.action).toBe("staff.compliance.upsert");

    // Update same (org_id, framework) -> preserves id and updates fields
    const updateRes = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpa`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        status: "active",
        notes: "Renewed for 2027",
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = (await updateRes.json()) as ComplianceRecordItem;
    expect(updated.id).toBe(created.id);
    expect(updated.status).toBe("active");
    expect(updated.notes).toBe("Renewed for 2027");
    expect(updated.document_id).toBe(DOC_DPA_ID);

    // Org compliance now returns manual DPA (not auto-detected)
    const orgRes = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance`);
    const orgJson = (await orgRes.json()) as { records: ComplianceRecordItem[] };
    const dpa = orgJson.records.find((r) => r.framework === "dpa");
    expect(dpa?.id).toBe(created.id);
    expect(dpa?.auto_detected).toBe(false);
    expect(dpa?.notes).toBe("Renewed for 2027");
  });

  test("GET /api/v2/admin/compliance returns cross-org matrix, filters, and complete summary counts", async () => {
    const storage = createMemoryStorage();
    const { app } = buildApp(STAFF, storage);

    await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpa`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active", document_id: DOC_DPA_ID }),
    });
    await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/ai_act`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "in_review", external_url: "https://trust.dembrane.com/ai" }),
    });
    await app.request(`/api/v2/admin/crm/orgs/${ORG_B.id}/compliance/gibit`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active", document_id: DOC_OTHER_ID }),
    });

    const allRes = await app.request("/api/v2/admin/compliance");
    expect(allRes.status).toBe(200);
    const allJson = (await allRes.json()) as {
      records: ComplianceRecordItem[];
      summary: {
        total: number;
        by_framework: Record<string, number>;
        by_status: Record<string, number>;
      };
    };
    expect(allJson.records).toHaveLength(3);
    expect(allJson.summary.total).toBe(3);
    expect(Object.keys(allJson.summary.by_framework)).toEqual([...COMPLIANCE_FRAMEWORKS]);
    expect(Object.keys(allJson.summary.by_status)).toEqual([...COMPLIANCE_STATUSES]);
    expect(allJson.summary.by_framework.dpa).toBe(1);
    expect(allJson.summary.by_framework.ai_act).toBe(1);
    expect(allJson.summary.by_framework.gibit).toBe(1);
    expect(allJson.summary.by_status.active).toBe(2);
    expect(allJson.summary.by_status.in_review).toBe(1);

    // Filter by status=active and org_id=ORG_B
    const filteredRes = await app.request(
      `/api/v2/admin/compliance?org_id=${ORG_B.id}&status=active`,
    );
    expect(filteredRes.status).toBe(200);
    const filteredJson = (await filteredRes.json()) as {
      records: ComplianceRecordItem[];
      summary: { total: number };
    };
    expect(filteredJson.records).toHaveLength(1);
    expect(filteredJson.records[0]?.framework).toBe("gibit");
    expect(filteredJson.records[0]?.document?.title).toBe("GIBIT Addendum 2026");
    expect(filteredJson.records[0]?.evidence_document_id).toBe(DOC_OTHER_ID);
    expect(filteredJson.records[0]?.evidence_document_title).toBe("GIBIT Addendum 2026");
    expect(filteredJson.records[0]?.evidence_document_reference).toBe("GIBIT-2026-04");
    expect(filteredJson.records[0]?.evidence_document_status).toBe("signed");
    expect(filteredJson.summary.total).toBe(1);
  });

  test("validates framework, status, and missing organisations", async () => {
    const { app } = buildApp(STAFF);

    expect((await app.request("/api/v2/admin/compliance?framework=unknown")).status).toBe(422);
    expect((await app.request("/api/v2/admin/compliance?status=bogus")).status).toBe(422);
    expect((await app.request("/api/v2/admin/crm/orgs/not-a-uuid/compliance")).status).toBe(404);
    expect(
      (await app.request("/api/v2/admin/crm/orgs/00000000-0000-4000-8000-000000000999/compliance"))
        .status,
    ).toBe(404);

    const badFw = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/soc2`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active" }),
    });
    expect(badFw.status).toBe(422);

    const badStatus = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpia`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "done" }),
    });
    expect(badStatus.status).toBe(422);

    for (const badUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
    ]) {
      const res = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpia`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "active", external_url: badUrl }),
      });
      expect(res.status).toBe(422);
    }

    const validUrlRes = await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpia`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "active", external_url: "https://example.test/dpia.pdf" }),
    });
    expect(validUrlRes.status).toBe(200);
  });

  test("deduplicates multiple historical signed DPAs per org ordered by updated_at DESC without inflating summary counts", async () => {
    const storage = createMemoryStorage();
    const olderDpaId = "55555555-5555-4555-8555-555555555561";
    const newerDpaId = "55555555-5555-4555-8555-555555555562";

    storage.docs.set(olderDpaId, {
      id: olderDpaId,
      org_id: ORG_A.id,
      title: "Historical DPA v1.0",
      kind: "dpa",
      signed_at: "2025-05-01T10:00:00.000Z",
      updated_at: "2025-05-01T10:00:00.000Z",
    });
    storage.docs.set(newerDpaId, {
      id: newerDpaId,
      org_id: ORG_A.id,
      title: "Renewed DPA v3.0",
      kind: "dpa",
      signed_at: "2026-11-15T12:00:00.000Z",
      updated_at: "2026-11-20T09:00:00.000Z",
    });

    const { app } = buildApp(STAFF, storage);
    const res = await app.request("/api/v2/admin/compliance");
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      records: ComplianceRecordItem[];
      summary: ReturnType<typeof summarizeCompliance>;
    };

    const orgADpaRows = json.records.filter((r) => r.org_id === ORG_A.id && r.framework === "dpa");
    expect(orgADpaRows).toHaveLength(1);
    expect(orgADpaRows[0]?.auto_detected).toBe(true);
    expect(orgADpaRows[0]?.document_id).toBe(newerDpaId);
    expect(orgADpaRows[0]?.document?.title).toBe("Renewed DPA v3.0");
    expect(json.summary.total).toBe(1);
    expect(json.summary.by_framework.dpa).toBe(1);
    expect(json.summary.by_status.active).toBe(1);

    // Once a manual non-active DPA row exists, ?status=active must NOT emit an auto-detected row
    await app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/dpa`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "expiring", document_id: newerDpaId }),
    });
    const activeOnlyRes = await app.request("/api/v2/admin/compliance?status=active");
    expect(activeOnlyRes.status).toBe(200);
    const activeOnlyJson = (await activeOnlyRes.json()) as {
      records: ComplianceRecordItem[];
      summary: ReturnType<typeof summarizeCompliance>;
    };
    expect(activeOnlyJson.records).toHaveLength(0);
    expect(activeOnlyJson.summary.total).toBe(0);
  });

  test("serializes concurrent PUT compliance upserts without inserting duplicate rows", async () => {
    const storage = createMemoryStorage();
    const { app } = buildApp(STAFF, storage);

    const [resA, resB] = await Promise.all([
      app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/ai_act`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "in_review", notes: "First pass" }),
      }),
      app.request(`/api/v2/admin/crm/orgs/${ORG_A.id}/compliance/ai_act`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "active", notes: "Approved" }),
      }),
    ]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    const bodyA = (await resA.json()) as ComplianceRecordItem;
    const bodyB = (await resB.json()) as ComplianceRecordItem;
    expect(bodyA.id).toBe(bodyB.id);

    const listRes = await app.request(
      `/api/v2/admin/compliance?org_id=${ORG_A.id}&framework=ai_act`,
    );
    const listJson = (await listRes.json()) as {
      records: ComplianceRecordItem[];
      summary: ReturnType<typeof summarizeCompliance>;
    };
    expect(listJson.records).toHaveLength(1);
    expect(listJson.summary.total).toBe(1);
  });
});

const runDb = admin ? describe : describe.skip;
const COMPLIANCE_DB = `accounts_people_compliance_${process.pid}`;

runDb("peopleComplianceStorage SQL invariants against Postgres", () => {
  test("DISTINCT ON (d.org_id) deduplicates historical signed DPAs and FOR UPDATE serializes concurrent upserts", async () => {
    const url = await freshDatabase(COMPLIANCE_DB);
    const { db, close } = createDb({ url, poolMax: 4 });
    try {
      const storage = peopleComplianceStorage(db as Db);
      const orgId = newId();
      await db.insert(schema.org).values({ id: orgId, name: "Gemeente Arnhem" });

      const dpa1 = newId();
      const dpa2 = newId();
      await db.insert(schema.account_document).values([
        {
          id: dpa1,
          orgId,
          kind: "dpa",
          title: "DPA 2024",
          reference: "DPA-2024-01",
          body: "Old DPA",
          status: "signed",
          signedAt: new Date("2024-06-01T10:00:00.000Z"),
          updatedAt: new Date("2024-06-01T10:00:00.000Z"),
        },
        {
          id: dpa2,
          orgId,
          kind: "dpa",
          title: "DPA 2026",
          reference: "DPA-2026-02",
          body: "New DPA",
          status: "signed",
          signedAt: new Date("2026-06-01T10:00:00.000Z"),
          updatedAt: new Date("2026-11-01T10:00:00.000Z"),
        },
      ]);

      const crossOrg = await storage.listComplianceRecords({});
      const dpaRows = crossOrg.filter((r) => r.org_id === orgId && r.framework === "dpa");
      expect(dpaRows).toHaveLength(1);
      expect(dpaRows[0]?.document_id).toBe(dpa2);
      expect(dpaRows[0]?.evidence_document_id).toBe(dpa2);
      expect(dpaRows[0]?.evidence_document_title).toBe("DPA 2026");
      expect(dpaRows[0]?.evidence_document_reference).toBe("DPA-2026-02");
      expect(dpaRows[0]?.evidence_document_status).toBe("signed");
      expect(summarizeCompliance(dpaRows).total).toBe(1);

      const [u1, u2] = await Promise.all([
        storage.upsertComplianceRecord({
          org_id: orgId,
          framework: "gibit",
          status: "in_review",
          document_id: dpa2,
          updated_by: null,
          now: new Date("2026-12-08T10:00:00.000Z"),
        }),
        storage.upsertComplianceRecord({
          org_id: orgId,
          framework: "gibit",
          status: "active",
          document_id: dpa2,
          updated_by: null,
          now: new Date("2026-12-08T10:00:01.000Z"),
        }),
      ]);
      expect(u1.id).toBe(u2.id);

      const storedGibit = await storage.listComplianceRecords({ orgId, framework: "gibit" });
      expect(storedGibit).toHaveLength(1);
      expect(storedGibit[0]?.evidence_document_id).toBe(dpa2);
      expect(storedGibit[0]?.evidence_document_title).toBe("DPA 2026");
      expect(storedGibit[0]?.evidence_document_reference).toBe("DPA-2026-02");
      expect(storedGibit[0]?.evidence_document_status).toBe("signed");
    } finally {
      await close();
      await dropDatabase(COMPLIANCE_DB);
    }
  });
});
