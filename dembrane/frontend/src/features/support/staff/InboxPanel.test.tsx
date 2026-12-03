// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/config";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import {
	type Call,
	fakeApi,
	png,
	renderAt,
	STAFF_ID,
	setupDom,
	staffMe,
	staffTicket,
} from "../testing";
import type { InboxListRow } from "./api";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { InboxPanel } = await import("./InboxPanel");

beforeAll(setupDom);
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
	localStorage.clear();
	sessionStorage.clear();
});

const HOUR = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

let metrics: object;
let more: boolean;
beforeEach(() => {
	more = false;
	metrics = {
		months: [],
		open: {
			all: 6,
			answered: 2,
			mine: 1,
			oldest_waiting_since: null,
			unassigned: 4,
			waiting_on_dembrane: 5,
		},
	};
});

const row = (over: Partial<InboxListRow> = {}): InboxListRow => {
	const { messages: _, ...t } = staffTicket();
	return {
		...t,
		last_message: { body: "The upload stops at 80%.", visibility: "public" },
		...over,
	} as InboxListRow;
};

function show(
	tickets: InboxListRow[],
	url = "/en-US/admin/support",
	org: { id: string; name: string } | null = null,
	/** Answers a call first; undefined leaves it to the defaults. */
	answer: (c: Call) => unknown = () => undefined,
) {
	const calls = fakeApi((c) => {
		const custom = answer(c);
		if (custom !== undefined) return custom;
		if (c.path === "/v2/me") return staffMe;
		if (c.path.startsWith("/v2/admin/support/metrics")) return metrics;
		if (c.path === "/v2/admin/support/staff") return { staff: [] };
		if (c.path.startsWith("/v2/admin/support/tickets/"))
			return staffTicket({ id: c.path.split("/")[5] });
		return { more, org, tickets };
	});
	renderAt(
		url,
		<Routes>
			<Route path="/:language/admin/:tab" element={<InboxPanel />} />
			<Route
				path="/:language/admin/support/:ticketId"
				element={<InboxPanel />}
			/>
		</Routes>,
	);
	return calls;
}

const failure = () =>
	new Response(
		JSON.stringify({ action: "none", code: "support.failed", detail: "No" }),
		{ headers: { "Content-Type": "application/json" }, status: 500 },
	);

const inboxQueries = (calls: Call[]) =>
	calls
		.filter((c) => c.path.startsWith("/v2/admin/support/tickets?"))
		.map((c) =>
			Object.fromEntries(new URL(c.path, "http://x").searchParams.entries()),
		);

const chip = (name: string) =>
	screen.findByRole("button", { name: new RegExp(`^${name}`) });
const pressedChips = () =>
	screen
		.getAllByTestId("support-queue")
		.filter((b) => b.getAttribute("aria-pressed") === "true")
		.map((b) => b.textContent);

it("opens on Unassigned and asks for the queue staff pick", async () => {
	const calls = show([]);
	await waitFor(() =>
		expect(inboxQueries(calls)).toEqual([{ queue: "unassigned" }]),
	);
	fireEvent.click(await chip("Mine"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "mine" }),
	);
	fireEvent.click(await chip("All open"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "all" }),
	);
});

it("counts the open tickets in each queue; Resolved has no count", async () => {
	show([]);
	await waitFor(() =>
		expect(
			screen.getAllByTestId("support-queue").map((b) => b.textContent),
		).toEqual([
			"Unassigned4",
			"All open6",
			"Mine1",
			"Waiting on dembrane5",
			"Answered2",
			"Resolved",
		]),
	);
	expect(pressedChips()).toEqual(["Unassigned4"]);
});

it("shows the queue alone until a ticket opens; opening one lays the ticket over it, and Close returns", async () => {
	show([row({ id: "t1" })], "/en-US/admin/support?queue=all");
	await screen.findAllByTestId("support-inbox-row");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(screen.queryByRole("complementary", { name: "Ticket" })).toBeNull();
	fireEvent.click(screen.getByTestId("support-inbox-row"));
	expect(await screen.findByRole("region", { name: "Details" })).toBeTruthy();
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();
	// The list stays under the drawer, the open row marked.
	expect(
		screen.getByTestId("support-inbox-row").getAttribute("aria-current"),
	).toBe("page");
	const close = await screen.findByTestId("support-staff-close");
	expect(close.getAttribute("href")).toBe("/en-US/admin/support?queue=all");
	fireEvent.click(close);
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
});

it("searches every ticket, saying so and selecting no queue", async () => {
	const calls = show([]);
	expect(
		screen.queryByText("Results in all tickets, open and resolved."),
	).toBeNull();
	fireEvent.change(await screen.findByRole("textbox", { name: "Search" }), {
		target: { value: " Testdorp " },
	});
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			q: "Testdorp",
			queue: "unassigned",
		}),
	);
	expect(
		await screen.findByText("Results in all tickets, open and resolved."),
	).toBeTruthy();
	expect(pressedChips()).toEqual([]);
});

