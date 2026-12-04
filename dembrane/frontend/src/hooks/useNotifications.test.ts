import { describe, expect, test } from "vitest";
import {
	isUrgentSupport,
	type NotificationRow,
	resolveNotificationHref,
	supportFirst,
} from "./useNotifications";

const refs: NotificationRow["refs"] = {
	chat_id: null,
	conversation_id: null,
	invite_id: null,
	org_id: null,
	project_id: null,
	report_id: null,
	workspace_id: null,
};
const row = (params: NotificationRow["params"]) => ({
	action: "NAVIGATE_SUPPORT_TICKET" as const,
	event_code: "SUPPORT_TICKET_REPLIED",
	params,
	refs,
});

describe("resolveNotificationHref", () => {
	test("a support ticket notice opens /support/:id for the customer and /admin/support/:id for staff", () => {
		expect(
			resolveNotificationHref(row({ staff: false, ticket_id: "t-1" })),
		).toBe("/support/t-1");
		expect(resolveNotificationHref(row({ ticket_id: "t-1" }))).toBe(
			"/support/t-1",
		);
		expect(
			resolveNotificationHref(row({ staff: true, ticket_id: "t-1" })),
		).toBe("/admin/support/t-1");
	});

	test("without a ticket id it opens nothing", () => {
		expect(resolveNotificationHref(row(null))).toBeNull();
		expect(resolveNotificationHref(row({ staff: true }))).toBeNull();
		expect(
			resolveNotificationHref(row({ staff: true, ticket_id: 7 })),
		).toBeNull();
	});
});

describe("supportFirst", () => {
	const n = (id: string, event_code: string, read = false) => ({
		event_code,
		id,
		read,
	});
	test("unread support ticket notices come first, the rest keep their order", () => {
		const rows = [
			n("a", "WORKSPACE_REMOVED"),
			n("b", "SUPPORT_TICKET_REPLIED"),
			n("c", "SUPPORT_STAFF_JOINED"),
			n("d", "SUPPORT_TICKET_ASSIGNED", true),
			n("e", "SUPPORT_TICKET_REOPENED"),
		];
		expect(supportFirst(rows).map((r) => r.id)).toEqual([
			"b",
			"e",
			"a",
			"c",
			"d",
		]);
		expect(rows.filter(isUrgentSupport).map((r) => r.id)).toEqual(["b", "e"]);
	});
});
