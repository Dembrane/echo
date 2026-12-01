import { i18n } from "@lingui/core";
import { beforeAll, expect, it } from "vitest";
import type { InboxRow } from "./api";
import { humanDuration, requesterLabel } from "./labels";

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

it("says a duration in the largest units that matter", () => {
	expect(
		[0, 1, 45, 60, 200, 1439, 1440, 1470, 2880, 3000].map(humanDuration),
	).toEqual([
		"< 1 min",
		"1 min",
		"45 min",
		"1 h",
		"3 h 20 min",
		"23 h 59 min",
		"1 d",
		"1 d 1 h",
		"2 d",
		"2 d 2 h",
	]);
});

it("names who raised a ticket, and dembrane when staff opened it for nobody", () => {
	const row = (r: Partial<InboxRow>) =>
		({
			requester_email: null,
			requester_name: null,
			requester_user_id: null,
			scope: "account",
			source: "app",
			...r,
		}) as InboxRow;
	expect(
		requesterLabel(row({ requester_name: "Ada", requester_user_id: "u1" })),
	).toBe("Ada");
	expect(requesterLabel(row({ source: "staff" }))).toBe("Opened by dembrane");
	expect(requesterLabel(row({}))).toBe("Former user");
	// The status already says Internal; the requester column does not repeat it.
	expect(requesterLabel(row({ scope: "internal", source: "staff" }))).toBe(
		"Team only",
	);
});