it("keeps the queue and search in the address, so coming back restores both", async () => {
	const calls = show([], "/en-US/admin/support?queue=mine&q=Testdorp");
	expect(
		(
			(await screen.findByRole("textbox", {
				name: "Search",
			})) as HTMLInputElement
		).value,
	).toBe("Testdorp");
	await waitFor(() =>
		expect(inboxQueries(calls)).toEqual([{ q: "Testdorp", queue: "mine" }]),
	);
});

it("Clear search empties the box and goes back to the queue", async () => {
	const calls = show([], "/en-US/admin/support?queue=mine&q=Testdorp");
	const box = (await screen.findByRole("textbox", {
		name: "Search",
	})) as HTMLInputElement;
	fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
	expect(box.value).toBe("");
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "mine" }),
	);
	expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
});

it("leaves the search when staff pick a queue", async () => {
	const calls = show([], "/en-US/admin/support?queue=mine&q=Testdorp");
	fireEvent.click(await chip("Resolved"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "resolved" }),
	);
	expect(
		(screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).value,
	).toBe("");
	expect(pressedChips()).toEqual(["Resolved"]);
	expect(
		screen.queryByText("Results in all tickets, open and resolved."),
	).toBeNull();
});

const ORG = "0199a1bd-0000-7000-8000-0000000000c1";

it("filters by organisation from the account card, as a chip that clears", async () => {
	const calls = show([], `/en-US/admin/support?org=${ORG}`, {
		id: ORG,
		name: "Testdorp",
	});
	await waitFor(() =>
		expect(inboxQueries(calls)).toEqual([{ org: ORG, queue: "unassigned" }]),
	);
	expect(await screen.findByText("Organisation: Testdorp")).toBeTruthy();
	expect(
		screen.getByText("All tickets of this organisation, open and resolved."),
	).toBeTruthy();
	expect(pressedChips()).toEqual([]);
	fireEvent.click(screen.getByRole("button", { name: "Clear organisation" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "unassigned" }),
	);
	expect(screen.queryByText("Organisation: Testdorp")).toBeNull();
	expect(pressedChips()).toEqual(["Unassigned4"]);
});

it("leaves the organisation when staff pick a queue", async () => {
	const calls = show([], `/en-US/admin/support?org=${ORG}`, {
		id: ORG,
		name: "Testdorp",
	});
	fireEvent.click(await chip("Resolved"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "resolved" }),
	);
	expect(screen.queryByText("Organisation: Testdorp")).toBeNull();
});

const KIM = "0199a1bd-0000-7000-8000-0000000000e2";

