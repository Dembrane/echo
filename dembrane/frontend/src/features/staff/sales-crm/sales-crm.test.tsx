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
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useUpsertOrgCompliance } from "@/features/staff/org360/api";
import { useProvisionSharedWorkspace } from "@/features/staff/shared-workspaces/api";
import { OrgDataRoomSection } from "@/features/staff/shared-workspaces/OrgDataRoomSection";
import type {
	CustomFieldDef,
	CustomFieldValueRecord,
} from "@/features/staff/views";
import dealDecisions from "@/features/staff/workflows/specs/dealDecisions.feature?raw";
import { runFeature } from "@/features/staff/workflows/specs/runFeature";
import { theme } from "@/theme";
import {
	CRM_DEAL_KIND_LABELS,
	CRM_DEAL_KIND_VALUES,
	CRM_DEAL_STAGE_MAP,
	CRM_DEAL_STAGE_VALUES,
	CRM_DEAL_STAGES,
	type CrmComplianceRecord,
	type CrmDeal,
	type CrmDealDetail,
	type CrmOrganisation,
	type CrmQuote,
	eurToCents,
	formatEurCents,
	isOrgDpaSigned,
	resolveOrgSegment,
	resolveQuoteStatusGroup,
	salesCrmKeys,
	useAttachDocumentToDeal,
	useCreateCrmDeal,
	useUpdateCrmDeal,
} from "./api";
import { DealDetailPage } from "./DealDetailPage";
import { DealsPanel } from "./DealsPanel";
import { NewDealModal } from "./NewDealModal";
import { OrganisationsDirectory } from "./OrganisationsDirectory";
import { QuotesPanel } from "./QuotesPanel";

const SAMPLE_ORGS: CrmOrganisation[] = [
	{
		account_stage: "customer",
		created_at: "2026-02-10T09:00:00Z",
		dpa_signed: true,
		has_open_deal: true,
		has_shared_workspace: true,
		id: "org-utrecht",
		is_customer: true,
		is_partner: false,
		members_count: 14,
		name: "Gemeente Utrecht",
		open_deals_count: 1,
		open_pipeline_cents: 1800000,
		primary_contact_email: "anouk@utrecht.nl",
	},
	{
		account_stage: "prospect",
		created_at: "2026-08-15T11:30:00Z",
		dpa_signed: false,
		has_open_deal: true,
		has_shared_workspace: false,
		id: "org-brabant",
		is_customer: false,
		is_partner: false,
		members_count: 5,
		name: "Provincie Noord-Brabant",
		open_deals_count: 1,
		open_pipeline_cents: 1200000,
		primary_contact_email: "jan@brabant.nl",
	},
	{
		account_stage: null,
		created_at: "2026-11-01T14:00:00Z",
		dpa_signed: false,
		has_open_deal: false,
		has_shared_workspace: false,
		id: "org-helder",
		is_customer: false,
		is_partner: true,
		members_count: 3,
		name: "Stichting Helder",
		open_deals_count: 0,
		open_pipeline_cents: 0,
		status: "partner",
	},
	{
		account_stage: null,
		created_at: "2026-11-28T10:00:00Z",
		dpa_signed: true,
		has_open_deal: false,
		has_shared_workspace: false,
		id: "org-signup",
		is_customer: false,
		is_partner: false,
		members_count: 2,
		name: "Buurtlab Delft",
		open_deals_count: 0,
		open_pipeline_cents: 0,
	},
];

const SAMPLE_DEALS: CrmDeal[] = [
	{
		dpa_signed: true,
		expected_close_date: "2026-12-20",
		expected_value_cents: 1800000,
		id: "deal-1",
		kind: "plan",
		name: "Utrecht annual expansion",
		notes: "Procurement review in progress",
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		owner_email: "jorim@example.test",
		stage: "proposal",
	},
	{
		dpa_signed: false,
		expected_close_date: "2027-01-15",
		expected_value_cents: 1200000,
		id: "deal-2",
		kind: "event",
		name: "Brabant citizens summit",
		org_id: "org-brabant",
		org_name: "Provincie Noord-Brabant",
		stage: "qualified",
	},
	{
		dpa_signed: true,
		expected_close_date: "2026-11-10",
		expected_value_cents: 2400000,
		id: "deal-3",
		kind: "training",
		name: "Delft facilitator cohort",
		org_id: "org-signup",
		org_name: "Buurtlab Delft",
		stage: "won",
	},
];

const SAMPLE_QUOTES: CrmQuote[] = [
	{
		created_at: "2026-11-01T10:00:00Z",
		currency: "EUR",
		deal_id: "deal-1",
		deal_name: "Utrecht annual expansion",
		id: "doc-offer-1",
		kind: "offer",
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		reference: "OFF-2026-041",
		sent_at: "2026-11-05T10:00:00Z",
		status: "sent",
		template: "subscription",
		title: "Utrecht 2027 Enterprise Offer",
		total_cents: 1800000,
	},
	{
		created_at: "2026-10-12T08:00:00Z",
		currency: "EUR",
		deal_id: "deal-3",
		deal_name: "Delft facilitator cohort",
		id: "doc-offer-2",
		kind: "offer",
		org_id: "org-signup",
		org_name: "Buurtlab Delft",
		reference: "OFF-2026-032",
		sent_at: "2026-10-15T09:00:00Z",
		signed_at: "2026-10-20T16:30:00Z",
		status: "signed",
		template: "event",
		title: "Delft Training Offer",
		total_cents: 2400000,
	},
	{
		created_at: "2026-12-01T12:00:00Z",
		currency: "EUR",
		deal_id: null,
		deal_name: null,
		id: "doc-offer-3",
		kind: "offer",
		org_id: "org-brabant",
		org_name: "Provincie Noord-Brabant",
		reference: "OFF-2026-055",
		status: "draft",
		template: "custom",
		title: "Brabant Summit Draft Proposal",
		total_cents: 1200000,
	},
	{
		created_at: "2026-09-01T12:00:00Z",
		currency: "EUR",
		deal_id: null,
		deal_name: null,
		id: "doc-offer-4",
		kind: "offer",
		org_id: "org-helder",
		org_name: "Stichting Helder",
		reference: "OFF-2026-019",
		status: "void",
		template: "subscription",
		title: "Helder Superseded Quote",
		total_cents: 600000,
	},
];

const ORG_CUSTOM_FIELDS: CustomFieldDef[] = [
	{
		archived_at: null,
		field_type: "text",
		id: "cf-sector",
		label: "Sector",
		legacy_property_name: "Sector",
		legacy_source: "attio",
		object_key: "organisation",
		options: [],
		position: 1,
		slug: "sector",
	},
];

const ORG_CUSTOM_VALUES: CustomFieldValueRecord[] = [
	{
		entity_id: "org-utrecht",
		external_ref: "attio:org-utrecht",
		field_id: "cf-sector",
		slug: "sector",
		value: "Municipality",
	},
];

const DEAL_CUSTOM_FIELDS: CustomFieldDef[] = [
	{
		archived_at: null,
		field_type: "text",
		id: "cf-champion",
		label: "Champion",
		legacy_property_name: "Champion",
		legacy_source: "notion",
		object_key: "deal",
		options: [],
		position: 1,
		slug: "champion",
	},
];

