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
} from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { STAFF_COMMAND_PALETTE_OPEN_EVENT } from "@/features/staff/shell";
import { OverviewPanel } from "./OverviewPanel";

const LocationDisplay = () => {
	const location = useLocation();
	return (
		<div data-testid="current-location">
			{location.pathname}
			{location.search}
		</div>
	);
};

function renderOverview(
	policies = [
		"staff:accounts",
		"staff:billing",
		"staff:support",
		"staff:training",
	],
	readOnly: string[] = [],
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "staff",
		is_staff: true,
		staff_policies: policies,
		staff_read_only: readOnly,
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test">
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={["/en-US/staff/overview"]}>
						<OverviewPanel />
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

const MOCK_OVERVIEW = {
	deal_pipeline: [
		{ count: 4, label: "Qualified", stage: "qualified", value_eur: 18000 },
		{ count: 2, label: "Proposal", stage: "proposal", value_eur: 12000 },
	],
	growth: [
		{ deals: 3, label: "Oct", organisations: 6 },
		{ deals: 5, label: "Nov", organisations: 9 },
	],
	kpis: {
		active_organisations: 42,
		certified_practitioners: 19,
		mrr_eur: 14500,
		open_deal_pipeline_eur: 30000,
		open_deals: 6,
		open_triage_items: 7,
		unassigned_tickets: 3,
	},
	support_volume: [
		{ label: "W1", opened: 12, resolved: 10 },
		{ label: "W2", opened: 9, resolved: 11 },
	],
};

const MOCK_BILLING_ROLLUP = {
	accounts: [
		{
			billing_account_id: "acc-1",
			is_active: true,
			org_id: "org-utrecht",
			org_name: "Gemeente Utrecht",
			tier: "changemaker",
			total_forecast_eur: 1500,
		},
		{
			billing_account_id: "acc-2",
			is_active: true,
			org_id: "org-delft",
			org_name: "Gemeente Delft",
			tier: "free",
			total_forecast_eur: 0,
		},
	],
	mrr_eur: 15800,
	rows: [
		{
			approaching_cap: true,
			at_cap: false,
			audio_hours: 18.5,
			audio_hours_included: 20,
			org_id: "org-utrecht",
			org_name: "Gemeente Utrecht",
			tier: "changemaker",
			workspace_id: "ws-1",
			workspace_name: "Civic Lab",
		},
	],
};

describe("OverviewPanel", () => {
	it("loads the overview and billing summary, renders six metrics, charts and quick actions", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/billing-overview")) {
				return new Response(JSON.stringify(MOCK_BILLING_ROLLUP), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			}
			return new Response(JSON.stringify(MOCK_OVERVIEW), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		const paletteListener = vi.fn();
		window.addEventListener(STAFF_COMMAND_PALETTE_OPEN_EVENT, paletteListener);

		renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("staff-overview-panel")).toBeTruthy();
		});

		// Live billing rollup MRR merges cleanly into the 6-cell KPI strip
		await waitFor(() => {
			expect(screen.getByText("€15,800")).toBeTruthy();
		});
		expect(screen.getByText("Monthly recurring revenue")).toBeTruthy();
		expect(screen.getByText("Active organisations")).toBeTruthy();
		expect(screen.getByText("Open deal pipeline")).toBeTruthy();
		expect(screen.getByText("Open triage items")).toBeTruthy();
		expect(screen.getByText("Unassigned tickets")).toBeTruthy();
		expect(screen.getByText("Certified hosts")).toBeTruthy();

		// Analytics headings
		expect(
			screen.getByRole("figure", {
				name: "Support volume: opened vs resolved",
			}),
		).toBeTruthy();
		expect(
			screen.getByRole("figure", { name: "Organisation & deal growth" }),
		).toBeTruthy();
		expect(
			screen.getByRole("figure", { name: "Deal pipeline by stage" }),
		).toBeTruthy();
		expect(screen.getByText("Tier distribution")).toBeTruthy();
		expect(screen.getByText("Accounts approaching cap")).toBeTruthy();
		expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();

		// Click KPI cell -> navigates to /admin/triage
		fireEvent.click(screen.getByRole("button", { name: /Open triage items/i }));
		expect(screen.getByTestId("current-location").textContent).toBe(
			"/en-US/staff/triage",
		);

		// Click stage in StageFunnelBar -> navigates to /admin/deals
		fireEvent.click(screen.getByRole("button", { name: /Qualified: 4/i }));
		expect(screen.getByTestId("current-location").textContent).toBe(
			"/en-US/staff/deals?stage=qualified",
		);

		// Duplicate Search ⌘K button is removed from the quick-actions bar
		expect(screen.queryByRole("button", { name: /Search ⌘K/i })).toBeNull();

		window.removeEventListener(
			STAFF_COMMAND_PALETTE_OPEN_EVENT,
			paletteListener,
		);
	});

	it("requests only the overview for an accounts reader and hides unrelated metrics and edits", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => Response.json(MOCK_OVERVIEW));
		renderOverview(["staff:accounts"], ["staff:accounts"]);
		await screen.findByTestId("staff-overview-panel");
		expect(screen.getByText("Active organisations")).toBeTruthy();
		for (const text of [
			"Monthly recurring revenue",
			"Unassigned tickets",
			"Certified hosts",
			"Tier distribution",
			"Accounts approaching cap",
			"New deal",
			"Provision shared workspace",
		])
			expect(screen.queryByText(text)).toBeNull();
		expect(screen.queryByRole("figure", { name: /Support volume/ })).toBeNull();
		expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual([
			expect.stringMatching(/\/v2\/admin\/overview$/),
		]);
	});

	it("keeps unavailable revenue and usage out of the totals if billing fails", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url) =>
				String(url).endsWith("/billing-overview")
					? Response.json({}, { status: 403 })
					: Response.json(MOCK_OVERVIEW),
			);
		renderOverview();
		await screen.findByTestId("staff-overview-panel");
		expect(
			fetchSpy.mock.calls.map(([url]) => String(url)).join(" "),
		).not.toContain("/billing-rollup");
		expect(screen.queryByText("Monthly recurring revenue")).toBeNull();
		expect(
			screen.queryByText("No accounts approaching their usage cap"),
		).toBeNull();
		expect(screen.getByText("Active organisations")).toBeTruthy();
	});

	it("renders an error state with a retry action when overview fails to load", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ detail: "Unavailable" }), {
				headers: { "Content-Type": "application/json" },
				status: 500,
			}),
		);

		renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("staff-overview-error")).toBeTruthy();
		});
		expect(screen.getByText("Could not load the staff overview.")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => {
			expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
		});
	});
});
