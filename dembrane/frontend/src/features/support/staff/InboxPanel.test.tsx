// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router";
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

beforeAll(() => {
	setupDom();
	if (typeof localStorage.clear !== "function") {
		const store = new Map<string, string>();
		const mem: Storage = {
			clear: () => store.clear(),
			getItem: (k) => store.get(k) ?? null,
			key: (i) => [...store.keys()][i] ?? null,
			get length() {
				return store.size;
			},
			removeItem: (k) => {
				store.delete(k);
			},
			setItem: (k, v) => {
				store.set(k, String(v));
			},
		};
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: mem,
		});
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			value: mem,
		});
	}
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
	localStorage.clear();
	sessionStorage.clear();
});

it("cannot load tickets or metrics with the open-only permission", async () => {
	const calls = show([], "/en-US/staff/support", null, (c) =>
		c.path === "/v2/me"
			? { ...staffMe, staff_policies: ["staff:support_open"] }
			: undefined,
	);
	await waitFor(() =>
		expect(calls.some((c) => c.path === "/v2/me")).toBe(true),
	);
	await act(async () => {});
	expect(calls.some((c) => c.path.startsWith("/v2/admin/support"))).toBe(false);
	expect(screen.queryByRole("tab", { name: "Inbox" })).toBeNull();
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

function LocationProbe() {
	const { pathname, search } = useLocation();
	return (
		<output data-testid="test-location" hidden>
			{pathname + search}
		</output>
	);
}

function show(
	tickets: InboxListRow[],
	url = "/en-US/staff/support",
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
		if (c.path.startsWith("/v2/admin/support/tickets/")) {
			const id = c.path.split("/")[5];
			const match = tickets.find((t) => t.id === id);
			return staffTicket({
				id,
				...(match ? { waiting_since: match.waiting_since } : {}),
			});
		}
		return { more, org, tickets };
	});
	renderAt(
		url,
		<>
			<LocationProbe />
			<Routes>
				<Route path="/:language/staff/:tab" element={<InboxPanel />} />
				<Route
					path="/:language/staff/support/:ticketId"
					element={<InboxPanel />}
				/>
			</Routes>
		</>,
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

const presetButtons = async () =>
	within(
		await screen.findByRole("group", { name: "Preset views" }),
	).getAllByRole("button");
const chip = async (name: string) => {
	const found = (await presetButtons()).find((b) =>
		b.textContent?.startsWith(name),
	);
	if (!found) throw new Error(`No preset ${name}`);
	return found;
};
const pressedChips = () =>
	within(screen.getByRole("group", { name: "Preset views" }))
		.getAllByRole("button")
		.filter((b) => b.getAttribute("aria-pressed") === "true")
		.map((b) => b.textContent);
/** Each listed ticket's table row. */
const ticketRows = async () =>
	(await screen.findAllByTestId("support-inbox-row")).map(
		(r) => r.closest("tr") as HTMLElement,
	);
const searchBox = () =>
	screen.getByPlaceholderText(
		"Number, subject, organisation, email",
	) as HTMLInputElement;
const at = (search: string) =>
	Object.fromEntries(new URLSearchParams(search.split("?")[1] ?? ""));

it("opens on Open / Active and asks the server for each preset's queue", async () => {
	const calls = show([]);
	await waitFor(() => expect(inboxQueries(calls)).toEqual([{ queue: "all" }]));
	fireEvent.click(await chip("Waiting on dembrane"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			queue: "waiting_on_dembrane",
		}),
	);
	fireEvent.click(await chip("Waiting on customer"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "answered" }),
	);
	fireEvent.click(await chip("Closed"));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "resolved" }),
	);
	fireEvent.click(await chip("All"));
	await waitFor(() => expect(pressedChips()).toEqual(["All"]));
});