const DEAL_CUSTOM_VALUES: CustomFieldValueRecord[] = [
	{
		entity_id: "deal-1",
		external_ref: "notion:deal-1",
		field_id: "cf-champion",
		slug: "champion",
		value: "Anouk de Vries",
	},
];

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	if (!window.matchMedia) {
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: (query: string) => ({
				addEventListener: () => {},
				addListener: () => {},
				dispatchEvent: () => false,
				matches: false,
				media: query,
				onchange: null,
				removeEventListener: () => {},
				removeListener: () => {},
			}),
		});
	}
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function LocationProbe() {
	const location = useLocation();
	return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderWithProviders(
	ui: ReactNode,
	initialEntry = "/en-US/staff/deals",
	readOnly = false,
) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	qc.setQueryData(["v2", "me"], {
		directus_user_id: "staff",
		is_staff: true,
		staff_policies: ["staff:accounts"],
		staff_read_only: readOnly ? ["staff:accounts"] : [],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<QueryClientProvider client={qc}>
				<MantineProvider theme={theme}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<LocationProbe />
						{ui}
					</MemoryRouter>
				</MantineProvider>
			</QueryClientProvider>
		</I18nProvider>,
	);
}

describe("sales-crm helpers", () => {
	it("formats EUR cents and parses EUR strings deterministically", () => {
		expect(formatEurCents(1800000)).toContain("18,000");
		expect(eurToCents("12500.50")).toBe(1250050);
		expect(eurToCents("")).toBeNull();
		expect(resolveOrgSegment(SAMPLE_ORGS[0])).toBe("customer");
		expect(resolveOrgSegment(SAMPLE_ORGS[1])).toBe("pipeline");
		expect(resolveOrgSegment(SAMPLE_ORGS[2])).toBe("partner");
		expect(resolveOrgSegment(SAMPLE_ORGS[3])).toBe("signup");
		expect(isOrgDpaSigned(SAMPLE_ORGS[0])).toBe(true);
		expect(isOrgDpaSigned(SAMPLE_ORGS[1])).toBe(false);
		expect(resolveQuoteStatusGroup("viewed")).toBe("awaiting");
		expect(resolveQuoteStatusGroup("declined")).toBe("void");
	});

	it("defines parked as a non-open neutral stage and consultancy as a deal kind", () => {
		expect(CRM_DEAL_STAGE_VALUES).toContain("parked");
		expect(CRM_DEAL_STAGE_MAP.parked).toEqual({
			color: "gray",
			id: "parked",
			isOpen: false,
			label: "Parked",
			tone: "muted",
		});
		for (const stage of CRM_DEAL_STAGES) {
			expect(CRM_DEAL_STAGE_MAP[stage.id]).toBe(stage);
		}
		expect(CRM_DEAL_STAGE_MAP.won.id).toBe("won");
		expect(CRM_DEAL_STAGE_MAP.lost.id).toBe("lost");
		expect(CRM_DEAL_KIND_VALUES).toContain("consultancy");
		expect(CRM_DEAL_KIND_LABELS.consultancy).toBe("Consultancy");
	});
});

describe("OrganisationsDirectory", () => {
	it("renders StatStrip, presets, custom fields, row navigation, and quick fields drawer", async () => {
		renderWithProviders(
			<Routes>
				<Route
					path="/:language/staff/organisations"
					element={
						<OrganisationsDirectory
							organisations={SAMPLE_ORGS}
							customFields={ORG_CUSTOM_FIELDS}
							customFieldValues={ORG_CUSTOM_VALUES}
							enableRemoteViews={false}
						/>
					}
				/>
				<Route
					path="/:language/staff/accounts/:orgId"
					element={<div data-testid="account-360">Account 360</div>}
				/>
			</Routes>,
			"/en-US/staff/organisations",
		);

		const strip = screen.getByRole("region", {
			name: "Organisation summary metrics",
		});
		expect(within(strip).getByText("Total organisations")).toBeTruthy();
		expect(within(strip).getByText("Active customers")).toBeTruthy();
		expect(within(strip).getByText("Open pipeline")).toBeTruthy();
		expect(within(strip).getByText("Missing DPA")).toBeTruthy();
		expect(within(strip).getByText("Shared workspaces")).toBeTruthy();

		// Dynamic Notion/Attio custom field column is rendered
		expect(screen.getByText("Sector")).toBeTruthy();
		expect(screen.getByText("Municipality")).toBeTruthy();

		// New demo link targets /admin/accounts/new-demo
		const newDemoLink = screen.getByRole("link", { name: /New demo/i });
		expect(newDemoLink.getAttribute("href")).toBe(
			"/en-US/staff/accounts/new-demo",
		);

		// Missing DPA preset filters organisations cleanly
		fireEvent.click(screen.getByRole("button", { name: /Missing DPA/i }));
		expect(screen.getByText("Provincie Noord-Brabant")).toBeTruthy();
		expect(screen.getByText("Stichting Helder")).toBeTruthy();
		expect(screen.queryByText("Gemeente Utrecht")).toBeNull();

		// Switch back to All and open quick custom fields SplitDrawer
		fireEvent.click(screen.getByRole("button", { name: /^All/i }));
		fireEvent.click(
			screen.getByRole("button", {
				name: "Edit custom fields for Gemeente Utrecht",
			}),
		);
		const drawer = await screen.findByTestId("split-drawer");
		expect(within(drawer).getByText("Gemeente Utrecht")).toBeTruthy();
		expect(within(drawer).getByText("Attio")).toBeTruthy();

		// Close drawer, click row to open peek SplitDrawer, then open full account page
		fireEvent.click(within(drawer).getByTestId("split-drawer-close"));
		fireEvent.click(screen.getByText("Gemeente Utrecht"));
		const peekDrawer = await screen.findByTestId("split-drawer");
		expect(within(peekDrawer).getByText("Gemeente Utrecht")).toBeTruthy();
		fireEvent.click(
			within(peekDrawer).getByRole("link", { name: /Open account/i }),
		);
		expect(screen.getByTestId("account-360")).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toBe(
			"/en-US/staff/accounts/org-utrecht",
		);
	});
});

describe("DealsPanel", () => {
	it("defaults to Board layout, switches to Summary with StageFunnelBar, and updates deal in SplitDrawer", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input);
				if (
					url.includes("/v2/admin/crm/deals/deal-1") &&
					init?.method === "PATCH"
				) {
					return new Response(
						JSON.stringify({
							deal: { ...SAMPLE_DEALS[0], stage: "negotiation" },
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				return new Response(JSON.stringify({ deals: SAMPLE_DEALS }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		renderWithProviders(
			<DealsPanel
				deals={SAMPLE_DEALS}
				organisations={SAMPLE_ORGS}
				customFields={DEAL_CUSTOM_FIELDS}
				customFieldValues={DEAL_CUSTOM_VALUES}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/deals",
		);

		// Defaults to Board layout with all 6 stages and won/lost collapsed as terminal
		expect(document.querySelector('[data-stage="prospect"]')).toBeTruthy();
		expect(document.querySelector('[data-stage="qualified"]')).toBeTruthy();
		expect(document.querySelector('[data-stage="proposal"]')).toBeTruthy();
		expect(document.querySelector('[data-stage="negotiation"]')).toBeTruthy();
		const wonStage = document.querySelector('[data-stage="won"]');
		const lostStage = document.querySelector('[data-stage="lost"]');
		expect(wonStage?.getAttribute("data-collapsed")).toBe("true");
		expect(lostStage?.getAttribute("data-collapsed")).toBe("true");

		// Clicking a card opens SplitDrawer with quick edit + Open full deal link
		fireEvent.click(screen.getByText("Utrecht annual expansion"));
		const drawer = await screen.findByTestId("split-drawer");
		const fullDealLinks = within(drawer).getAllByRole("link", {
			name: /Open full deal/i,
		});
		expect(fullDealLinks[0].getAttribute("href")).toBe(
			"/en-US/staff/deals/deal-1",
		);
		expect(within(drawer).getByText("Notion")).toBeTruthy();

		// Quick stage update triggers PATCH /api/v2/admin/crm/deals/deal-1
		const stageSelect = within(drawer).getByLabelText("Stage");
		fireEvent.change(stageSelect, { target: { value: "negotiation" } });
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Save changes" }),
		);

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/crm/deals/deal-1"),
				expect.objectContaining({ method: "PATCH" }),
			);
		});

		// Close drawer and switch to Summary layout via View options popover
		fireEvent.click(within(drawer).getByTestId("split-drawer-close"));
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		fireEvent.click(await screen.findByRole("button", { name: /Layout/i }));
		fireEvent.click(await screen.findByRole("button", { name: "Summary" }));
		expect(screen.getByTestId("deals-summary-view")).toBeTruthy();
		expect(screen.getByText("Pipeline funnel by stage")).toBeTruthy();
		expect(screen.getByText("Stage conversion breakdown")).toBeTruthy();
	});

	it("opens New deal modal with stage prefilled from board lane New button", async () => {
		renderWithProviders(
			<DealsPanel
				deals={SAMPLE_DEALS}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/deals",
		);

		const qualifiedLane = document.querySelector(
			'[data-stage="qualified"]',
		) as HTMLElement;
		expect(qualifiedLane).toBeTruthy();
		fireEvent.click(within(qualifiedLane).getByRole("button", { name: "New" }));

		const dialog = await screen.findByRole("dialog");
		const stageSelect = within(dialog).getByLabelText(
			/Stage/i,
		) as HTMLSelectElement;
		expect(stageSelect.value).toBe("qualified");
		const planType = within(dialog).getByLabelText("Plan type");
		expect(
			within(dialog).getByLabelText("New annual recurring revenue (EUR)"),
		).toBeTruthy();
		fireEvent.change(planType, { target: { value: "renewal" } });
		expect(
			within(dialog).queryByLabelText("New annual recurring revenue (EUR)"),
		).toBeNull();
	});

	it("opens New deal modal and submits POST /api/v2/admin/crm/deals", async () => {
		const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					deal: {
						expected_close_date: "2027-02-01",
						expected_value_cents: 1500000,
						id: "deal-new",
						kind: "partnership",
						name: "New regional pilot",
						org_id: "org-utrecht",
						stage: "qualified",
					},
				}),
				{ headers: { "Content-Type": "application/json" }, status: 201 },
			),
		);

		renderWithProviders(
			<DealsPanel
				deals={SAMPLE_DEALS}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/deals",
		);

		fireEvent.click(screen.getByRole("button", { name: /New deal/i }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Deal name/i), {
			target: { value: "New regional pilot" },
		});
		const create = within(dialog).getByRole("button", {
			name: "Create deal",
		}) as HTMLButtonElement;
		expect(create.disabled).toBe(true);
		fireEvent.change(within(dialog).getByLabelText(/Organisation/i), {
			target: { value: "org-brabant" },
		});
		expect(create.disabled).toBe(false);
		fireEvent.change(within(dialog).getByLabelText(/Kind/i), {
			target: { value: "partnership" },
		});
		expect(within(dialog).queryByLabelText("Plan type")).toBeNull();
		fireEvent.change(within(dialog).getByLabelText(/Stage/i), {
			target: { value: "qualified" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Expected value/i), {
			target: { value: "15000" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Create deal" }),
		);

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/crm/deals"),
				expect.objectContaining({
					body: expect.stringContaining('"org_id":"org-brabant"'),
					method: "POST",
				}),
			);
		});
	});

	it("treats parked deals as non-open, preserves won-vs-negotiation conversion math, and supports consultancy kind", async () => {
		const mixedDeals: CrmDeal[] = [
			{
				created_at: "2026-03-01T10:00:00Z",
				expected_close_date: "2026-10-01",
				expected_value_cents: 1000000,
				id: "deal-neg-1",
				kind: "plan",
				name: "Negotiation Deal A",
				org_id: "org-utrecht",
				org_name: "Gemeente Utrecht",
				owner_name: "Jorim",
				stage: "negotiation",
			},
			{
				created_at: "2026-03-02T10:00:00Z",
				expected_close_date: "2026-10-15",
				expected_value_cents: 1500000,
				id: "deal-neg-2",
				kind: "consultancy",
				name: "Negotiation Consultancy B",
				org_id: "org-brabant",
				org_name: "Provincie Noord-Brabant",
				owner_name: "Jorim",
				stage: "negotiation",
			},
			{
				created_at: "2026-03-03T10:00:00Z",
				expected_close_date: null,
				expected_value_cents: 9000000,
				id: "deal-parked-1",
				kind: "consultancy",
				name: "Parked Advisory Retainer",
				org_id: "org-brabant",
				org_name: "Provincie Noord-Brabant",
				owner_name: "Jorim",
				stage: "parked",
			},
			{
				created_at: "2026-03-04T10:00:00Z",
				expected_close_date: "2026-09-01",
				expected_value_cents: 2000000,
				id: "deal-won-1",
				kind: "plan",
				name: "Won Municipal Rollout",
				org_id: "org-utrecht",
				org_name: "Gemeente Utrecht",
				owner_name: "Jorim",
				stage: "won",
			},
		];

		renderWithProviders(
			<DealsPanel
				deals={mixedDeals}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/deals",
		);

		// Parked lane starts collapsed as non-open alongside won/lost
		const parkedLane = document.querySelector('[data-stage="parked"]');
		expect(parkedLane?.getAttribute("data-collapsed")).toBe("true");

		// Top summary strip excludes the €90,000 parked deal from open deals & open pipeline
		const topStrip = screen.getByRole("region", {
			name: "Deals pipeline metrics",
		});
		expect(within(topStrip).getByText("2")).toBeTruthy();
		expect(within(topStrip).getByText("€25,000")).toBeTruthy();
		expect(within(topStrip).getByText("1 won · 0 lost")).toBeTruthy();

		// Parked preset exists and shows count 1
		const presetGroup = screen.getByRole("group", { name: "Preset views" });
		expect(
			within(presetGroup).getByRole("button", { name: /Parked/i }),
		).toBeTruthy();

		// Switch to Summary layout to verify stage conversion math (won compares against negotiation, not parked)
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		fireEvent.click(await screen.findByRole("button", { name: /Layout/i }));
		fireEvent.click(await screen.findByRole("button", { name: "Summary" }));

		const summary = screen.getByTestId("deals-summary-view");
		const rows = within(summary).getAllByRole("row");
		const parkedRow = rows.find((row) =>
			within(row).queryByText("Parked"),
		) as HTMLElement;
		const wonRow = rows.find((row) =>
			within(row).queryByText("Won"),
		) as HTMLElement;
		expect(parkedRow).toBeTruthy();
		expect(wonRow).toBeTruthy();
		expect(within(parkedRow).getAllByText("-").length).toBeGreaterThan(0);
		// 1 won / 2 negotiation = 50% (NOT 1 / 1 parked = 100%)
		expect(within(wonRow).getByText("50%")).toBeTruthy();

		// New deal modal supports selecting consultancy kind and parked stage
		fireEvent.click(screen.getByRole("button", { name: /New deal/i }));
		const dialog = await screen.findByRole("dialog", { name: /New deal/i });
		const kindSelect = within(dialog).getByLabelText(
			/Kind/i,
		) as HTMLSelectElement;
		const stageSelect = within(dialog).getByLabelText(
			/Stage/i,
		) as HTMLSelectElement;
		fireEvent.change(kindSelect, { target: { value: "consultancy" } });
		fireEvent.change(stageSelect, { target: { value: "parked" } });
		expect(kindSelect.value).toBe("consultancy");
		expect(stageSelect.value).toBe("parked");
	});
});