it("labels each ticket for staff", async () => {
	show([
		row({
			assignee_avatar: "0199a1bd-0000-7000-8000-00000000f0e1",
			assignee_name: "Sam Staff",
			assignee_user_id: STAFF_ID,
			category: "billing",
			id: "t1",
			status: "waiting_on_customer",
		}),
		row({
			assignee_name: "Kim Staff",
			assignee_user_id: KIM,
			id: "t2",
			last_message: { body: "Same bug as #9.", visibility: "internal_note" },
			number: 13,
			org_id: null,
			org_name: null,
			requester_name: null,
			scope: "unplaced",
			source: "accounts",
			subject: "Cannot log in",
			workspace_id: null,
			workspace_name: null,
		}),
		row({
			id: "t4",
			kind: "feedback",
			last_message: null,
			number: 15,
			scope: "unplaced",
			source: "mcp",
			subject: "Dark mode",
			workspace_id: null,
			workspace_name: null,
		}),
		row({
			id: "t3",
			kind: "internal",
			number: 14,
			org_id: null,
			org_name: null,
			requester_email: null,
			requester_name: null,
			requester_user_id: null,
			scope: "internal",
			source: "staff",
			status: "waiting_on_customer",
			subject: "Check the invoices",
			workspace_id: null,
			workspace_name: null,
		}),
	]);
	const rows = await screen.findAllByTestId("support-inbox-row");
	const text = (r: HTMLElement, id: string) =>
		within(r).queryByTestId(id)?.textContent ?? null;
	await waitFor(() =>
		expect(text(rows[0], "support-assignee")).toBe("Sam Staff"),
	);
	expect(rows[0]?.querySelector("img")?.getAttribute("src")).toBe(
		`${API_BASE_URL}/assets/0199a1bd-0000-7000-8000-00000000f0e1`,
	);
	expect(
		rows.map((r) => [
			text(r, "support-inbox-who"),
			text(r, "support-inbox-place"),
			text(r, "support-inbox-subject"),
			r.getAttribute("title"),
			text(r, "support-status"),
			within(r).queryByText("Idea") !== null,
			text(r, "support-assignee") ??
				(within(r).queryByText("Unassigned") ? "(Unassigned)" : null),
		]),
	).toEqual([
		[
			"Ada Lovelace",
			"Testdorp",
			"Upload stuck",
			"The upload stops at 80%.",
			"Answered",
			false,
			"Sam Staff",
		],
		[
			"ada@testdorp.example",
			"Unplaced",
			"Cannot log in",
			"Note: Same bug as #9.",
			"Waiting on dembrane",
			false,
			"Kim Staff",
		],
		[
			"Ada Lovelace",
			"Testdorp (unplaced)",
			"Dark mode",
			null,
			"Waiting on dembrane",
			true,
			"(Unassigned)",
		],
		[
			"Team only",
			"",
			"Check the invoices",
			"The upload stops at 80%.",
			"Internal",
			false,
			"(Unassigned)",
		],
	]);
	// Its number heads the row, the category has a column of its own.
	expect(rows.map((r) => within(r).getByText(/^#\d+$/).textContent)).toEqual([
		"#12",
		"#13",
		"#15",
		"#14",
	]);
	expect(
		rows.map(
			(r) => within(r).getByTestId("support-inbox-category").textContent,
		),
	).toEqual(["Billing", "Not set", "Not set", "Not set"]);
	expect(rows[0].getAttribute("href")).toBe("/en-US/admin/support/t1");
});

it("marks a resolved row with a check and no Unassigned tag", async () => {
	show([
		row({
			id: "t1",
			resolved_at: "2026-11-24T12:00:00.000Z",
			status: "resolved",
		}),
		row({ id: "t2", number: 13, subject: "Cannot log in" }),
	]);
	const rows = await screen.findAllByTestId("support-inbox-row");
	expect(
		rows.map((r) => [
			within(r).getByTestId("support-status").textContent,
			within(r).queryByTestId("support-resolved-check") !== null,
			within(r).queryByText("Unassigned") !== null,
		]),
	).toEqual([
		["Resolved", true, false],
		["Waiting on dembrane", false, true],
	]);
});

it("opens a ticket beside the list, keeping the queue and search", async () => {
	const calls = show(
		[row({ id: "t1" })],
		"/en-US/admin/support?queue=mine&q=Upload",
	);
	const [first] = await screen.findAllByTestId("support-inbox-row");
	expect(first.getAttribute("href")).toBe(
		"/en-US/admin/support/t1?queue=mine&q=Upload",
	);
	fireEvent.click(first);
	expect(await screen.findByRole("list", { name: "Messages" })).toBeTruthy();
	expect(calls.map((c) => c.path)).toContain("/v2/admin/support/tickets/t1");
	// The drawer's crumb says which list it came from, and Close goes back to it.
	expect(screen.getByTestId("support-queue-name").textContent).toBe(
		"Search results",
	);
	expect(screen.getByTestId("support-staff-close").getAttribute("href")).toBe(
		"/en-US/admin/support?queue=mine&q=Upload",
	);
	expect(
		(await screen.findAllByTestId("support-inbox-row"))[0].getAttribute(
			"aria-current",
		),
	).toBe("page");
	// The list keeps its queue; the details ask for the organisation's other tickets.
	expect(
		inboxQueries(calls)
			.filter((q) => !q.org)
			.every((q) => q.queue === "mine"),
	).toBe(true);
});

it("shows metrics in place of the ticket, and a picked ticket leaves them", async () => {
	show([row({ id: "t1" })], "/en-US/admin/support/t1");
	await screen.findByRole("list", { name: "Messages" });
	const toggle = screen.getByRole("button", { name: "All metrics" });
	expect(toggle.getAttribute("aria-pressed")).toBe("false");
	fireEvent.click(toggle);
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(
		screen
			.getByRole("button", { name: "All metrics" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	const [first] = screen.getAllByTestId("support-inbox-row");
	expect(first.getAttribute("href")).toBe("/en-US/admin/support/t1");
	fireEvent.click(first);
	expect(
		await screen.findByRole("region", { name: "Conversation" }),
	).toBeTruthy();
});

it("opens metrics from an older link that named them as a queue", async () => {
	show([], "/en-US/admin/support?queue=metrics");
	await screen.findByRole("complementary", { name: "All metrics" });
	expect(
		screen
			.getByRole("button", { name: "All metrics" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
});

it("lists the Answered queue", async () => {
	const calls = show([]);
	fireEvent.click(await chip("Answered"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "answered" }),
	);
	expect(pressedChips()).toEqual(["Answered2"]);
});

const stat = (label: string) =>
	screen.findByText(label).then((l) => l.nextElementSibling as HTMLElement);

it("heads the inbox with open work and this month's pace, the oldest wait coloured", async () => {
	metrics = {
		months: [
			{
				median_first_response_minutes: 200,
				median_resolve_minutes: 1560,
				month: "2026-11",
				opened: 3,
				resolved: 1,
				top_categories: [],
			},
			{
				median_first_response_minutes: 5,
				median_resolve_minutes: 5,
				month: "2026-10",
				opened: 1,
				resolved: 1,
				top_categories: [],
			},
		],
		open: {
			all: 23,
			answered: 14,
			mine: 6,
			oldest_waiting_since: ago(52 * HOUR + 10 * 60_000),
			unassigned: 4,
			waiting_on_dembrane: 9,
		},
	};
	show([]);
	await waitFor(async () =>
		expect((await stat("Open")).textContent).toBe("23"),
	);
	const unassigned = screen
		.getAllByText("Unassigned")
		.find((el) => el.nextElementSibling)?.nextElementSibling;
	expect(unassigned?.textContent).toBe("4");
	const oldest = await stat("Oldest waiting");
	expect(oldest.textContent).toBe("2 d 4 h");
	expect(oldest.getAttribute("style")).toContain("var(--app-danger)");
	expect((await stat("First reply this month")).textContent).toBe("3 h 20 min");
	expect((await stat("Resolve this month")).textContent).toBe("1 d 2 h");
	expect(screen.getByRole("button", { name: "All metrics" })).toBeTruthy();
	expect(screen.getByTestId("support-staff-new-ticket")).toBeTruthy();
});

it.each([
	[null, "None", null],
	[5 * HOUR, "5 h", "var(--app-warning)"],
	[38 * 60_000, "38 min", "var(--app-muted)"],
])("shows the oldest wait %s as %s", async (waited, text, color) => {
	metrics = {
		months: [],
		open: {
			all: 0,
			answered: 0,
			mine: 0,
			oldest_waiting_since: waited === null ? null : ago(waited),
			unassigned: 0,
			waiting_on_dembrane: 0,
		},
	};
	show([]);
	await waitFor(async () =>
		expect((await stat("Oldest waiting")).textContent).toBe(text),
	);
	const style = (await stat("Oldest waiting")).getAttribute("style") ?? "";
	if (color) expect(style).toContain(color);
	else expect(style).not.toContain("--app-warning");
	expect((await stat("First reply this month")).textContent).toBe("None");
});

it("shows how long each waiting ticket has waited, or the date it last moved, under Waiting", async () => {
	show(
		[
			row({ id: "t1", waiting_since: ago(26 * HOUR) }),
			row({ id: "t2", number: 13, waiting_since: ago(5 * HOUR + 600_000) }),
			row({ id: "t3", number: 14, waiting_since: ago(38 * 60_000) }),
			row({
				id: "t4",
				number: 15,
				status: "waiting_on_customer",
				updated_at: "2026-11-24T11:00:00.000Z",
				waiting_since: null,
			}),
		],
		"/en-US/admin/support?queue=all",
	);
	const rows = await screen.findAllByTestId("support-inbox-row");
	expect(screen.getByText("Waiting")).toBeTruthy();
	expect(screen.queryByText("Updated")).toBeNull();
	const clocks = rows.map((r) => within(r).queryByTestId("support-wait"));
	expect(clocks.map((c) => c?.textContent ?? null)).toEqual([
		"1 d 2 h",
		"5 h 10 min",
		"38 min",
		null,
	]);
	expect(clocks.map((c) => c?.getAttribute("style") ?? "")).toEqual([
		expect.stringContaining("var(--app-danger)"),
		expect.stringContaining("var(--app-warning)"),
		expect.stringContaining("var(--app-muted)"),
		"",
	]);
	expect(within(rows[3]).getByText("Nov 24")).toBeTruthy();
});

it("puts the wait in place of the time on a row beside an open ticket", async () => {
	show(
		[
			row({ id: "t1", waiting_since: ago(2 * HOUR) }),
			row({ id: "t2", number: 13, status: "resolved", waiting_since: null }),
		],
		"/en-US/admin/support/t1?queue=all",
	);
	await screen.findByRole("list", { name: "Messages" });
	const rows = await screen.findAllByTestId("support-inbox-row");
	expect(within(rows[0]).getByTestId("support-wait").textContent).toBe("2 h");
	expect(within(rows[1]).queryByTestId("support-wait")).toBeNull();
	expect(within(rows[1]).getByText("Nov 24")).toBeTruthy();
});

const pickCategory = async (name: string) => {
	fireEvent.click(
		await screen.findByRole("textbox", { name: "Filter by category" }),
	);
	fireEvent.click(await screen.findByRole("option", { name }));
};

it("filters by category beside the search, keeping the queue, and by Not set", async () => {
	const calls = show([], "/en-US/admin/support?queue=waiting_on_dembrane");
	const filter = (await screen.findByRole("textbox", {
		name: "Filter by category",
	})) as HTMLInputElement;
	expect(filter.value).toBe("Any category");
	await pickCategory("Billing");
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			category: "billing",
			queue: "waiting_on_dembrane",
		}),
	);
	expect(pressedChips()).toEqual(["Waiting on dembrane5"]);
	await pickCategory("Not set");
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			category: "none",
			queue: "waiting_on_dembrane",
		}),
	);
	fireEvent.click(await chip("Mine"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			category: "none",
			queue: "mine",
		}),
	);
	await pickCategory("Any category");
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "mine" }),
	);
});

