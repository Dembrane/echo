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
import type { ReactNode } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { toast } from "@/components/common/Toaster";
import { theme } from "@/theme";
import { toBackendInvoiceChannelParam } from "./api";
import {
	type AccountRow,
	type BillingInvoicesResponse,
	type BillingMetricsResponse,
	type BillingRollup,
	buildSubscriptionRecords,
	computeInvoicesSummary,
	deriveMetricsFromRollup,
	InvoicesLedgerView,
	normalizeBillingInvoices,
	normalizeBillingMetrics,
	SubscriptionsAnalyticsHeader,
	SubscriptionsDataView,
} from "./index";

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");

	window.matchMedia ??= ((media: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media,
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

function renderWorkbench(
	ui: ReactNode,
	initialEntries = ["/"],
	policies = ["staff:billing", "staff:accounts"],
	readOnly: string[] = [],
) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	qc.setQueryData(["v2", "me"], {
		directus_user_id: "sam",
		is_staff: true,
		staff_policies: policies,
		staff_read_only: readOnly,
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider env="test" theme={theme}>
				<QueryClientProvider client={qc}>
					<MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

const SAMPLE_ACCOUNTS: AccountRow[] = [
	{
		account_scope: "organisation",
		active_workspace_count: 2,
		base_price_eur: 1500,
		billing_account_id: "ba-utrecht",
		external_count: 2,
		is_active: true,
		is_comped: false,
		is_managed: true,
		is_trial: false,
		label: "Gemeente Utrecht",
		observer_count: 5,
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		payment_mode: "offline",
		percent_discount: 10,
		seat_count: 8,
		tier: "changemaker",
		tier_expires_at: "2027-06-01",
		total_forecast_eur: 1550,
		type_discount: "municipal",
		workspace_count: 2,
		workspaces: [
			{
				account_scope: "organisation",
				approaching_cap: false,
				at_cap: true,
				audio_hours: 48.5,
				audio_hours_included: 50,
				base_price_eur: 1500,
				billed_to_team_id: null,
				billed_to_team_name: null,
				billing_account_id: "ba-utrecht",
				billing_period: "yearly",
				downgraded_at: null,
				downgraded_from_tier: null,
				external_count: 2,
				hour_overage_eur: 200,
				hours_pct: 97,
				is_active: true,
				is_partner_owned: false,
				observer_count: 5,
				org_id: "org-utrecht",
				org_is_partner: false,
				org_name: "Gemeente Utrecht",
				over_hours: 5,
				over_seats: 0,
				percent_discount: 10,
				pilot_hard_block: false,
				seat_count: 8,
				seat_overage_eur: 0,
				seats_included: 12,
				tier: "changemaker",
				tier_expires_at: "2027-06-01",
				total_forecast_eur: 1550,
				type_discount: "municipal",
				workspace_admins: [
					{
						display_name: "Sanne Bakker",
						email: "sanne@utrecht.nl",
						user_id: "u-1",
					},
				],
				workspace_id: "ws-utrecht-1",
				workspace_name: "Stadsgesprek 2026",
			},
		],
	},
	{
		account_scope: "workspace",
		active_workspace_count: 1,
		base_price_eur: 0,
		billing_account_id: "ba-trial",
		external_count: 0,
		is_active: true,
		is_comped: false,
		is_managed: false,
		is_trial: true,
		label: "Provincie Gelderland",
		observer_count: 1,
		org_id: "org-gelderland",
		org_name: "Provincie Gelderland",
		payment_mode: "mollie",
		percent_discount: null,
		seat_count: 3,
		tier: "innovator",
		tier_expires_at: "2026-12-20",
		total_forecast_eur: 0,
		type_discount: null,
		workspace_count: 1,
		workspaces: [
			{
				account_scope: "workspace",
				approaching_cap: false,
				at_cap: false,
				audio_hours: 4.0,
				audio_hours_included: 20,
				base_price_eur: 0,
				billed_to_team_id: null,
				billed_to_team_name: null,
				billing_account_id: "ba-trial",
				billing_period: "monthly",
				downgraded_at: null,
				downgraded_from_tier: null,
				external_count: 0,
				hour_overage_eur: 0,
				hours_pct: 20,
				is_active: true,
				is_partner_owned: false,
				observer_count: 1,
				org_id: "org-gelderland",
				org_is_partner: false,
				org_name: "Provincie Gelderland",
				over_hours: 0,
				over_seats: 0,
				percent_discount: null,
				pilot_hard_block: false,
				seat_count: 3,
				seat_overage_eur: 0,
				seats_included: 5,
				tier: "innovator",
				tier_expires_at: "2026-12-20",
				total_forecast_eur: 0,
				type_discount: null,
				workspace_admins: [],
				workspace_id: "ws-gelderland-1",
				workspace_name: "Omgevingsvisie",
			},
		],
	},
	{
		account_scope: "organisation",
		active_workspace_count: 0,
		base_price_eur: 0,
		billing_account_id: "ba-scholarship",
		external_count: 0,
		is_active: false,
		is_comped: true,
		is_managed: false,
		is_trial: false,
		label: "Stichting Helder",
		observer_count: 0,
		org_id: "org-helder",
		org_name: "Stichting Helder",
		payment_mode: null,
		percent_discount: 100,
		seat_count: 2,
		tier: "changemaker",
		tier_expires_at: null,
		total_forecast_eur: 0,
		type_discount: "scholarship",
		workspace_count: 1,
		workspaces: [
			{
				account_scope: "organisation",
				approaching_cap: false,
				at_cap: false,
				audio_hours: 1.5,
				audio_hours_included: 50,
				base_price_eur: 0,
				billed_to_team_id: null,
				billed_to_team_name: null,
				billing_account_id: "ba-scholarship",
				billing_period: null,
				downgraded_at: null,
				downgraded_from_tier: null,
				external_count: 0,
				hour_overage_eur: 0,
				hours_pct: 3,
				is_active: false,
				is_partner_owned: false,
				observer_count: 0,
				org_id: "org-helder",
				org_is_partner: false,
				org_name: "Stichting Helder",
				over_hours: 0,
				over_seats: 0,
				percent_discount: 100,
				pilot_hard_block: false,
				seat_count: 2,
				seat_overage_eur: 0,
				seats_included: 10,
				tier: "changemaker",
				tier_expires_at: null,
				total_forecast_eur: 0,
				type_discount: "scholarship",
				workspace_admins: [],
				workspace_id: "ws-helder-1",
				workspace_name: "Pilot Lab",
			},
		],
	},
];

const SAMPLE_ROLLUP: BillingRollup = {
	account_count: 3,
	accounts: SAMPLE_ACCOUNTS,
	active_account_count: 2,
	active_workspace_count: 3,
	comped_account_count: 1,
	cycle_end_exclusive: "2027-01-01T00:00:00+00:00",
	cycle_start: "2026-12-01T00:00:00+00:00",
	logins_last_30d: 42,
	managed_account_count: 1,
	mrr_eur: 1550,
	rows: SAMPLE_ACCOUNTS.flatMap((a) => a.workspaces),
	total_base_eur: 1350,
	total_forecast_eur: 1550,
	total_overage_eur: 200,
	trial_account_count: 1,
	workspace_count: 4,
};

const SAMPLE_METRICS: BillingMetricsResponse = {
	arr_eur: 18600,
	at_or_near_cap_count: 1,
	by_tier: [
		{ count: 2, mrr_eur: 1550, tier: "changemaker" },
		{ count: 1, mrr_eur: 0, tier: "innovator" },
	],
	comped_account_count: 1,
	forecast_overage_eur: 200,
	managed_account_count: 1,
	monthly_series: [
		{ collected_eur: 1400, invoiced_eur: 1550, month: "Oct" },
		{ collected_eur: 1550, invoiced_eur: 1550, month: "Nov" },
		{ collected_eur: 1200, invoiced_eur: 1750, month: "Dec" },
	],
	mrr_eur: 1550,
	open_invoices_eur: 2450,
	overdue_invoice_count: 1,
	overdue_invoices_eur: 1250,
	paid_account_count: 1,
	paid_last_30d_eur: 3100,
	trial_account_count: 1,
};

const SAMPLE_INVOICES: BillingInvoicesResponse = {
	invoices: [
		{
			amount_eur: 1250,
			billing_account_id: "ba-utrecht",
			channel: "peppol",
			currency: "EUR",
			days_overdue: 14,
			document_id: "doc-inv-1",
			due_at: "2026-11-24",
			exact_id: "EX-9001",
			id: "inv-1",
			invoice_number: "INV-2026-001",
			issued_at: "2026-10-25",
			org_id: "org-utrecht",
			org_name: "Gemeente Utrecht",
			paid_at: null,
			payment_url: null,
			pdf_url: "https://example.test/inv-1.pdf",
			reference: "PO-4410",
			reminded_at: null,
			reminder_count: 0,
			status: "overdue",
		},
		{
			amount_eur: 1200,
			billing_account_id: "ba-trial",
			channel: "mollie",
			currency: "EUR",
			days_overdue: 0,
			document_id: null,
			due_at: "2026-12-28",
			exact_id: null,
			id: "inv-2",
			invoice_number: "INV-2026-002",
			issued_at: "2026-12-01",
			org_id: "org-gelderland",
			org_name: "Provincie Gelderland",
			paid_at: null,
			payment_url: "https://mollie.test/pay/inv-2",
			pdf_url: "https://example.test/inv-2.pdf",
			reference: null,
			reminded_at: null,
			reminder_count: 0,
			status: "open",
		},
		{
			amount_eur: 3100,
			billing_account_id: "ba-utrecht",
			channel: "managed",
			currency: "EUR",
			days_overdue: 0,
			document_id: "doc-inv-3",
			due_at: "2026-11-15",
			exact_id: "EX-8800",
			id: "inv-3",
			invoice_number: "INV-2026-003",
			issued_at: "2026-10-15",
			org_id: "org-utrecht",
			org_name: "Gemeente Utrecht",
			paid_at: "2026-11-25",
			payment_url: null,
			pdf_url: null,
			reference: "PO-4100",
			reminded_at: null,
			reminder_count: 0,
			status: "paid",
		},
	],
	summary: {
		open_eur: 2450,
		overdue_count: 1,
		overdue_eur: 1250,
		paid_30d_eur: 3100,
	},
};

describe("billing api normalizers", () => {
	it("normalizes metrics payloads and derives rollup fallback metrics", () => {
		const normalized = normalizeBillingMetrics({
			approaching_cap_count: 1,
			arr: 24000,
			at_cap_count: 2,
			monthly: [{ collected: 900, invoiced: 1200, month: "Nov" }],
			mrr: 2000,
			paid_accounts: 5,
			tiers: [{ accounts: 3, mrr: 1800, tier: "changemaker" }],
			total_overage_eur: 150,
			trials: 2,
		});
		expect(normalized.mrr_eur).toBe(2000);
		expect(normalized.arr_eur).toBe(24000);
		expect(normalized.at_or_near_cap_count).toBe(3);
		expect(normalized.monthly_series).toHaveLength(1);
		expect(normalized.by_tier[0]).toMatchObject({
			count: 3,
			mrr_eur: 1800,
			tier: "changemaker",
		});

		const derived = deriveMetricsFromRollup(SAMPLE_ROLLUP);
		expect(derived.mrr_eur).toBe(1550);
		expect(derived.arr_eur).toBe(18600);
		expect(derived.paid_account_count).toBe(1);
		expect(derived.at_or_near_cap_count).toBe(1);
	});

	it("normalizes invoices with cents conversion and computes ledger summary", () => {
		const res = normalizeBillingInvoices({
			items: [
				{
					amount_cents: 150000,
					channel: "peppol_e_invoice",
					days_overdue: 5,
					id: "i-1",
					number: "INV-9",
					organisation_id: "org-1",
					organisation_name: "Stad X",
					status: "open",
				},
			],
		});
		expect(res.invoices).toHaveLength(1);
		expect(res.invoices[0].amount_eur).toBe(1500);
		expect(res.invoices[0].channel).toBe("peppol");
		expect(res.invoices[0].status).toBe("overdue");
		expect(res.summary.overdue_count).toBe(1);
		expect(res.summary.overdue_eur).toBe(1500);

		const summary = computeInvoicesSummary(
			SAMPLE_INVOICES.invoices,
			Date.parse("2026-12-08"),
		);
		expect(summary.open_eur).toBe(2450);
		expect(summary.overdue_eur).toBe(1250);
		expect(summary.overdue_count).toBe(1);
		expect(summary.paid_30d_eur).toBe(3100);
	});

	it("aggregates workspace audio hours and seat pools per account", () => {
		const records = buildSubscriptionRecords(SAMPLE_ACCOUNTS);
		expect(records[0].audio_hours).toBe(48.5);
		expect(records[0].audio_hours_included).toBe(50);
		expect(records[0].at_or_near_cap).toBe(true);
		expect(records[0].billable_seats).toBe(10);
		expect(records[0].overage_eur).toBe(200);
	});
});

describe("SubscriptionsAnalyticsHeader", () => {
	it("renders 6-cell StatStrip, Monthly invoiced vs collected chart, and Active accounts by tier funnel with filter clicks", () => {
		const onSelectFilter = vi.fn();
		const onSelectTier = vi.fn();

		renderWorkbench(
			<SubscriptionsAnalyticsHeader
				metrics={SAMPLE_METRICS}
				activeFilter="trials"
				onSelectFilter={onSelectFilter}
				onSelectTier={onSelectTier}
			/>,
		);

		const strip = screen.getByRole("region", {
			name: "Commercial and usage summary",
		});
		expect(within(strip).getByRole("button", { name: /MRR/ })).toBeTruthy();
		expect(within(strip).getByRole("button", { name: /ARR/ })).toBeTruthy();
		expect(
			within(strip).getByRole("button", { name: /Forecast overage/ }),
		).toBeTruthy();
		expect(
			within(strip).getByRole("button", { name: /Paid accounts/ }),
		).toBeTruthy();
		const trialsBtn = within(strip).getByRole("button", { name: /Trials/ });
		expect(trialsBtn.getAttribute("aria-pressed")).toBe("true");
		const capBtn = within(strip).getByRole("button", {
			name: /At or near cap/,
		});

		fireEvent.click(capBtn);
		expect(onSelectFilter).toHaveBeenCalledWith("at_cap");

		fireEvent.click(trialsBtn);
		expect(onSelectFilter).toHaveBeenCalledWith(null);

		expect(screen.getByText("Monthly invoiced vs collected EUR")).toBeTruthy();
		expect(screen.getByText("Active accounts by tier")).toBeTruthy();

		const tierBtns = screen.getAllByRole("button", { name: /Changemaker/ });
		expect(tierBtns.length).toBeGreaterThan(0);
		fireEvent.click(tierBtns[0]);
		expect(onSelectTier).toHaveBeenCalledWith("changemaker");
	});

	it("reads summary.forecast_overage_eur and summary.at_or_near_cap_count from metrics endpoint and falls back to rollup when omitted", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						monthly_revenue: [],
						summary: {
							arr_eur: 14400,
							at_or_near_cap_count: 4,
							comped_accounts: 0,
							forecast_overage_eur: 475,
							managed_accounts: 1,
							mrr_eur: 1200,
							open_invoices_eur: 0,
							overdue_invoices_count: 0,
							overdue_invoices_eur: 0,
							paid_accounts: 3,
							trial_accounts: 1,
						},
						tier_mix: [{ accounts: 3, tier: "guardian", workspaces: 5 }],
					}),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				),
			)
			.mockResolvedValueOnce(
				new Response(
					JSON.stringify({
						monthly_revenue: [],
						summary: {
							arr_eur: 14400,
							comped_accounts: 0,
							managed_accounts: 1,
							mrr_eur: 1200,
							open_invoices_eur: 0,
							overdue_invoices_count: 0,
							overdue_invoices_eur: 0,
							paid_accounts: 3,
							trial_accounts: 1,
						},
						tier_mix: [],
					}),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				),
			);

		renderWorkbench(<SubscriptionsAnalyticsHeader rollup={SAMPLE_ROLLUP} />);

		await waitFor(() => {
			const strip = screen.getByRole("region", {
				name: "Commercial and usage summary",
			});
			expect(within(strip).getByText("€475")).toBeTruthy();
			expect(within(strip).getByText("4")).toBeTruthy();
		});

		cleanup();
		renderWorkbench(<SubscriptionsAnalyticsHeader rollup={SAMPLE_ROLLUP} />);

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledTimes(2);
			const strip = screen.getByRole("region", {
				name: "Commercial and usage summary",
			});
			expect(within(strip).getByText("€200")).toBeTruthy();
		});
	});
});