describe("DealDetailPage", () => {
	it("renders parked stage and consultancy kind cleanly in DealDetailPage stepper", async () => {
		const parkedConsultancyDeal: CrmDealDetail = {
			...SAMPLE_DEALS[0],
			billing_complete: true,
			compliance_gate: {
				billing_complete: true,
				dpa_signed: true,
				offer_signed: false,
				ready: false,
			},
			compliance_records: [],
			id: "deal-parked-detail",
			kind: "consultancy",
			name: "Advisory Pilot Hold",
			organisation: {
				account_stage: "prospect",
				billing_complete: true,
				dpa_signed: true,
				id: "org-utrecht",
				name: "Gemeente Utrecht",
			},
			quotes: [],
			stage: "parked",
			unattached_documents: [],
		};

		renderWithProviders(
			<DealDetailPage
				dealId="deal-parked-detail"
				deal={parkedConsultancyDeal}
			/>,
			"/en-US/staff/deals/deal-parked-detail",
		);

		expect(screen.getAllByText("Consultancy").length).toBeGreaterThan(0);
		const stepper = screen.getByTestId("deal-stage-progression");
		const parkedButton = within(stepper).getByRole("button", {
			name: "Parked",
		});
		expect(parkedButton.getAttribute("aria-pressed")).toBe("true");
		expect(parkedButton.getAttribute("data-active")).toBe("true");
		// No open stage is marked as passed when parked
		const prospectButton = within(stepper).getByRole("button", {
			name: "Prospect",
		});
		expect(prospectButton.querySelector("svg")).toBeNull();
	});
	it("renders RecordPage 360 with StatStrip, Overview edit, Quotes attach, Compliance tab, and CustomFieldsSection", async () => {
		const detail: CrmDealDetail = {
			...SAMPLE_DEALS[0],
			billing_complete: true,
			compliance_gate: {
				billing_complete: true,
				dpa_signed: true,
				offer_signed: false,
				ready: false,
			},
			compliance_records: [
				{
					document_id: "doc-dpa-1",
					expires_at: "2027-12-31",
					framework: "DPA",
					id: "comp-1",
					owner_email: "legal@utrecht.nl",
					status: "signed",
				},
			],
			organisation: {
				account_stage: "customer",
				billing_complete: true,
				dpa_signed: true,
				id: "org-utrecht",
				name: "Gemeente Utrecht",
			},
			quotes: [SAMPLE_QUOTES[0]],
			unattached_documents: [{ ...SAMPLE_QUOTES[2], org_id: "org-utrecht" }],
		};

		const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					document: {
						...SAMPLE_QUOTES[2],
						deal_id: "deal-1",
						org_id: "org-utrecht",
					},
				}),
				{ headers: { "Content-Type": "application/json" }, status: 200 },
			),
		);

		renderWithProviders(
			<DealDetailPage
				deal={detail}
				customFields={DEAL_CUSTOM_FIELDS}
				customFieldValues={DEAL_CUSTOM_VALUES}
			/>,
			"/en-US/staff/deals/deal-1",
		);

		const strip = screen.getByRole("region", { name: "Deal summary metrics" });
		expect(within(strip).getByText("Expected value")).toBeTruthy();
		expect(within(strip).getByText("Attached quotes")).toBeTruthy();
		expect(within(strip).getByText("Compliance gate")).toBeTruthy();

		// Right rail CustomFieldsSection
		expect(screen.getByText("Champion")).toBeTruthy();
		expect(screen.getByText("Notion")).toBeTruthy();

		// Switch to Quotes & documents tab and attach a document
		fireEvent.click(screen.getByRole("tab", { name: /Quotes & documents/i }));
		expect(screen.getByText("Utrecht 2027 Enterprise Offer")).toBeTruthy();
		const attachButton = screen.getByRole("button", {
			name: /Attach document/i,
		}) as HTMLButtonElement;
		expect(attachButton.disabled).toBe(true);
		fireEvent.change(screen.getByLabelText(/Organisation document/i), {
			target: { value: "doc-offer-3" },
		});
		expect(
			screen.getByRole("link", { name: "Check document" }).getAttribute("href"),
		).toMatch(/org-utrecht\/documents\/doc-offer-3$/);
		fireEvent.click(attachButton);

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining(
					"/v2/admin/crm/documents/doc-offer-3/attach-deal",
				),
				expect.objectContaining({ method: "POST" }),
			);
		});

		// Switch to Closing compliance tab
		fireEvent.click(screen.getByRole("tab", { name: /Closing compliance/i }));
		expect(
			screen.getByText("Data processing agreement (DPA) signed"),
		).toBeTruthy();
		expect(screen.getByText("legal@utrecht.nl")).toBeTruthy();
	});

	it("mounts OrgDataRoomSection in the Shared workspace & data room tab and supports stage progression and Mark lost", async () => {
		const detail: CrmDealDetail = {
			...SAMPLE_DEALS[0],
			compliance_gate: {
				billing_complete: true,
				dpa_signed: true,
				offer_signed: true,
				ready: true,
			},
			organisation: {
				account_stage: "customer",
				billing_complete: true,
				dpa_signed: true,
				id: "org-utrecht",
				name: "Gemeente Utrecht",
			},
			quotes: [SAMPLE_QUOTES[0]],
			unattached_documents: [],
		};

		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input);
				if (url.includes("/v2/admin/orgs/org-utrecht/shared-workspace")) {
					return new Response(
						JSON.stringify({
							conversations: [],
							members: [],
							org_id: "org-utrecht",
							org_name: "Gemeente Utrecht",
							projects: [],
							provisioned: true,
							room_items: [
								{
									created_at: "2026-11-20T10:00:00Z",
									created_by: "jorim@example.test",
									deal_id: "deal-1",
									description: "Enterprise security pack",
									external_url: "https://papermark.io/view/utrecht-pack",
									id: "room-item-1",
									kind: "document",
									last_viewed_at: "2026-12-01T14:00:00Z",
									last_viewed_by_email: "anouk@utrecht.nl",
									org_id: "org-utrecht",
									pinned: true,
									position: 0,
									target_id: null,
									title: "Security and ISO pack",
									view_count: 3,
									view_events: [],
									visible_to_client: true,
								},
							],
							total_views: 3,
							view_events: [],
							workspace: {
								created_at: "2026-10-01T09:00:00Z",
								id: "ws-shared-utrecht",
								name: "dembrane x Gemeente Utrecht",
							},
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				if (
					url.includes("/v2/admin/crm/deals/deal-1") &&
					init?.method === "PATCH"
				) {
					const parsed = JSON.parse(String(init.body ?? "{}")) as {
						stage?: CrmDeal["stage"];
					};
					return new Response(
						JSON.stringify({
							deal: { ...detail, stage: parsed.stage ?? detail.stage },
						}),
						{ headers: { "Content-Type": "application/json" }, status: 200 },
					);
				}
				return new Response(JSON.stringify({}), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		renderWithProviders(
			<DealDetailPage
				deal={detail}
				customFields={DEAL_CUSTOM_FIELDS}
				customFieldValues={DEAL_CUSTOM_VALUES}
			/>,
			"/en-US/staff/deals/deal-1",
		);

		// All four Deal 360 tabs are visible
		expect(screen.getByRole("tab", { name: /Overview/i })).toBeTruthy();
		expect(
			screen.getByRole("tab", { name: /Quotes & documents/i }),
		).toBeTruthy();
		const dataRoomTab = screen.getByRole("tab", {
			name: /Shared workspace & data room/i,
		});
		expect(dataRoomTab).toBeTruthy();
		expect(
			screen.getByRole("tab", { name: /Closing compliance/i }),
		).toBeTruthy();

		// Switching to Shared workspace & data room mounts OrgDataRoomSection with orgId and dealId
		fireEvent.click(dataRoomTab);
		expect(await screen.findByTestId("org-data-room-section")).toBeTruthy();
		expect(await screen.findByText("Security and ISO pack")).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledWith(
			expect.stringContaining(
				"/v2/admin/orgs/org-utrecht/shared-workspace?deal_id=deal-1",
			),
			expect.anything(),
		);

		// Stage progression bar advances stage with 1 click
		const stageGroup = screen.getByRole("group", {
			name: "Deal stage progression",
		});
		fireEvent.click(
			within(stageGroup).getByRole("button", { name: "Negotiation" }),
		);
		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/crm/deals/deal-1"),
				expect.objectContaining({
					body: JSON.stringify({ stage: "negotiation" }),
					method: "PATCH",
				}),
			);
		});

		// 1-click Mark lost sends PATCH with stage "lost"
		fireEvent.click(screen.getByRole("button", { name: "Mark lost" }));
		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/crm/deals/deal-1"),
				expect.objectContaining({
					body: JSON.stringify({ stage: "lost" }),
					method: "PATCH",
				}),
			);
		});
	});

	it("warns on unsigned DPA when marking won and allows staff override", async () => {
		const unsignedDetail: CrmDealDetail = {
			...SAMPLE_DEALS[1],
			compliance_gate: {
				billing_complete: true,
				dpa_signed: false,
				offer_signed: true,
				ready: false,
			},
			organisation: {
				account_stage: "prospect",
				billing_complete: true,
				dpa_signed: false,
				id: "org-brabant",
				name: "Provincie Noord-Brabant",
			},
			quotes: [],
			unattached_documents: [],
		};

		const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(
				JSON.stringify({
					deal: { ...unsignedDetail, stage: "won" },
				}),
				{ headers: { "Content-Type": "application/json" }, status: 200 },
			),
		);

		renderWithProviders(
			<DealDetailPage
				deal={unsignedDetail}
				customFields={[]}
				customFieldValues={[]}
			/>,
			"/en-US/staff/deals/deal-2",
		);

		// Clicking Mark won opens unsigned DPA warning instead of patching immediately
		fireEvent.click(screen.getByRole("button", { name: "Mark won" }));
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText(/data processing agreement/i)).toBeTruthy();
		expect(fetchMock).not.toHaveBeenCalledWith(
			expect.stringContaining("/v2/admin/crm/deals/deal-2"),
			expect.objectContaining({ method: "PATCH" }),
		);

		// Staff override confirms and patches stage to "won"
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Mark won anyway" }),
		);
		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				expect.stringContaining("/v2/admin/crm/deals/deal-2"),
				expect.objectContaining({
					body: JSON.stringify({ stage: "won" }),
					method: "PATCH",
				}),
			);
		});
	});
});