it("keeps the category with a search and an organisation, and ignores an unknown one", async () => {
	const calls = show(
		[],
		`/en-US/admin/support?org=${ORG}&category=idea&q=dark`,
		{ id: ORG, name: "Testdorp" },
	);
	await waitFor(() =>
		expect(inboxQueries(calls)[0]).toEqual({
			category: "idea",
			org: ORG,
			q: "dark",
			queue: "unassigned",
		}),
	);
	cleanup();
	const again = show([], "/en-US/admin/support?category=nonsense");
	await waitFor(() =>
		expect(inboxQueries(again)[0]).toEqual({ queue: "unassigned" }),
	);
});

const three = () => [
	row({ id: "t1", number: 1 }),
	row({ id: "t2", number: 2 }),
	row({ id: "t3", number: 3 }),
];
const opened = (calls: Call[]) =>
	calls
		.filter((c) => c.method === "GET" && /tickets\/t\d$/.test(c.path))
		.map((c) => c.path.split("/").at(-1));
const reply = async (button = "Reply") => {
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Fixed now." },
	});
	fireEvent.click(screen.getByRole("button", { name: button }));
};
const current = async () =>
	(await screen.findAllByTestId("support-inbox-row"))
		.filter((r) => r.getAttribute("aria-current") === "page")
		.map((r) => r.getAttribute("href"));

