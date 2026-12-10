// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeTriageResponse } from "./api";
import { TriagePanel } from "./TriagePanel";

const LocationDisplay = () => {
	const location = useLocation();
	return (
		<div data-testid="current-location">
			{location.pathname}
			{location.search}
		</div>
	);
};

function renderTriage(initialEntry = "/en-US/staff/triage") {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
		},
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<TriagePanel />
						<LocationDisplay />
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");

	window.matchMedia ??= ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;

	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	} as unknown as typeof ResizeObserver;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const MOCK_TRIAGE_ITEMS = [
	{
		created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
		item_id: "prop-1",
		item_kind: "proposal",
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		payload: { current_tier: "free", proposed_tier: "changemaker" },
		person_email: "maya@utrecht.nl",
		priority: "urgent",
		source: "sam",
		state: "open",
		summary: "Upgrade workspace to Changemaker after signed quote.",
		title: "Upgrade Gemeente Utrecht to Changemaker",
	},
	{
		created_at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
		item_id: "ticket-42",
		item_kind: "ticket",
		org_id: "org-delft",
		org_name: "Gemeente Delft",
		payload: { channel: "email" },
		person_email: "ops@delft.nl",
		priority: "high",
		state: "open",
		summary: "Cannot upload M4A recording from iPad.",
		ticket_id: "ticket-42",
		title: "Audio upload stalled on iPad",
	},
	{
		created_at: new Date(Date.now() - 24 * 3_600_000).toISOString(),
		item_id: "fb-9",
		item_kind: "feedback",
		org_name: "Provincie Noord",
		payload: { rating: "thumbs_down" },
		priority: "normal",
		snoozed_until: new Date(Date.now() + 48 * 3_600_000).toISOString(),
		state: "snoozed",
		summary: "Summary omitted second workshop table.",
		title: "Thumbs down on Ask summary",
	},
];

