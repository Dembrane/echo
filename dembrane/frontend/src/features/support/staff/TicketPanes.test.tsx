// @vitest-environment jsdom

import { onlineManager, QueryClient } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/config";
import { runFeature } from "@/features/staff/workflows/specs/runFeature";
import supportFeature from "@/features/staff/workflows/specs/support.feature?raw";
import type { Crumb } from "../api";
import {
	type Call,
	fakeApi,
	png,
	REQUESTER_ID,
	renderAt,
	STAFF_ID,
	setupDom,
	staffMe,
	staffMessage,
	staffTicket,
} from "../testing";
import type { InboxListRow, StaffTicket } from "./api";
import { forgetStaffDrafts } from "./drafts";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));
const toasted = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("@/components/common/Toaster", () => ({ toast: toasted }));

const { InboxPanel } = await import("./InboxPanel");

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	forgetStaffDrafts();
	sessionStorage.clear();
});

const WS = {
	id: "0199a1bd-0000-7000-8000-0000000000d2",
	name: "Gemeente Testdorp",
	org_name: "Testdorp",
};
const KIM = "0199a1bd-0000-7000-8000-0000000000e2";
const KIM_PICTURE = "0199a1bd-0000-7000-8000-00000000f0e2";
const STAFF = [
	{ avatar: KIM_PICTURE, id: KIM, name: "Kim Staff" },
	{ avatar: null, id: STAFF_ID, name: "Sam Staff" },
];

function show(
	t: StaffTicket | (() => StaffTicket),
	o: {
		me?: object;
		workspaces?: object[];
		search?: string;
		orgTickets?: InboxListRow[];
		orgMore?: boolean;
		/** Answers a call first; undefined leaves it to the defaults. */
		answer?: (c: Call) => unknown;
	} = {},
) {
	const latest = () => (typeof t === "function" ? t() : t);
	const calls = fakeApi((c) => {
		const custom = o.answer?.(c);
		if (custom !== undefined) return custom;
		if (c.path === "/v2/me")
			return (
				o.me ?? {
					...staffMe,
					staff_policies: [...staffMe.staff_policies, "staff:support_join"],
				}
			);
		if (c.path.endsWith("/workspaces"))
			return { workspaces: o.workspaces ?? [WS] };
		if (c.path === "/v2/admin/support/staff") return { staff: STAFF };
		if (c.path.startsWith("/v2/admin/support/metrics"))
			return { months: [], open: {} };
		if (c.path.startsWith("/v2/admin/support/tickets?")) {
			const org = new URL(c.path, "http://x").searchParams.get("org");
			return org
				? {
						more: o.orgMore ?? false,
						org: { id: org, name: "Testdorp" },
						tickets: o.orgTickets ?? [],
					}
				: { more: false, org: null, tickets: [] };
		}
		return latest();
	});
	renderAt(
		`/en-US/staff/support/${latest().id}${o.search ?? ""}`,
		<Routes>
			<Route
				path="/:language/staff/support/:ticketId"
				element={<InboxPanel />}
			/>
			<Route path="/:language/staff/support" element={<InboxPanel />} />
		</Routes>,
	);
	return calls;
}

// Details, Customer 360 and Context each have a tab in the inspector rail.
const openTab = async (name: string) =>
	fireEvent.click(await screen.findByRole("tab", { name }));
const openContext = () => openTab("Context");
const openCustomer = () => openTab("Customer 360");

const sent = (calls: Call[], method: string) =>
	waitFor(() => {
		const c = calls.filter((c) => c.method === method).at(-1);
		expect(c).toBeTruthy();
		return c as Call;
	});

const path = (suffix = "") =>
	`/v2/admin/support/tickets/${staffTicket().id}${suffix}`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const posts = (calls: Call[]) => calls.filter((c) => c.method === "POST");
const refusal = (code: string, status: number) =>
	new Response(JSON.stringify({ action: "none", code, detail: "No" }), {
		headers: { "Content-Type": "application/json" },
		status,
	});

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
				staffMessage({
					author_name: "Sam Staff",
					body: "I raised it myself.",
					id: "m5",
					mine: true,
				}),
				staffMessage({
					author_name: null,
					body: "Checked the job log.",
					from: "dembrane",
					id: "m6",
					visibility: "internal_note",
				}),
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
		["Sam Staff", "Looking into it.", false],
		["Kim Staff", "Same bug as #9.", true],
		["Former user", "Any news?", false],
		["Sam Staff", "I raised it myself.", false],
		["dembrane", "Checked the job log.", true],
	]);
});

it("shows anyone but staff the staff-only notice and asks for no ticket", async () => {
	const calls = show(staffTicket(), {
		me: { directus_user_id: REQUESTER_ID, is_staff: false },
	});
	expect(await screen.findByText("Staff only")).toBeTruthy();
	expect(calls.map((c) => c.path)).toEqual(["/v2/me"]);
});

it("titles the page after the open ticket", async () => {
	show(staffTicket());
	await waitFor(() =>
		expect(document.title).toBe("#12 Upload stuck | dembrane"),
	);
});

it("says why a ticket did not open, beside the list", async () => {
	fakeApi((c) => {
		if (c.path === "/v2/me") return staffMe;
		if (c.path.startsWith("/v2/admin/support/tickets?"))
			return { org: null, tickets: [] };
		if (c.path.startsWith("/v2/admin/support/tickets/"))
			return new Response(
				JSON.stringify({
					action: "none",
					code: "support.ticket_not_found",
					detail: "Ticket not found",
				}),
				{ headers: { "Content-Type": "application/json" }, status: 404 },
			);
		return { months: [], open: {} };
	});
	renderAt(
		"/en-US/staff/support/missing",
		<Routes>
			<Route
				path="/:language/staff/support/:ticketId"
				element={<InboxPanel />}
			/>
		</Routes>,
	);
	const middle = await screen.findByRole("region", { name: "Conversation" });
	const notice = await within(middle).findByRole("alert");
	expect(notice.getAttribute("data-error-code")).toBe(
		"support.ticket_not_found",
	);
	expect(screen.getByTestId("support-staff-close").textContent).toContain(
		"Back to inbox",
	);
});

it.each([
	["Reply", { note: false, resolve: false }],
	["Reply and resolve", { note: false, resolve: true }],
])("%s posts the reply as it says", async (button, flags) => {
	const calls = show(staffTicket());
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Fixed in today's release." },
	});
	fireEvent.click(screen.getByRole("button", { name: button }));
	expect(await sent(calls, "POST")).toEqual({
		body: {
			body: "Fixed in today's release.",
			id: expect.stringMatching(UUID),
			...flags,
			version: 1,
		},
		method: "POST",
		path: path("/messages"),
	});
});

it("preserves the reply while sending a separate internal note", async () => {
	const calls = show(staffTicket());
	const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
	expect(box.placeholder).toBe("Write a reply");
	expect(
		screen.queryByRole("button", { name: "Add internal note" }),
	).toBeNull();
	fireEvent.change(box, { target: { value: "I will check." } });
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	expect(box.value).toBe("");
	fireEvent.change(box, { target: { value: "Same bug as #9." } });
	expect(
		(screen.getByLabelText("Message") as HTMLTextAreaElement).placeholder,
	).toBe("Only the team sees this");
	expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
	expect(
		screen.queryByRole("button", { name: "Reply and resolve" }),
	).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	expect(await sent(calls, "POST")).toEqual({
		body: {
			body: "Same bug as #9.",
			id: expect.stringMatching(UUID),
			note: true,
			resolve: false,
			version: 1,
		},
		method: "POST",
		path: path("/messages"),
	});
	await waitFor(() => expect(box.value).toBe(""));
	fireEvent.click(screen.getByRole("tab", { name: "Reply" }));
	expect(box.value).toBe("I will check.");
	expect(
		(screen.getByLabelText("Message") as HTMLTextAreaElement).placeholder,
	).toBe("Write a reply");
});

it("keeps Reply and the note on an internal ticket, so replies still move it up the queue", async () => {
	show(
		staffTicket({
			kind: "internal",
			org_id: null,
			org_name: null,
			requester_email: null,
			requester_name: null,
			requester_user_id: null,
			scope: "internal",
			source: "staff",
			workspace_id: null,
			workspace_name: null,
		}),
	);
	const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
	expect(box.placeholder).toBe("Write a reply");
	expect(screen.getByRole("tab", { name: "Reply" })).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	expect(box.placeholder).toBe("Only the team sees this");
	await openCustomer();
	expect(
		screen.getByText("Internal ticket, no customer sees it."),
	).toBeTruthy();
	expect(
		screen.queryByRole("link", { name: "Open staff account card" }),
	).toBeNull();
});

// An option's words, without the picture beside them.
const shownName = (o: HTMLElement) => {
	const copy = o.cloneNode(true) as HTMLElement;
	for (const hidden of copy.querySelectorAll('[aria-hidden="true"]'))
		hidden.remove();
	return copy.textContent;
};

const assignee = () =>
	screen.findByRole("textbox", {
		name: "Assignee",
	}) as Promise<HTMLInputElement>;
const pickAssignee = async (name: string) => {
	fireEvent.click(await assignee());
	fireEvent.click(await screen.findByRole("option", { name }));
};

it("lists me first by name, then every other staff member, then Unassigned", async () => {
	show(staffTicket());
	await waitFor(async () =>
		expect((await assignee()).value).toBe("Unassigned"),
	);
	fireEvent.click(await assignee());
	await waitFor(() =>
		expect(screen.getAllByRole("option").map(shownName)).toEqual([
			"Sam Staff",
			"Kim Staff",
			"Unassigned",
		]),
	);
});

it("assigns an unassigned ticket to me", async () => {
	const calls = show(staffTicket());
	await pickAssignee("Sam Staff");
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { assignee: "me", version: 1 },
		path: path(),
	});
});

it("assigns a ticket to another staff member", async () => {
	const calls = show(staffTicket());
	await pickAssignee("Kim Staff");
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { assignee: KIM, version: 1 },
		path: path(),
	});
});

it("shows the colleague who took the ticket, even once they left staff", async () => {
	show(staffTicket({ assignee_name: "Kim Staff", assignee_user_id: KIM }));
	await waitFor(async () => expect((await assignee()).value).toBe("Kim Staff"));
	cleanup();
	const gone = "0199a1bd-0000-7000-8000-0000000000e9";
	show(staffTicket({ assignee_name: "Old Hand", assignee_user_id: gone }));
	await waitFor(async () => expect((await assignee()).value).toBe("Old Hand"));
});