it("lists All from the open and the resolved queues together, newest first", async () => {
	const calls = show([], "/en-US/staff/support?inbox.view=all", null, (c) => {
		if (!c.path.startsWith("/v2/admin/support/tickets?")) return undefined;
		const queue = new URL(c.path, "http://x").searchParams.get("queue");
		return {
			more: false,
			org: null,
			tickets:
				queue === "resolved"
					? [
							row({
								id: "t2",
								status: "resolved",
								subject: "Resolved later",
								updated_at: "2026-11-25T12:00:00.000Z",
							}),
						]
					: [
							row({
								id: "t1",
								subject: "Open earlier",
								updated_at: "2026-11-24T12:00:00.000Z",
							}),
						],
		};
	});
	await waitFor(() =>
		expect(
			screen.getAllByTestId("support-inbox-subject").map((s) => s.textContent),
		).toEqual(["Resolved later", "Open earlier"]),
	);
	expect(inboxQueries(calls)).toEqual(
		expect.arrayContaining([{ queue: "all" }, { queue: "resolved" }]),
	);
});

it("hides snoozed tickets under Waiting on dembrane, and shows them under Open / Active", async () => {
	const meta = (snoozed: boolean) => ({
		labels: [],
		priority: "normal",
		sla_due_at: null,
		snoozed_until: snoozed
			? new Date(Date.now() + 5 * HOUR).toISOString()
			: null,
	});
	const answer = (c: Call) =>
		c.path.startsWith("/v2/admin/support/tickets-meta?")
			? { tickets: { t1: meta(true), t2: meta(false) } }
			: undefined;
	const tickets = [
		row({ id: "t1", subject: "Snoozed one" }),
		row({ id: "t2", subject: "Awake one" }),
	];
	show(
		tickets,
		"/en-US/staff/support?inbox.view=waiting_on_dembrane",
		null,
		answer,
	);
	expect(await screen.findByText("Awake one")).toBeTruthy();
	await waitFor(() => expect(screen.queryByText("Snoozed one")).toBeNull());
	expect(
		screen
			.getByRole("button", { name: "Hide snoozed" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	cleanup();
	show(tickets, "/en-US/staff/support", null, answer);
	expect(await screen.findByText("Snoozed one")).toBeTruthy();
	expect(screen.getByText("Awake one")).toBeTruthy();
});

it("finds a translated ticket by its original subject, and takes over an older search link", async () => {
	show(
		[
			{
				...row({ id: "t-fr", number: 21, subject: "Export impossible" }),
				detected_language_code: "fr",
				subject_en: "Cannot export report",
			} as InboxListRow,
		],
		"/en-US/staff/support?q=impossible",
	);
	expect(await screen.findByText("Cannot export report")).toBeTruthy();
	await waitFor(async () =>
		expect(at((await current())[0] ?? "")).toEqual({
			"inbox.q": "impossible",
		}),
	);
	expect(searchBox().value).toBe("impossible");
});

it("counts the open tickets on each preset; Closed and All have no count", async () => {
	show([]);
	await waitFor(async () =>
		expect((await presetButtons()).map((b) => b.textContent)).toEqual([
			"Open / Active6",
			"Waiting on dembrane5",
			"Waiting on customer2",
			"Closed",
			"All",
		]),
	);
	expect(pressedChips()).toEqual(["Open / Active6"]);
});

it("shows the queue alone until a ticket opens; opening one lays the ticket over it, and Close returns", async () => {
	show([row({ id: "t1" })], "/en-US/staff/support?queue=all");
	await screen.findAllByTestId("support-inbox-row");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(screen.queryByTestId("support-ticket-workspace")).toBeNull();
	fireEvent.click(screen.getByTestId("support-inbox-row"));
	expect(await screen.findByTestId("support-ticket-workspace")).toBeTruthy();
	expect(await screen.findByRole("region", { name: "Details" })).toBeTruthy();
	expect(screen.getByRole("region", { name: "Conversation" })).toBeTruthy();
	// Full-page ticket workspace replaces the inbox list instead of overlaying a drawer.
	expect(screen.queryByTestId("support-inbox-row")).toBeNull();
	const close = await screen.findByTestId("support-staff-close");
	expect(close.getAttribute("href")).toBe("/en-US/staff/support?queue=all");
	fireEvent.click(close);
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(await screen.findAllByTestId("support-inbox-row")).toHaveLength(1);
});

it("searches every ticket on the server once typing pauses, keeping the preset's status", async () => {
	const calls = show([
		row({ id: "t1", subject: "Upload open" }),
		row({ id: "t2", status: "resolved", subject: "Upload resolved" }),
	]);
	await screen.findByText("Upload open");
	fireEvent.change(searchBox(), { target: { value: " Upload " } });
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			q: "Upload",
			queue: "all",
		}),
	);
	// Open / Active keeps the open tickets the search found.
	expect(await screen.findByText("Upload open")).toBeTruthy();
	expect(screen.queryByText("Upload resolved")).toBeNull();
	expect(pressedChips()).toEqual(["Open / Active6"]);
});