describe("TriagePanel", () => {
	it("filters by queue StatStrip, supports J/K/E/H/X/Enter keyboard actions, and guards inputs", async () => {
		const posted: Array<{ body: unknown; url: string }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (method === "POST") {
				posted.push({
					body: init?.body ? JSON.parse(String(init.body)) : null,
					url,
				});
				return new Response(JSON.stringify({ ok: true }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			}
			return new Response(JSON.stringify({ items: MOCK_TRIAGE_ITEMS }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		renderTriage();

		await waitFor(() => {
			expect(screen.getByTestId("staff-triage-panel")).toBeTruthy();
		});

		// First open item (proposal) is active in split detail pane
		expect(
			screen.getByText("Upgrade workspace to Changemaker after signed quote."),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Approve proposal" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();

		// Press J to advance to Support ticket #42
		fireEvent.keyDown(window, { key: "j" });
		await waitFor(() => {
			expect(
				screen.getByText("Cannot upload M4A recording from iPad."),
			).toBeTruthy();
		});

		// Deep link points to /admin/support/ticket-42
		const openTicketLink = screen.getByRole("link", { name: "Open ticket" });
		expect(openTicketLink.getAttribute("href")).toBe(
			"/en-US/staff/support/ticket-42",
		);

		// Press Enter focuses first detail action button
		fireEvent.keyDown(window, { key: "Enter" });
		expect(
			screen
				.getByTestId("triage-detail-actions")
				.contains(document.activeElement),
		).toBe(true);

		// Press E marks Done; H snoozes 24h; X dismisses
		fireEvent.keyDown(window, { key: "e" });
		await waitFor(() => {
			expect(
				posted.some((p) => p.url.includes("/triage/ticket/ticket-42/act")),
			).toBe(true);
		});

		fireEvent.keyDown(window, { key: "h" });
		await waitFor(() => {
			expect(
				posted.some(
					(p) =>
						p.url.includes("/triage/ticket/ticket-42/act") &&
						(p.body as { action?: string })?.action === "snooze",
				),
			).toBe(true);
		});

		fireEvent.keyDown(window, { key: "x" });
		await waitFor(() => {
			expect(
				posted.some(
					(p) =>
						p.url.includes("/triage/ticket/ticket-42/act") &&
						(p.body as { action?: string })?.action === "dismiss",
				),
			).toBe(true);
		});

		// Typing J inside search input must NOT change selection
		const callsBeforeInput = posted.length;
		const searchInput = screen.getByLabelText("Search triage items");
		fireEvent.keyDown(searchInput, { key: "e" });
		expect(posted.length).toBe(callsBeforeInput);

		// Press K steps back up to proposal and approves it
		fireEvent.keyDown(window, { key: "k" });
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Approve proposal" }),
			).toBeTruthy();
		});
		fireEvent.click(screen.getByRole("button", { name: "Approve proposal" }));
		await waitFor(() => {
			expect(
				posted.some(
					(p) =>
						p.url.includes("/proposals/prop-1/decide") &&
						(p.body as { decision?: string })?.decision === "approved",
				),
			).toBe(true);
		});

		// Clicking Snoozed queue StatStrip cell filters to snoozed items
		fireEvent.click(screen.getByRole("button", { name: /Snoozed/i }));
		await waitFor(() => {
			expect(
				screen.getByText("Summary omitted second workshop table."),
			).toBeTruthy();
		});
	});

	it("opens Log proposal / task modal and submits POST /v2/admin/proposals", async () => {
		const posted: Array<{ body: unknown; url: string }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			if (init?.method === "POST") {
				posted.push({
					body: init.body ? JSON.parse(String(init.body)) : null,
					url,
				});
				return new Response(JSON.stringify({ id: "prop-new" }), {
					headers: { "Content-Type": "application/json" },
					status: 201,
				});
			}
			return new Response(JSON.stringify({ items: [] }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		renderTriage();

		await waitFor(() => {
			expect(screen.getByTestId("triage-empty-state")).toBeTruthy();
		});

		fireEvent.click(
			screen.getByRole("button", { name: /Log proposal \/ task/i }),
		);

		const titleInput = await screen.findByLabelText(/Title/i);
		fireEvent.change(titleInput, {
			target: { value: "Review partner commission rate" },
		});

		fireEvent.click(screen.getByRole("button", { name: "Create proposal" }));

		await waitFor(() => {
			expect(
				posted.some(
					(p) =>
						p.url.includes("/v2/admin/proposals") &&
						(p.body as { title?: string })?.title ===
							"Review partner commission rate",
				),
			).toBe(true);
		});
	});

	it("separates Customer tasks (item_kind === 'task') from sam proposals and matches counts.task 1:1", async () => {
		const itemsWithTasks = [
			...MOCK_TRIAGE_ITEMS,
			{
				created_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
				href: "/staff/accounts/org-utrecht",
				item_id: "task-101",
				item_kind: "task",
				org_id: "org-utrecht",
				org_name: "Gemeente Utrecht",
				payload: { kind: "billing_details", status: "submitted" },
				priority: "high",
				state: "open",
				summary: "Customer submitted billing details for review.",
				title: "Complete billing details",
			},
			{
				created_at: new Date(Date.now() - 4 * 3_600_000).toISOString(),
				href: "/staff/accounts/org-delft",
				item_id: "task-102",
				item_kind: "task",
				org_id: "org-delft",
				org_name: "Gemeente Delft",
				payload: { kind: "upload", status: "open" },
				priority: "normal",
				state: "open",
				summary: "Waiting on PO attachment.",
				title: "Upload purchase order",
			},
		];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("state=snoozed")) {
				return new Response(
					JSON.stringify({
						items: itemsWithTasks.filter((i) => i.state === "snoozed"),
					}),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					counts: {
						feedback: 0,
						proposal: 1,
						signal: 0,
						snoozed: 1,
						task: 2,
						ticket: 1,
						total_open: 4,
						training: 0,
					},
					items: itemsWithTasks.filter((i) => i.state === "open"),
				}),
				{ headers: { "Content-Type": "application/json" }, status: 200 },
			);
		});

		renderTriage();

		await waitFor(() => {
			expect(screen.getByTestId("staff-triage-panel")).toBeTruthy();
		});

		// Filter to sam proposals: must contain ONLY the 1 proposal, NOT tasks
		fireEvent.click(screen.getByRole("button", { name: /sam proposals/i }));
		const queueList = screen.getByRole("list", { name: "Triage queue items" });
		await waitFor(() => {
			expect(within(queueList).getAllByRole("listitem")).toHaveLength(1);
		});
		expect(
			within(queueList).getByText("Upgrade Gemeente Utrecht to Changemaker"),
		).toBeTruthy();
		expect(
			within(queueList).queryByText("Complete billing details"),
		).toBeNull();

		// Filter to Customer tasks: must contain the 2 tasks matching counts.task 1:1
		fireEvent.click(screen.getByRole("button", { name: /Customer tasks/i }));
		await waitFor(() => {
			expect(within(queueList).getAllByRole("listitem")).toHaveLength(2);
		});
		expect(
			within(queueList).getByText("Complete billing details"),
		).toBeTruthy();
		expect(within(queueList).getByText("Upload purchase order")).toBeTruthy();
		// Customer task detail pane must NOT render proposal Approve/Decline buttons
		expect(
			screen.queryByRole("button", { name: "Approve proposal" }),
		).toBeNull();
	});

	it("reads meta.source, meta.kind, and meta.linked_ticket_id fallbacks in normalizeTriageResponse", () => {
		const normalized = normalizeTriageResponse({
			items: [
				{
					created_at: "2026-12-08T09:00:00.000Z",
					item_id: "prop-meta-1",
					item_kind: "proposal",
					meta: {
						kind: "create_deal",
						linked_ticket_id: "ticket-linked-7",
						source: "sam",
					},
					priority: "high",
					state: "open",
					title: "Propose deal from meta",
				},
			],
		});
		expect(normalized.items).toHaveLength(1);
		expect(normalized.items[0]).toMatchObject({
			proposalKind: "create_deal",
			source: "sam",
			ticketId: "ticket-linked-7",
		});
	});

	it("ignores triage shortcuts when focus is inside a dialog, menu, or listbox", async () => {
		const calls: { method: string; url: string }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(
			async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input.toString();
				const method = (init?.method ?? "GET").toUpperCase();
				calls.push({ method, url });
				if (method === "POST") {
					return new Response(JSON.stringify({ ok: true }), {
						headers: { "Content-Type": "application/json" },
						status: 200,
					});
				}
				return new Response(
					JSON.stringify({
						counts: {
							feedback: 0,
							proposal: 1,
							signal: 0,
							snoozed: 1,
							task: 0,
							ticket: 1,
							total_open: 2,
							training: 0,
						},
						items: MOCK_TRIAGE_ITEMS.filter((i) => i.state === "open"),
					}),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				);
			},
		);

		renderTriage();

		await waitFor(() => {
			expect(screen.getByTestId("staff-triage-panel")).toBeTruthy();
		});

		const menu = document.createElement("div");
		menu.setAttribute("role", "menu");
		const menuItem = document.createElement("button");
		menu.appendChild(menuItem);
		document.body.appendChild(menu);

		try {
			fireEvent.keyDown(menuItem, { bubbles: true, key: "e" });
			fireEvent.keyDown(menuItem, { bubbles: true, key: "h" });
			fireEvent.keyDown(menuItem, { bubbles: true, key: "x" });
			expect(calls.some((c) => c.method === "POST")).toBe(false);
		} finally {
			menu.remove();
		}
	});
});