it("unassigns a ticket assigned to me", async () => {
	const calls = show(staffTicket({ assignee_user_id: STAFF_ID }));
	await waitFor(async () => expect((await assignee()).value).toBe("Sam Staff"));
	await pickAssignee("Unassigned");
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { assignee: null, version: 1 },
	});
});

it("sets the category and shows the customer's suggestion while it differs", async () => {
	const calls = show(staffTicket({ category: null }));
	const category = (await screen.findByRole("textbox", {
		name: "Category",
	})) as HTMLInputElement;
	expect(category.placeholder).toBe("Suggested: Something seems wrong");
	fireEvent.click(category);
	fireEvent.click(screen.getByRole("option", { name: "Billing" }));
	expect(await sent(calls, "PATCH")).toMatchObject({
		body: { category: "billing", version: 1 },
	});
});

it("hides the suggestion once the category matches it", async () => {
	show(staffTicket({ category: "problem" }));
	const field = (await screen.findByRole("textbox", {
		name: "Category",
	})) as HTMLInputElement;
	expect(field.placeholder).not.toMatch(/Suggested/);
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
		body: { version: 1, workspace_id: WS.id },
		method: "POST",
		path: path("/place"),
	});
	expect(
		screen.queryByRole("link", { name: "Open staff account card" }),
	).toBeNull();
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
			await screen.findByText(
				over.requester_user_id === null
					? "No customer account is linked to this ticket."
					: "The requester is not in any workspace",
			),
		).toBeTruthy();
		expect(
			screen.queryByRole("textbox", { name: "Place in workspace" }),
		).toBeNull();
	},
);

it("a resolved ticket keeps Reply but not Reply and resolve", async () => {
	show(
		staffTicket({
			resolved_at: "2026-11-24T12:00:00.000Z",
			status: "resolved",
		}),
	);
	const reply = await screen.findByRole("button", { name: "Reply" });
	expect(reply.hasAttribute("disabled")).toBe(false);
	expect(
		screen
			.getByRole("button", { name: "Reply and resolve" })
			.hasAttribute("disabled"),
	).toBe(true);
});