describe("QuotesPanel", () => {
	it("renders presets, EUR footer rollup, Deal and Org links, and 1-click document link", () => {
		renderWithProviders(
			<QuotesPanel quotes={SAMPLE_QUOTES} enableRemoteViews={false} />,
			"/en-US/staff/quotes",
		);

		// Presets
		expect(screen.getByRole("button", { name: /All quotes/i })).toBeTruthy();
		expect(screen.getByRole("button", { name: /Draft/i })).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /Sent \/ awaiting signature/i }),
		).toBeTruthy();
		const signedPresetButton = screen.getByRole("button", {
			name: /Signed\s*1/i,
		});
		expect(signedPresetButton).toBeTruthy();
		expect(screen.getByRole("button", { name: /Void/i })).toBeTruthy();

		// Footer total EUR rollup (18,000 + 24,000 + 12,000 + 6,000 = 60,000)
		const tfoot = document.querySelector("tfoot");
		expect(tfoot?.textContent).toContain("60,000");

		// Links to Org 360, Deal 360, and StaffDocumentRoute
		const orgLink = screen.getByRole("link", { name: "Gemeente Utrecht" });
		expect(orgLink.getAttribute("href")).toBe(
			"/en-US/staff/accounts/org-utrecht",
		);
		const dealLink = screen.getByRole("link", {
			name: "Utrecht annual expansion",
		});
		expect(dealLink.getAttribute("href")).toBe("/en-US/staff/deals/deal-1");

		const openButtons = screen.getAllByRole("link", { name: /^Open$/i });
		expect(openButtons[0].getAttribute("href")).toBe(
			"/en-US/staff/accounts/org-utrecht/documents/doc-offer-1",
		);

		// Quick filters render and filter by status
		const needsSignaturePill = screen.getByRole("button", {
			name: "Needs signature",
		});
		expect(
			screen.getByRole("button", { name: "Expiring in 14 days" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Expired" })).toBeTruthy();
		fireEvent.click(needsSignaturePill);
		expect(screen.getByText("Utrecht 2027 Enterprise Offer")).toBeTruthy();
		expect(screen.queryByText("Delft Training Offer")).toBeNull();
		fireEvent.click(needsSignaturePill);

		// Filter to Signed preset
		fireEvent.click(signedPresetButton);
		expect(screen.getByText("Delft Training Offer")).toBeTruthy();
		expect(screen.queryByText("Brabant Summit Draft Proposal")).toBeNull();

		// Clicking a quote row opens the document page
		fireEvent.click(screen.getByText("Delft Training Offer"));
		expect(screen.getByTestId("location-probe").textContent).toBe(
			"/en-US/staff/accounts/org-signup/documents/doc-offer-2",
		);
	});
});

