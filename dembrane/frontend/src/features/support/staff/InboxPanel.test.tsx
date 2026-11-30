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
import type { InboxListRow } from "./api";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { InboxPanel } = await import("./InboxPanel");

beforeAll(setupDom);
afterEach(cleanup);

const metrics = {
	months: [],
	open: { all: 6, mine: 1, unassigned: 4, waiting_on_dembrane: 5 },
};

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
) {
	const calls = fakeApi((c) => {
		if (c.path === "/v2/me") return staffMe;
		if (c.path.startsWith("/v2/admin/support/metrics")) return metrics;
		if (c.path === "/v2/admin/support/staff") return { staff: [] };
		if (c.path.startsWith("/v2/admin/support/tickets/"))
			return staffTicket({ id: c.path.split("/").at(-1) });
		return { org, tickets };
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
			"Mine1",
			"Waiting on dembrane5",
			"All open6",
			"Resolved",
		]),
	);
	expect(pressedChips()).toEqual(["Unassigned4"]);
});

it("shows the queue alone until a ticket opens; opening one adds the conversation and details, and Close returns", async () => {
	show([row({ id: "t1" })], "/en-US/admin/support?queue=all");
	await screen.findAllByTestId("support-inbox-row");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
	expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
	fireEvent.click(screen.getByTestId("support-inbox-row"));
	expect(
		await screen.findByRole("region", { name: "Conversation" }),
	).toBeTruthy();
	expect(screen.getByRole("region", { name: "Details" })).toBeTruthy();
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
	await waitFor(() => expect(text(rows[0], "support-assignee")).toBe("You"));
	expect(
		rows.map((r) => [
			text(r, "support-inbox-who"),
			text(r, "support-inbox-subject"),
			text(r, "support-inbox-preview"),
			text(r, "support-status"),
			within(r).queryByText("Idea") !== null,
			text(r, "support-assignee") ??
				(within(r).queryByText("Unassigned") ? "(Unassigned tag)" : null),
		]),
	).toEqual([
		[
			"Ada Lovelace · Testdorp",
			"#12 Upload stuck",
			"The upload stops at 80%.",
			"Answered",
			false,
			"You",
		],
		[
			"ada@testdorp.example · Unplaced",
			"#13 Cannot log in",
			"Note: Same bug as #9.",
			"Waiting on dembrane",
			false,
			"Kim Staff",
		],
		[
			"Ada Lovelace · Testdorp (unplaced)",
			"#15 Dark mode",
			null,
			"Waiting on dembrane",
			true,
			"(Unassigned tag)",
		],
		[
			"Internal",
			"#14 Check the invoices",
			"The upload stops at 80%.",
			"Internal",
			false,
			"(Unassigned tag)",
		],
	]);
	// The full-width queue has room for where each ticket started.
	expect(within(rows[1]).getByTestId("support-inbox-source").textContent).toBe(
		"Talk to us",
	);
	expect(within(rows[2]).getByTestId("support-inbox-source").textContent).toBe(
		"MCP",
	);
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
	expect(
		(screen.getByRole("textbox", { name: "Search" }) as HTMLInputElement).value,
	).toBe("Upload");
	expect(
		(await screen.findAllByTestId("support-inbox-row"))[0].getAttribute(
			"aria-current",
		),
	).toBe("page");
	expect(inboxQueries(calls).every((q) => q.queue === "mine")).toBe(true);
});

it("shows metrics in place of the ticket, and a picked ticket leaves them", async () => {
	show([row({ id: "t1" })], "/en-US/admin/support/t1");
	await screen.findByRole("list", { name: "Messages" });
	const toggle = screen.getByRole("button", { name: "Metrics" });
	expect(toggle.getAttribute("aria-pressed")).toBe("false");
	fireEvent.click(toggle);
	await waitFor(() =>
		expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull(),
	);
	expect(
		screen
			.getByRole("button", { name: "Metrics" })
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
	await screen.findAllByTestId("support-queue");
	expect(
		screen
			.getByRole("button", { name: "Metrics" })
			.getAttribute("aria-pressed"),
	).toBe("true");
	expect(screen.queryByRole("region", { name: "Conversation" })).toBeNull();
});