it("names the list and the number at the top, and keeps the number out of the line under the subject", async () => {
	show(staffTicket());
	expect((await screen.findByTestId("support-ticket-number")).textContent).toBe(
		"#12",
	);
	const conversation = screen.getByRole("region", {
		name: "Conversation",
	});
	expect(screen.getByTestId("support-queue-name").textContent).toBeTruthy();
	expect(within(conversation).queryByText(/^#12 · /)).toBeNull();
	expect(within(conversation).getByText(/^Ada Lovelace · /)).toBeTruthy();
});

it("links to the account from the Customer 360 tab, and keeps Resolve out of the Details rail", async () => {
	show(staffTicket());
	const details = await screen.findByRole("region", { name: "Details" });
	expect(
		within(details).queryByRole("textbox", { name: "Place in workspace" }),
	).toBeNull();
	await openCustomer();
	expect(
		(
			await screen.findByRole("link", { name: "Open staff account card" })
		).getAttribute("href"),
	).toBe(`/en-US/staff/accounts/${staffTicket().org_id}`);
	// Resolving is Reply and resolve under the conversation; the rail has no button for it.
	expect(within(details).queryByRole("button", { name: "Resolve" })).toBeNull();
});

const orgRow = (over: Partial<InboxListRow> = {}): InboxListRow => {
	const { messages: _, ...t } = staffTicket();
	return { ...t, last_message: null, ...over } as InboxListRow;
};

it("keeps the conversation open beside a collapsible right Details rail with Details, Customer 360 and Context tabs", async () => {
	show(staffTicket(), {
		orgTickets: [
			orgRow({ id: staffTicket().id }),
			orgRow({ id: "o1", number: 9, status: "resolved", subject: "Old" }),
		],
	});
	const details = await screen.findByRole("region", { name: "Details" });
	expect(
		within(details)
			.getAllByRole("tab")
			.map((x) => [x.textContent, x.getAttribute("aria-selected")]),
	).toEqual([
		["Details", "true"],
		["Customer 360", "false"],
		["Context", "false"],
	]);
	for (const name of ["Assignee", "Category"])
		expect(within(details).getByText(new RegExp(`^${name}`))).toBeTruthy();
	// The workspace is in the line under the subject, so it has no field of its own.
	expect(within(details).queryByText(/^Workspace/)).toBeNull();
	// Support access control is directly available inside the Details rail.
	expect(within(details).getByTestId("support-details-access")).toBeTruthy();
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();

	await openCustomer();
	expect(await within(details).findByText("Ada Lovelace")).toBeTruthy();
	expect(within(details).getByText("ada@testdorp.example")).toBeTruthy();
	expect(await within(details).findByText("Also from Testdorp")).toBeTruthy();
	// Conversation stays visible alongside the rail while switching inspector tabs.
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();

	await openContext();
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();

	// Collapsing the Details rail hides the right rail and keeps Conversation full width.
	const toggle = screen.getByTestId("support-details-toggle");
	expect(toggle.getAttribute("aria-expanded")).toBe("true");
	fireEvent.click(toggle);
	expect(toggle.getAttribute("aria-expanded")).toBe("false");
	expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();
	fireEvent.click(toggle);
	expect(screen.getByRole("region", { name: "Details" })).toBeTruthy();
});

it("marks the Context tab when the customer saw an error, and not otherwise", async () => {
	show(
		staffTicket({
			client: {
				browser: "Chrome 131 on Windows",
				last_error: { at: "2026-11-24T10:02:00.000Z", code: "support.failed" },
			},
		}),
	);
	expect(await screen.findByTestId("support-context-error")).toBeTruthy();
	cleanup();
	show(staffTicket({ client: { browser: "Chrome 131 on Windows" } }));
	await screen.findByRole("tab", { name: "Context" });
	expect(screen.queryByTestId("support-context-error")).toBeNull();
});

it("lists up to three other tickets of the organisation, open first, each opening that ticket", async () => {
	const calls = show(staffTicket(), {
		orgTickets: [
			orgRow({ id: "o1", number: 9, status: "resolved", subject: "Old" }),
			orgRow({ id: staffTicket().id }),
			orgRow({
				id: "o2",
				number: 10,
				subject: "Seats wrong",
				waiting_since: new Date(Date.now() - 50 * 3_600_000).toISOString(),
			}),
			orgRow({
				id: "o3",
				number: 11,
				status: "waiting_on_customer",
				subject: "Login",
			}),
			orgRow({ id: "o4", number: 8, status: "resolved", subject: "Older" }),
		],
		search: "?queue=mine",
	});
	// The organisation's other tickets are asked for when the tab opens.
	await openCustomer();
	await waitFor(() =>
		expect(calls.map((c) => c.path)).toContain(
			`/v2/admin/support/tickets?org=${staffTicket().org_id}&queue=all`,
		),
	);
	const rows = await screen.findAllByTestId("support-also-from-row");
	expect(
		rows.map((r) => [
			r.textContent,
			within(r).queryByTestId("support-wait") !== null,
			within(r).queryByTestId("support-resolved-check") !== null,
			r.getAttribute("href"),
		]),
	).toEqual([
		[
			"#10 Seats wrong2 d 2 h",
			true,
			false,
			"/en-US/staff/support/o2?queue=mine",
		],
		["#11 Login", false, false, "/en-US/staff/support/o3?queue=mine"],
		["#9 Old", false, true, "/en-US/staff/support/o1?queue=mine"],
	]);
	// All of them: the ticket closes onto the whole list, filtered and labelled.
	fireEvent.click(screen.getByRole("button", { name: "All 5 tickets" }));
	await waitFor(() =>
		expect(calls.map((c) => c.path)).toContain(
			`/v2/admin/support/tickets?org=${staffTicket().org_id}&queue=all`,
		),
	);
	expect(
		(await screen.findByTestId("support-inbox-org")).textContent,
	).toContain("Organisation: Testdorp");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
});

it.each([
	["no other ticket", staffTicket(), [orgRow({ id: staffTicket().id })]],
	[
		"no organisation",
		staffTicket({
			org_id: null,
			org_name: null,
			scope: "unplaced",
			workspace_id: null,
			workspace_name: null,
		}),
		[orgRow({ id: "o1" })],
	],
	[
		"an internal ticket",
		staffTicket({
			kind: "internal",
			requester_user_id: null,
			scope: "internal",
		}),
		[orgRow({ id: "o1" })],
	],
])("hides Also from with %s", async (_, t, orgTickets) => {
	show(t, { orgTickets });
	await openCustomer();
	await new Promise((r) => setTimeout(r, 50));
	expect(screen.queryByTestId("support-also-from")).toBeNull();
	expect(screen.queryByText(/^All \d+ tickets$/)).toBeNull();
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
	expect(screen.getAllByText("Resolved").length).toBeGreaterThan(0);
	expect(
		screen.getAllByTestId("support-resolved-check").length,
	).toBeGreaterThan(0);
});

it("names where the ticket started and opens the page the customer came from", async () => {
	show(
		staffTicket({
			page_url: "https://dash.example/nl-NL/w/ws1/projects/p1/conversations",
		}),
	);
	expect(
		await screen.findByText(
			/^Ada Lovelace · Testdorp · Gemeente Testdorp · Support page · Opened /,
		),
	).toBeTruthy();
	await openContext();
	const link = await screen.findByRole("link", {
		name: "/w/ws1/projects/p1/conversations",
	});
	expect(screen.getByTestId("support-came-from").textContent).toBe(
		"/w/ws1/projects/p1/conversations",
	);
	expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual([
		"/en-US/w/ws1/projects/p1/conversations",
		"_blank",
	]);
});

it("names the places the customer came from, each one a link in the staff language", async () => {
	const project = "/w/ws1/projects/p1";
	show(
		staffTicket({
			came_from: [
				{ kind: "org", name: "Anna Co", path: "/o/o1/overview" },
				{ kind: "workspace", name: "Anna Research", path: "/w/ws1/home" },
				{ kind: "project", name: "Council survey", path: `${project}/home` },
				{
					kind: "conversation",
					name: "Group 3",
					path: `${project}/conversations/c1`,
				},
			],
			page_url: `https://dash.example/nl-NL${project}/conversations/c1`,
		}),
	);
	await openContext();
	const link = await screen.findByRole("link", {
		name: "Conversation: Group 3",
	});
	expect(screen.getByTestId("support-came-from").textContent).toBe(
		"Anna Co › Anna Research › Council survey › Conversation: Group 3",
	);
	expect([link.getAttribute("href"), link.getAttribute("target")]).toEqual([
		"/en-US/w/ws1/projects/p1/conversations/c1",
		"_blank",
	]);
	expect(
		screen.getByRole("link", { name: "Anna Co" }).getAttribute("href"),
	).toBe("/en-US/o/o1/overview");
	expect(
		screen.queryByRole("link", { name: `${project}/conversations/c1` }),
	).toBeNull();
});

it("names chats, canvases and presentations by what they are", async () => {
	show(
		staffTicket({
			came_from: [
				{ kind: "chat", name: "Themes", path: "/w/ws1/projects/p1/chats/h1" },
				{ kind: "canvas", name: "Wall", path: "/w/ws1/projects/p1/canvases/4" },
				{
					kind: "presentation",
					name: "Deck",
					path: "/w/ws1/projects/p1/present/5/edit",
				},
			],
		}),
	);
	await openContext();
	for (const name of ["Chat: Themes", "Canvas: Wall", "Presentation: Deck"])
		expect(await screen.findByRole("link", { name })).toBeTruthy();
});

it("shows an assistant ticket's chat in Came from and the assistant's note under it", async () => {
	show(
		staffTicket({
			came_from: [
				{ kind: "project", name: "Census", path: "/w/ws1/projects/p1/home" },
				{ kind: "chat", name: "Themes", path: "/w/ws1/projects/p1/chats/h1" },
			],
			page_context: "Trying to export the report as PDF",
			source: "assistant",
		}),
	);
	await openContext();
	const chat = await screen.findByRole("link", { name: "Chat: Themes" });
	expect(chat.getAttribute("href")).toBe("/en-US/w/ws1/projects/p1/chats/h1");
	expect(screen.getByText("Assistant's note")).toBeTruthy();
	expect(screen.getByText("Trying to export the report as PDF")).toBeTruthy();
});

it("names the outside agent an MCP report came from, before its places", async () => {
	show(
		staffTicket({
			came_from: [
				{ kind: "project", name: "Census", path: "/w/ws1/projects/p1/home" },
			],
			mcp_client: "Claude",
			source: "mcp",
		}),
	);
	await openContext();
	expect((await screen.findByTestId("support-came-from")).textContent).toBe(
		"MCP: Claude › Census",
	);
	expect(screen.queryByRole("link", { name: "MCP: Claude" })).toBeNull();
	cleanup();
	show(staffTicket({ mcp_client: "Claude", source: "mcp" }));
	await openContext();
	expect((await screen.findByTestId("support-came-from")).textContent).toBe(
		"MCP: Claude",
	);
	expect(screen.queryByText(/Assistant's note/)).toBeNull();
});

it("heads an idea from an outside agent with MCP and an Idea badge, an unplaced one with its org", async () => {
	show(
		staffTicket({
			kind: "feedback",
			scope: "unplaced",
			source: "mcp",
			workspace_id: null,
			workspace_name: null,
		}),
	);
	expect((await screen.findByText(/^Ada Lovelace · /)).textContent).toMatch(
		/^Ada Lovelace · Testdorp \(unplaced\) · MCP · Opened /,
	);
	expect(screen.getByText("Idea")).toBeTruthy();
	cleanup();
	show(staffTicket());
	expect((await screen.findByText(/^Ada Lovelace · /)).textContent).toContain(
		"Support page",
	);
	expect(screen.queryByText("Idea")).toBeNull();
});

it("keeps a place's link inside the dashboard even when its path points elsewhere", async () => {
	show(
		staffTicket({
			came_from: [{ kind: "page", name: "Analysis", path: "//evil.com/x" }],
		}),
	);
	await openContext();
	const link = await screen.findByRole("link", { name: "Analysis" });
	expect(link.getAttribute("href")).toMatch(/^\/en-US\/[^/]/);
});

it("shows the browser a ticket was raised from as facts and its last error, leaving out what is missing and the release", async () => {
	show(
		staffTicket({
			client: {
				browser: "Chrome 131 on Windows",
				last_error: {
					at: "2026-11-24T10:02:00.000Z",
					code: "support.unavailable",
				},
				locale: "nl-NL",
				release: "570f8e96e3a1",
				viewport: "1366x900",
			},
		}),
	);
	await openContext();
	expect((await screen.findByTestId("support-client")).textContent).toMatch(
		/^Browser Chrome 131 on WindowsLanguage nl-NLScreen 1366x900Last error support\.unavailable at \d{1,2}:\d{2}/,
	);
	cleanup();
	show(staffTicket({ client: { locale: "en-US", viewport: "390x844" } }));
	await openContext();
	expect((await screen.findByTestId("support-client")).textContent).toBe(
		"Language en-USScreen 390x844",
	);
	cleanup();
	show(staffTicket({ client: null }));
	await openContext();
	expect(
		await screen.findByText("Nothing recorded for this ticket."),
	).toBeTruthy();
	expect(screen.queryByText(/Last error/)).toBeNull();
});

it("says nothing about a page when the ticket did not start on one", async () => {
	show(staffTicket({ page_url: null, source: "staff" }));
	expect(await screen.findByText(/· From dembrane · Opened /)).toBeTruthy();
	await openContext();
	expect(screen.queryByText("Came from")).toBeNull();
	expect(screen.getByText("Nothing recorded for this ticket.")).toBeTruthy();
});

it.each(["javascript:alert(1)", "foo:javascript:alert(1)"])(
	"shows no Came from for a page URL that is not a web page: %s",
	async (page_url) => {
		show(staffTicket({ page_url }));
		await openContext();
		await screen.findByText("Nothing recorded for this ticket.");
		expect(screen.queryByText("Came from")).toBeNull();
	},
);

it("keeps Came from on a single leading slash", async () => {
	show(staffTicket({ page_url: "https://dash.example/nl-NL//evil.com/x" }));
	await openContext();
	const link = await screen.findByRole("link", { name: "/evil.com/x" });
	expect(link.getAttribute("href")).toBe("/en-US/evil.com/x");
});

const TP = "/w/ws1/projects/p1";
const HEAD = [
	{ kind: "org" as const, name: "Anna Co", path: "/o/o1/overview" },
	{ kind: "workspace" as const, name: "Anna Research", path: "/w/ws1/home" },
	{ kind: "project" as const, name: "Council survey", path: `${TP}/home` },
];
const TALK_CRUMB = {
	kind: "conversation" as const,
	name: "Wijkavond Noord",
	path: `${TP}/conversations/c1`,
};

it("shows places this staff member cannot open as locked names, not links, and offers to join for support", async () => {
	const shut = HEAD.map((c) => ({ ...c, open: false }));
	show(staffTicket({ came_from: shut, trail: null }));
	await openContext();
	const came = await screen.findByTestId("support-came-from");
	expect(within(came).queryAllByRole("link")).toHaveLength(0);
	expect(
		within(came)
			.getAllByTestId("support-place-locked")
			.map((x) => x.textContent),
	).toEqual(["Anna Co", "Anna Research", "Council survey"]);
	// One lock, on the place itself; the places above it stay quiet.
	expect(came.querySelectorAll("svg")).toHaveLength(1);
	expect(screen.getByTestId("support-context-locked")).toBeTruthy();
	cleanup();
	// Only the organisation shut: joining a workspace would not help, so nothing is offered.
	show(
		staffTicket({
			came_from: HEAD.map((c) => ({ ...c, open: c.kind !== "org" })),
			trail: null,
		}),
	);
	await openContext();
	const open = await screen.findByTestId("support-came-from");
	expect(
		within(open)
			.getAllByRole("link")
			.map((x) => x.textContent),
	).toEqual(["Anna Research", "Council survey"]);
	expect(screen.queryByTestId("support-context-locked")).toBeNull();
});

it("an offered ticket shows until when and Join posts its ticket id", async () => {
	const joinPath = `/v2/admin/workspaces/${staffTicket().workspace_id}/join-support`;
	const answer = (c: Call) => {
		if (c.path === joinPath)
			return c.method === "POST"
				? { expires_at: null, status: "joined" }
				: {
						active: false,
						can_change: false,
						change_until: null,
						expires_at: null,
					};
		if (c.path.endsWith("/support-access/request"))
			return { request: null, support_access_enabled: false };
	};
	const until = new Date(Date.now() + 3 * 3_600_000).toISOString();
	const calls = show(staffTicket({ support_access_until: until }), { answer });
	await openContext();
	expect(
		(await screen.findByTestId("support-offered-until")).textContent,
	).toMatch(/^The customer let dembrane support in until .+\.$/);
	fireEvent.click(
		await screen.findByRole("button", { name: "Join for support (24h)" }),
	);
	await waitFor(() =>
		expect(
			calls.filter((c) => c.method === "POST" && c.path === joinPath),
		).toEqual([
			{ body: { ticket_id: staffTicket().id }, method: "POST", path: joinPath },
		]),
	);
	expect(screen.queryByRole("button", { name: "Request access" })).toBeNull();
	cleanup();
	// Past its window the switch decides again, and asking is back.
	const past = new Date(Date.now() - 60_000).toISOString();
	show(
		staffTicket({
			came_from: HEAD.map((c) => ({ ...c, open: false })),
			support_access_until: past,
		}),
		{ answer },
	);
	await openContext();
	expect(
		await screen.findByRole("button", { name: "Request access" }),
	).toBeTruthy();
	expect(screen.queryByTestId("support-offered-until")).toBeNull();
	expect(
		screen.queryByRole("button", { name: "Join for support (24h)" }),
	).toBeNull();
});

it("a Join refused because the offer was withdrawn says so and drops the stale offer", async () => {
	const joinPath = `/v2/admin/workspaces/${staffTicket().workspace_id}/join-support`;
	const until = new Date(Date.now() + 3 * 3_600_000).toISOString();
	let ticketNow = staffTicket({ support_access_until: until });
	const answer = (c: Call) => {
		if (c.path === joinPath && c.method === "POST") {
			// The customer turned access off meanwhile: the offer is gone.
			ticketNow = staffTicket({ support_access_until: null });
			return refusal("staff.support_access_disabled", 403);
		}
		if (c.path === joinPath)
			return {
				active: false,
				can_change: false,
				change_until: null,
				expires_at: null,
			};
		if (c.path.endsWith("/support-access/request"))
			return { request: null, support_access_enabled: false };
	};
	const asked = vi.spyOn(QueryClient.prototype, "invalidateQueries");
	show(() => ticketNow, { answer });
	await openContext();
	const join = await screen.findByRole("button", {
		name: "Join for support (24h)",
	});
	await waitFor(() => expect(join).toHaveProperty("disabled", false));
	fireEvent.click(join);
	await waitFor(() =>
		expect(toasted.error).toHaveBeenCalledWith(
			"The customer has not allowed support access, or has withdrawn it. Ask them to turn it on.",
			expect.anything(),
		),
	);
	await waitFor(() =>
		expect(screen.queryByTestId("support-offered-until")).toBeNull(),
	);
	expect(
		screen.queryByRole("button", { name: "Join for support (24h)" }),
	).toBeNull();
	// Only this ticket reads again, not every staff ticket open in the cache.
	const keys = asked.mock.calls.map(([f]) => f?.queryKey);
	expect(keys).toContainEqual(["support", "staff", "ticket", ticketNow.id]);
	expect(keys).not.toContainEqual(["support", "staff", "ticket"]);
	asked.mockRestore();
});

it("puts what the customer said it is about first, as linked places they chose", async () => {
	show(
		staffTicket({
			about: {
				crumbs: [...HEAD, TALK_CRUMB],
				id: "c1",
				kind: "conversation",
				path: `${TP}/conversations/c1/transcript`,
				picked: false,
			},
			came_from: HEAD,
		}),
	);
	await openContext();
	expect((await screen.findByTestId("support-about-crumbs")).textContent).toBe(
		"Anna Co › Anna Research › Council survey",
	);
	const about = screen.getByTestId("support-about-confirmed").parentElement
		?.parentElement as HTMLElement;
	expect(screen.getByTestId("support-about-confirmed").textContent).toBe(
		"Suggested from their last page, kept by the customer",
	);
	expect(
		within(about)
			.getByRole("link", { name: "Conversation: Wijkavond Noord" })
			.getAttribute("href"),
	).toBe("/en-US/w/ws1/projects/p1/conversations/c1");
	const headings = screen
		.getAllByText(/^(About|Came from|Trail)$/)
		.map((h) => h.textContent);
	expect(headings).toEqual(["About", "Came from"]);
});

it("says when the customer picked what it is about themselves", async () => {
	show(
		staffTicket({
			about: {
				crumbs: [...HEAD, TALK_CRUMB],
				id: "c1",
				kind: "conversation",
				path: `${TP}/conversations/c1`,
				picked: true,
			},
		}),
	);
	await openContext();
	expect(
		(await screen.findByTestId("support-about-confirmed")).textContent,
	).toBe("Picked by the customer");
});

it("shows the trail oldest first, each page named, the time of each visit, errors under their page", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-11-24T10:00:00.000Z"));
	show(
		staffTicket({
			came_from: HEAD,
			created_at: "2026-11-24T10:10:00.000Z",
			trail: {
				errors: [
					{
						at: "2026-11-24T10:04:00.000Z",
						code: "transcription.timeout",
						path: `${TP}/conversations/c1`,
					},
					{ at: "2026-11-24T10:09:50.000Z", code: "network", path: "/support" },
				],
				pages: [
					{ at: "2026-11-24T09:50:00.000Z", crumbs: HEAD, path: `${TP}/home` },
					{
						at: "2026-11-24T10:01:00.000Z",
						crumbs: [...HEAD, TALK_CRUMB],
						path: `${TP}/conversations/c1`,
					},
					{
						at: "2026-11-24T10:06:00.000Z",
						crumbs: [],
						path: "/settings/account",
					},
				],
			},
		}),
	);
	await openContext();
	const items = within(await screen.findByTestId("support-trail")).getAllByRole(
		"listitem",
	);
	const time = (iso: string) =>
		new Date(iso).toLocaleTimeString("en-US", { timeStyle: "short" });
	expect(items.map((li) => li.textContent)).toEqual([
		`Council survey${time("2026-11-24T09:50:00.000Z")}Anna Co › Anna Research`,
		`Conversation: Wijkavond Noord${time("2026-11-24T10:01:00.000Z")}Anna Co › Anna Research › Council surveytranscription.timeout at ${time("2026-11-24T10:04:00.000Z")}`,
		`/settings/account${time("2026-11-24T10:06:00.000Z")}`,
		`/support${time("2026-11-24T10:09:50.000Z")}network at ${time("2026-11-24T10:09:50.000Z")}`,
		`Raised this ticket${time("2026-11-24T10:10:00.000Z")}`,
	]);
	// Each entry links the place itself; where it sits is the quieter line under it.
	expect(
		within(items[1] as HTMLElement).getByRole("link", {
			name: "Conversation: Wijkavond Noord",
		}),
	).toBeTruthy();
	expect(screen.queryByText("Came from")).toBeNull();
	expect(
		within(items[2] as HTMLElement)
			.getByRole("link", { name: "/settings/account" })
			.getAttribute("href"),
	).toBe("/en-US/settings/account");
	vi.useRealTimers();
});

// Portal settings reached by six addresses that differ only in their query.
const PORTAL = [
	...HEAD,
	{
		kind: "page" as const,
		name: "Portal settings",
		path: `${TP}/portal-editor`,
	},
];
const visit = (
	minute: number,
	crumbs: Crumb[] = PORTAL,
	path = `${TP}/portal-editor`,
) => ({
	at: `2026-11-24T10:${String(minute).padStart(2, "0")}:00.000Z`,
	crumbs,
	path,
});
const trailLines = async () =>
	within(await screen.findByTestId("support-trail"))
		.getAllByRole("listitem")
		.map((li) => li.textContent);
const at = (minute: number) =>
	new Date(
		`2026-11-24T10:${String(minute).padStart(2, "0")}:00.000Z`,
	).toLocaleTimeString("en-US", { timeStyle: "short" });
const UNDER = "Anna Co › Anna Research › Council survey";

it("six visits to one page with different URLs show as one line ×6 at the first time", async () => {
	show(
		staffTicket({
			created_at: "2026-11-24T10:20:00.000Z",
			trail: {
				errors: [],
				pages: [1, 2, 3, 4, 5, 6].map((m) =>
					visit(m, PORTAL, `${TP}/portal-editor?tab=${m}`),
				),
			},
		}),
	);
	await openContext();
	expect(await trailLines()).toEqual([
		`Portal settings ×6${at(1)}${UNDER}`,
		`Raised this ticket${at(20)}`,
	]);
});

it("A, B, A stays three lines", async () => {
	const talk = [...HEAD, TALK_CRUMB];
	show(
		staffTicket({
			created_at: "2026-11-24T10:20:00.000Z",
			trail: {
				errors: [],
				pages: [
					visit(1),
					visit(2),
					visit(3, talk, `${TP}/conversations/c1`),
					visit(4),
				],
			},
		}),
	);
	await openContext();
	expect(await trailLines()).toEqual([
		`Portal settings ×2${at(1)}${UNDER}`,
		`Conversation: Wijkavond Noord${at(3)}${UNDER}`,
		`Portal settings${at(4)}${UNDER}`,
		`Raised this ticket${at(20)}`,
	]);
});

it("an error on a collapsed visit stays under its line", async () => {
	show(
		staffTicket({
			created_at: "2026-11-24T10:20:00.000Z",
			trail: {
				errors: [
					{
						at: "2026-11-24T10:03:30.000Z",
						code: "portal.save_failed",
						path: `${TP}/portal-editor`,
					},
				],
				pages: [visit(1), visit(2), visit(3), visit(4)],
			},
		}),
	);
	await openContext();
	const lines = await trailLines();
	expect(lines).toEqual([
		`Portal settings ×4${at(1)}${UNDER}portal.save_failed at ${new Date("2026-11-24T10:03:30.000Z").toLocaleTimeString("en-US", { timeStyle: "short" })}`,
		`Raised this ticket${at(20)}`,
	]);
});

it("keeps Came from for a ticket without a trail", async () => {
	show(staffTicket({ came_from: HEAD, trail: null }));
	await openContext();
	expect((await screen.findByTestId("support-came-from")).textContent).toBe(
		"Anna Co › Anna Research › Council survey",
	);
	expect(screen.queryByTestId("support-trail")).toBeNull();
	expect(screen.queryByText("About")).toBeNull();
});

it("keeps Came from when the trail has only errors, and still shows them", async () => {
	show(
		staffTicket({
			came_from: HEAD,
			trail: {
				errors: [
					{ at: "2026-11-24T09:59:00.000Z", code: "network", path: "/support" },
				],
				pages: [],
			},
		}),
	);
	await openContext();
	expect((await screen.findByTestId("support-came-from")).textContent).toBe(
		"Anna Co › Anna Research › Council survey",
	);
	expect(screen.getByTestId("support-trail").textContent).toContain(
		"network at",
	);
});

it("leaves out the separate last error when the trail lists errors, and keeps it otherwise", async () => {
	const client = {
		browser: "Chrome 131 on Windows",
		last_error: { at: "2026-11-24T09:59:00.000Z", code: "network" },
	};
	const trail = {
		errors: [
			{ at: "2026-11-24T09:59:00.000Z", code: "network", path: `${TP}/home` },
		],
		pages: [
			{ at: "2026-11-24T09:58:00.000Z", crumbs: HEAD, path: `${TP}/home` },
		],
	};
	show(staffTicket({ came_from: HEAD, client, trail }));
	await openContext();
	expect((await screen.findByTestId("support-trail")).textContent).toContain(
		"network at",
	);
	expect(screen.getByTestId("support-client").textContent).toBe(
		"Browser Chrome 131 on Windows",
	);
	expect(screen.queryByText("Last error")).toBeNull();
	cleanup();
	show(
		staffTicket({
			came_from: HEAD,
			client,
			trail: { ...trail, errors: [] },
		}),
	);
	await openContext();
	expect(await screen.findByText(/^network at /)).toBeTruthy();
	cleanup();
	show(staffTicket({ came_from: HEAD, client, trail: null }));
	await openContext();
	expect(await screen.findByText(/^network at /)).toBeTruthy();
	expect(screen.getByTestId("support-came-from")).toBeTruthy();
});

it("shows the browser line and no session replay link (replay is off)", async () => {
	show(staffTicket({ client: { browser: "Chrome 131 on Windows" } }));
	await openContext();
	expect(await screen.findByText("Chrome 131 on Windows")).toBeTruthy();
	expect(screen.queryByRole("link", { name: "Session replay" })).toBeNull();
});

it("adds an internal note with a pasted screenshot as multipart", async () => {
	const calls = show(staffTicket());
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	const box = await screen.findByLabelText("Message");
	fireEvent.paste(box, { clipboardData: { files: [png("logs.png")] } });
	fireEvent.change(box, { target: { value: "Logs attached." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	expect(await sent(calls, "POST")).toEqual({
		body: {
			attachments: ["logs.png"],
			body: "Logs attached.",
			id: expect.stringMatching(UUID),
			note: "true",
			resolve: "false",
			version: "1",
		},
		method: "POST",
		path: path("/messages"),
	});
});

it("opens a note's image in the viewer, through the staff link", async () => {
	const url = path("/messages/m1/attachments/0").replace("/v2/", "/api/v2/");
	show(
		staffTicket({
			messages: [
				staffMessage({
					attachments: [
						{
							content_type: "image/png",
							filename: "logs.png",
							id: 0,
							size: 3,
							url,
						},
					],
					id: "m1",
					visibility: "internal_note",
				}),
			],
		}),
	);
	const thumb = await screen.findByRole("button", { name: "Open logs.png" });
	fireEvent.click(thumb);
	const viewer = await screen.findByRole("dialog");
	expect(
		within(viewer).getByRole("img", { name: "logs.png" }).getAttribute("src"),
	).toBe(`${API_BASE_URL}${path("/messages/m1/attachments/0")}`);
});

it("says when the ticket was opened in the conversation header", async () => {
	show(staffTicket({ created_at: "2026-11-24T09:03:00.000Z" }));
	expect(await screen.findByText(/· Opened /)).toBeTruthy();
});

// The composer stays one line until staff start writing in it.
const startWriting = async () =>
	fireEvent.focus(await screen.findByLabelText("Message"));

it("says who a reply reaches, and that a note reaches only the team", async () => {
	show(staffTicket());
	await startWriting();
	const to = await screen.findByTestId("support-reply-to");
	expect(to.textContent).toBe("ToAda Lovelaceada@testdorp.example");
	fireEvent.mouseEnter(within(to).getByLabelText("About the email"));
	expect(
		await screen.findByText(
			"They get an email that says there is a reply and links to it.",
		),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	expect(screen.getByText("Only the team sees a note.")).toBeTruthy();
	expect(screen.queryByTestId("support-reply-to")).toBeNull();
});

it("says a reply emails no one when the ticket has no requester email", async () => {
	show(
		staffTicket({
			requester_email: null,
			requester_name: null,
			requester_user_id: null,
			source: "staff",
		}),
	);
	await startWriting();
	const to = await screen.findByTestId("support-reply-to");
	expect(to.textContent).toBe("ToNobody by email");
	fireEvent.mouseEnter(within(to).getByText("Nobody by email"));
	expect(
		await screen.findByText("The ticket has no requester email."),
	).toBeTruthy();
});

it("shows the whole composer from the start, at the same height for a reply and a note", async () => {
	show(staffTicket());
	await screen.findByLabelText("Message");
	expect(screen.getByTestId("support-reply-to")).toBeTruthy();
	expect(screen.getByRole("button", { name: "Reply" })).toBeTruthy();
	expect(
		screen.getByRole("button", { name: "Reply and resolve" }),
	).toBeTruthy();
	fireEvent.mouseEnter(screen.getByRole("button", { name: "Add images" }));
	expect(await screen.findByText("Add images (Up to 4 images)")).toBeTruthy();
	expect(
		screen.getByText("Ctrl+Enter sends · K next · J previous · Esc list"),
	).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	expect(screen.getByText("Only the team sees a note.")).toBeTruthy();
	expect(screen.getByRole("button", { name: "Add images" })).toBeTruthy();
});

it("opens the composer at once on a kept draft and on a switch to the note", async () => {
	show(staffTicket());
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Looking." },
	});
	cleanup();
	show(staffTicket());
	expect(await screen.findByRole("button", { name: "Reply" })).toBeTruthy();
	expect(screen.getByTestId("support-reply-to")).toBeTruthy();
	cleanup();
	sessionStorage.clear();
	show(staffTicket());
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	expect(screen.getByText("Only the team sees a note.")).toBeTruthy();
	expect(
		screen.getByRole("button", { name: "Add internal note" }),
	).toBeTruthy();
});

it("keeps the newest message in view when the composer opens, unless staff scrolled up", async () => {
	const resized: (() => void)[] = [];
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(cb: () => void) {
				resized.push(cb);
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	try {
		show(staffTicket());
		const list = await screen.findByRole("list", { name: "Messages" });
		const scroller = list.parentElement as HTMLElement;
		// The browser reports each new size of the thread.
		const resize = (client: number) => {
			Object.defineProperty(scroller, "scrollHeight", {
				configurable: true,
				value: 900,
			});
			Object.defineProperty(scroller, "clientHeight", {
				configurable: true,
				value: client,
			});
			act(() => {
				for (const cb of resized) cb();
			});
		};
		resize(300);
		scroller.scrollTop = 600;
		await startWriting();
		resize(120);
		expect(scroller.scrollTop).toBe(900);
		resize(300);
		scroller.scrollTop = 100;
		resize(120);
		expect(scroller.scrollTop).toBe(100);
	} finally {
		vi.unstubAllGlobals();
	}
});

const LONG_SUBJECT =
	"Exportfailsonthisprojecteverytimewithoutanyspacesatallsothetitleneverbreaks";

it("keeps a subject that fits as plain heading text", async () => {
	show(staffTicket({ subject: LONG_SUBJECT }));
	expect(
		await screen.findByRole("heading", { name: LONG_SUBJECT }),
	).toBeTruthy();
	expect(screen.queryByRole("button", { name: LONG_SUBJECT })).toBeNull();
});

it("cuts a subject longer than two lines and opens it in full on click", async () => {
	const tall = vi
		.spyOn(HTMLElement.prototype, "scrollHeight", "get")
		.mockReturnValue(186);
	const shown = vi
		.spyOn(HTMLElement.prototype, "clientHeight", "get")
		.mockReturnValue(62);
	try {
		show(staffTicket({ subject: LONG_SUBJECT }));
		const subject = await screen.findByRole("button", { name: LONG_SUBJECT });
		expect(subject.getAttribute("aria-expanded")).toBe("false");
		expect(subject.getAttribute("title")).toBe(LONG_SUBJECT);
		fireEvent.click(subject);
		expect(subject.getAttribute("aria-expanded")).toBe("true");
		fireEvent.click(subject);
		expect(subject.getAttribute("aria-expanded")).toBe("false");
	} finally {
		tall.mockRestore();
		shown.mockRestore();
	}
});

it("marks dembrane's replies with its logo, and notes and customers with initials", async () => {
	show(
		staffTicket({
			messages: [
				staffMessage({ body: "Help.", id: "m1" }),
				staffMessage({
					author_name: "Kim Staff",
					body: "On it.",
					from: "dembrane",
					id: "m2",
				}),
				staffMessage({
					author_name: "Kim Staff",
					body: "Same bug as #9.",
					from: "dembrane",
					id: "m3",
					visibility: "internal_note",
				}),
			],
		}),
	);
	const items = within(
		await screen.findByRole("list", { name: "Messages" }),
	).getAllByRole("listitem");
	expect(
		items.map(
			(li) => within(li).queryByRole("img", { name: "dembrane" }) !== null,
		),
	).toEqual([false, true, false]);
	expect(within(items[1]).getByText("Reply")).toBeTruthy();
});

it("Reply stays pressable; with nothing written it says so and sends nothing", async () => {
	const calls = show(staffTicket());
	await startWriting();
	fireEvent.click(await screen.findByRole("button", { name: "Reply" }));
	expect(screen.getByRole("alert").textContent).toBe("Write a reply first.");
	expect(calls.some((c) => c.method === "POST")).toBe(false);
	fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
		target: { value: "On it." },
	});
	expect(screen.queryByTestId("support-staff-empty")).toBeNull();
});

it("shows a new customer message every 30 seconds and on focus, leaving the draft as typed", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	let latest = staffTicket();
	show(() => latest);
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Half written" },
	});
	latest = staffTicket({
		messages: [staffMessage(), staffMessage({ body: "Any news?", id: "m2" })],
		version: 2,
	});
	await act(() => vi.advanceTimersByTimeAsync(30_000));
	expect(await screen.findByText("Any news?")).toBeTruthy();
	expect(screen.getByLabelText("Message")).toHaveProperty(
		"value",
		"Half written",
	);
	latest = staffTicket({
		messages: [...latest.messages, staffMessage({ body: "Hello?", id: "m3" })],
		version: 3,
	});
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	expect(await screen.findByText("Hello?")).toBeTruthy();
	expect(screen.getByLabelText("Message")).toHaveProperty(
		"value",
		"Half written",
	);
});

it("keeps the draft when the ticket changed meanwhile, shows the latest and says so", async () => {
	let latest = staffTicket();
	let refused = false;
	const calls = show(() => latest, {
		answer: (c) => {
			if (c.method !== "POST" || refused) return undefined;
			refused = true;
			latest = staffTicket({
				messages: [
					staffMessage(),
					staffMessage({
						author_name: "Kim Staff",
						body: "Fixed it already.",
						from: "dembrane",
						id: "m2",
					}),
				],
				resolved_at: "2026-11-24T12:00:00.000Z",
				status: "resolved",
				version: 2,
			});
			return refusal("support.ticket_changed", 409);
		},
	});
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Looking now." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Reply" }));
	expect(await screen.findByText("Fixed it already.")).toBeTruthy();
	const middle = screen.getByRole("region", { name: "Conversation" });
	expect(
		(await within(middle).findByRole("alert")).getAttribute("data-error-code"),
	).toBe("support.ticket_changed");
	expect(screen.getByLabelText("Message")).toHaveProperty(
		"value",
		"Looking now.",
	);
	fireEvent.click(screen.getByRole("button", { name: "Reply" }));
	await waitFor(() => expect(posts(calls)).toHaveLength(2));
	const [first, again] = posts(calls).map(
		(c) => c.body as { id: string; version: number },
	);
	expect([first?.version, again?.version]).toEqual([1, 2]);
	expect(again?.id).toBe(first?.id);
});

