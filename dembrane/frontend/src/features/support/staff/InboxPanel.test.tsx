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
	renderAt,
	STAFF_ID,
	setupDom,
	staffMe,
	staffTicket,
} from "../testing";
import type { InboxRow } from "./api";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { InboxPanel } = await import("./InboxPanel");

beforeAll(setupDom);
afterEach(cleanup);

function show(
	tickets: InboxRow[],
	url = "/en-US/admin/support",
	org: { id: string; name: string } | null = null,
) {
	const calls = fakeApi((c) =>
		c.path === "/v2/me" ? staffMe : { org, tickets },
	);
	renderAt(
		url,
		<Routes>
			<Route path="/:language/admin/:tab" element={<InboxPanel />} />
		</Routes>,
	);
	return calls;
}

const inboxQueries = (calls: Call[]) =>
	calls
		.filter((c) => c.path.startsWith("/v2/admin/support/tickets?"))
		.map((c) =>
			Object.fromEntries(new URL(c.path, "http://x").searchParams.entries()),
		);

it("opens on Unassigned and asks for the queue staff pick", async () => {
	const calls = show([]);
	await waitFor(() =>
		expect(inboxQueries(calls)).toEqual([{ queue: "unassigned" }]),
	);
	fireEvent.click(screen.getByRole("tab", { name: "Mine" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "mine" }),
	);
	fireEvent.click(screen.getByRole("tab", { name: "All open" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "all" }),
	);
});

const selectedTabs = () =>
	screen
		.getAllByRole("tab")
		.filter((tab) => tab.getAttribute("aria-selected") === "true")
		.map((tab) => tab.textContent);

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
	expect(selectedTabs()).toEqual([]);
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

it("leaves the search when staff pick a queue", async () => {
	const calls = show([], "/en-US/admin/support?queue=mine&q=Testdorp");
	fireEvent.click(await screen.findByRole("tab", { name: "Resolved" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "resolved" }),
	);
	expect(
		(screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).value,
	).toBe("");
	expect(selectedTabs()).toEqual(["Resolved"]);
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
	expect(selectedTabs()).toEqual([]);
	fireEvent.click(screen.getByRole("button", { name: "Clear organisation" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "unassigned" }),
	);
	expect(screen.queryByText("Organisation: Testdorp")).toBeNull();
	expect(selectedTabs()).toEqual(["Unassigned"]);
});