it("opens the next ticket in the list after a reply, keeping the queue", async () => {
	const calls = show(three(), "/en-US/admin/support/t2?queue=all");
	expect(
		(
			(await screen.findByRole("checkbox", {
				name: "Then open the next ticket",
			})) as HTMLInputElement
		).checked,
	).toBe(true);
	await reply();
	await waitFor(() => expect(opened(calls)).toContain("t3"));
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/admin/support/t3?queue=all"]),
	);
});

it("moves to the one before after Reply and resolve on the last ticket", async () => {
	const calls = show(three(), "/en-US/admin/support/t3?queue=all");
	await reply("Reply and resolve");
	await waitFor(() => expect(opened(calls)).toContain("t2"));
});

it("goes back to the list when no other ticket is left", async () => {
	show([row({ id: "t1" })], "/en-US/admin/support/t1?queue=all");
	await reply();
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(pressedChips()).toEqual(["All open6"]);
});

it("stays on the ticket after an internal note", async () => {
	const calls = show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	expect(
		screen.queryByRole("checkbox", { name: "Then open the next ticket" }),
	).toBeNull();
	await reply("Add internal note");
	await waitFor(() =>
		expect(calls.some((c) => c.method === "POST")).toBe(true),
	);
	await waitFor(() =>
		expect(screen.getByLabelText("Message")).toHaveProperty("value", ""),
	);
	expect(opened(calls)).toEqual(["t1"]);
});

it("stays when staff turn it off, and remembers that in this browser", async () => {
	const calls = show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.click(
		await screen.findByRole("checkbox", { name: "Then open the next ticket" }),
	);
	await reply();
	await waitFor(() =>
		expect(screen.getByLabelText("Message")).toHaveProperty("value", ""),
	);
	expect(opened(calls)).toEqual(["t1"]);
	cleanup();
	show(three(), "/en-US/admin/support/t1?queue=all");
	expect(
		(
			(await screen.findByRole("checkbox", {
				name: "Then open the next ticket",
			})) as HTMLInputElement
		).checked,
	).toBe(false);
});

it("still moves on when the browser refuses storage", async () => {
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	const calls = show(three(), "/en-US/admin/support/t1?queue=all");
	const box = (await screen.findByRole("checkbox", {
		name: "Then open the next ticket",
	})) as HTMLInputElement;
	expect(box.checked).toBe(true);
	fireEvent.click(box);
	expect(box.checked).toBe(false);
	fireEvent.click(box);
	await reply();
	await waitFor(() => expect(opened(calls)).toContain("t2"));
});

