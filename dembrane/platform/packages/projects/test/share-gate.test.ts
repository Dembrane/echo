import { describe, expect, test } from "bun:test";
import { ForbiddenError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { admitsParticipants, initialShareGatePending, organiserName } from "../src/legal";
import { completeShareGate, PROJECT_UPDATE_FIELDS, type ProjectDeps } from "../src/projects";

describe("organiserName", () => {
  test("returns workspace.data_owner_org_name even when org is unconfirmed", () => {
    expect(
      organiserName({
        workspace: { data_owner_org_name: "City of Utrecht", usage_context: "external" },
        org: { name: "Alex's Organisation", name_confirmed_at: null },
      }),
    ).toBe("City of Utrecht");
  });

  test("returns null for an external client workspace without data_owner_org_name", () => {
    expect(
      organiserName({
        workspace: { data_owner_org_name: null, usage_context: "external" },
        org: { name: "Agency BV", name_confirmed_at: "2026-10-01T00:00:00Z" },
      }),
    ).toBeNull();
  });

  test("returns null when org.name_confirmed_at is null", () => {
    expect(
      organiserName({
        workspace: { data_owner_org_name: null, usage_context: "internal" },
        org: { name: "Alex's Organisation", name_confirmed_at: null },
      }),
    ).toBeNull();
  });

  test("returns org.name once org.name_confirmed_at is set", () => {
    expect(
      organiserName({
        workspace: { data_owner_org_name: null, usage_context: "internal" },
        org: { name: "Utrecht Housing Lab", name_confirmed_at: "2026-11-30T10:00:00Z" },
      }),
    ).toBe("Utrecht Housing Lab");
  });
});

describe("initialShareGatePending", () => {
  test("is true when org exists and name_confirmed_at is null", () => {
    expect(initialShareGatePending({ name_confirmed_at: null })).toBe(true);
  });

  test("is false when org has confirmed its name", () => {
    expect(initialShareGatePending({ name_confirmed_at: "2026-11-30T10:00:00Z" })).toBe(false);
  });

  test("is false for legacy projects with no org", () => {
    expect(initialShareGatePending(null)).toBe(false);
    expect(initialShareGatePending(undefined)).toBe(false);
  });
});

describe("admitsParticipants", () => {
  test("admits only when conversation is allowed and share gate is clear", () => {
    expect(
      admitsParticipants({ is_conversation_allowed: true, is_share_gate_pending: false }),
    ).toBe(true);
    expect(admitsParticipants({ is_conversation_allowed: true, is_share_gate_pending: true })).toBe(
      false,
    );
    expect(
      admitsParticipants({ is_conversation_allowed: false, is_share_gate_pending: false }),
    ).toBe(false);
    expect(
      admitsParticipants({ is_conversation_allowed: null, is_share_gate_pending: false }),
    ).toBe(false);
  });
});

describe("allowlist invariants", () => {
  test("is_share_gate_pending is never in PROJECT_UPDATE_FIELDS", () => {
    expect(PROJECT_UPDATE_FIELDS as readonly string[]).not.toContain("is_share_gate_pending");
  });
});

describe("completeShareGate", () => {
  function makeDeps(opts: {
    orgRole: string | null;
    orgConfirmedAt: string | null;
    orgName?: string;
    canManageSettings?: boolean;
  }) {
    const state = {
      org: {
        id: "org-1",
        name: opts.orgName ?? "Alex's Organisation",
        name_confirmed_at: opts.orgConfirmedAt,
      },
      project: {
        id: "11111111-1111-4111-8111-111111111111",
        workspace_id: "ws-1",
        directus_user_id: "du-1",
        deleted_at: null,
        is_conversation_allowed: true,
        is_share_gate_pending: true,
        legal_basis: null as string | null,
        privacy_policy_url: null as string | null,
      },
    };
    const renamed: Array<{ orgId: string; name: string }> = [];
    const store = {
      project: async () => state.project,
      projectItem: async () => ({ ...state.project }),
      legalCascade: async () => ({
        workspace: {
          id: "ws-1",
          org_id: "org-1",
          data_owner_org_name: null,
          usage_context: "internal",
        },
        org: state.org,
        owner: null,
      }),
      directusUser: async () => ({ email: "host@example.org" }),
      updateOrg: async (_id: string, patch: Record<string, unknown>) => {
        Object.assign(state.org, patch);
      },
      updateProject: async (_id: string, patch: Record<string, unknown>) => {
        Object.assign(state.project, patch);
      },
      transaction: async <T>(fn: (tx: { db: unknown; store: unknown }) => Promise<T>) =>
        fn({ db: {}, store }),
    };
    const access = {
      project: async (_who: unknown, _id: string, policy: string) => {
        if (policy === "settings:manage" && opts.canManageSettings === false) {
          throw new ForbiddenError("access.forbidden");
        }
        return { role: "admin" };
      },
      org: async (_who: unknown, _orgId: string, policy: string) => {
        if (policy === "org:manage" && opts.orgRole !== "admin" && opts.orgRole !== "owner") {
          throw new ForbiddenError("access.forbidden");
        }
        return { role: opts.orgRole ?? "member" };
      },
    };
    const deps = {
      db: {} as never,
      store: store as never,
      access: access as never,
      jobs: { enqueue: async () => "j1" },
      now: () => new Date("2026-11-30T12:00:00Z"),
      renameOrg: async (_db, orgId, name, now) => {
        renamed.push({ orgId, name });
        Object.assign(state.org, {
          name,
          name_confirmed_at: now.toISOString(),
          updated_at: now.toISOString(),
        });
      },
    } as ProjectDeps;
    return { deps, state, renamed };
  }

  const who: Signed = { appUserId: "u-1", directusUserId: "du-1", isStaff: false };

  test("rejects non-admin (member and billing) with 403 share_gate.needs_org_admin when confirming unconfirmed org", async () => {
    for (const orgRole of ["member", "billing"]) {
      const { deps } = makeDeps({ orgRole, orgConfirmedAt: null });
      await expect(
        completeShareGate(
          deps,
          who,
          "11111111-1111-4111-8111-111111111111",
          { host_name: "City of Utrecht", legal_basis: null, privacy_policy_url: null },
          new Set(["host_name"]),
        ),
      ).rejects.toMatchObject({ code: "share_gate.needs_org_admin", status: 403 });
    }
  });

  test("rejects consent legal_basis without privacy_policy_url via legalWrite", async () => {
    const { deps } = makeDeps({ orgRole: "owner", orgConfirmedAt: null });
    await expect(
      completeShareGate(
        deps,
        who,
        "11111111-1111-4111-8111-111111111111",
        { host_name: "City of Utrecht", legal_basis: "consent", privacy_policy_url: null },
        new Set(["host_name", "legal_basis"]),
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  test("confirms org name, writes optional legal fields, and clears is_share_gate_pending for org admin", async () => {
    const { deps, state, renamed } = makeDeps({ orgRole: "admin", orgConfirmedAt: null });
    const out = await completeShareGate(
      deps,
      who,
      "11111111-1111-4111-8111-111111111111",
      {
        host_name: "  City of   Utrecht  ",
        legal_basis: "consent",
        privacy_policy_url: "https://utrecht.example.org/privacy",
      },
      new Set(["host_name", "legal_basis", "privacy_policy_url"]),
    );

    expect(renamed).toEqual([{ orgId: "org-1", name: "City of Utrecht" }]);
    expect(state.org.name).toBe("City of Utrecht");
    expect(state.org.name_confirmed_at).toBe("2026-11-30T12:00:00.000Z");
    expect(state.project.is_share_gate_pending).toBe(false);
    expect(state.project.legal_basis).toBe("consent");
    expect(state.project.privacy_policy_url).toBe("https://utrecht.example.org/privacy");
    expect(out._legal.organiser_name).toBe("City of Utrecht");
  });

  test("allows non-admin to unlock without changing an already-confirmed org name, but blocks renaming it", async () => {
    const { deps, state } = makeDeps({
      orgRole: "member",
      orgConfirmedAt: "2026-11-01T00:00:00Z",
      orgName: "Confirmed Org",
    });

    await expect(
      completeShareGate(
        deps,
        who,
        "11111111-1111-4111-8111-111111111111",
        { host_name: "Different Org", legal_basis: null, privacy_policy_url: null },
        new Set(["host_name"]),
      ),
    ).rejects.toMatchObject({ code: "share_gate.needs_org_admin", status: 403 });

    await completeShareGate(
      deps,
      who,
      "11111111-1111-4111-8111-111111111111",
      { host_name: "Confirmed Org", legal_basis: null, privacy_policy_url: null },
      new Set(["host_name"]),
    );
    expect(state.project.is_share_gate_pending).toBe(false);
  });
});
