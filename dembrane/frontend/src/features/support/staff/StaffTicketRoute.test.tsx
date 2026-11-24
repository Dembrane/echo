// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	type Call,
	fakeApi,
	REQUESTER_ID,
	renderAt,
	STAFF_ID,
	setupDom,
	staffMe,
	staffMessage,
	staffTicket,
} from "../testing";
import type { StaffTicket } from "./api";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { StaffTicketRoute } = await import("./StaffTicketRoute");

beforeAll(setupDom);
afterEach(cleanup);

const WS = {
	id: "0199a1bd-0000-7000-8000-0000000000d2",
	name: "Gemeente Testdorp",
	org_name: "Testdorp",
};

function show(
	t: StaffTicket,
	o: { me?: object; workspaces?: object[]; search?: string } = {},
) {
	const calls = fakeApi((c) => {
		if (c.path === "/v2/me") return o.me ?? staffMe;
		if (c.path.endsWith("/workspaces"))
			return { workspaces: o.workspaces ?? [WS] };
		return t;
	});
	renderAt(
		{
			pathname: `/en-US/admin/support/${t.id}`,
			state: o.search ? { search: o.search } : null,
		},
		<Routes>
			<Route
				path="/:language/admin/support/:ticketId"
				element={<StaffTicketRoute />}
			/>
		</Routes>,
	);
	return calls;
}

const sent = (calls: Call[], method: string) =>
	waitFor(() => {
		const c = calls.filter((c) => c.method === method).at(-1);
		expect(c).toBeTruthy();
		return c as Call;
	});

const path = (suffix = "") =>
	`/v2/admin/support/tickets/${staffTicket().id}${suffix}`;

it("shows the whole thread, notes marked, each author named for staff", async () => {
	show(
		staffTicket({
			messages: [
				staffMessage({ body: "The upload stops at 80%.", id: "m1" }),
				staffMessage({
					author_name: "Sam Staff",
					body: "Looking into it.",
					from: "dembrane",
					id: "m2",
					mine: true,
				}),
				staffMessage({
					author_name: "Kim Staff",
					body: "Same bug as #9.",
					from: "dembrane",
					id: "m3",
					visibility: "internal_note",
				}),
				staffMessage({ author_name: null, body: "Any news?", id: "m4" }),
				staffMessage({ body: "I raised it myself.", id: "m5", mine: true }),
			],
		}),
	);
	const items = within(
		await screen.findByRole("list", { name: "Messages" }),
	).getAllByRole("listitem");
	expect(
		items.map((li) => [
			within(li).getByTestId("support-author").textContent,
			within(li).getByTestId("support-body").textContent,
			within(li).queryByText("Internal note") !== null,
		]),
	).toEqual([
		["Ada Lovelace", "The upload stops at 80%.", false],
		["You", "Looking into it.", false],
		["Kim Staff", "Same bug as #9.", true],
		["Former user", "Any news?", false],
		["You", "I raised it myself.", false],
	]);
});

it("shows anyone but staff the staff-only notice and asks for no ticket", async () => {
	const calls = show(staffTicket(), {
		me: { directus_user_id: REQUESTER_ID, is_staff: false },
	});
	expect(await screen.findByText("Staff only")).toBeTruthy();
	expect(calls.map((c) => c.path)).toEqual(["/v2/me"]);
});

it("goes back to the inbox with the queue and search it came from", async () => {
	show(staffTicket(), { search: "?queue=mine&q=Testdorp" });
	expect(
		(await screen.findByRole("link", { name: "Support" })).getAttribute("href"),
	).toBe("/en-US/admin/support?queue=mine&q=Testdorp");
});

it.each([
	["Reply", { note: false, resolve: false }],
	["Reply and resolve", { note: false, resolve: true }],
	["Add internal note", { note: true, resolve: false }],
])("%s posts the message as it says", async (button, flags) => {
	const calls = show(staffTicket());
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Fixed in today's release." },
	});
	fireEvent.click(screen.getByRole("button", { name: button }));
	expect(await sent(calls, "POST")).toEqual({
		body: { body: "Fixed in today's release.", ...flags },
		method: "POST",
		path: path("/messages"),
	});
});

it("assigns an unassigned ticket to me", async () => {
	const calls = show(staffTicket());
	fireEvent.click(await screen.findByRole("button", { name: "Assign to me" }));
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { assignee: "me" },
		path: path(),
	});
});

it("names the colleague who took the ticket", async () => {
	show(
		staffTicket({
			assignee_name: "Kim Staff",
			assignee_user_id: "0199a1bd-0000-7000-8000-0000000000e2",
		}),
	);
	expect(await screen.findByText("Assigned to Kim Staff")).toBeTruthy();
	expect(screen.getByRole("button", { name: "Assign to me" })).toBeTruthy();
});

it("unassigns a ticket assigned to me", async () => {
	const calls = show(staffTicket({ assignee_user_id: STAFF_ID }));
	fireEvent.click(await screen.findByRole("button", { name: "Unassign" }));
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { assignee: null },
	});
});

