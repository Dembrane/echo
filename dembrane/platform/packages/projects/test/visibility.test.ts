import { describe, expect, test } from "bun:test";
import { ForbiddenError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { type ProjectDeps, setVisibility } from "../src/projects";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

describe("setVisibility", () => {
  function makeDeps(opts: {
    visibility?: "workspace" | "private";
    orgId?: string | null;
    /** What access.workspace throws for project:set_private; nothing when the caller may. */
    refuse?: "tier" | "role";
  }) {
    const state = {
      project: {
        id: PROJECT_ID,
        name: "Town hall",
        workspace_id: "ws-1",
        deleted_at: null,
        visibility: opts.visibility ?? "workspace",
      },
    };
    const store = {
      project: async () => state.project,
      liveWorkspace: async () => ({
        id: "ws-1",
        name: "Utrecht",
        org_id: opts.orgId === undefined ? "org-1" : opts.orgId,
        deleted_at: null,
      }),
      updateProject: async (_id: string, patch: Record<string, unknown>) => {
        Object.assign(state.project, patch);
      },
      effectiveMemberIds: async () => [],
      insertNotifications: async () => {},
    };
    const access = {
      workspace: async (_who: unknown, _wsId: string, _policy: string) => {
        if (opts.refuse === "tier")
          throw new ForbiddenError("billing.tier_required", {
            params: { required: "innovator", tier: "changemaker" },
            details: { requiredTier: "innovator" },
          });
        if (opts.refuse === "role") throw new ForbiddenError("access.forbidden");
        return { role: "admin" };
      },
    };
    const deps = {
      db: {} as never,
      store: store as never,
      access: access as never,
      jobs: { enqueue: async () => "j1" },
      now: () => new Date("2026-12-01T12:00:00Z"),
    } as ProjectDeps;
    return { deps, state };
  }

  const who: Signed = { appUserId: "u-1", directusUserId: "du-1", isStaff: false };

  test("names the workspace's organisation when going private needs a higher plan", async () => {
    const { deps, state } = makeDeps({ refuse: "tier" });
    await expect(setVisibility(deps, who, PROJECT_ID, "private")).rejects.toMatchObject({
      code: "project.private_requires_tier",
      status: 403,
      params: { organisation_id: "org-1" },
    });
    expect(state.project.visibility).toBe("workspace");
  });

  test("still refuses, without an organisation, when the workspace has none", async () => {
    const { deps } = makeDeps({ refuse: "tier", orgId: null });
    const err = await setVisibility(deps, who, PROJECT_ID, "private").catch((e) => e);
    expect(err).toMatchObject({ code: "project.private_requires_tier", status: 403 });
    expect(err.params.organisation_id).toBeUndefined();
  });

  test("lets a workspace below the plan make a private project visible again", async () => {
    const { deps, state } = makeDeps({ refuse: "tier", visibility: "private" });
    expect(await setVisibility(deps, who, PROJECT_ID, "workspace")).toEqual({
      status: "updated",
      visibility: "workspace",
    });
    expect(state.project.visibility).toBe("workspace");
  });

  test("tells a non-admin that visibility is for workspace admins", async () => {
    const { deps } = makeDeps({ refuse: "role" });
    await expect(setVisibility(deps, who, PROJECT_ID, "private")).rejects.toMatchObject({
      code: "project.visibility_admin_only",
    });
  });

  test("makes the project private when the workspace's plan allows it", async () => {
    const { deps, state } = makeDeps({});
    expect(await setVisibility(deps, who, PROJECT_ID, "private")).toEqual({
      status: "updated",
      visibility: "private",
    });
    expect(state.project.visibility).toBe("private");
  });
});