describe("NewDealModal, OrgDataRoomSection ordering, and cross-query invalidations", () => {
	it("only resets NewDealModal fields on false->true open transitions and preserves user edits across background refetches", async () => {
		const onClose = vi.fn();
		const queryClient = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		const { rerender } = render(
			<I18nProvider i18n={i18n}>
				<MantineProvider theme={theme}>
					<QueryClientProvider client={queryClient}>
						<NewDealModal
							opened={true}
							onClose={onClose}
							organisations={[]}
							defaultStage="prospect"
						/>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);

		const dialog = await screen.findByRole("dialog");
		const nameInput = within(dialog).getByLabelText(
			/Deal name/i,
		) as HTMLInputElement;
		const stageSelect = within(dialog).getByLabelText(
			/Stage/i,
		) as HTMLSelectElement;

		fireEvent.change(nameInput, { target: { value: "Draft pilot deal" } });
		fireEvent.change(stageSelect, { target: { value: "negotiation" } });

		// Loading the options keeps the draft intact and leaves the choice to the user.
		rerender(
			<I18nProvider i18n={i18n}>
				<MantineProvider theme={theme}>
					<QueryClientProvider client={queryClient}>
						<NewDealModal
							opened={true}
							onClose={onClose}
							organisations={[...SAMPLE_ORGS]}
							defaultStage="prospect"
						/>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);

		expect(nameInput.value).toBe("Draft pilot deal");
		expect(stageSelect.value).toBe("negotiation");
		const orgSelect = within(dialog).getByLabelText(
			/Organisation/i,
		) as HTMLSelectElement;
		expect(orgSelect.value).toBe("");

		// User changes selected organisation, then background refetch produces a new array reference
		fireEvent.change(orgSelect, { target: { value: "org-brabant" } });
		rerender(
			<I18nProvider i18n={i18n}>
				<MantineProvider theme={theme}>
					<QueryClientProvider client={queryClient}>
						<NewDealModal
							opened={true}
							onClose={onClose}
							organisations={SAMPLE_ORGS.map((o) => ({ ...o }))}
							defaultStage="prospect"
						/>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);

		expect(nameInput.value).toBe("Draft pilot deal");
		expect(stageSelect.value).toBe("negotiation");
		expect(orgSelect.value).toBe("org-brabant");

		// Closing (false) and reopening (true) resets the form
		rerender(
			<I18nProvider i18n={i18n}>
				<MantineProvider theme={theme}>
					<QueryClientProvider client={queryClient}>
						<NewDealModal
							opened={false}
							onClose={onClose}
							organisations={SAMPLE_ORGS}
							defaultStage="prospect"
						/>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);
		rerender(
			<I18nProvider i18n={i18n}>
				<MantineProvider theme={theme}>
					<QueryClientProvider client={queryClient}>
						<NewDealModal
							opened={true}
							onClose={onClose}
							organisations={SAMPLE_ORGS}
							defaultStage="prospect"
						/>
					</QueryClientProvider>
				</MantineProvider>
			</I18nProvider>,
		);

		const reopenedDialog = await screen.findByRole("dialog");
		expect(
			(within(reopenedDialog).getByLabelText(/Deal name/i) as HTMLInputElement)
				.value,
		).toBe("");
		expect(
			(within(reopenedDialog).getByLabelText(/Stage/i) as HTMLSelectElement)
				.value,
		).toBe("prospect");
	});

	it("assigns clean sequential positions (0, 1, 2, ...) when reordering room items that all start at position = 0", async () => {
		const patches: Array<{ url: string; body: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "PATCH") {
				patches.push({
					body: init?.body ? JSON.parse(String(init.body)) : undefined,
					url,
				});
				return new Response(JSON.stringify({ ok: true }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			}
			return new Response(
				JSON.stringify({
					conversations: [],
					members: [],
					org_id: "org-utrecht",
					org_name: "Gemeente Utrecht",
					projects: [],
					provisioned: true,
					room_items: [
						{
							created_at: "2026-12-01T10:00:00Z",
							description: null,
							external_url: "https://example.test/a",
							id: "item-zero-a",
							kind: "link",
							last_viewed_at: null,
							last_viewed_by_email: null,
							org_id: "org-utrecht",
							pinned: true,
							position: 0,
							target_id: null,
							title: "Zero Item Alpha",
							view_count: 0,
							visible_to_client: true,
						},
						{
							created_at: "2026-12-01T10:01:00Z",
							description: null,
							external_url: "https://example.test/b",
							id: "item-zero-b",
							kind: "link",
							last_viewed_at: null,
							last_viewed_by_email: null,
							org_id: "org-utrecht",
							pinned: true,
							position: 0,
							target_id: null,
							title: "Zero Item Beta",
							view_count: 0,
							visible_to_client: true,
						},
						{
							created_at: "2026-12-01T10:02:00Z",
							description: null,
							external_url: "https://example.test/c",
							id: "item-zero-c",
							kind: "link",
							last_viewed_at: null,
							last_viewed_by_email: null,
							org_id: "org-utrecht",
							pinned: true,
							position: 0,
							target_id: null,
							title: "Zero Item Gamma",
							view_count: 0,
							visible_to_client: true,
						},
					],
					total_views: 0,
					view_events: [],
					workspace: {
						created_at: "2026-12-01T09:00:00Z",
						id: "ws-utrecht",
						name: "dembrane x Gemeente Utrecht",
					},
				}),
				{ headers: { "Content-Type": "application/json" }, status: 200 },
			);
		});

		renderWithProviders(
			<OrgDataRoomSection orgId="org-utrecht" orgName="Gemeente Utrecht" />,
			"/en-US/staff/accounts/org-utrecht",
		);

		await screen.findByText("Zero Item Beta");
		fireEvent.click(
			screen.getByRole("button", { name: "Move Zero Item Beta up" }),
		);

		await waitFor(() => {
			expect(patches.length).toBe(3);
		});

		expect(patches).toEqual([
			{
				body: { position: 0 },
				url: expect.stringContaining(
					"/v2/admin/orgs/org-utrecht/room-items/item-zero-b",
				),
			},
			{
				body: { position: 1 },
				url: expect.stringContaining(
					"/v2/admin/orgs/org-utrecht/room-items/item-zero-a",
				),
			},
			{
				body: { position: 2 },
				url: expect.stringContaining(
					"/v2/admin/orgs/org-utrecht/room-items/item-zero-c",
				),
			},
		]);
	});

	it("fires cross-query invalidations across CRM deals, document attachment, Org 360 compliance, and shared workspace provisioning", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(
			async () =>
				new Response(JSON.stringify({ deal: SAMPLE_DEALS[0], ok: true }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				}),
		);

		const queryClient = new QueryClient({
			defaultOptions: {
				mutations: { retry: false },
				queries: { retry: false },
			},
		});
		const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

		function TriggerHarness() {
			const createDeal = useCreateCrmDeal();
			const updateDeal = useUpdateCrmDeal();
			const attachDoc = useAttachDocumentToDeal();
			const upsertCompliance = useUpsertOrgCompliance();
			const provisionWs = useProvisionSharedWorkspace();

			return (
				<div>
					<button
						type="button"
						onClick={() =>
							createDeal.mutate({
								expected_close_date: null,
								expected_value_cents: null,
								kind: "plan",
								name: "Test",
								notes: null,
								org_id: "org-utrecht",
								stage: "prospect",
							})
						}
					>
						run-create
					</button>
					<button
						type="button"
						onClick={() =>
							updateDeal.mutate({
								dealId: "deal-1",
								payload: { stage: "won" },
							})
						}
					>
						run-update
					</button>
					<button
						type="button"
						onClick={() =>
							attachDoc.mutate({
								dealId: "deal-1",
								documentId: "doc-offer-1",
								expectedDealId: null,
							})
						}
					>
						run-attach
					</button>
					<button
						type="button"
						onClick={() =>
							upsertCompliance.mutate({
								framework: "dpa",
								orgId: "org-utrecht",
								status: "active",
							})
						}
					>
						run-compliance
					</button>
					<button
						type="button"
						onClick={() => provisionWs.mutate({ orgId: "org-utrecht" })}
					>
						run-provision
					</button>
				</div>
			);
		}

		render(
			<QueryClientProvider client={queryClient}>
				<TriggerHarness />
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByText("run-create"));
		await waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "overview"],
			});
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: salesCrmKeys.organisations(),
			});
		});

		invalidateSpy.mockClear();
		fireEvent.click(screen.getByText("run-update"));
		await waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "overview"],
			});
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: salesCrmKeys.organisations(),
			});
		});

		invalidateSpy.mockClear();
		fireEvent.click(screen.getByText("run-attach"));
		await waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["accounts", "staff", "card"],
			});
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "crm"],
			});
		});

		invalidateSpy.mockClear();
		fireEvent.click(screen.getByText("run-compliance"));
		await waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "crm", "deals"],
			});
		});

		invalidateSpy.mockClear();
		fireEvent.click(screen.getByText("run-provision"));
		await waitFor(() => {
			expect(invalidateSpy).toHaveBeenCalledWith({
				queryKey: ["v2", "admin", "crm", "organisations"],
			});
		});
	});
});