describe("SubscriptionsDataView", () => {
	it("renders presets, usage meters, EUR forecast footer rollup, and opens SplitDrawer with workspace breakdown and legacy actions slot", () => {
		const onLegacyAction = vi.fn();

		renderWorkbench(
			<SubscriptionsDataView
				rollup={SAMPLE_ROLLUP}
				enableRemoteViews={false}
				renderLegacyActions={(account, closeDrawer) => (
					<button
						type="button"
						onClick={() => {
							onLegacyAction(account.billing_account_id);
							closeDrawer();
						}}
					>
						Manage tier for {account.label}
					</button>
				)}
			/>,
		);

		// All 6 presets exist
		expect(screen.getByRole("button", { name: /All accounts/ })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Approaching or at cap/ }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: /Trials/ })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Managed enterprise/ }),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Scholarships & comped/ }),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Overdue \/ inactive/ }),
		).toBeTruthy();

		// Usage meters render
		expect(
			screen.getByRole("progressbar", { name: "Gemeente Utrecht audio hours" }),
		).toBeTruthy();
		expect(
			screen.getByRole("progressbar", { name: "Gemeente Utrecht seats" }),
		).toBeTruthy();

		// EUR forecast footer sum renders
		const table = screen.getByRole("table");
		expect(table.textContent).toContain("€1,550");

		// Filtering via Trials preset narrows rows
		fireEvent.click(screen.getByRole("button", { name: /Trials/ }));
		expect(screen.getAllByText("Provincie Gelderland").length).toBeGreaterThan(
			0,
		);
		expect(screen.queryByText("Gemeente Utrecht")).toBeNull();

		// Switch back to All accounts and open drawer on Gemeente Utrecht
		fireEvent.click(screen.getByRole("button", { name: /All accounts/ }));
		fireEvent.click(screen.getAllByText("Gemeente Utrecht")[0]);

		const dialog = screen.getByRole("dialog");
		expect(within(dialog).getByText("Stadsgesprek 2026")).toBeTruthy();
		expect(within(dialog).getByText(/Sanne Bakker/)).toBeTruthy();

		// Cap utilization breakdown renders Audio hours, Seats, and Observers (seat-free)
		expect(within(dialog).getByText("Cap utilization")).toBeTruthy();
		expect(within(dialog).getByText("Seats")).toBeTruthy();
		expect(within(dialog).getByText("8 members, 2 external")).toBeTruthy();
		expect(within(dialog).getByText("Observers (seat-free)")).toBeTruthy();
		expect(
			within(dialog).getByText("Do not count toward seat cap"),
		).toBeTruthy();
		expect(
			within(dialog).getByRole("progressbar", {
				name: "Gemeente Utrecht account audio hours",
			}),
		).toBeTruthy();
		expect(
			within(dialog).getByRole("progressbar", {
				name: "Gemeente Utrecht account seats",
			}),
		).toBeTruthy();

		// Use the organisation ID even when several organisations share a name
		const invoicesLink = within(dialog).getByRole("link", {
			name: /View invoices for this organisation/,
		});
		expect(invoicesLink.getAttribute("href")).toBe(
			"/staff/invoices?org_id=org-utrecht",
		);

		const openOrgLink = within(dialog).getByRole("link", {
			name: /Open Organisation 360°/,
		});
		expect(openOrgLink.getAttribute("href")).toBe(
			"/staff/accounts/org-utrecht",
		);

		// Legacy actions slot renders and executes
		const legacyBtn = within(dialog).getByRole("button", {
			name: "Manage tier for Gemeente Utrecht",
		});
		fireEvent.click(legacyBtn);
		expect(onLegacyAction).toHaveBeenCalledWith("ba-utrecht");
	});

	it("renders removable external cross-filter pills, filters with Renewing in 60 days quick filter, and navigates on Shift+Enter", () => {
		const onClearExternalFilter = vi.fn();
		const now = Date.now();
		const in15Days = new Date(now + 15 * 86_400_000).toISOString().slice(0, 10);
		const in180Days = new Date(now + 180 * 86_400_000)
			.toISOString()
			.slice(0, 10);

		const rollupWithDates: BillingRollup = {
			...SAMPLE_ROLLUP,
			accounts: SAMPLE_ACCOUNTS.map((acc) => ({
				...acc,
				tier_expires_at:
					acc.billing_account_id === "ba-trial"
						? in15Days
						: acc.billing_account_id === "ba-utrecht"
							? in180Days
							: null,
			})),
		};

		function LocationProbe() {
			const location = useLocation();
			return <div data-testid="location-probe">{location.pathname}</div>;
		}

		renderWorkbench(
			<div>
				<LocationProbe />
				<SubscriptionsDataView
					rollup={rollupWithDates}
					enableRemoteViews={false}
					externalFilter="trials"
					externalTier="innovator"
					onClearExternalFilter={onClearExternalFilter}
				/>
			</div>,
		);

		// Compact removable pills live inside the toolbar (no extra banner text)
		expect(screen.queryByText("Filtered from summary:")).toBeNull();
		const trialPill = screen.getByRole("button", {
			name: "Clear Trials filter",
		});
		const tierPill = screen.getByRole("button", {
			name: "Clear Tier: Innovator filter",
		});
		expect(trialPill).toBeTruthy();
		expect(tierPill).toBeTruthy();
		fireEvent.click(trialPill);
		expect(onClearExternalFilter).toHaveBeenCalledTimes(1);

		// Quick filter "Renewing in 60 days" keeps only accounts expiring within 60 days
		cleanup();
		renderWorkbench(
			<div>
				<LocationProbe />
				<SubscriptionsDataView
					rollup={rollupWithDates}
					enableRemoteViews={false}
				/>
			</div>,
		);

		fireEvent.click(
			screen.getByRole("button", { name: "Renewing in 60 days" }),
		);
		expect(screen.getAllByText("Provincie Gelderland").length).toBeGreaterThan(
			0,
		);
		expect(screen.queryByText("Gemeente Utrecht")).toBeNull();

		// Focus first row via ArrowDown, then Shift+Enter triggers onOpenFull to the account page
		const table = screen.getByRole("table");
		fireEvent.keyDown(table, { key: "ArrowDown" });
		fireEvent.keyDown(table, { key: "Enter", shiftKey: true });
		expect(screen.getByTestId("location-probe").textContent).toContain(
			"/staff/accounts/org-gelderland",
		);
	});
});

