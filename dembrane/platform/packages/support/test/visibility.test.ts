import { expect, test } from "bun:test";
import { STAFF_VIEWER, type TicketKind, type TicketScope, type ViewerFacts } from "../src/model";
import { canSee, visibleMessages } from "../src/visibility";

const none = {
  staff: false,
  accountOrgIds: new Set<string>(),
  adminWorkspaceIds: new Set<string>(),
};
const viewers = {
  requester: { userId: "u1", ...none },
  workspaceAdmin: { userId: "u2", ...none, adminWorkspaceIds: new Set(["ws-a"]) },
  otherWorkspaceAdmin: { userId: "u6", ...none, adminWorkspaceIds: new Set(["ws-b"]) },
  accountRole: { userId: "u3", ...none, accountOrgIds: new Set(["org-1"]) },
  otherAccountRole: { userId: "u7", ...none, accountOrgIds: new Set(["org-2"]) },
  other: { userId: "u4", ...none },
  staff: STAFF_VIEWER("u5"),
} satisfies Record<string, ViewerFacts>;

const placement: Record<TicketScope, { orgId: string | null; workspaceId: string | null }> = {
  workspace: { orgId: "org-1", workspaceId: "ws-a" },
  account: { orgId: "org-1", workspaceId: null },
  internal: { orgId: "org-1", workspaceId: null },
  unplaced: { orgId: null, workspaceId: null },
};

const rows: [TicketScope, boolean, keyof typeof viewers, boolean][] = [
  ["workspace", false, "requester", true],
  ["workspace", false, "workspaceAdmin", true],
  ["workspace", false, "otherWorkspaceAdmin", false],
  ["workspace", false, "accountRole", false],
  ["workspace", false, "other", false],
  ["workspace", false, "staff", true],
  ["workspace", true, "requester", true],
  ["workspace", true, "workspaceAdmin", false],
  ["workspace", true, "staff", true],
  ["account", false, "accountRole", true],
  ["account", false, "otherAccountRole", false],
  ["account", false, "requester", true],
  ["account", false, "workspaceAdmin", false],
  ["account", true, "accountRole", false],
  ["internal", false, "staff", true],
  ["internal", false, "requester", false],
  ["internal", false, "workspaceAdmin", false],
  ["internal", false, "accountRole", false],
  ["internal", false, "other", false],
  ["unplaced", false, "requester", true],
  ["unplaced", false, "staff", true],
  ["unplaced", false, "accountRole", false],
];

test.each(rows)("%s private=%p viewer=%s -> %p", (scope, priv, who, want) => {
  const kind: TicketKind = scope === "internal" ? "internal" : "request";
  expect(
    canSee(viewers[who], {
      kind,
      scope,
      private: priv,
      requesterUserId: scope === "internal" ? null : "u1",
      ...placement[scope],
    }),
  ).toBe(want);
});

test("a workspace ticket whose workspace was deleted reaches no workspace admin", () => {
  const orphan = {
    kind: "request" as const,
    scope: "workspace" as const,
    private: false,
    requesterUserId: "u1",
    orgId: "org-1",
    workspaceId: null,
  };
  expect(canSee(viewers.workspaceAdmin, orphan)).toBe(false);
  expect(canSee(viewers.requester, orphan)).toBe(true);
});

test("visibleMessages drops internal notes for non-staff only", () => {
  const ms = [{ visibility: "public" as const }, { visibility: "internal_note" as const }];
  expect(visibleMessages(viewers.requester, ms)).toHaveLength(1);
  expect(visibleMessages(viewers.staff, ms)).toHaveLength(2);
});