describe("Neon Deep Audit 1 CRM regressions", () => {
	it("supports ?stage=... filtering and ?new=1 modal auto-open in DealsPanel", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ items: [] }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			}),
		);

		renderWithProviders(
			<DealsPanel deals={SAMPLE_DEALS} organisations={SAMPLE_ORGS} />,
			"/en-US/staff/deals?stage=qualified",
		);

		expect(screen.getByText("Brabant citizens summit")).toBeTruthy();
		expect(screen.queryByText("Utrecht annual expansion")).toBeNull();
		expect(screen.queryByText("Delft facilitator cohort")).toBeNull();

		cleanup();

		renderWithProviders(
			<DealsPanel deals={SAMPLE_DEALS} organisations={SAMPLE_ORGS} />,
			"/en-US/staff/deals?new=1",
		);

		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText("Create deal")).toBeTruthy();
	});

	it("shows all compliance statuses and requires a fresh document choice after each attachment", async () => {
		const attachCalls: Array<{ deal_id: string | null; docId: string }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (url.includes("/attach-deal") && method === "POST") {
				const match = /\/documents\/([^/]+)\/attach-deal/.exec(url);
				const body = init?.body
					? (JSON.parse(String(init.body)) as { deal_id: string | null })
					: { deal_id: null };
				attachCalls.push({
					deal_id: body.deal_id,
					docId: match?.[1] ?? "",
				});
				return new Response(
					JSON.stringify({
						quote: { ...SAMPLE_QUOTES[2], deal_id: body.deal_id },
					}),
					{ headers: { "Content-Type": "application/json" }, status: 200 },
				);
			}
			return new Response(JSON.stringify({ items: [] }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		const detailWithStatuses: CrmDealDetail = {
			...SAMPLE_DEALS[0],
			compliance_gate: {
				billing_complete: true,
				dpa_signed: true,
				offer_signed: false,
				ready: false,
			},
			compliance_records: [
				{ framework: "DPA", id: "cr-1", status: "active" },
				{ framework: "BIO", id: "cr-2", status: "waived" },
				{ framework: "DPIA", id: "cr-3", status: "in_review" },
				{ framework: "ISO 27001", id: "cr-4", status: "expiring" },
				{ framework: "SOC 2", id: "cr-5", status: "expired" },
				{ framework: "AI Act", id: "cr-6", status: "not_started" },
			],
			documents: [SAMPLE_QUOTES[0]],
			quotes: [SAMPLE_QUOTES[0]],
			unattached_documents: [
				{ ...SAMPLE_QUOTES[2], org_id: "org-utrecht" },
				{ ...SAMPLE_QUOTES[3], org_id: "org-utrecht" },
				{ ...SAMPLE_QUOTES[3], id: "wrong-org" },
				{
					...SAMPLE_QUOTES[3],
					deal_id: "other",
					id: "wrong-deal",
					org_id: "org-utrecht",
				},
			],
		};

		renderWithProviders(
			<DealDetailPage dealId="deal-1" deal={detailWithStatuses} />,
		);

		fireEvent.click(screen.getByRole("tab", { name: /Quotes & documents/i }));
		const select = screen.getByLabelText(
			/Organisation document/i,
		) as HTMLSelectElement;
		expect(select.value).toBe("");
		expect([...select.options].map((o) => o.value)).toEqual([
			"",
			"doc-offer-3",
			"doc-offer-4",
		]);
		fireEvent.change(select, { target: { value: "doc-offer-3" } });

		fireEvent.click(screen.getByRole("button", { name: /Attach document/i }));
		await waitFor(() => {
			expect(attachCalls).toEqual([
				{ deal_id: "deal-1", docId: "doc-offer-3" },
			]);
			expect(select.value).toBe("");
		});

		fireEvent.click(screen.getByRole("tab", { name: /Compliance/i }));
		expect(screen.getByText("Active")).toBeTruthy();
		expect(screen.getByText("Waived")).toBeTruthy();
		expect(screen.getByText("In review")).toBeTruthy();
		expect(screen.getByText("Expiring")).toBeTruthy();
		expect(screen.getByText("Expired")).toBeTruthy();
		expect(screen.getByText("Not started")).toBeTruthy();
	});

	it("renders a single StaffPageHeader with inline actions and no duplicate heading in DealsPanel, QuotesPanel, and OrganisationsDirectory", () => {
		const dealsRender = renderWithProviders(
			<DealsPanel
				deals={SAMPLE_DEALS}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/deals",
		);
		const dealsHeaders = screen.getAllByTestId("staff-page-header");
		expect(dealsHeaders).toHaveLength(1);
		expect(
			screen.getAllByRole("heading", { level: 2, name: "Deals" }),
		).toHaveLength(1);
		expect(
			within(dealsHeaders[0]).queryByRole("button", { name: /Search/i }),
		).toBeNull();
		expect(screen.getAllByRole("button", { name: /New deal/i })).toHaveLength(
			1,
		);
		dealsRender.unmount();

		const hiddenDealsHeaderRender = renderWithProviders(
			<DealsPanel
				deals={SAMPLE_DEALS}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
				hideHeader
			/>,
			"/en-US/staff/deals",
		);
		expect(screen.queryByTestId("staff-page-header")).toBeNull();
		expect(
			screen.queryByRole("heading", { level: 2, name: "Deals" }),
		).toBeNull();
		expect(screen.getAllByRole("button", { name: /New deal/i })).toHaveLength(
			1,
		);
		hiddenDealsHeaderRender.unmount();

		const quotesRender = renderWithProviders(
			<QuotesPanel quotes={SAMPLE_QUOTES} enableRemoteViews={false} />,
			"/en-US/staff/quotes",
		);
		const quotesHeaders = screen.getAllByTestId("staff-page-header");
		expect(quotesHeaders).toHaveLength(1);
		expect(
			screen.getAllByRole("heading", { level: 2, name: "Quotes" }),
		).toHaveLength(1);
		expect(
			within(quotesHeaders[0]).queryByRole("button", { name: /Search/i }),
		).toBeNull();
		expect(
			within(quotesHeaders[0]).getByRole("link", { name: /Open deals/i }),
		).toBeTruthy();
		expect(screen.getAllByRole("link", { name: /Open deals/i })).toHaveLength(
			1,
		);
		quotesRender.unmount();

		renderWithProviders(
			<OrganisationsDirectory
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
			"/en-US/staff/organisations",
		);
		const orgHeaders = screen.getAllByTestId("staff-page-header");
		expect(orgHeaders).toHaveLength(1);
		expect(
			screen.getAllByRole("heading", { level: 2, name: "Organisations" }),
		).toHaveLength(1);
		expect(
			within(orgHeaders[0]).queryByRole("button", { name: /Search/i }),
		).toBeNull();
		expect(
			within(orgHeaders[0]).getByRole("link", { name: /New demo/i }),
		).toBeTruthy();
		expect(
			within(orgHeaders[0]).getByRole("button", { name: /New deal/i }),
		).toBeTruthy();
		expect(screen.getAllByRole("link", { name: /New demo/i })).toHaveLength(1);
		expect(screen.getAllByRole("button", { name: /New deal/i })).toHaveLength(
			1,
		);
	});

	it("displays specific compliance document titles, clickable evidence links, and nowrap headers on DealDetailPage", () => {
		const evidenceRecord: CrmComplianceRecord & {
			evidence_document_title?: string;
			evidence_url?: string;
		} = {
			evidence_document_title: "Municipality DPIA 2026",
			evidence_url: "https://trust.example.nl/dpia-2026.pdf",
			framework: "dpia",
			id: "cr-evidence",
			status: "in_review",
		};
		const detailWithEvidence: CrmDealDetail = {
			...SAMPLE_DEALS[0],
			compliance_gate: {
				billing_complete: true,
				dpa_signed: true,
				offer_signed: true,
				ready: true,
			},
			compliance_records: [
				{
					document_id: "doc-offer-1",
					framework: "dpa",
					id: "cr-doc",
					status: "active",
				},
				evidenceRecord,
			],
			documents: [SAMPLE_QUOTES[0]],
			quotes: [SAMPLE_QUOTES[0]],
			unattached_documents: [],
		};

		renderWithProviders(
			<DealDetailPage dealId="deal-1" deal={detailWithEvidence} />,
			"/en-US/staff/deals/deal-1",
		);

		fireEvent.click(screen.getByRole("tab", { name: /Closing compliance/i }));
		const complianceTab = screen.getByTestId("deal-compliance-tab");

		const headers = within(complianceTab).getAllByRole("columnheader");
		expect(headers.map((h) => h.textContent?.trim())).toEqual([
			"Framework",
			"Document",
			"Status",
			"Owner",
			"Expires",
		]);

		expect(within(complianceTab).getByText("DPA")).toBeTruthy();
		expect(within(complianceTab).getByText("DPIA")).toBeTruthy();

		const linkedDocLink = within(complianceTab).getByRole("link", {
			name: /Utrecht 2027 Enterprise Offer/i,
		});
		expect(linkedDocLink.getAttribute("href")).toBe(
			"/en-US/staff/accounts/org-utrecht/documents/doc-offer-1",
		);

		const evidenceLink = within(complianceTab).getByRole("link", {
			name: /Municipality DPIA 2026/i,
		});
		expect(evidenceLink.getAttribute("href")).toBe(
			"https://trust.example.nl/dpia-2026.pdf",
		);
	});
});