it("steps to the tickets before and after in the list from the header", async () => {
	show(three(), "/en-US/admin/support/t2?queue=all");
	const middle = await screen.findByRole("region", { name: "Details" });
	await waitFor(() =>
		expect(
			within(middle)
				.getByRole("link", { name: "Previous ticket" })
				.getAttribute("href"),
		).toBe("/en-US/admin/support/t1?queue=all"),
	);
	expect(
		within(middle)
			.getByRole("link", { name: "Next ticket" })
			.getAttribute("href"),
	).toBe("/en-US/admin/support/t3?queue=all");
	cleanup();
	show(three(), "/en-US/admin/support/t1?queue=all");
	const first = await screen.findByRole("region", { name: "Details" });
	await waitFor(() =>
		expect(
			(
				within(first).getByRole("button", {
					name: "Previous ticket",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true),
	);
});

const rowTo = (id: string) =>
	screen
		.getAllByTestId("support-inbox-row")
		.find((r) => r.getAttribute("href")?.includes(`/support/${id}?`)) as
		| HTMLElement
		| undefined;
const openRow = async (id: string) => {
	await waitFor(() => expect(rowTo(id)).toBeTruthy());
	fireEvent.click(rowTo(id) as HTMLElement);
	await waitFor(async () =>
		expect(await current()).toEqual([`/en-US/admin/support/${id}?queue=all`]),
	);
};
const box = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
// The composer's own switch, not the drawer's tabs.
const MODES = ["Reply", "Internal note"];
const modeShown = () =>
	screen
		.getAllByRole("tab")
		.filter(
			(t) =>
				t.getAttribute("aria-selected") === "true" &&
				MODES.includes(t.textContent ?? ""),
		)
		.map((t) => t.textContent);

it("keeps each ticket's draft and its mode across metrics, other tickets and the list", async () => {
	show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.change(box(), { target: { value: "Checking the logs." } });
	fireEvent.click(screen.getByRole("button", { name: "All metrics" }));
	await waitFor(() => expect(screen.queryByLabelText("Message")).toBeNull());
	fireEvent.click(screen.getByRole("button", { name: "All metrics" }));
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"Checking the logs.",
	);
	expect(modeShown()).toEqual(["Internal note"]);
	await openRow("t2");
	await waitFor(() => expect(box().value).toBe(""));
	expect(modeShown()).toEqual(["Reply"]);
	fireEvent.change(box(), { target: { value: "Draft for two." } });
	await openRow("t1");
	await waitFor(() => expect(box().value).toBe("Checking the logs."));
	expect(modeShown()).toEqual(["Internal note"]);
	fireEvent.click(screen.getByTestId("support-staff-close"));
	await waitFor(() => expect(screen.queryByLabelText("Message")).toBeNull());
	fireEvent.click(
		(await screen.findAllByTestId("support-inbox-row"))[1] as HTMLElement,
	);
	await waitFor(() => expect(box().value).toBe("Draft for two."));
	expect(modeShown()).toEqual(["Reply"]);
});

it("keeps the draft and its mode through a reload of this tab", async () => {
	show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.change(box(), { target: { value: "Checking." } });
	cleanup();
	show(three(), "/en-US/admin/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"Checking.",
	);
	expect(modeShown()).toEqual(["Internal note"]);
});

it("after a reload, says once that a draft's images were not kept", async () => {
	show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "See the logs." },
	});
	fireEvent.paste(box(), { clipboardData: { files: [png("logs.png")] } });
	expect(await screen.findByRole("img", { name: "logs.png" })).toBeTruthy();
	cleanup();
	// A reload: the tab's storage stays, the page's images go.
	const kept = { ...sessionStorage };
	emitAuthCacheBoundary();
	for (const [k, v] of Object.entries(kept)) sessionStorage.setItem(k, v);
	show(three(), "/en-US/admin/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"See the logs.",
	);
	expect(screen.getByTestId("support-images-lost").textContent).toBe(
		"Your image was not kept when the page reloaded. Add it again.",
	);
	cleanup();
	show(three(), "/en-US/admin/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"See the logs.",
	);
	expect(screen.queryByTestId("support-images-lost")).toBeNull();
});

it("keeps a draft's images across tickets, sends them with it, then starts an empty note", async () => {
	const calls = show(three(), "/en-US/admin/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.paste(box(), { clipboardData: { files: [png("logs.png")] } });
	expect(await screen.findByRole("img", { name: "logs.png" })).toBeTruthy();
	await openRow("t2");
	expect(screen.queryByRole("img", { name: "logs.png" })).toBeNull();
	await openRow("t1");
	expect(await screen.findByRole("img", { name: "logs.png" })).toBeTruthy();
	fireEvent.change(box(), { target: { value: "Logs." } });
	fireEvent.click(screen.getByRole("button", { name: "Add internal note" }));
	await waitFor(() =>
		expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
			attachments: ["logs.png"],
			body: "Logs.",
		}),
	);
	await waitFor(() => expect(box().value).toBe(""));
	await openRow("t2");
	await openRow("t1");
	await waitFor(() => expect(box().value).toBe(""));
	expect(modeShown()).toEqual(["Internal note"]);
	expect(screen.queryByRole("img", { name: "logs.png" })).toBeNull();
});

it("opens the next ticket with K, the previous with J, and goes back with Esc, unless staff are typing", async () => {
	show(three(), "/en-US/admin/support/t2?queue=all");
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/admin/support/t2?queue=all"]),
	);
	await screen.findByLabelText("Message");
	fireEvent.keyDown(document.body, { key: "k" });
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/admin/support/t3?queue=all"]),
	);
	fireEvent.keyDown(document.body, { key: "j" });
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/admin/support/t2?queue=all"]),
	);
	fireEvent.keyDown(await screen.findByLabelText("Message"), { key: "k" });
	fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape" });
	fireEvent.click(screen.getByTestId("support-staff-new-ticket"));
	fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
	await new Promise((r) => setTimeout(r, 50));
	expect(await current()).toEqual(["/en-US/admin/support/t2?queue=all"]);
	fireEvent.keyDown(document.body, { key: "Escape" });
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(pressedChips()).toEqual(["All open6"]);
});

