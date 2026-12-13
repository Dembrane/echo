import { describe, expect, it } from "vitest";
import { campaignActions, deliveryTime } from "./campaignActions";

type State = Parameters<typeof campaignActions>[0]["status"];
const actions = {
	approved: ["edit", "preview", "deliver", "cancel"],
	cancelled: ["preview"],
	draft: ["edit", "save", "preview", "remove", "submit"],
	new: ["edit", "save"],
	paused: ["preview", "resume", "cancel"],
	pending_approval: [
		"edit",
		"preview",
		"approve",
		"reject",
		"review",
		"cancel",
	],
	scheduled: ["preview", "pause", "cancel"],
	sending: ["preview", "pause", "cancel"],
	sent: ["preview"],
} satisfies Record<State, string[]>;
const drafting = new Set(["edit", "save", "preview", "remove", "submit"]);
const clean = {
	author: false,
	busy: false,
	changed: false,
	service: false,
	stale: false,
	urgentReason: "",
};

describe("Campaign actions follow both the saved state and the live grants", () => {
	for (const status of Object.keys(actions) as State[]) {
		it(`${status} shows only the controls granted at this stage`, () => {
			for (const canDeliver of [true, false]) {
				for (const canDraft of [true, false]) {
					const context = { ...clean, canDeliver, canDraft, status };
					const visible = Object.entries(campaignActions(context))
						.filter(([, possible]) => possible)
						.map(([name]) => name);
					expect(visible.sort()).toEqual(
						actions[status]
							.filter((action) =>
								drafting.has(action) ? canDraft : canDeliver,
							)
							.sort(),
					);
					for (const blocker of [{ busy: true }, { stale: true }]) {
						const blocked = campaignActions({ ...context, ...blocker });
						for (const [action, available] of Object.entries(blocked)) {
							if (action !== "edit" && action !== "review")
								expect(available).toBe(false);
						}
					}
					const unsaved = campaignActions({ ...context, changed: true });
					expect(
						unsaved.approve ||
							unsaved.deliver ||
							unsaved.preview ||
							unsaved.cancel,
					).toBe(false);
				}
			}
		});
	}
	it("only a service notice with a substantive reason can use the author's exception", () => {
		const author = {
			...clean,
			author: true,
			canDeliver: true,
			canDraft: true,
			status: "pending_approval" as const,
			urgentReason: " 1234567890123456789 ",
		};
		expect(campaignActions({ ...author, service: true }).approve).toBe(false);
		const complete = { ...author, urgentReason: "12345678901234567890" };
		expect(campaignActions(complete).approve).toBe(false);
		expect(campaignActions({ ...complete, service: true }).approve).toBe(true);
		expect(
			campaignActions({ ...complete, canDeliver: false, service: true })
				.approve,
		).toBe(false);
	});
});

it("only a deliberate blank means immediate delivery", () => {
	const now = new Date(2028, 0, 31, 12, 0).getTime();
	expect(deliveryTime("", now)).toBeNull();
	for (const value of [
		"invalid",
		"2028-01-31T12:00",
		"2028-01-30T12:00",
		"2028-02-31T12:00",
	]) {
		expect(deliveryTime(value, now)).toBeUndefined();
	}
	expect(deliveryTime("2028-02-29T12:00", now)).toBe(
		new Date(2028, 1, 29, 12, 0).toISOString(),
	);
});