it("leaves the organisation when staff pick a queue", async () => {
	const calls = show([], `/en-US/admin/support?org=${ORG}`, {
		id: ORG,
		name: "Testdorp",
	});
	fireEvent.click(await screen.findByRole("tab", { name: "Resolved" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({ queue: "resolved" }),
	);
	expect(screen.queryByText("Organisation: Testdorp")).toBeNull();
});

it("labels each ticket for staff", async () => {
	show([
		staffTicket({
			assignee_user_id: STAFF_ID,
			category: "billing",
			id: "t1",
			status: "waiting_on_customer",
		}),
		staffTicket({
			assignee_name: "Kim Staff",
			assignee_user_id: "0199a1bd-0000-7000-8000-0000000000e2",
			id: "t2",
			number: 13,
			org_id: null,
			org_name: null,
			scope: "unplaced",
			source: "accounts",
			subject: "Cannot log in",
			workspace_id: null,
			workspace_name: null,
		}),
		staffTicket({
			id: "t4",
			kind: "feedback",
			number: 15,
			scope: "unplaced",
			source: "mcp",
			subject: "Dark mode",
			workspace_id: null,
			workspace_name: null,
		}),
		staffTicket({
			id: "t3",
			kind: "internal",
			number: 14,
			org_id: null,
			org_name: null,
			requester_email: null,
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
	const cells = () =>
		rows.map((r) =>
			within(r)
				.getAllByRole("cell")
				.slice(0, 7)
				.map((c) => c.textContent),
		);
	await waitFor(() => expect(cells()[0][6]).toBe("You"));
	expect(cells()).toEqual([
		[
			"#12 Upload stuck",
			"Testdorp",
			"ada@testdorp.example",
			"Support page",
			"Answered",
			"Billing",
			"You",
		],
		[
			"#13 Cannot log in",
			"Unplaced",
			"ada@testdorp.example",
			"Talk to us",
			"Waiting on dembrane",
			"",
			"Kim Staff",
		],
		[
			"#15 Dark mode Idea",
			"Testdorp (unplaced)",
			"ada@testdorp.example",
			"MCP",
			"Waiting on dembrane",
			"",
			"",
		],
		[
			"#14 Check the invoices",
			"Internal",
			"",
			"From dembrane",
			"Internal",
			"",
			"",
		],
	]);
	expect(within(rows[0]).getByRole("link").getAttribute("href")).toBe(
		"/en-US/admin/support/t1",
	);
});

it("marks a resolved row with a check before Resolved", async () => {
	show([
		staffTicket({
			id: "t1",
			resolved_at: "2026-11-24T12:00:00.000Z",
			status: "resolved",
		}),
		staffTicket({ id: "t2", number: 13, subject: "Cannot log in" }),
	]);
	const rows = await screen.findAllByTestId("support-inbox-row");
	expect(
		rows.map((r) => [
			within(r).getAllByRole("cell")[4].textContent,
			within(r).queryByTestId("support-resolved-check") !== null,
		]),
	).toEqual([
		["Resolved", true],
		["Waiting on dembrane", false],
	]);
});

const metrics = {
	months: [
		{
			median_first_response_minutes: 200,
			median_resolve_minutes: 2880,
			month: "2026-11",
			opened: 7,
			resolved: 4,
			top_categories: [
				{ category: null, count: 2 },
				{ category: "billing", count: 1 },
			],
		},
		{
			median_first_response_minutes: null,
			median_resolve_minutes: null,
			month: "2026-10",
			opened: 0,
			resolved: 0,
			top_categories: [],
		},
	],
	open: { all: 6, mine: 1, unassigned: 4, waiting_on_dembrane: 5 },
};

it("shows monthly metrics on a tab after Resolved, asking for no queue", async () => {
	const calls = fakeApi((c) =>
		c.path === "/v2/me"
			? staffMe
			: c.path.startsWith("/v2/admin/support/metrics")
				? metrics
				: { tickets: [] },
	);
	renderAt(
		"/en-US/admin/support",
		<Routes>
			<Route path="/:language/admin/:tab" element={<InboxPanel />} />
		</Routes>,
	);
	const tabs = await screen.findAllByRole("tab");
	expect(tabs.map((tab) => tab.textContent).slice(-2)).toEqual([
		"Resolved",
		"Metrics",
	]);
	fireEvent.click(screen.getByRole("tab", { name: "Metrics" }));
	const rows = await screen.findAllByTestId("support-metrics-row");
	expect(
		rows.map((r) =>
			within(r)
				.getAllByRole("cell")
				.map((c) => c.textContent),
		),
	).toEqual([
		[
			"November 2026",
			"7",
			"4",
			"3 h 20 min",
			"2 d",
			"Not set (2), Billing (1)",
		],
		["October 2026", "0", "0", "None", "None", "None"],
	]);
	expect(screen.getByTestId("support-metrics-open").textContent).toBe(
		"Open now: 6 · Unassigned 4 · Mine 1 · Waiting on dembrane 5",
	);
	expect(
		calls.filter((c) => c.path.startsWith("/v2/admin/support/metrics")),
	).toEqual([
		{
			body: undefined,
			method: "GET",
			path: "/v2/admin/support/metrics?months=6",
		},
	]);
	expect(inboxQueries(calls)).toEqual([{ queue: "unassigned" }]);
	expect(selectedTabs()).toEqual(["Metrics"]);
	expect(
		screen.getByText(
			/Medians count requests only and leave out tickets dembrane opened\./,
		),
	).toBeTruthy();
});
