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

const rows: [TicketScope, keyof typeof viewers, boolean][] = [
  ["workspace", "requester", true],
  ["workspace", "workspaceAdmin", true],
  ["workspace", "otherWorkspaceAdmin", false],
  ["workspace", "accountRole", false],
  ["workspace", "other", false],
  ["workspace", "staff", true],
  ["account", "accountRole", true],
  ["account", "otherAccountRole", false],
  ["account", "requester", true],
  ["account", "workspaceAdmin", false],
  ["internal", "staff", true],
  ["internal", "requester", false],
  ["internal", "workspaceAdmin", false],
  ["internal", "accountRole", false],
  ["internal", "other", false],
  ["unplaced", "requester", true],
  ["unplaced", "staff", true],
  ["unplaced", "accountRole", false],
];

test.each(rows)("%s viewer=%s -> %p", (scope, who, want) => {
  const kind: TicketKind = scope === "internal" ? "internal" : "request";
  expect(
    canSee(viewers[who], {
      kind,
      scope,
      requesterUserId: scope === "internal" ? null : "u1",
      ...placement[scope],
    }),
  ).toBe(want);
});

test("a workspace ticket whose workspace was deleted reaches no workspace admin", () => {
  const orphan = {
    kind: "request" as const,
    scope: "workspace" as const,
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