it("sends one id per draft: the same again after a failure, a new one once sent", async () => {
	let failed = false;
	const calls = show(staffTicket(), {
		answer: (c) => {
			if (c.method !== "POST" || failed) return undefined;
			failed = true;
			return refusal("support.failed", 500);
		},
	});
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	const box = screen.getByLabelText("Message");
	fireEvent.change(box, { target: { value: "First." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await screen.findByRole("alert");
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(box).toHaveProperty("value", ""));
	fireEvent.change(box, { target: { value: "Second." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(posts(calls)).toHaveLength(3));
	const ids = posts(calls).map((c) => (c.body as { id: string }).id);
	expect(ids[0]).toMatch(UUID);
	expect(ids[1]).toBe(ids[0]);
	expect(ids[2]).toMatch(UUID);
	expect(ids[2]).not.toBe(ids[0]);
});

it("sends with Ctrl or Cmd+Enter: the note in note mode, the reply in reply mode", async () => {
	const calls = show(staffTicket());
	expect(await screen.findByText(/^Ctrl\+Enter sends · /)).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	const box = screen.getByLabelText("Message");
	fireEvent.change(box, { target: { value: "Noted." } });
	fireEvent.keyDown(box, { key: "Enter" });
	expect(posts(calls)).toHaveLength(0);
	fireEvent.keyDown(box, { ctrlKey: true, key: "Enter" });
	expect(await sent(calls, "POST")).toMatchObject({
		body: { body: "Noted.", note: true, resolve: false },
	});
	await waitFor(() => expect(box).toHaveProperty("value", ""));
	fireEvent.click(screen.getByRole("tab", { name: "Reply" }));
	fireEvent.change(screen.getByLabelText("Message"), {
		target: { value: "On it." },
	});
	fireEvent.keyDown(screen.getByLabelText("Message"), {
		key: "Enter",
		metaKey: true,
	});
	await waitFor(() => expect(posts(calls)).toHaveLength(2));
	expect(posts(calls)[1]?.body).toMatchObject({
		body: "On it.",
		note: false,
		resolve: false,
	});
});

it("counts the organisation's tickets as a floor when its list stops at the cap", async () => {
	show(staffTicket(), {
		orgMore: true,
		orgTickets: [orgRow({ id: staffTicket().id }), orgRow({ id: "o1" })],
	});
	await openCustomer();
	expect(
		await screen.findByRole("button", { name: "All 2+ tickets" }),
	).toBeTruthy();
});

const later = <T,>() => {
	let release: (v: T) => void = () => {};
	const promise = new Promise<T>((r) => {
		release = r;
	});
	return { promise, release };
};

it("forgets Write the note first once the note is sent", async () => {
	show(staffTicket());
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	expect(screen.getByRole("alert").textContent).toBe("Write the note first.");
	const box = screen.getByLabelText("Message");
	fireEvent.change(box, { target: { value: "Noted." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(box).toHaveProperty("value", ""));
	expect(screen.queryByTestId("support-staff-empty")).toBeNull();
});

it("offline, Reply says it goes once back online, then sends it", async () => {
	const calls = show(staffTicket());
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Looking now." },
	});
	onlineManager.setOnline(false);
	try {
		fireEvent.click(screen.getByRole("button", { name: "Reply" }));
		expect((await screen.findByTestId("support-offline")).textContent).toBe(
			"You are offline. This sends once you are back online.",
		);
		expect(calls.some((c) => c.method === "POST")).toBe(false);
	} finally {
		onlineManager.setOnline(true);
	}
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	await waitFor(() =>
		expect(screen.queryByTestId("support-offline")).toBeNull(),
	);
});

it("an assign refused as stale says the ticket changed and to pick again, not to send", async () => {
	const show409 = show(staffTicket(), {
		answer: (c) =>
			c.method === "PATCH" ? refusal("support.ticket_changed", 409) : undefined,
	});
	await pickAssignee("Sam Staff");
	const details = screen.getByRole("region", { name: "Details" });
	const alert = await within(details).findByRole("alert");
	expect(alert.getAttribute("data-error-code")).toBe("support.ticket_changed");
	expect(alert.textContent).toBe(
		"Someone changed this ticket just now. Check the latest, then choose again.",
	);
	expect(within(alert).queryByRole("button")).toBeNull();
	expect(show409.filter((c) => c.method === "PATCH")).toHaveLength(1);
});

it("sets the category after an assign on the version the assign returned, refusing nothing", async () => {
	let current = staffTicket();
	const assigned = later<void>();
	// The server takes each change at once; the assign's answer arrives late.
	const patch = async (c: Call) => {
		const b = c.body as { version: number; category?: StaffTicket["category"] };
		if (b.version !== current.version)
			return refusal("support.ticket_changed", 409);
		const assign = "assignee" in b;
		current = staffTicket({
			...current,
			...(assign
				? { assignee_name: "Sam Staff", assignee_user_id: STAFF_ID }
				: { category: b.category ?? null }),
			version: current.version + 1,
		});
		const after = current;
		if (assign) await assigned.promise;
		return after;
	};
	const calls = show(() => current, {
		answer: (c) => (c.method === "PATCH" ? patch(c) : undefined),
	});
	await pickAssignee("Sam Staff");
	fireEvent.click(screen.getByRole("textbox", { name: "Category" }));
	fireEvent.click(screen.getByRole("option", { name: "Billing" }));
	assigned.release();
	await waitFor(() =>
		expect(
			calls
				.filter((c) => c.method === "PATCH")
				.map((c) => (c.body as { version: number }).version),
		).toEqual([1, 2]),
	);
	await waitFor(() =>
		expect(
			(screen.getByRole("textbox", { name: "Category" }) as HTMLInputElement)
				.value,
		).toBe("Billing"),
	);
	expect((await assignee()).value).toBe("Sam Staff");
	const details = screen.getByRole("region", { name: "Details" });
	expect(within(details).queryByRole("alert")).toBeNull();
});

it("says quietly when the staff list did not load, and asks again", async () => {
	let fail = true;
	show(staffTicket(), {
		answer: (c) =>
			fail && c.path === "/v2/admin/support/staff"
				? refusal("support.failed", 500)
				: undefined,
	});
	const details = await screen.findByRole("region", { name: "Details" });
	expect(
		await within(details).findByText("The staff list did not load."),
	).toBeTruthy();
	fail = false;
	fireEvent.click(within(details).getByRole("button", { name: "Try again" }));
	await waitFor(() =>
		expect(screen.queryByText("The staff list did not load.")).toBeNull(),
	);
	fireEvent.click(await assignee());
	expect(await screen.findByRole("option", { name: "Kim Staff" })).toBeTruthy();
});

it("says quietly when the requester's workspaces did not load, and asks again", async () => {
	let fail = true;
	show(
		staffTicket({
			org_id: null,
			org_name: null,
			scope: "unplaced",
			workspace_id: null,
			workspace_name: null,
		}),
		{
			answer: (c) =>
				fail && c.path.endsWith("/workspaces")
					? refusal("support.failed", 500)
					: undefined,
		},
	);
	const details = await screen.findByRole("region", { name: "Details" });
	expect(
		await within(details).findByText(
			"The requester's workspaces did not load.",
		),
	).toBeTruthy();
	fail = false;
	fireEvent.click(within(details).getByRole("button", { name: "Try again" }));
	fireEvent.click(
		await screen.findByRole("textbox", { name: "Place in workspace" }),
	);
	expect(
		await screen.findByRole("option", { name: "Gemeente Testdorp (Testdorp)" }),
	).toBeTruthy();
	expect(
		screen.queryByText("The requester's workspaces did not load."),
	).toBeNull();
});

it("after an edited resend of a note that was sent, says so, keeps the edit and sends it as a new message", async () => {
	let latest = staffTicket();
	let n = 0;
	const calls = show(() => latest, {
		answer: (c) => {
			if (c.method !== "POST") return undefined;
			n += 1;
			if (n === 1) {
				// Saved, but the answer was lost on the way back.
				latest = staffTicket({
					messages: [
						staffMessage(),
						staffMessage({
							author_name: "Sam Staff",
							body: "Fixed.",
							from: "dembrane",
							id: "m2",
							visibility: "internal_note",
						}),
					],
					version: 2,
				});
				return refusal("support.failed", 500);
			}
			if (n === 2) return refusal("support.duplicate_id", 409);
			return undefined;
		},
	});
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	const box = screen.getByLabelText("Message");
	fireEvent.change(box, { target: { value: "Fixed." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await screen.findByRole("alert");
	fireEvent.change(box, { target: { value: "Fixed in 1.2." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	expect(
		await screen.findByText(
			"Your earlier message was sent. Send again to add this edit as a new message.",
		),
	).toBeTruthy();
	await waitFor(() =>
		expect(
			screen.getAllByTestId("support-body").map((b) => b.textContent),
		).toContain("Fixed."),
	);
	expect(box).toHaveProperty("value", "Fixed in 1.2.");
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(posts(calls)).toHaveLength(3));
	const [first, edited, again] = posts(calls).map(
		(c) => c.body as { id: string; body: string },
	);
	expect(edited?.id).toBe(first?.id);
	expect(again?.id).toMatch(UUID);
	expect(again?.id).not.toBe(first?.id);
	expect(again?.body).toBe("Fixed in 1.2.");
	await waitFor(() => expect(box).toHaveProperty("value", ""));
});

it("keeps a just-sent note when an older refresh answers after it", async () => {
	let latest = staffTicket();
	let held: Promise<StaffTicket> | null = null;
	const calls = show(() => latest, {
		answer: (c) => {
			if (c.method === "GET" && c.path === path() && held) return held;
			if (c.method !== "POST") return undefined;
			latest = staffTicket({
				messages: [
					staffMessage(),
					staffMessage({
						author_name: "Sam Staff",
						body: "Noted.",
						from: "dembrane",
						id: "m2",
						visibility: "internal_note",
					}),
				],
				version: 2,
			});
			return latest;
		},
	});
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	const stale = later<StaffTicket>();
	held = stale.promise;
	const gets = () =>
		calls.filter((c) => c.method === "GET" && c.path === path()).length;
	const before = gets();
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await waitFor(() => expect(gets()).toBe(before + 1));
	held = null;
	fireEvent.change(screen.getByLabelText("Message"), {
		target: { value: "Noted." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	const bodies = () =>
		screen.getAllByTestId("support-body").map((b) => b.textContent);
	await waitFor(() => expect(bodies()).toContain("Noted."));
	await act(async () => {
		stale.release(staffTicket());
		await new Promise((r) => setTimeout(r, 30));
	});
	expect(bodies()).toContain("Noted.");
});

// A failure the catalog has no words for: outside support it would offer Contact support.
const unexplained = () =>
	new Response(JSON.stringify({ detail: "boom" }), { status: 500 });
const failOnce = (match: (c: Call) => boolean) => {
	let failed = false;
	return (c: Call) => {
		if (failed || !match(c)) return undefined;
		failed = true;
		return unexplained();
	};
};
const tryAgain = async (within_: HTMLElement = document.body) => {
	const button = await within(within_).findByRole("button", {
		name: "Try again",
	});
	expect(within(within_).queryByText("Contact support")).toBeNull();
	fireEvent.click(button);
};

it("a failed reply offers Try again, never Contact support, and resends the same draft with the same id", async () => {
	const calls = show(staffTicket(), {
		answer: failOnce((c) => c.method === "POST"),
	});
	await startWriting();
	fireEvent.change(screen.getByLabelText("Message"), {
		target: { value: "Fixed now." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Reply and resolve" }));
	await tryAgain();
	await waitFor(() => expect(posts(calls)).toHaveLength(2));
	const [first, again] = posts(calls).map(
		(c) => c.body as { id: string; body: string; resolve: boolean },
	);
	expect(again).toMatchObject({ body: "Fixed now.", resolve: true });
	expect(again?.id).toBe(first?.id);
});

it("a failed category change offers Try again, never Contact support", async () => {
	const calls = show(staffTicket(), {
		answer: failOnce((c) => c.method === "PATCH"),
	});
	fireEvent.click(await screen.findByRole("textbox", { name: "Category" }));
	fireEvent.click(screen.getByRole("option", { name: "Billing" }));
	await tryAgain(screen.getByRole("region", { name: "Details" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2),
	);
	expect(calls.filter((c) => c.method === "PATCH")[1]?.body).toMatchObject({
		category: "billing",
	});
});

it("a failed Place offers Try again, never Contact support", async () => {
	const calls = show(
		staffTicket({
			org_id: null,
			org_name: null,
			scope: "unplaced",
			workspace_id: null,
			workspace_name: null,
		}),
		{ answer: failOnce((c) => c.path.endsWith("/place")) },
	);
	fireEvent.click(
		await screen.findByRole("textbox", { name: "Place in workspace" }),
	);
	fireEvent.click(
		await screen.findByRole("option", { name: "Gemeente Testdorp (Testdorp)" }),
	);
	fireEvent.click(screen.getByRole("button", { name: "Place" }));
	await tryAgain(screen.getByRole("region", { name: "Details" }));
	await waitFor(() =>
		expect(posts(calls).filter((c) => c.path === path("/place"))).toHaveLength(
			2,
		),
	);
});

it("writes and resends without randomUUID, which a non-secure page lacks", async () => {
	Object.defineProperty(crypto, "randomUUID", {
		configurable: true,
		value: undefined,
	});
	try {
		let refused = false;
		const calls = show(staffTicket(), {
			answer: (c) => {
				if (c.method !== "POST" || refused) return undefined;
				refused = true;
				return refusal("support.duplicate_id", 409);
			},
		});
		await startWriting();
		fireEvent.change(screen.getByLabelText("Message"), {
			target: { value: "On it." },
		});
		fireEvent.click(screen.getByRole("button", { name: "Reply" }));
		await screen.findByTestId("support-staff-sent-before");
		fireEvent.click(screen.getByRole("button", { name: "Reply" }));
		await waitFor(() => expect(posts(calls)).toHaveLength(2));
		const [first, again] = posts(calls).map(
			(c) => (c.body as { id: string }).id,
		);
		expect(first).toMatch(UUID);
		expect(again).toMatch(UUID);
		expect(again).not.toBe(first);
	} finally {
		Reflect.deleteProperty(crypto, "randomUUID");
	}
});

it("says on a resolved ticket that a reply reopens it, before staff write; a note does not", async () => {
	show(
		staffTicket({
			resolved_at: "2026-11-24T12:00:00.000Z",
			status: "resolved",
		}),
	);
	const tag = await screen.findByTestId("support-staff-resolved");
	expect(tag.textContent).toBe("Replying reopens it");
	fireEvent.mouseEnter(tag);
	expect(await screen.findByText(/^Resolved Nov 24, /)).toBeTruthy();
	fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
	expect(screen.queryByTestId("support-staff-resolved")).toBeNull();
	cleanup();
	show(staffTicket());
	await startWriting();
	expect(screen.queryByTestId("support-staff-resolved")).toBeNull();
});

it("opens web addresses in a message in a new tab and shows any markup as text", async () => {
	const body =
		"Broken on https://dashboard.dembrane.com/p/1. Also <b>this</b> javascript:alert(1)";
	show(staffTicket({ messages: [staffMessage({ body })] }));
	const link = await screen.findByRole("link", {
		name: "https://dashboard.dembrane.com/p/1",
	});
	expect(link.getAttribute("href")).toBe("https://dashboard.dembrane.com/p/1");
	expect(link.getAttribute("target")).toBe("_blank");
	expect(link.getAttribute("rel")).toBe("noopener noreferrer");
	const shown = screen.getByTestId("support-body");
	expect(shown.textContent).toBe(body);
	expect(within(shown).getAllByRole("link")).toHaveLength(1);
});

it("keeps what staff typed while a note was sending and sends it later under a new id", async () => {
	const answer = later<StaffTicket>();
	let held = true;
	const calls = show(staffTicket(), {
		answer: (c) => (c.method === "POST" && held ? answer.promise : undefined),
	});
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	const box = screen.getByLabelText("Message");
	fireEvent.change(box, { target: { value: "Checked the logs." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(posts(calls)).toHaveLength(1));
	fireEvent.change(box, {
		target: { value: "Checked the logs. Nothing there." },
	});
	held = false;
	answer.release(
		staffTicket({
			messages: [
				staffMessage(),
				staffMessage({
					author_name: "Sam Staff",
					body: "Checked the logs.",
					from: "dembrane",
					id: "m2",
					mine: true,
					visibility: "internal_note",
				}),
			],
			version: 2,
		}),
	);
	expect(await screen.findByText("Checked the logs.")).toBeTruthy();
	expect(box).toHaveProperty("value", "Checked the logs. Nothing there.");
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() => expect(posts(calls)).toHaveLength(2));
	const [first, again] = posts(calls).map(
		(c) => c.body as { id: string; body: string },
	);
	expect(again?.body).toBe("Checked the logs. Nothing there.");
	expect(again?.id).toMatch(UUID);
	expect(again?.id).not.toBe(first?.id);
});

it("follows new messages only while staff are at the end of the thread, and always their own", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const customer = (n: number) =>
		staffMessage({ body: `Customer ${n}`, id: `c${n}` });
	let latest = staffTicket();
	show(() => latest);
	const list = await screen.findByRole("list", { name: "Messages" });
	const scroller = list.parentElement as HTMLElement;
	const sized = (height: number) =>
		Object.defineProperty(scroller, "scrollHeight", {
			configurable: true,
			value: height,
		});
	Object.defineProperty(scroller, "clientHeight", {
		configurable: true,
		value: 300,
	});
	const scrollTo = (top: number) => {
		scroller.scrollTop = top;
		fireEvent.scroll(scroller);
	};
	const poll = async (t: StaffTicket, height: number, text: string) => {
		latest = t;
		sized(height);
		await act(() => vi.advanceTimersByTimeAsync(30_000));
		await screen.findByText(text);
	};
	sized(900);
	// Scrolled up to read: a polled message leaves the place as it is.
	scrollTo(100);
	await poll(
		staffTicket({ messages: [staffMessage(), customer(1)], version: 2 }),
		1000,
		"Customer 1",
	);
	expect(scroller.scrollTop).toBe(100);
	// Back at the end: the next one comes into view.
	scrollTo(700);
	await poll(
		staffTicket({
			messages: [staffMessage(), customer(1), customer(2)],
			version: 3,
		}),
		1100,
		"Customer 2",
	);
	expect(scroller.scrollTop).toBe(1100);
	// Their own message shows even from up the thread.
	scrollTo(100);
	await poll(
		staffTicket({
			messages: [
				staffMessage(),
				customer(1),
				customer(2),
				staffMessage({
					author_name: "Sam Staff",
					body: "My own reply",
					from: "dembrane",
					id: "s1",
					mine: true,
				}),
			],
			version: 4,
		}),
		1200,
		"My own reply",
	);
	expect(scroller.scrollTop).toBe(1200);
});

it("shows a draft only to the staff member who wrote it", async () => {
	show(staffTicket());
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Sam's half answer" },
	});
	cleanup();
	show(staffTicket(), { me: { ...staffMe, directus_user_id: KIM } });
	expect(await screen.findByLabelText("Message")).toHaveProperty("value", "");
	cleanup();
	show(staffTicket());
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"Sam's half answer",
	);
});

it("shows each person's picture: the assignee, the people to pick and who wrote a note", async () => {
	const picture = "0199a1bd-0000-7000-8000-00000000f0e1";
	show(
		staffTicket({
			assignee_avatar: picture,
			assignee_name: "Ada Admin",
			assignee_user_id: "0199a1bd-0000-7000-8000-0000000000e9",
			messages: [
				staffMessage({
					author_avatar: KIM_PICTURE,
					author_name: "Kim Staff",
					body: "Same bug as #9.",
					from: "dembrane",
					id: "m3",
					visibility: "internal_note",
				}),
			],
		}),
	);
	const src = (el: Element | null) =>
		el?.querySelector("img")?.getAttribute("src");
	const field = await assignee();
	await waitFor(() =>
		expect(src(field.closest(".mantine-InputWrapper-root"))).toBe(
			`${API_BASE_URL}/assets/${picture}`,
		),
	);
	const note = within(
		await screen.findByRole("list", { name: "Messages" }),
	).getByRole("listitem");
	expect(src(note)).toBe(`${API_BASE_URL}/assets/${KIM_PICTURE}`);
	fireEvent.click(field);
	const kim = await screen.findByRole("option", { name: "Kim Staff" });
	expect(src(kim)).toBe(`${API_BASE_URL}/assets/${KIM_PICTURE}`);
});

it("tags the customer's suggested category in the list after staff pick another", async () => {
	show(staffTicket({ category: "billing", suggested_category: "problem" }));
	fireEvent.click(await screen.findByRole("textbox", { name: "Category" }));
	const options = await screen.findAllByRole("option");
	const tagged = options.filter((o) =>
		within(o).queryByTestId("support-suggested"),
	);
	expect(tagged.map((o) => o.textContent)).toEqual([
		"Something seems wrongSuggested",
	]);
});

it("keeps a send in flight reporting while staff look at another tab", async () => {
	let fail: (r: Response) => void = () => {};
	show(staffTicket(), {
		answer: (c) =>
			c.method === "POST"
				? new Promise<Response>((r) => {
						fail = r;
					})
				: undefined,
	});
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Looking." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Reply" }));
	await openCustomer();
	await act(async () => {
		fail(
			new Response(JSON.stringify({ action: "retry", code: "internal" }), {
				status: 500,
			}),
		);
		await new Promise((r) => setTimeout(r, 20));
	});
	expect(await screen.findByRole("alert")).toBeTruthy();
	expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(
		"Looking.",
	);
});

it("Copy context copies the ticket alone, with no other tickets, and says Copied", async () => {
	const writeText = vi.fn(async (_: string) => {});
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: { writeText },
	});
	const calls = show(staffTicket({ org_name: "Acme" }), {
		orgTickets: [
			orgRow({ id: staffTicket().id }),
			orgRow({ id: "o1", number: 9, status: "resolved", subject: "Old" }),
		],
	});
	fireEvent.click(await screen.findByRole("button", { name: "Copy context" }));
	await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
	expect(calls.map((c) => c.path)).not.toContain(
		`/v2/admin/support/tickets?org=${staffTicket().org_id}&queue=all`,
	);
	const text = writeText.mock.calls[0]?.[0] ?? "";
	expect(text.split("\n")[0]).toBe("# Ticket #12: Upload stuck");
	expect(text).not.toContain("## Other tickets");
	expect(text).not.toContain("#9 Old");
	expect(text).toContain(
		`- Link: ${window.location.origin}/en-US/staff/support/${staffTicket().id}`,
	);
	expect(toasted.success).toHaveBeenCalledWith("Copied");
});

it("a second click on Assignee closes its list, as Category's does", async () => {
	show(staffTicket());
	const field = await screen.findByRole("textbox", { name: "Assignee" });
	fireEvent.mouseDown(field);
	fireEvent.focus(field);
	fireEvent.click(field);
	expect(
		await screen.findByRole("option", { name: "Unassigned" }),
	).toBeTruthy();
	fireEvent.mouseDown(field);
	fireEvent.click(field);
	await waitFor(() =>
		expect(screen.queryByRole("option", { name: "Unassigned" })).toBeNull(),
	);
	fireEvent.mouseDown(field);
	fireEvent.click(field);
	expect(
		await screen.findByRole("option", { name: "Unassigned" }),
	).toBeTruthy();
});

it("puts a canned response in the reply, sets its category and priority, and makes Reply and resolve the main button", async () => {
	const t = staffTicket();
	const calls = show(t, {
		answer: (c) =>
			c.path === "/v2/admin/support/macros"
				? {
						macros: [
							{
								body: "Fixed for {{requester_name}}.",
								id: "m1",
								set_category: "billing",
								set_priority: "low",
								set_status: "resolved",
								shortcut: "/resolved",
								title: "Resolved",
								visibility: "public",
							},
						],
					}
				: undefined,
	});
	fireEvent.click(await screen.findByTestId("macro-picker-trigger"));
	fireEvent.click(await screen.findByTestId("macro-option-/resolved"));
	expect(
		(screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement)
			.value,
	).toBe("Fixed for Ada Lovelace.");
	const ticketPath = `/v2/admin/support/tickets/${t.id}`;
	await waitFor(() =>
		expect(
			calls.find((c) => c.method === "PATCH" && c.path === ticketPath)?.body,
		).toMatchObject({ category: "billing" }),
	);
	await waitFor(() =>
		expect(calls.find((c) => c.path === `${ticketPath}/triage`)?.body).toEqual({
			priority: "low",
		}),
	);
	expect(
		screen
			.getByRole("button", { name: "Reply and resolve" })
			.getAttribute("data-variant"),
	).toBe("filled");
});

it("auto-translates a non-English ticket into English with inline original toggles and safe two-click outbound translation", async () => {
	const frenchTicket = staffTicket({
		client: { browser: "Firefox 130", locale: "fr-FR" },
		messages: [
			staffMessage({
				body: "Le telechargement bloque a la fin.",
				id: "msg-fr-1",
			}),
		],
		subject: "Telechargement bloque",
	});
	let cached: {
		detected_language_code: string;
		detected_language_name: string;
		messages_en: Record<string, string>;
		subject_en: string;
		translated_at: string;
	} | null = null;

	const calls = show(frenchTicket, {
		answer: (c) => {
			if (
				c.method === "GET" &&
				c.path === `/v2/admin/support/tickets/${frenchTicket.id}/translation`
			) {
				return {
					cached,
					client_locale: "fr-FR",
					ticket_id: frenchTicket.id,
				};
			}
			if (
				c.method === "POST" &&
				c.path ===
					`/v2/admin/support/tickets/${frenchTicket.id}/translate-thread`
			) {
				cached = {
					detected_language_code: "fr",
					detected_language_name: "French",
					messages_en: { "msg-fr-1": "The upload stalls at the end." },
					subject_en: "Upload stalls",
					translated_at: "2026-12-08T10:00:00.000Z",
				};
				return {
					cached,
					client_locale: "fr-FR",
					from_cache: false,
					ticket_id: frenchTicket.id,
				};
			}
			if (
				c.method === "POST" &&
				c.path ===
					`/v2/admin/support/tickets/${frenchTicket.id}/translate-reply`
			) {
				return {
					back_translation_en: "We fixed the upload limit for your workspace.",
					target_language_code: "fr",
					target_language_name: "French",
					translated_body:
						"Nous avons corrige la limite de telechargement pour votre espace.",
				};
			}
			return undefined;
		},
	});

	// English subject and translated message appear automatically with language badge.
	expect(await screen.findByText("Upload stalls")).toBeTruthy();
	expect(screen.getByTestId("ticket-language-badge").textContent).toBe(
		"French",
	);
	expect(screen.getByTestId("support-body").textContent).toBe(
		"The upload stalls at the end.",
	);

	// Inline per-message toggle switches between English and original French.
	fireEvent.click(screen.getByTestId("toggle-message-translation-msg-fr-1"));
	expect(screen.getByTestId("support-body").textContent).toBe(
		"Le telechargement bloque a la fin.",
	);
	fireEvent.click(screen.getByTestId("toggle-message-translation-msg-fr-1"));
	expect(screen.getByTestId("support-body").textContent).toBe(
		"The upload stalls at the end.",
	);

	// Outbound Auto-translate to French defaults ON.
	const toggle = screen.getByTestId(
		"auto-translate-toggle",
	) as HTMLInputElement;
	expect(toggle.checked).toBe(true);
	fireEvent.change(screen.getByLabelText("Message"), {
		target: { value: "We fixed the upload limit for your workspace." },
	});
	fireEvent.click(screen.getByTestId("preview-translation-button"));
	expect(await screen.findByTestId("translated-reply-preview")).toHaveProperty(
		"textContent",
		"Nous avons corrige la limite de telechargement pour votre espace.",
	);
	expect(screen.getByTestId("back-translation-text").textContent).toBe(
		"We fixed the upload limit for your workspace.",
	);

	// Second click sends the translated French reply.
	fireEvent.click(screen.getByTestId("send-translated-button"));
	const postMsg = await waitFor(() => {
		const hit = calls.find(
			(c) =>
				c.method === "POST" &&
				c.path === `/v2/admin/support/tickets/${frenchTicket.id}/messages`,
		);
		expect(hit).toBeTruthy();
		return hit;
	});
	expect((postMsg?.body as { body: string }).body).toBe(
		"Nous avons corrige la limite de telechargement pour votre espace.",
	);
});

runFeature(supportFeature, () => {
	let calls: Call[] = [];
	let me: object = staffMe;
	const openTicket = async () => {
		calls = show(
			staffTicket({
				messages: [staffMessage({ body: "Can you check this?" })],
			}),
			{
				answer: (c) =>
					c.path === "/v2/admin/support/macros"
						? {
								macros: [
									{
										body: "Please retry.",
										id: "m2",
										shortcut: "/retry",
										title: "Retry",
										visibility: "public",
									},
								],
							}
						: undefined,
				me,
			},
		);
		await screen.findByText("Can you check this?");
	};
	const edit = (value: string) =>
		fireEvent.change(screen.getByLabelText("Message"), { target: { value } });
	const onlyReply = (body: string) => {
		expect(screen.getByLabelText("Message")).toHaveProperty("value", body);
		expect(screen.queryByRole("img", { name: "internal.png" })).toBeNull();
		expect(posts(calls)).toHaveLength(0);
	};
	const sentReply = async (body: string) => {
		const request = await sent(calls, "POST");
		expect(request.path).toBe(path("/messages"));
		expect(request.body).toMatchObject({ body, note: false, resolve: false });
		expect(request.body).not.toHaveProperty("attachments");
		expect(posts(calls)).toHaveLength(1);
	};
	return {
		"Given Sam has read-only support access": () => {
			me = { ...staffMe, staff_read_only: ["staff:support"] };
		},
		"Given Sam is answering a customer ticket": openTicket,
		"Then only the customer's reply is in the editor": () =>
			onlyReply("We are checking."),
		"Then only the reply reaches the customer": () =>
			sentReply("We are checking."),
		"Then Sam can read the thread": () =>
			expect(screen.getByText("Can you check this?")).toBeTruthy(),
		"Then the editor contains only the canned reply": () =>
			onlyReply("Please retry."),
		"Then the internal note and its screenshot are still available to Sam":
			async () => {
				await waitFor(() =>
					expect(screen.getByLabelText("Message")).toHaveProperty("value", ""),
				);
				fireEvent.click(screen.getByRole("tab", { name: "Internal note" }));
				expect(screen.getByLabelText("Message")).toHaveProperty(
					"value",
					"Private investigation",
				);
				expect(screen.getByRole("img", { name: "internal.png" })).toBeTruthy();
			},
		"Then the request contains only the canned reply": () =>
			sentReply("Please retry."),
		"Then there are no controls for sending, assigning or changing the ticket":
			() => {
				expect(screen.queryByLabelText("Message")).toBeNull();
				expect(screen.queryByLabelText("Assignee")).toBeNull();
				expect(screen.queryByLabelText("Category")).toBeNull();
				expect(
					calls.some((c) => /join-support|support-access/.test(c.path)),
				).toBe(false);
				expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
			},
		"When Sam adds a screenshot and a finding to an internal note":
			async () => {
				fireEvent.click(
					await screen.findByRole("tab", { name: "Internal note" }),
				);
				edit("Private investigation");
				fireEvent.paste(screen.getByLabelText("Message"), {
					clipboardData: { files: [png("internal.png")] },
				});
			},
		"When Sam chooses a public canned reply": async () => {
			fireEvent.click(await screen.findByTestId("macro-picker-trigger"));
			fireEvent.click(await screen.findByTestId("macro-option-/retry"));
		},
		"When Sam drafts a reply": () => edit("We are checking."),
		"When Sam opens a customer ticket": openTicket,
		"When Sam sends the reply": () => {
			const next = screen.getByRole("checkbox", {
				name: "Then open the next ticket",
			}) as HTMLInputElement;
			if (next.checked) fireEvent.click(next);
			fireEvent.click(screen.getByRole("button", { name: "Reply" }));
		},
		"When Sam switches back to Reply": () =>
			fireEvent.click(screen.getByRole("tab", { name: "Reply" })),
	};
});