describe("InvoicesLedgerView", () => {
	it("renders top StatStrip, presets, days-overdue danger indicator, EUR total footer, and sends invoice reminders", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					invoice_id: "inv-1",
					ok: true,
					reminder_count: 1,
				}),
				{
					headers: { "Content-Type": "application/json" },
					status: 200,
				},
			),
		);

		renderWorkbench(
			<InvoicesLedgerView data={SAMPLE_INVOICES} enableRemoteViews={false} />,
		);

		// Top StatStrip cells
		const strip = screen.getByRole("region", {
			name: "Invoices ledger summary",
		});
		expect(
			within(strip).getByRole("button", { name: /Open EUR/ }),
		).toBeTruthy();
		expect(
			within(strip).getByRole("button", { name: /Overdue EUR/ }),
		).toBeTruthy();
		expect(
			within(strip).getByRole("button", { name: /Overdue count/ }),
		).toBeTruthy();
		expect(
			within(strip).getByRole("button", { name: /Paid 30d/ }),
		).toBeTruthy();

		// All 6 presets exist
		const presetGroup = screen.getByRole("group", { name: "Preset views" });
		expect(
			within(presetGroup).getByRole("button", { name: /^All/ }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /^Open/ }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /^Overdue/ }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /^Paid/ }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /Peppol & managed/ }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /Mollie online/ }),
		).toBeTruthy();

		// Days-overdue danger badge + EUR total rollup (1250 + 1200 + 3100 = 5550)
		expect(screen.getByText("14d overdue")).toBeTruthy();
		const table = screen.getByRole("table");
		expect(table.textContent).toContain("€5,550");

		// Clicking Overdue preset filters to overdue invoice
		fireEvent.click(
			within(presetGroup).getByRole("button", { name: /^Overdue/ }),
		);
		expect(screen.getByText("INV-2026-001")).toBeTruthy();
		expect(screen.queryByText("INV-2026-003")).toBeNull();

		// Clicking Log reminder POSTs to /api/v2/admin/billing/invoices/:id/remind
		const remindBtn = screen.getByRole("button", { name: "Log reminder" });
		fireEvent.click(remindBtn);

		await waitFor(() => {
			expect(fetchSpy).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/billing/invoices/inv-1/remind"),
				expect.objectContaining({ method: "POST" }),
			);
		});
		await waitFor(() => {
			expect(screen.getByText("Reminder logged")).toBeTruthy();
		});

		// Clicking row opens SplitDrawer with Organisation 360 and invoice document link
		fireEvent.click(screen.getByText("INV-2026-001"));
		const dialog = screen.getByRole("dialog");
		expect(within(dialog).getByText("14 days overdue")).toBeTruthy();
		const docLink = within(dialog).getByRole("link", {
			name: /Open invoice document/,
		});
		expect(docLink.getAttribute("href")).toBe(
			"/staff/accounts/org-utrecht/documents/doc-inv-1",
		);
	});

	it("logs bulk reminders only for selected open/overdue invoices with summary toast feedback", async () => {
		const toastSuccess = vi
			.spyOn(toast, "success")
			.mockImplementation(() => "");
		const toastInfo = vi.spyOn(toast, "info").mockImplementation(() => "");
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
			async (input) =>
				new Response(
					JSON.stringify({
						invoice_id: String(input),
						ok: true,
						reminder_count: 1,
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				),
		);

		renderWorkbench(
			<InvoicesLedgerView data={SAMPLE_INVOICES} enableRemoteViews={false} />,
		);

		// Selecting only a paid invoice skips network calls and shows info toast
		fireEvent.click(screen.getByRole("checkbox", { name: "Select row inv-3" }));
		fireEvent.click(screen.getByRole("button", { name: "Log reminders" }));

		await waitFor(() => {
			expect(toastInfo).toHaveBeenCalledWith(
				"No open or overdue invoices selected.",
			);
		});
		expect(fetchSpy).not.toHaveBeenCalled();

		// Select all rows (1 overdue, 1 open, 1 paid) and trigger bulk action
		fireEvent.click(screen.getByRole("checkbox", { name: "Select all rows" }));
		fireEvent.click(screen.getByRole("button", { name: "Log reminders" }));

		await waitFor(() => {
			expect(fetchSpy).toHaveBeenCalledTimes(2);
		});
		const urls = fetchSpy.mock.calls.map((call) => String(call[0]));
		expect(
			urls.some((u) => u.includes("/v2/admin/billing/invoices/inv-1/remind")),
		).toBe(true);
		expect(
			urls.some((u) => u.includes("/v2/admin/billing/invoices/inv-2/remind")),
		).toBe(true);
		expect(
			urls.some((u) => u.includes("/v2/admin/billing/invoices/inv-3/remind")),
		).toBe(false);

		await waitFor(() => {
			expect(toastSuccess).toHaveBeenCalledWith(
				"Logged 2 reminders (1 skipped).",
			);
		});
	});

	it("maps frontend channel filter managed -> manual and surfaces document_id, payment_url, and reminder_count", async () => {
		expect(toBackendInvoiceChannelParam("managed")).toBe("manual");
		expect(toBackendInvoiceChannelParam("peppol")).toBe("peppol");
		expect(toBackendInvoiceChannelParam("mollie")).toBe("mollie");

		const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Response(
					JSON.stringify({
						invoices: [
							{
								amount_eur: 950,
								channel: "manual",
								currency: "EUR",
								days_overdue: 4,
								document_id: "doc-managed-1",
								due_at: "2026-12-04T00:00:00.000Z",
								id: "doc-managed-1",
								invoice_number: "INV-2026-950",
								issued_at: "2026-11-04T00:00:00.000Z",
								org_id: "org-utrecht",
								org_name: "Gemeente Utrecht",
								paid_at: null,
								payment_url: "https://mollie.test/checkout/tr_950",
								reminded_at: "2026-12-07T09:00:00.000Z",
								reminder_count: 2,
								source: "invoice_document",
								status: "overdue",
							},
						],
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				),
		);

		renderWorkbench(<InvoicesLedgerView enableRemoteViews={false} />, [
			"/staff/billing/invoices?channel=managed",
		]);

		await waitFor(() => {
			expect(fetchSpy).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/billing/invoices?channel=manual"),
				expect.anything(),
			);
		});

		await waitFor(() => {
			expect(screen.getByText("INV-2026-950")).toBeTruthy();
		});

		fireEvent.click(screen.getByText("INV-2026-950"));
		const dialog = screen.getByRole("dialog");
		expect(
			within(dialog).getByText("Reminders logged: 2 (last on 2026-12-07)"),
		).toBeTruthy();
		expect(
			within(dialog)
				.getByRole("link", { name: /Open invoice document/ })
				.getAttribute("href"),
		).toBe("/staff/accounts/org-utrecht/documents/doc-managed-1");
		expect(
			within(dialog)
				.getByRole("link", { name: /Payment link/ })
				.getAttribute("href"),
		).toBe("https://mollie.test/checkout/tr_950");
	});

	it("supports Overdue, Due in 14 days, and Unpaid quick filters and ignores Actions button clicks for peek", async () => {
		const now = Date.now();
		const tenDaysAgo = new Date(now - 10 * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const sevenDaysAhead = new Date(now + 7 * 86_400_000)
			.toISOString()
			.slice(0, 10);

		const dynamicData: BillingInvoicesResponse = {
			...SAMPLE_INVOICES,
			invoices: SAMPLE_INVOICES.invoices.map((inv) => {
				if (inv.id === "inv-1") return { ...inv, due_at: tenDaysAgo };
				if (inv.id === "inv-2") return { ...inv, due_at: sevenDaysAhead };
				return { ...inv, due_at: tenDaysAgo };
			}),
		};

		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ ok: true }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			}),
		);

		renderWorkbench(
			<InvoicesLedgerView data={dynamicData} enableRemoteViews={false} />,
		);

		const presetGroup = screen.getByRole("group", { name: "Preset views" });

		// "Unpaid" shows open + overdue and excludes paid inv-3
		fireEvent.click(screen.getByRole("button", { name: "Unpaid" }));
		expect(screen.getByText("INV-2026-001")).toBeTruthy();
		expect(screen.getByText("INV-2026-002")).toBeTruthy();
		expect(screen.queryByText("INV-2026-003")).toBeNull();
		fireEvent.click(within(presetGroup).getByRole("button", { name: /^All/ }));

		// "Due in 14 days" shows only inv-2 (due in 7 days)
		fireEvent.click(screen.getByRole("button", { name: "Due in 14 days" }));
		expect(screen.getByText("INV-2026-002")).toBeTruthy();
		expect(screen.queryByText("INV-2026-001")).toBeNull();
		fireEvent.click(within(presetGroup).getByRole("button", { name: /^All/ }));

		// "Overdue" checks due_at is_overdue + unpaid status (excludes paid inv-3 even with past due_at)
		fireEvent.click(screen.getByRole("button", { name: "Overdue" }));
		expect(screen.getByText("INV-2026-001")).toBeTruthy();
		expect(screen.queryByText("INV-2026-002")).toBeNull();
		expect(screen.queryByText("INV-2026-003")).toBeNull();

		// Clicking Log reminder button does not open the peek drawer
		fireEvent.click(screen.getByRole("button", { name: "Log reminder" }));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("preserves exact cents, rejects unsafe links and never creates another invoice to mark this one paid", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ status: "paid" }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			}),
		);

		const fractionalAndUnsafe: BillingInvoicesResponse = {
			invoices: [
				{
					amount_eur: 9680.5,
					billing_account_id: "ba-utrecht",
					channel: "peppol",
					currency: "EUR",
					days_overdue: 5,
					document_id: null,
					due_at: "2026-12-01",
					exact_id: "EX-9680",
					id: "inv-cents",
					invoice_number: "INV-2026-9680",
					issued_at: "2026-11-15",
					org_id: "org-utrecht",
					org_name: "Gemeente Utrecht",
					paid_at: null,
					payment_url: "javascript:alert(1)",
					pdf_url: "data:text/html,<script>alert(1)</script>",
					reference: "PO-9680",
					reminded_at: null,
					reminder_count: 0,
					status: "overdue",
				},
			],
			summary: {
				open_eur: 9680.5,
				overdue_count: 1,
				overdue_eur: 9680.5,
				paid_30d_eur: 0,
			},
		};

		renderWorkbench(
			<InvoicesLedgerView
				data={fractionalAndUnsafe}
				enableRemoteViews={false}
			/>,
		);

		// Preserves exact cents instead of rounding to €9,681
		const table = screen.getByRole("table");
		expect(table.textContent).toContain("€9,680.50");

		// Open detail drawer
		fireEvent.click(screen.getByText("INV-2026-9680"));
		const dialog = screen.getByRole("dialog");
		expect(dialog.textContent).toContain("€9,680.50");

		// Unsafe javascript:/data: URLs must NOT be rendered as links
		expect(
			within(dialog).queryByRole("link", { name: /Payment link/ }),
		).toBeNull();
		expect(
			within(dialog).queryByRole("link", { name: /Download PDF/ }),
		).toBeNull();

		expect(
			within(dialog).queryByRole("button", { name: /Mark paid/i }),
		).toBeNull();
		expect(within(table).queryByRole("link", { name: "PDF" })).toBeNull();
		expect(
			fetchSpy.mock.calls.some(([, init]) => init?.method === "POST"),
		).toBe(false);
	});

	it("includes unattached free workspaces in rollup accounts and filters accurately when Free tier is selected", () => {
		const rollupWithFree: BillingRollup = {
			account_count: SAMPLE_ACCOUNTS.length + 1,
			accounts: SAMPLE_ACCOUNTS,
			active_account_count: SAMPLE_ACCOUNTS.length + 1,
			active_workspace_count: 3,
			comped_account_count: 0,
			cycle_end_exclusive: "2027-01-01T00:00:00Z",
			cycle_start: "2026-12-01T00:00:00Z",
			logins_last_30d: 12,
			managed_account_count: 1,
			mrr_eur: 2800,
			rows: [
				...SAMPLE_ACCOUNTS.flatMap((a) => a.workspaces),
				{
					account_scope: "workspace",
					approaching_cap: false,
					at_cap: false,
					audio_hours: 1.5,
					audio_hours_included: 2,
					base_price_eur: 0,
					billed_to_team_id: null,
					billed_to_team_name: null,
					billing_account_id: null,
					billing_period: "monthly",
					downgraded_at: null,
					downgraded_from_tier: null,
					external_count: 0,
					hour_overage_eur: 0,
					hours_pct: 75,
					is_active: true,
					is_partner_owned: false,
					observer_count: 0,
					org_id: "org-free-pilot",
					org_is_partner: false,
					org_name: "Buurtinitiatief Free",
					over_hours: 0,
					over_seats: 0,
					payment_mode: "none",
					percent_discount: null,
					pilot_hard_block: false,
					seat_count: 1,
					seat_overage_eur: 0,
					seats_included: 3,
					tier: "free",
					tier_expires_at: null,
					total_forecast_eur: 0,
					type_discount: null,
					workspace_admins: [],
					workspace_id: "ws-free-1",
					workspace_name: "Buurtinitiatief Free",
				},
			],
			total_base_eur: 2800,
			total_forecast_eur: 3000,
			total_overage_eur: 200,
			trial_account_count: 1,
			workspace_count: 3,
		};

		const derived = deriveMetricsFromRollup(rollupWithFree);
		expect(derived.by_tier.find((item) => item.tier === "free")?.count).toBe(1);

		renderWorkbench(
			<SubscriptionsDataView
				rollup={rollupWithFree}
				externalTier="free"
				enableRemoteViews={false}
			/>,
		);

		expect(screen.queryByText("Paid")).toBeNull();
		expect(screen.getByText("Free tier")).toBeTruthy();
		expect(screen.getAllByText("Buurtinitiatief Free").length).toBeGreaterThan(
			0,
		);
		expect(screen.queryByText("Gemeente Utrecht")).toBeNull();
	});
});