it("sets the category and shows the customer's suggestion while it differs", async () => {
	const calls = show(staffTicket({ category: null }));
	expect(await screen.findByText("Suggested: Something's wrong")).toBeTruthy();
	fireEvent.click(screen.getByRole("textbox", { name: "Category" }));
	fireEvent.click(screen.getByRole("option", { name: "Billing" }));
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { category: "billing" },
	});
});

it("hides the suggestion once the category matches it", async () => {
	show(staffTicket({ category: "problem" }));
	await screen.findByRole("textbox", { name: "Category" });
	expect(screen.queryByText(/^Suggested/)).toBeNull();
});

it("places an unplaced ticket in one of the requester's workspaces", async () => {
	const calls = show(
		staffTicket({
			org_id: null,
			org_name: null,
			scope: "unplaced",
			workspace_id: null,
			workspace_name: null,
		}),
	);
	await waitFor(() =>
		expect(calls.map((c) => c.path)).toContain(
			`/v2/admin/support/people/${REQUESTER_ID}/workspaces`,
		),
	);
	fireEvent.click(
		await screen.findByRole("textbox", { name: "Place in workspace" }),
	);
	fireEvent.click(
		screen.getByRole("option", { name: "Gemeente Testdorp (Testdorp)" }),
	);
	fireEvent.click(screen.getByRole("button", { name: "Place" }));
	expect(await sent(calls, "POST")).toEqual({
		body: { workspace_id: WS.id },
		method: "POST",
		path: path("/place"),
	});
	expect(screen.queryByRole("link", { name: "Open account" })).toBeNull();
});

it.each([
	["has no workspace", { requester_user_id: REQUESTER_ID }, []],
	["was erased", { requester_email: null, requester_user_id: null }, [WS]],
])(
	"says so when the requester %s, offering no place",
	async (_, over, workspaces) => {
		show(
			staffTicket({
				org_id: null,
				org_name: null,
				scope: "unplaced",
				workspace_id: null,
				workspace_name: null,
				...over,
			}),
			{ workspaces },
		);
		expect(
			await screen.findByText("The requester is not in any workspace"),
		).toBeTruthy();
		expect(
			screen.queryByRole("textbox", { name: "Place in workspace" }),
		).toBeNull();
	},
);

it("resolves an open ticket and links to its account", async () => {
	const calls = show(staffTicket());
	expect(
		(await screen.findByRole("link", { name: "Open account" })).getAttribute(
			"href",
		),
	).toBe(`/en-US/admin/accounts/${staffTicket().org_id}`);
	expect(
		screen.queryByRole("textbox", { name: "Place in workspace" }),
	).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
	expect(await sent(calls, "POST")).toMatchObject({ path: path("/resolve") });
});

it("offers no Resolve on a resolved ticket", async () => {
	show(
		staffTicket({
			resolved_at: "2026-11-24T12:00:00.000Z",
			status: "resolved",
		}),
	);
	await screen.findByRole("list", { name: "Messages" });
	expect(screen.queryByRole("button", { name: "Resolve" })).toBeNull();
	expect(screen.getByText("Resolved")).toBeTruthy();
	expect(screen.getByTestId("support-resolved-check")).toBeTruthy();
});

it("names where the ticket started and opens the page the customer came from", async () => {
	show(
		staffTicket({
			page_url: "https://dash.example/nl-NL/w/ws1/projects/p1/conversations",
		}),
	);
	expect(
		await screen.findByText(
			"#12 · Testdorp · Gemeente Testdorp · ada@testdorp.example · Support page",
		),
	).toBeTruthy();
	const link = screen.getByRole("link", {
		name: "/w/ws1/projects/p1/conversations",
	});
	expect(link.parentElement?.textContent).toBe(
		"Came from: /w/ws1/projects/p1/conversations",
	);
	expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual([
		"/en-US/w/ws1/projects/p1/conversations",
		"_blank",
	]);
});

it("says nothing about a page when the ticket did not start on one", async () => {
	show(staffTicket({ page_url: null, source: "staff" }));
	expect(await screen.findByText(/· From dembrane$/)).toBeTruthy();
	expect(screen.queryByText(/Came from/)).toBeNull();
});

it.each(["javascript:alert(1)", "foo:javascript:alert(1)"])(
	"shows no Came from for a page URL that is not a web page: %s",
	async (page_url) => {
		show(staffTicket({ page_url }));
		await screen.findByText(/· Support page$/);
		expect(screen.queryByText(/Came from/)).toBeNull();
	},
);

it("keeps Came from on a single leading slash", async () => {
	show(staffTicket({ page_url: "https://dash.example/nl-NL//evil.com/x" }));
	const link = await screen.findByRole("link", { name: "/evil.com/x" });
	expect(link.getAttribute("href")).toBe("/en-US/evil.com/x");
});