it("keeps the preset and search in the address, so coming back restores both", async () => {
	const calls = show(
		[
			row({ id: "t1", subject: "Upload open" }),
			row({ id: "t2", status: "resolved", subject: "Upload resolved" }),
		],
		"/en-US/staff/support?inbox.view=closed&inbox.q=Upload",
	);
	expect(await screen.findByText("Upload resolved")).toBeTruthy();
	expect(screen.queryByText("Upload open")).toBeNull();
	expect(searchBox().value).toBe("Upload");
	expect(inboxQueries(calls)[0]).toEqual({ q: "Upload", queue: "all" });
	expect(pressedChips()).toEqual(["Closed"]);
});

it("clearing the search goes back to the preset's own queue", async () => {
	const calls = show(
		[],
		"/en-US/staff/support?inbox.view=waiting_on_customer&inbox.q=Testdorp",
	);
	await waitFor(() =>
		expect(inboxQueries(calls)[0]).toEqual({ q: "Testdorp", queue: "all" }),
	);
	fireEvent.change(searchBox(), { target: { value: "" } });
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "answered" }),
	);
});

const ORG = "0199a1bd-0000-7000-8000-0000000000c1";

it("filters by organisation from the account card, open and resolved, as a chip that clears", async () => {
	const calls = show([], `/en-US/staff/support?org=${ORG}`, {
		id: ORG,
		name: "Testdorp",
	});
	await waitFor(() =>
		expect(inboxQueries(calls)).toEqual([{ org: ORG, queue: "all" }]),
	);
	expect(await screen.findByText("Organisation: Testdorp")).toBeTruthy();
	expect(
		screen.getByText("All tickets of this organisation, open and resolved."),
	).toBeTruthy();
	expect(pressedChips()).toEqual(["All"]);
	fireEvent.click(screen.getByRole("button", { name: "Clear organisation" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "all" }),
	);
	expect(screen.queryByText("Organisation: Testdorp")).toBeNull();
	expect(pressedChips()).toEqual(["Open / Active6"]);
});

it("renders Insights, and an organisation there opens all its tickets in the inbox", async () => {
	metrics = {
		...metrics,
		by_org: [
			{
				breached_sla: 1,
				open_tickets: 2,
				org_id: ORG,
				org_name: "Testdorp",
				total_tickets: 3,
			},
		],
		by_staff: [
			{
				avg_first_reply_minutes: 30,
				open_count: 1,
				resolved_count: 4,
				staff_name: "Sam Staff",
				staff_user_id: STAFF_ID,
			},
		],
		sla_trend: [{ breached: 1, met: 3, month: "2026-11" }],
	};
	const calls = show([], "/en-US/staff/support?view=insights", {
		id: ORG,
		name: "Testdorp",
	});
	const insights = await screen.findByTestId("support-insights");
	expect(within(insights).getByText("Sam Staff")).toBeTruthy();
	expect(within(insights).getByText("SLA compliance")).toBeTruthy();
	expect(screen.queryByTestId("support-inbox-row")).toBeNull();
	fireEvent.click(within(insights).getByRole("button", { name: /Testdorp/ }));
	await waitFor(async () =>
		expect(at((await current())[0] ?? "")).toEqual({
			"inbox.view": "all",
			org: ORG,
		}),
	);
	expect(await screen.findByText("Organisation: Testdorp")).toBeTruthy();
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ org: ORG, queue: "all" }),
	);
	expect(pressedChips()).toEqual(["All"]);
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
	const rows = await ticketRows();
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
			within(r).getByTestId("support-inbox-row").getAttribute("title"),
			text(r, "support-status"),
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
			"Sam Staff",
		],
		[
			"ada@testdorp.example",
			"Unplaced",
			"Cannot log in",
			"Note: Same bug as #9.",
			"Waiting on dembrane",
			"Kim Staff",
		],
		[
			"Ada Lovelace",
			"Testdorp (unplaced)",
			"Dark mode",
			null,
			"Waiting on dembrane",
			"(Unassigned)",
		],
		[
			"Team only",
			null,
			"Check the invoices",
			"The upload stops at 80%.",
			"Internal",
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
			(r) => within(r).queryByTestId("support-inbox-category")?.textContent,
		),
	).toEqual(["Billing", undefined, undefined, undefined]);
	fireEvent.click(within(rows[0]).getByTestId("support-inbox-subject"));
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/staff/support/t1"]),
	);
});

