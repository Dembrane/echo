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

function show(tickets: InboxRow[], url = "/en-US/admin/support") {
	const calls = fakeApi((c) => (c.path === "/v2/me" ? staffMe : { tickets }));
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

it("searches within the queue", async () => {
	const calls = show([]);
	fireEvent.change(await screen.findByRole("textbox", { name: "Search" }), {
		target: { value: " Testdorp " },
	});
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			q: "Testdorp",
			queue: "unassigned",
		}),
	);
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
	fireEvent.click(screen.getByRole("tab", { name: "Resolved" }));
	await waitFor(() =>
		expect(inboxQueries(calls).at(-1)).toEqual({
			q: "Testdorp",
			queue: "resolved",
		}),
	);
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