it("refreshes the list and its counts every 30 seconds and when the window gets focus", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const list = [row({ id: "t1", number: 1, subject: "First" })];
	show(list, "/en-US/admin/support?queue=all");
	expect(await screen.findByText("First")).toBeTruthy();
	list.push(row({ id: "t2", number: 2, subject: "Second" }));
	metrics = {
		months: [],
		open: { ...(metrics as { open: object }).open, all: 7 },
	};
	await act(() => vi.advanceTimersByTimeAsync(30_000));
	expect(await screen.findByText("Second")).toBeTruthy();
	await waitFor(() => expect(pressedChips()).toEqual(["All open7"]));
	list.push(row({ id: "t3", number: 3, subject: "Third" }));
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	expect(await screen.findByText("Third")).toBeTruthy();
});

it("counts a queue under the list as its chip does, and a search as a floor past the first page", async () => {
	more = true;
	show(
		[row({ id: "t1" }), row({ id: "t2" })],
		"/en-US/admin/support/t1?queue=all",
	);
	// A queue counts what it truly holds, as its chip does; a search counts what it lists.
	await waitFor(() =>
		expect(screen.getByText("Showing 2 of 6 tickets")).toBeTruthy(),
	);
	// An older API sends no `next`: nothing more to show, nothing broken.
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
	cleanup();
	show(
		[row({ id: "t1" }), row({ id: "t2" })],
		"/en-US/admin/support/t1?queue=all&q=Upload",
	);
	await waitFor(() =>
		expect(screen.getByText("Showing 2 of 2+ tickets")).toBeTruthy(),
	);
	expect(screen.getByTestId("support-queue-name").textContent).toBe(
		"Search results",
	);
});

it("says quietly when the counts did not load, and asks again", async () => {
	let fail = true;
	show([], "/en-US/admin/support", null, (c) =>
		fail && c.path.startsWith("/v2/admin/support/metrics")
			? failure()
			: undefined,
	);
	expect(await screen.findByText("The counts did not load.")).toBeTruthy();
	fail = false;
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(async () => expect((await stat("Open")).textContent).toBe("6"));
	expect(screen.queryByText("The counts did not load.")).toBeNull();
	expect(pressedChips()).toEqual(["Unassigned4"]);
});

it("opens the ticket that followed it once the open ticket has left the list", async () => {
	const list = three();
	const calls = show(list, "/en-US/admin/support/t2?queue=unassigned");
	await waitFor(async () =>
		expect(await current()).toEqual([
			"/en-US/admin/support/t2?queue=unassigned",
		]),
	);
	// Taken by a colleague meanwhile: it leaves Unassigned.
	list.splice(1, 1);
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await waitFor(() => expect(rowTo("t2")).toBeUndefined());
	await reply();
	await waitFor(() => expect(opened(calls)).toContain("t3"));
	expect(opened(calls)).not.toContain("t1");
});

it("goes back to the list after a reply on a ticket the list never showed", async () => {
	const calls = show(three(), "/en-US/admin/support/t9?queue=all");
	await screen.findAllByTestId("support-inbox-row");
	await reply();
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(opened(calls)).toEqual(["t9"]);
});

it("steps from where the open ticket was once it has left the list, in the header and with J and K", async () => {
	const list = three();
	show(list, "/en-US/admin/support/t2?queue=unassigned");
	await waitFor(async () =>
		expect(await current()).toEqual([
			"/en-US/admin/support/t2?queue=unassigned",
		]),
	);
	list.splice(1, 1);
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await waitFor(() => expect(rowTo("t2")).toBeUndefined());
	const middle = screen.getByRole("region", { name: "Details" });
	expect(
		within(middle)
			.getByRole("link", { name: "Previous ticket" })
			.getAttribute("href"),
	).toBe("/en-US/admin/support/t1?queue=unassigned");
	expect(
		within(middle)
			.getByRole("link", { name: "Next ticket" })
			.getAttribute("href"),
	).toBe("/en-US/admin/support/t3?queue=unassigned");
	fireEvent.keyDown(document.body, { key: "k" });
	await waitFor(async () =>
		expect(await current()).toEqual([
			"/en-US/admin/support/t3?queue=unassigned",
		]),
	);
});