runFeature(dealDecisions, () => {
	const patches: string[] = [];
	const boot = (ui: ReactNode, readOnly = false) => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
			if (options?.method && options.method !== "GET")
				patches.push(String(url));
			return Response.json({ items: [] });
		});
		renderWithProviders(ui, "/en-US/staff/deals", readOnly);
	};
	const deal = SAMPLE_DEALS[1];
	const board = (stage: CrmDeal["stage"]) =>
		boot(
			<DealsPanel
				deals={[{ ...deal, stage }]}
				organisations={SAMPLE_ORGS}
				enableRemoteViews={false}
			/>,
		);
	const chooseWon = (field: HTMLElement) =>
		fireEvent.change(field, { target: { value: "won" } });
	const review = async () =>
		within(
			await screen.findByRole("dialog", { name: /Mark this deal as won/ }),
		);
	const check = async (name: string) => {
		const modal = await review();
		expect(modal.getByText(new RegExp(name))).toBeTruthy();
		expect(modal.getByText(/automatic emails/)).toBeTruthy();
		expect(patches).toEqual([]);
		return modal;
	};
	return {
		"Given a parked opportunity without a DPA": () => board("parked"),
		"Given an account reader opens a deal with an organisation-wide DPA": () =>
			boot(
				<DealDetailPage
					deal={{
						...deal,
						documents: [
							{
								...SAMPLE_QUOTES[2],
								deal_id: "another",
								kind: "dpa",
								title: "Shared DPA",
							},
						],
						unattached_documents: [],
					}}
				/>,
				true,
			),
		"Given an open deal record without a DPA": () =>
			boot(<DealDetailPage deal={{ ...deal, unattached_documents: [] }} />),
		"Given an open opportunity without a DPA": () => board("proposal"),
		"Then nothing is written to Sales": () => expect(patches).toEqual([]),
		"Then the DPA is visible without attachment, detachment or stage controls":
			async () => {
				await screen.findByText("Shared DPA");
				expect(
					screen.queryByRole("button", {
						name: /Attach|Detach|Mark won|Mark lost/,
					}),
				).toBeNull();
				expect(
					(
						within(screen.getByTestId("deal-stage-progression")).getByRole(
							"button",
							{ name: "Won" },
						) as HTMLButtonElement
					).disabled,
				).toBe(true);
			},
		"Then the review names the deal, missing DPA and possible email":
			async () => {
				expect(
					(await check(deal.name)).getByText(/data processing agreement/i),
				).toBeTruthy();
			},
		"Then the review names the new deal and possible email": () =>
			check("Regional pilot"),
		"When Jules cancels the review": async () => {
			fireEvent.click((await review()).getByRole("button", { name: "Cancel" }));
			await waitFor(() =>
				expect(
					screen.queryByRole("dialog", { name: /Mark this deal as won/ }),
				).toBeNull(),
			);
		},
		"When Jules changes the stage to Won in quick edit": async () => {
			fireEvent.click(await screen.findByText(deal.name));
			chooseWon(await screen.findByLabelText("Stage"));
			fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
		},
		"When Jules checks its documents": () =>
			fireEvent.click(screen.getByRole("tab", { name: /Quotes & documents/ })),
		"When Jules chooses Won in the overview and saves": async () => {
			chooseWon(await screen.findByLabelText("Stage"));
			fireEvent.click(screen.getByRole("button", { name: "Save deal" }));
		},
		"When Jules creates a separate deal at the Won stage": async () => {
			fireEvent.click(await screen.findByRole("button", { name: "New deal" }));
			const form = within(await screen.findByRole("dialog"));
			fireEvent.change(form.getByLabelText(/Organisation/), {
				target: { value: deal.org_id },
			});
			fireEvent.change(form.getByLabelText(/Deal name/), {
				target: { value: "Regional pilot" },
			});
			chooseWon(form.getByLabelText("Stage"));
			fireEvent.click(form.getByRole("button", { name: "Create deal" }));
		},
		"When Jules moves the card to Won with the keyboard": async () => {
			fireEvent.click(
				await screen.findByRole("button", { name: /Expand Parked/i }),
			);
			fireEvent.keyDown(await screen.findByText(deal.name), {
				key: "ArrowRight",
				shiftKey: true,
			});
		},
	};
});
