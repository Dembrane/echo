import { expect, test } from "bun:test";
import { severityFor } from "../src";

test("severity comes from the event, info by default", () => {
  expect(severityFor("INVITE_CANCELLED")).toBe("destructive");
  expect(severityFor("ONBOARDING_FOLLOWUP")).toBe("action_required");
  expect(severityFor("WORKSPACE_GUEST_ADDED")).toBe("info");
});

test("every support ticket event is action_required", () => {
  for (const code of [
    "SUPPORT_TICKET_RECEIVED",
    "SUPPORT_TICKET_OPENED",
    "SUPPORT_TICKET_REPLIED",
    "SUPPORT_TICKET_RESOLVED",
    "SUPPORT_TICKET_CUSTOMER_REPLIED",
    "SUPPORT_TICKET_REOPENED",
    "SUPPORT_TICKET_ASSIGNED",
  ])
    expect(severityFor(code)).toBe("action_required");
});