it("gives a phone only the note: nothing in the inbox to press or fetch", async () => {
	const wide = window.matchMedia;
	window.matchMedia = ((q: string) => ({
		...wide(q),
		matches: q.includes("max-width: 40em"),
	})) as typeof window.matchMedia;
	try {
		const calls = show([row()]);
		await screen.findByText("Open Support on a computer to answer tickets.");
		expect(screen.queryAllByRole("button")).toEqual([]);
		expect(screen.queryByRole("link")).toBeNull();
		expect(calls.some((c) => c.path.startsWith("/v2/admin/support"))).toBe(
			false,
		);
	} finally {
		window.matchMedia = wide;
	}
});

it("shows more of the list at its end, page by page, until none is left", async () => {
	const pages: Record<string, object> = {
		"": {
			more: true,
			next: "c2",
			org: null,
			tickets: [
				row({ id: "t1", number: 1, subject: "First" }),
				row({ id: "t2", number: 2, subject: "Second" }),
			],
		},
		c2: {
			more: false,
			next: null,
			org: null,
			tickets: [row({ id: "t3", number: 3, subject: "Third" })],
		},
	};
	const calls = show([], "/en-US/admin/support?queue=all", null, (c) =>
		c.path.startsWith("/v2/admin/support/tickets?")
			? pages[new URL(c.path, "http://x").searchParams.get("before") ?? ""]
			: undefined,
	);
	expect(await screen.findByText("Second")).toBeTruthy();
	expect(screen.queryByText("Third")).toBeNull();
	expect(screen.queryByText(/^Showing the first/)).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	expect(await screen.findByText("Third")).toBeTruthy();
	expect(screen.getByText("First")).toBeTruthy();
	expect(inboxQueries(calls).at(-1)).toEqual({ before: "c2", queue: "all" });
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
	expect(screen.getByText("Showing 3 of 6 tickets")).toBeTruthy();
	// Beside an open ticket the queue shows more at its end too.
	cleanup();
	show([], "/en-US/admin/support/t1?queue=all", null, (c) =>
		c.path.startsWith("/v2/admin/support/tickets?")
			? pages[new URL(c.path, "http://x").searchParams.get("before") ?? ""]
			: undefined,
	);
	const queue = await screen.findByRole("region", { name: "Tickets" });
	fireEvent.click(
		await within(queue).findByRole("button", { name: "Show more" }),
	);
	await waitFor(() => expect(rowTo("t3")).toBeTruthy());
});

it("a ticket that moved up while paging shows once, where it is now", async () => {
	const pages: Record<string, object> = {
		"": {
			more: true,
			next: "c2",
			org: null,
			tickets: [
				row({ id: "t1", number: 1, subject: "First" }),
				row({ id: "t2", number: 2, subject: "Second" }),
			],
		},
		c2: {
			more: false,
			next: null,
			org: null,
			tickets: [
				row({ id: "t2", number: 2, subject: "Second, before" }),
				row({ id: "t3", number: 3, subject: "Third" }),
			],
		},
	};
	show([], "/en-US/admin/support?queue=all", null, (c) =>
		c.path.startsWith("/v2/admin/support/tickets?")
			? pages[new URL(c.path, "http://x").searchParams.get("before") ?? ""]
			: undefined,
	);
	expect(await screen.findByText("Second")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	expect(await screen.findByText("Third")).toBeTruthy();
	expect(screen.queryByText("Second, before")).toBeNull();
	expect(screen.getAllByTestId("support-inbox-row")).toHaveLength(3);
});

it("keeps what staff typed while a reply was sending, once they come back after moving on", async () => {
	let release: (t: object) => void = () => {};
	const answer = new Promise<object>((r) => {
		release = r;
	});
	let held = true;
	const calls = show(three(), "/en-US/admin/support/t1?queue=all", null, (c) =>
		c.method === "POST" && held ? answer : undefined,
	);
	fireEvent.change(await screen.findByLabelText("Message"), {
		target: { value: "Fixed now." },
	});
	fireEvent.click(screen.getByRole("button", { name: "Reply" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(1),
	);
	fireEvent.change(box(), { target: { value: "Fixed now. One more thing." } });
	held = false;
	release(staffTicket({ id: "t1", version: 2 }));
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/admin/support/t2?queue=all"]),
	);
	await openRow("t1");
	await waitFor(() => expect(box().value).toBe("Fixed now. One more thing."));
	fireEvent.click(screen.getByRole("button", { name: "Reply" }));
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
	);
	const [first, again] = calls
		.filter((c) => c.method === "POST")
		.map((c) => c.body as { id: string; body: string });
	expect(again?.body).toBe("Fixed now. One more thing.");
	expect(again?.id).not.toBe(first?.id);
});

it("counts a category-filtered queue by what it holds, not by the whole queue", async () => {
	show(
		[
			row({ category: "billing", id: "t1" }),
			row({ category: "billing", id: "t2" }),
		],
		"/en-US/admin/support?queue=all&category=billing",
	);
	await screen.findAllByTestId("support-inbox-row");
	expect(screen.getByText("Showing 2 of 2 tickets")).toBeTruthy();
});
