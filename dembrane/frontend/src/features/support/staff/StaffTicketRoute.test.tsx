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
import { API_BASE_URL } from "@/config";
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
				staffMessage({
					author_name: null,
					body: "Imported from support request r1.",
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
		["You", "Looking into it.", false],
		["Kim Staff", "Same bug as #9.", true],
		["Former user", "Any news?", false],
		["You", "I raised it myself.", false],
		["dembrane", "Imported from support request r1.", true],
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
	const link = await screen.findByRole("link", {
		name: "Conversation: Group 3",
	});
	expect(link.parentElement?.textContent).toBe(
		"Came from: Anna Co › Anna Research › Council survey › Conversation: Group 3",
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
	const chat = await screen.findByRole("link", { name: "Chat: Themes" });
	expect(chat.getAttribute("href")).toBe("/en-US/w/ws1/projects/p1/chats/h1");
	expect(
		screen.getByText("Assistant's note: Trying to export the report as PDF"),
	).toBeTruthy();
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
	const line = (await screen.findByText(/^Came from:/)).textContent;
	expect(line).toBe("Came from: MCP: Claude › Census");
	expect(screen.queryByRole("link", { name: "MCP: Claude" })).toBeNull();
	cleanup();
	show(staffTicket({ mcp_client: "Claude", source: "mcp" }));
	expect((await screen.findByText(/^Came from:/)).textContent).toBe(
		"Came from: MCP: Claude",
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
	expect((await screen.findByText(/^#12 · /)).textContent).toBe(
		"#12 · Testdorp (unplaced) · ada@testdorp.example · MCP",
	);
	expect(screen.getByText("Idea")).toBeTruthy();
	cleanup();
	show(staffTicket());
	expect((await screen.findByText(/^#12 · /)).textContent).toContain(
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
	const link = await screen.findByRole("link", { name: "Analysis" });
	expect(link.getAttribute("href")).toMatch(/^\/en-US\/[^/]/);
});

it("shows the browser a ticket was raised from on one line, leaving out what is missing", async () => {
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
	expect(
		await screen.findByText(
			/^Chrome 131 on Windows · 570f8e96e3a1 · nl-NL · 1366x900 · Last error: support\.unavailable at \d{1,2}:\d{2}/,
		),
	).toBeTruthy();
	cleanup();
	show(staffTicket({ client: { locale: "en-US", viewport: "390x844" } }));
	expect(await screen.findByText("en-US · 390x844")).toBeTruthy();
	cleanup();
	show(staffTicket({ client: null }));
	await screen.findByText(/· Support page$/);
	expect(screen.queryByText(/Last error|en-US ·/)).toBeNull();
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

it("links the session replay beside the browser line", async () => {
	const replay = "https://eu.posthog.com/project/1/replay/abc?t=5";
	show(
		staffTicket({
			client: { browser: "Chrome 131 on Windows", replay_url: replay },
		}),
	);
	const link = await screen.findByRole("link", { name: "Session replay" });
	expect(link.getAttribute("href")).toBe(replay);
	expect(link.getAttribute("target")).toBe("_blank");
	expect(screen.getByText("Chrome 131 on Windows")).toBeTruthy();
	cleanup();
	show(staffTicket({ client: { replay_url: "javascript:alert(1)" } }));
	await screen.findByText(/· Support page$/);
	expect(screen.queryByRole("link", { name: "Session replay" })).toBeNull();
});

it("adds an internal note with a pasted screenshot as multipart", async () => {
	const calls = show(staffTicket());
	const box = await screen.findByLabelText("Message");
	fireEvent.paste(box, { clipboardData: { files: [png("logs.png")] } });
	fireEvent.change(box, { target: { value: "Logs attached." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	expect(await sent(calls, "POST")).toEqual({
		body: {
			attachments: ["logs.png"],
			body: "Logs attached.",
			note: "true",
			resolve: "false",
		},
		method: "POST",
		path: path("/messages"),
	});
});

it("shows a note's images as thumbnails through the staff link", async () => {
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
	const link = await screen.findByRole("link", { name: "logs.png" });
	expect(link.getAttribute("href")).toBe(
		`${API_BASE_URL}${path("/messages/m1/attachments/0")}`,
	);
});
