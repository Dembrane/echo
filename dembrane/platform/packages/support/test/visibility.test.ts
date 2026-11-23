import { expect, test } from "bun:test";
import type { TicketKind, TicketScope, ViewerFacts } from "../src/model";
import { canSee, visibleMessages } from "../src/visibility";

const none = { staff: false, accountRole: false, workspaceAdmin: false };
const viewers = {
  requester: { userId: "u1", ...none },
  workspaceAdmin: { userId: "u2", ...none, workspaceAdmin: true },
  accountRole: { userId: "u3", ...none, accountRole: true },
  other: { userId: "u4", ...none },
  staff: { userId: "u5", ...none, staff: true },
} satisfies Record<string, ViewerFacts>;

const rows: [TicketScope, boolean, string, boolean][] = [
  ["workspace", false, "requester", true],
  ["workspace", false, "workspaceAdmin", true],
  ["workspace", false, "accountRole", false],
  ["workspace", false, "other", false],
  ["workspace", false, "staff", true],
  ["workspace", true, "requester", true],
  ["workspace", true, "workspaceAdmin", false],
  ["workspace", true, "staff", true],
  ["account", false, "accountRole", true],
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
    canSee(viewers[who as keyof typeof viewers], {
      kind,
      scope,
      private: priv,
      requesterUserId: scope === "internal" ? null : "u1",
    }),
  ).toBe(want);
});

test("visibleMessages drops internal notes for non-staff only", () => {
  const ms = [{ visibility: "public" as const }, { visibility: "internal_note" as const }];
  expect(visibleMessages(viewers.requester, ms)).toHaveLength(1);
  expect(visibleMessages(viewers.staff, ms)).toHaveLength(2);
});