it("marks a resolved row with a check and no Unassigned tag", async () => {
	show(
		[
			row({
				id: "t1",
				resolved_at: "2026-11-24T12:00:00.000Z",
				status: "resolved",
			}),
			row({ id: "t2", number: 13, subject: "Cannot log in" }),
		],
		"/en-US/staff/support?inbox.view=all",
	);
	await waitFor(() =>
		expect(screen.getAllByTestId("support-inbox-row")).toHaveLength(2),
	);
	const rows = (await ticketRows()).sort((a, b) =>
		(a.textContent ?? "").localeCompare(b.textContent ?? ""),
	);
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

it("opens a ticket over the list, keeping the preset and search", async () => {
	const calls = show(
		[row({ id: "t1" })],
		"/en-US/staff/support?inbox.view=waiting_on_dembrane&inbox.q=Upload",
	);
	const [first] = await screen.findAllByTestId("support-inbox-row");
	fireEvent.click(first);
	expect(await screen.findByRole("list", { name: "Messages" })).toBeTruthy();
	expect(calls.map((c) => c.path)).toContain("/v2/admin/support/tickets/t1");
	const [path] = await current();
	expect(path?.split("?")[0]).toBe("/en-US/staff/support/t1");
	expect(at(path ?? "")).toMatchObject({
		"inbox.q": "Upload",
		"inbox.view": "waiting_on_dembrane",
	});
	// The top bar names the list it came from, and Back to inbox returns to it.
	expect(screen.getByTestId("support-queue-name").textContent).toBe(
		"Search results",
	);
	const close = screen.getByTestId("support-staff-close").getAttribute("href");
	expect(close?.split("?")[0]).toBe("/en-US/staff/support");
	expect(at(close ?? "")).toMatchObject({
		"inbox.q": "Upload",
		"inbox.view": "waiting_on_dembrane",
	});
	// Full-page workspace hides the inbox list while open.
	expect(screen.queryByTestId("support-inbox-row")).toBeNull();
});

it("shows metrics from the inbox, and picking a ticket opens the full-page workspace", async () => {
	show([row({ id: "t1" })], "/en-US/staff/support?queue=all");
	await screen.findAllByTestId("support-inbox-row");
	const toggle = screen.getByRole("button", { name: "All metrics" });
	expect(toggle.getAttribute("aria-pressed")).toBe("false");
	fireEvent.click(toggle);
	await screen.findByRole("complementary", { name: "All metrics" });
	expect(
		screen
			.getByRole("button", { name: "All metrics" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	fireEvent.click(screen.getByRole("button", { name: "All metrics" }));
	await waitFor(() =>
		expect(
			screen.queryByRole("complementary", { name: "All metrics" }),
		).toBeNull(),
	);
	fireEvent.click(screen.getAllByTestId("support-inbox-row")[0] as HTMLElement);
	expect(
		await screen.findByRole("region", { name: "Conversation" }),
	).toBeTruthy();
});

it("opens metrics from an older link that named them as a queue", async () => {
	show([], "/en-US/staff/support?queue=metrics");
	await screen.findByRole("complementary", { name: "All metrics" });
	expect(
		screen
			.getByRole("button", { name: "All metrics" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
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

it("marks the tickets waiting on dembrane with a dot, and shows when each last moved", async () => {
	show([
		row({ id: "t1", waiting_since: ago(26 * HOUR) }),
		row({
			id: "t2",
			number: 13,
			status: "waiting_on_customer",
			waiting_since: null,
		}),
	]);
	const rows = await ticketRows();
	expect(
		rows.map((r) => within(r).queryByTestId("support-inbox-unread") !== null),
	).toEqual([true, false]);
	expect(
		within(rows[0]).getByRole("img", { name: "Waiting on dembrane" }),
	).toBeTruthy();
	expect(screen.getByRole("columnheader", { name: /Updated/ })).toBeTruthy();
});

it("shows the wait clock in the open ticket header and on inbox rows", async () => {
	show(
		[
			row({ id: "t1", waiting_since: ago(2 * HOUR) }),
			row({ id: "t2", number: 13, status: "resolved", waiting_since: null }),
		],
		"/en-US/staff/support/t1?queue=all",
	);
	await screen.findByRole("list", { name: "Messages" });
	expect(screen.getByTestId("support-wait").textContent).toBe("2 h");
	fireEvent.click(screen.getByTestId("support-staff-close"));
	const rows = await ticketRows();
	// Open / Active lists the waiting ticket, with its dot; the resolved one is under Closed.
	expect(rows).toHaveLength(1);
	expect(within(rows[0]).getByTestId("support-inbox-unread")).toBeTruthy();
});

it("filters the loaded tickets by category from the address, leaving the server query alone", async () => {
	const calls = show(
		[
			row({ category: "billing", id: "t1", subject: "Invoice" }),
			row({ category: "problem", id: "t2", subject: "Crash" }),
		],
		`/en-US/staff/support?inbox.filters=${encodeURIComponent(
			JSON.stringify([{ field: "category", operator: "eq", value: "billing" }]),
		)}`,
	);
	expect(await screen.findByText("Invoice")).toBeTruthy();
	expect(screen.queryByText("Crash")).toBeNull();
	expect(inboxQueries(calls)).toEqual([{ queue: "all" }]);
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
const current = async () => [
	(await screen.findByTestId("test-location")).textContent,
];

it("opens the next ticket in the list after a reply, keeping the queue", async () => {
	const calls = show(three(), "/en-US/staff/support/t2?queue=all");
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
		expect(await current()).toEqual(["/en-US/staff/support/t3?queue=all"]),
	);
});

it("moves to the one before after Reply and resolve on the last ticket", async () => {
	const calls = show(three(), "/en-US/staff/support/t3?queue=all");
	await reply("Reply and resolve");
	await waitFor(() => expect(opened(calls)).toContain("t2"));
});

it("goes back to the list when no other ticket is left", async () => {
	show([row({ id: "t1" })], "/en-US/staff/support/t1?queue=all");
	await reply();
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	await waitFor(() => expect(pressedChips()).toEqual(["Open / Active6"]));
});

it("stays on the ticket after an internal note", async () => {
	const calls = show(three(), "/en-US/staff/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	expect(
		screen.queryByRole("checkbox", { name: "Then open the next ticket" }),
	).toBeNull();
	await reply("Add internal note");
	await waitFor(() =>
		expect(calls.filter((c) => c.method === "POST")).toHaveLength(1),
	);
	await waitFor(() =>
		expect(screen.getByLabelText("Message")).toHaveProperty("value", ""),
	);
	expect(opened(calls)).toEqual(["t1"]);
});

it("stays when staff turn it off, and remembers that in this browser", async () => {
	const calls = show(three(), "/en-US/staff/support/t1?queue=all");
	fireEvent.click(
		await screen.findByRole("checkbox", { name: "Then open the next ticket" }),
	);
	await reply();
	await waitFor(() =>
		expect(screen.getByLabelText("Message")).toHaveProperty("value", ""),
	);
	expect(opened(calls)).toEqual(["t1"]);
	cleanup();
	show(three(), "/en-US/staff/support/t1?queue=all");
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
	const calls = show(three(), "/en-US/staff/support/t1?queue=all");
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
	show(three(), "/en-US/staff/support/t2?queue=all");
	await screen.findByTestId("support-ticket-workspace");
	await waitFor(() =>
		expect(
			screen
				.getByRole("link", { name: "Previous ticket" })
				.getAttribute("href"),
		).toBe("/en-US/staff/support/t1?queue=all"),
	);
	expect(
		screen.getByRole("link", { name: "Next ticket" }).getAttribute("href"),
	).toBe("/en-US/staff/support/t3?queue=all");
	cleanup();
	show(three(), "/en-US/staff/support/t1?queue=all");
	await screen.findByTestId("support-ticket-workspace");
	await waitFor(() =>
		expect(
			(
				screen.getByRole("button", {
					name: "Previous ticket",
				}) as HTMLButtonElement
			).disabled,
		).toBe(true),
	);
});

const stepTo = async (
	direction: "Previous ticket" | "Next ticket",
	id: string,
) => {
	const link = await screen.findByRole("link", { name: direction });
	fireEvent.click(link);
	await waitFor(async () =>
		expect(await current()).toEqual([`/en-US/staff/support/${id}?queue=all`]),
	);
};
const box = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
// The composer's own switch, not the rail's tabs.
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

it("keeps each ticket's draft and its mode across other tickets and the list", async () => {
	show(three(), "/en-US/staff/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.change(box(), { target: { value: "Checking the logs." } });
	await stepTo("Next ticket", "t2");
	await waitFor(() => expect(box().value).toBe(""));
	expect(modeShown()).toEqual(["Reply"]);
	fireEvent.change(box(), { target: { value: "Draft for two." } });
	await stepTo("Previous ticket", "t1");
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
	show(three(), "/en-US/staff/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.change(box(), { target: { value: "Checking." } });
	cleanup();
	show(three(), "/en-US/staff/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"Checking.",
	);
	expect(modeShown()).toEqual(["Internal note"]);
});

it("after a reload, says once that a draft's images were not kept", async () => {
	show(three(), "/en-US/staff/support/t1?queue=all");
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
	show(three(), "/en-US/staff/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"See the logs.",
	);
	expect(screen.getByTestId("support-images-lost").textContent).toBe(
		"Your image was not kept when the page reloaded. Add it again.",
	);
	cleanup();
	show(three(), "/en-US/staff/support/t1?queue=all");
	expect(await screen.findByLabelText("Message")).toHaveProperty(
		"value",
		"See the logs.",
	);
	expect(screen.queryByTestId("support-images-lost")).toBeNull();
});

it("keeps a draft's images across tickets, sends them with it, then starts an empty note", async () => {
	const calls = show(three(), "/en-US/staff/support/t1?queue=all");
	fireEvent.click(await screen.findByRole("tab", { name: "Internal note" }));
	fireEvent.paste(box(), { clipboardData: { files: [png("logs.png")] } });
	expect(await screen.findByRole("img", { name: "logs.png" })).toBeTruthy();
	await stepTo("Next ticket", "t2");
	expect(screen.queryByRole("img", { name: "logs.png" })).toBeNull();
	await stepTo("Previous ticket", "t1");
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
	await stepTo("Next ticket", "t2");
	await stepTo("Previous ticket", "t1");
	await waitFor(() => expect(box().value).toBe(""));
	expect(modeShown()).toEqual(["Internal note"]);
	expect(screen.queryByRole("img", { name: "logs.png" })).toBeNull();
});

it("opens the next ticket with K, the previous with J, and goes back with Esc, unless staff are typing", async () => {
	show(three(), "/en-US/staff/support/t2?queue=all");
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/staff/support/t2?queue=all"]),
	);
	await screen.findByLabelText("Message");
	fireEvent.keyDown(document.body, { key: "k" });
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/staff/support/t3?queue=all"]),
	);
	fireEvent.keyDown(document.body, { key: "j" });
	await waitFor(async () =>
		expect(await current()).toEqual(["/en-US/staff/support/t2?queue=all"]),
	);
	fireEvent.keyDown(await screen.findByLabelText("Message"), { key: "k" });
	fireEvent.keyDown(screen.getByLabelText("Message"), { key: "Escape" });
	await new Promise((r) => setTimeout(r, 50));
	expect(await current()).toEqual(["/en-US/staff/support/t2?queue=all"]);
	fireEvent.keyDown(document.body, { key: "Escape" });
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	await waitFor(() => expect(pressedChips()).toEqual(["Open / Active6"]));
});

it("shows the English subject on non-English inbox rows, falling back to the original subject", async () => {
	show([
		{
			...row({ id: "t-fr", number: 21, subject: "Export impossible" }),
			detected_language_code: "fr",
			detected_language_name: "French",
			locale: "fr-FR",
			subject_en: "Cannot export report",
		} as InboxListRow,
		{
			...row({ id: "t-nl", number: 22, subject: "Upload loopt vast" }),
			detected_language_code: null,
			detected_language_name: null,
			locale: "nl-NL",
			subject_en: null,
		} as InboxListRow,
		{
			...row({ id: "t-en", number: 23, subject: "Billing question" }),
			detected_language_code: "en",
			detected_language_name: "English",
			locale: "en-US",
			subject_en: null,
		} as InboxListRow,
	]);
	await screen.findAllByTestId("support-inbox-row");
	expect(
		screen.getAllByTestId("support-inbox-subject").map((s) => s.textContent),
	).toEqual(["Cannot export report", "Upload loopt vast", "Billing question"]);
});

it("refreshes the list and its counts every 30 seconds and when the window gets focus", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const list = [row({ id: "t1", number: 1, subject: "First" })];
	show(list, "/en-US/staff/support?queue=all");
	expect(await screen.findByText("First")).toBeTruthy();
	list.push(row({ id: "t2", number: 2, subject: "Second" }));
	metrics = {
		months: [],
		open: { ...(metrics as { open: object }).open, all: 7 },
	};
	await act(() => vi.advanceTimersByTimeAsync(30_000));
	expect(await screen.findByText("Second")).toBeTruthy();
	await waitFor(() => expect(pressedChips()).toEqual(["Open / Active7"]));
	list.push(row({ id: "t3", number: 3, subject: "Third" }));
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	expect(await screen.findByText("Third")).toBeTruthy();
});

it("counts what it lists under the table, with a floor while more pages wait", async () => {
	show([row({ id: "t1" }), row({ id: "t2" })]);
	await waitFor(() =>
		expect(screen.getByText("Showing 2 tickets")).toBeTruthy(),
	);
	// An older API sends no `next`: nothing more to show, nothing broken.
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
	cleanup();
	show(
		[row({ id: "t1" }), row({ id: "t2" })],
		"/en-US/staff/support?inbox.q=Upload",
	);
	fireEvent.click(
		(await screen.findAllByTestId("support-inbox-row"))[0] as HTMLElement,
	);
	expect((await screen.findByTestId("support-queue-name")).textContent).toBe(
		"Search results",
	);
});

it("says quietly when the counts did not load, and asks again", async () => {
	let fail = true;
	show([], "/en-US/staff/support", null, (c) =>
		fail && c.path.startsWith("/v2/admin/support/metrics")
			? failure()
			: undefined,
	);
	expect(await screen.findByText("The counts did not load.")).toBeTruthy();
	fail = false;
	fireEvent.click(screen.getByRole("button", { name: "Try again" }));
	await waitFor(async () => expect((await stat("Open")).textContent).toBe("6"));
	expect(screen.queryByText("The counts did not load.")).toBeNull();
	await waitFor(() => expect(pressedChips()).toEqual(["Open / Active6"]));
});

it("opens the ticket that followed it once the open ticket has left the list", async () => {
	const list = three();
	const calls = show(list, "/en-US/staff/support/t2?queue=unassigned");
	await screen.findByRole("link", { name: "Next ticket" });
	// Taken by a colleague meanwhile: it leaves Unassigned.
	const queriesBefore = inboxQueries(calls).length;
	list.splice(1, 1);
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await waitFor(() =>
		expect(inboxQueries(calls).length).toBeGreaterThan(queriesBefore),
	);
	await reply();
	await waitFor(() => expect(opened(calls)).toContain("t3"));
	expect(opened(calls)).not.toContain("t1");
});

it("goes back to the list after a reply on a ticket the list never showed", async () => {
	const calls = show(three(), "/en-US/staff/support/t9?queue=all");
	await screen.findByTestId("support-ticket-workspace");
	await waitFor(() => expect(inboxQueries(calls).length).toBeGreaterThan(0));
	await reply();
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(opened(calls)).toEqual(["t9"]);
});

it("steps from where the open ticket was once it has left the list, in the header and with J and K", async () => {
	const list = three();
	const calls = show(list, "/en-US/staff/support/t2?queue=unassigned");
	await screen.findByRole("link", { name: "Next ticket" });
	const queriesBefore = inboxQueries(calls).length;
	list.splice(1, 1);
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await waitFor(() =>
		expect(inboxQueries(calls).length).toBeGreaterThan(queriesBefore),
	);
	expect(
		screen.getByRole("link", { name: "Previous ticket" }).getAttribute("href"),
	).toBe("/en-US/staff/support/t1?queue=unassigned");
	expect(
		screen.getByRole("link", { name: "Next ticket" }).getAttribute("href"),
	).toBe("/en-US/staff/support/t3?queue=unassigned");
	fireEvent.keyDown(document.body, { key: "k" });
	await waitFor(async () =>
		expect(await current()).toEqual([
			"/en-US/staff/support/t3?queue=unassigned",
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
	const calls = show([], "/en-US/staff/support?queue=all", null, (c) =>
		c.path.startsWith("/v2/admin/support/tickets?")
			? pages[new URL(c.path, "http://x").searchParams.get("before") ?? ""]
			: undefined,
	);
	expect(await screen.findByText("Second")).toBeTruthy();
	expect(screen.queryByText("Third")).toBeNull();
	expect(screen.getByText("Showing 2+ tickets")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Show more" }));
	expect(await screen.findByText("Third")).toBeTruthy();
	expect(screen.getByText("First")).toBeTruthy();
	expect(inboxQueries(calls).at(-1)).toEqual({ before: "c2", queue: "all" });
	expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
	expect(screen.getByText("Showing 3 tickets")).toBeTruthy();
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
	show([], "/en-US/staff/support?queue=all", null, (c) =>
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

it("keeps what staff typed while a reply was sending, and sends it as a new message", async () => {
	let release: (t: object) => void = () => {};
	const answer = new Promise<object>((r) => {
		release = r;
	});
	let held = true;
	const calls = show(three(), "/en-US/staff/support/t1?queue=all", null, (c) =>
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
		expect(await current()).toEqual(["/en-US/staff/support/t2?queue=all"]),
	);
	await stepTo("Previous ticket", "t1");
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

it("shows priority and the SLA on each row, and filters the loaded rows by priority", async () => {
	const triage = (priority: string) => ({
		labels: [],
		priority,
		sla_due_at: new Date(Date.now() + 3 * HOUR).toISOString(),
		snoozed_until: null,
	});
	const calls = show(
		[
			row({ id: "t1", subject: "Urgent one" }),
			row({ id: "t2", subject: "Low one" }),
		],
		`/en-US/staff/support?inbox.filters=${encodeURIComponent(
			JSON.stringify([{ field: "priority", operator: "eq", value: "urgent" }]),
		)}`,
		null,
		(c) =>
			c.path.startsWith("/v2/admin/support/tickets-meta?")
				? { tickets: { t1: triage("urgent"), t2: triage("low") } }
				: undefined,
	);
	await waitFor(() =>
		expect(
			screen.getAllByTestId("support-inbox-subject").map((s) => s.textContent),
		).toEqual(["Urgent one"]),
	);
	const [triaged] = await ticketRows();
	expect(within(triaged).getByText("Urgent")).toBeTruthy();
	expect(within(triaged).getByTestId("sla-badge-countdown")).toBeTruthy();
	expect(
		calls.find((c) => c.path.startsWith("/v2/admin/support/tickets-meta?"))
			?.path,
	).toBe("/v2/admin/support/tickets-meta?ticket_ids=t1%2Ct2");
});
