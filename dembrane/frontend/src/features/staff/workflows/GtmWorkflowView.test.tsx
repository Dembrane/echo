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
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { GtmOverviewResponse } from "@/features/staff/gtm";
import { theme } from "@/theme";
import { GtmWorkflowView } from "./GtmWorkflowView";
import gtmCases from "./specs/gtm.feature?raw";
import { runFeature } from "./specs/runFeature";

vi.mock("@/components/common/Toaster", () => ({
	toast: {
		error: vi.fn(),
		success: vi.fn(),
	},
}));

vi.mock("@/components/error/notifyError", () => ({
	notifyError: vi.fn(),
}));

vi.mock("@/features/staff/charts/GtmNetworkMap", () => ({
	GtmNetworkMap: () => <div data-testid="map" />,
}));

const SAMPLE_OVERVIEW: GtmOverviewResponse = {
	channel_economics: [
		{
			cac_eur: 1400,
			channel: "partner_hub",
			expansion_deals: 2,
			new_arr_eur: 24000,
			new_logos: 4,
			payback_months: 2.8,
			spend_eur: 5600,
		},
		{
			cac_eur: 950,
			channel: "warm_peer",
			expansion_deals: 1,
			new_arr_eur: 18000,
			new_logos: 3,
			payback_months: 1.9,
			spend_eur: 2850,
		},
	],
	clusters: [
		{
			active_bridges: 3,
			country_code: "NL",
			decided_deals: 6,
			id: "cluster-nl-brabant",
			open_deals: 4,
			region: "Brabant",
			sector: "Municipal",
			status: "tipping",
			warm_win_rate_pct: 67,
			won_peers: 5,
		},
		{
			active_bridges: 1,
			country_code: "BE",
			decided_deals: 3,
			id: "cluster-be-flanders",
			open_deals: 2,
			region: "Flanders",
			sector: "Housing",
			status: "emerging",
			warm_win_rate_pct: 50,
			won_peers: 2,
		},
	],
	costs: [
		{
			amount_cents: 120000,
			channel: "partner_hub",
			cluster: "NL · Brabant",
			cost_category: "partner_grant",
			created_at: "2026-12-01T10:00:00Z",
			currency: "EUR",
			external_ref: "GRANT-2026-12",
			hours_spent: 8,
			id: "cost-1",
			notes: "Initial training cohort grant",
			partner_org_id: "org-partner-1",
			partner_org_name: "Civic Bridges Collective",
			period_month: "2026-12",
		},
	],
	kpis: {
		active_partner_hubs: 3,
		blended_cac_eur: 1207,
		new_logos_12m: 7,
		payback_months: 2.4,
		pipeline_media_assets: 4,
		tipping_clusters: 1,
		total_acquisition_spend_eur: 8450,
	},
	media_assets: [
		{
			asset_kind: "video",
			audience: "Municipal leads",
			category: "Case study",
			editorial_stage: "review",
			external_url: "https://youtube.com/watch?v=demo123",
			id: "asset-1",
			partner_kit_eligible: true,
			slug: "brabant-citizen-assembly",
			title: "Brabant citizen assembly walkthrough",
			updated_at: "2026-12-08T09:00:00Z",
		},
	],
	partners: [
		{
			activation_rate_pct: 75,
			active_clients: 6,
			certified_practitioners: 4,
			clients_reached: 8,
			default_commission_bps: 1500,
			enablement_stage: "training",
			financing_model: "free_training_grant",
			org_id: "org-partner-1",
			org_name: "Civic Bridges Collective",
			status: "active",
			tier: "certified",
			updated_at: "2026-12-09T11:00:00Z",
		},
	],
	relations: [
		{
			confidence: "verified",
			created_at: "2026-12-02T12:00:00Z",
			deal_id: null,
			id: "rel-1",
			intermediary_mode: "agency_co_delivered_handoff",
			notes: "Referred after municipal showcase",
			occurred_at: "2026-12-01T00:00:00.000Z",
			provenance: "staff_logged",
			relation_kind: "introduced_by",
			source_org_id: "org-eindhoven",
			source_org_name: "Gemeente Eindhoven",
			target_org_id: "org-tilburg",
			target_org_name: "Gemeente Tilburg",
		},
	],
};

const SAMPLE_GTM_AUTOMATIONS = [
	{
		code_hash: "abc12345",
		default_schedule: "0 8 * * 1",
		description: "Flags clusters that cross three won peers.",
		effective_schedule: "0 8 * * 1",
		enabled: true,
		event_name: null,
		failed_count_30d: 0,
		input_schema: {},
		last_run_at: "2026-12-07T08:00:00Z",
		last_status: "succeeded",
		name: "Tipping cluster digest",
		next_run_at: "2026-12-14T08:00:00Z",
		run_count: 5,
		schedule_override: null,
		slug: "gtm.tipping_cluster_digest",
		source_file: "dembrane/platform/packages/staff/src/automations/gtm.ts",
		steps: [{ key: "start", kind: "trigger", label: "Monday 08:00" }],
		timezone: "Europe/Amsterdam",
		trigger_kind: "schedule",
		updated_at: "2026-12-01T10:00:00Z",
		workflow_domain: "gtm",
	},
];

function LocationProbe() {
	const location = useLocation();
	return (
		<output data-testid="location-probe">
			{location.pathname}
			{location.search}
		</output>
	);
}

function renderGtm(
	initialEntry = "/en-US/staff/workflows/gtm",
	policies = ["staff:accounts", "staff:automations"],
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "staff-user",
		is_staff: true,
		staff_policies: policies,
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme} env="test">
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<GtmWorkflowView />
						<LocationProbe />
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(status === 204 ? null : JSON.stringify(body), {
		headers:
			status === 204 ? undefined : { "Content-Type": "application/json" },
		status,
	});
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
	window.ResizeObserver =
		window.ResizeObserver ||
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
});

beforeEach(() => {
	if (typeof localStorage?.clear === "function") {
		localStorage.clear();
	}
	fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input.toString();
		const method = (init?.method ?? "GET").toUpperCase();

		if (url.includes("/v2/admin/crm/organisations?")) {
			const q =
				new URL(url, "https://echo.invalid").searchParams.get("q") || "";
			return jsonResponse({
				organisations: [
					{ id: "north-1", name: "North Library", owner_name: "Lee" },
					{ id: "north-2", name: "North Library", owner_name: "Jo" },
					{ id: "org-utrecht", name: "Utrecht" },
					{ id: "org-arnhem", name: "Arnhem" },
				].filter((org) => org.name.startsWith(q)),
			});
		}
		if (url.includes("/v2/admin/gtm/network?")) {
			return jsonResponse({
				edges: [],
				groups: [],
				nodes: [
					{
						community: 1,
						customer_links: 0,
						group: 1,
						is_customer: false,
						key: "org-id",
						links: 1,
						momentum: 5,
						momentum_change: 1,
						momentum_weekly: [4, 5],
						name: "New organisation",
						org_id: "org-id",
						region: null,
						sector: null,
						status: "prospect",
					},
				],
				week_starts: [],
				weeks: 52,
			});
		}
		if (url.endsWith("/gtm/orgs/org-id/signals")) {
			return jsonResponse({
				contacts: [],
				days: [],
				from: "2026-11-15",
				previous_total: 0,
				through: "2026-12-12",
			});
		}
		if (url.includes("/v2/admin/gtm/overview") && method === "GET") {
			return jsonResponse(SAMPLE_OVERVIEW);
		}
		if (url.includes("/v2/admin/gtm/relations") && method === "POST") {
			const payload = JSON.parse(String(init?.body ?? "{}"));
			return jsonResponse(
				{
					...payload,
					created_at: "2026-12-10T10:00:00Z",
					id: "rel-new",
					source_org_name: null,
					target_org_name: null,
				},
				201,
			);
		}
		if (url.includes("/v2/admin/gtm/relations/") && method === "DELETE") {
			return jsonResponse(null, 204);
		}
		if (
			url.includes("/v2/admin/gtm/partners/") &&
			url.endsWith("/playbook") &&
			method === "PATCH"
		) {
			const payload = JSON.parse(String(init?.body ?? "{}"));
			return jsonResponse({ ...SAMPLE_OVERVIEW.partners[0], ...payload });
		}
		if (
			url.includes("/v2/admin/gtm/resources/") &&
			url.endsWith("/editorial") &&
			method === "PATCH"
		) {
			const payload = JSON.parse(String(init?.body ?? "{}"));
			return jsonResponse({ ...SAMPLE_OVERVIEW.media_assets[0], ...payload });
		}
		if (url.includes("/v2/admin/gtm/costs") && method === "POST") {
			const payload = JSON.parse(String(init?.body ?? "{}"));
			return jsonResponse(
				{
					...payload,
					created_at: "2026-12-10T10:00:00Z",
					id: "cost-new",
					partner_org_name: null,
				},
				201,
			);
		}
		if (url.includes("/v2/admin/gtm/costs/") && method === "DELETE") {
			return jsonResponse(null, 204);
		}
		if (url.includes("/v2/admin/automations") && method === "GET") {
			return jsonResponse({ automations: SAMPLE_GTM_AUTOMATIONS });
		}
		return jsonResponse({}, 404);
	});
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("GtmWorkflowView", () => {
	it("lets a signals reader select one organisation without loading any CRM, domain or billing record", async () => {
		renderGtm(undefined, ["staff:gtm_signals"]);
		const name = await screen.findByText("New organisation");
		expect(screen.getByTestId("map")).toBeTruthy();
		expect(screen.queryByText("Blended CAC")).toBeNull();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		fireEvent.click(name);
		expect(
			await screen.findByText("No recorded activity in the last eight weeks."),
		).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toBe(
			"/en-US/staff/workflows/gtm",
		);
		expect(
			fetchMock.mock.calls.map(([url]) => String(url).split("/v2/admin/")[1]),
		).toEqual(["gtm/network?weeks=52", "gtm/orgs/org-id/signals"]);
	});
	it("keeps the existing CRM overview separate from the network and contacts", async () => {
		renderGtm(undefined, ["staff:accounts"]);
		await screen.findByText("Tipping clusters");
		expect(screen.queryByText("Network map")).toBeNull();
		expect(
			fetchMock.mock.calls.some(([url]) =>
				String(url).includes("/gtm/network"),
			),
		).toBe(false);
	});
	it("renders the KPI StatStrip and top clusters meter list on the default network tab", async () => {
		renderGtm();

		expect(await screen.findByText("Tipping clusters")).toBeTruthy();
		expect(screen.getByText("Active partner hubs")).toBeTruthy();
		expect(screen.getByText("Media assets in pipeline")).toBeTruthy();
		expect(screen.getByText("Blended CAC")).toBeTruthy();
		expect(screen.getByText("€1,207")).toBeTruthy();
		expect(screen.getByText(/Payback 2\.4 mo/)).toBeTruthy();

		expect(screen.getByText("Top clusters by won peers")).toBeTruthy();
		expect(screen.getByText("NL · Brabant · Municipal")).toBeTruthy();
		expect(screen.getByText("Gemeente Eindhoven")).toBeTruthy();
	});

	it("switches across all 5 tabs and syncs ?tab= in the URL", async () => {
		renderGtm();
		await screen.findByText("Tipping clusters");

		fireEvent.click(screen.getByRole("tab", { name: "Partner playbooks" }));
		expect(await screen.findByText("Civic Bridges Collective")).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toContain(
			"tab=partners",
		);

		fireEvent.click(screen.getByRole("tab", { name: "Resources & media" }));
		expect(
			await screen.findByText("Brabant citizen assembly walkthrough"),
		).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toContain(
			"tab=media",
		);

		fireEvent.click(screen.getByRole("tab", { name: "CAC & economics" }));
		expect(await screen.findByText("Channel economics")).toBeTruthy();
		expect(screen.getByText("Acquisition spend ledger")).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toContain(
			"tab=economics",
		);

		fireEvent.click(screen.getByRole("tab", { name: "Automations" }));
		expect(await screen.findByTestId("workflow-automations-gtm")).toBeTruthy();
		expect(await screen.findByText("Tipping cluster digest")).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).toContain(
			"tab=automations",
		);

		fireEvent.click(screen.getByRole("tab", { name: "Network & clusters" }));
		expect(await screen.findByText("Top clusters by won peers")).toBeTruthy();
		expect(screen.getByTestId("location-probe").textContent).not.toContain(
			"tab=",
		);
	});

	it("logs a relationship via POST /api/v2/admin/gtm/relations and deletes via DELETE", async () => {
		renderGtm();
		await screen.findByText("Gemeente Eindhoven");

		fireEvent.click(screen.getByRole("button", { name: "Log relationship" }));
		const dialog = await screen.findByRole("dialog");
		await chooseOrg(/Source organisation/, "Utrecht", /Utrecht/);
		await chooseOrg(/Target organisation/, "Arnhem", /Arnhem/);
		fireEvent.change(within(dialog).getByLabelText(/Confidence/), {
			target: { value: "verified" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Relation kind/), {
			target: { value: "peer_reference_cited" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Save relationship" }),
		);

		await waitFor(() => {
			const postCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes("/v2/admin/gtm/relations") &&
					init?.method === "POST",
			);
			expect(postCall).toBeTruthy();
			const body = JSON.parse(String(postCall?.[1]?.body));
			expect(body).toMatchObject({
				confidence: "verified",
				relation_kind: "peer_reference_cited",
				source_org_id: "org-utrecht",
				target_org_id: "org-arnhem",
			});
		});

		fireEvent.click(screen.getByRole("button", { name: "Delete" }));
		expect(hasDelete()).toBe(false);

		fireEvent.click(
			await screen.findByRole("button", { name: "Delete relationship" }),
		);
		await waitFor(() => {
			const deleteCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes("/v2/admin/gtm/relations/rel-1") &&
					init?.method === "DELETE",
			);
			expect(deleteCall).toBeTruthy();
		});
	});

	it("updates partner playbook stage and financing model via PATCH", async () => {
		renderGtm("/en-US/staff/workflows/gtm?tab=partners");

		const stageSelect = await screen.findByLabelText(
			"Enablement stage for Civic Bridges Collective",
		);
		fireEvent.change(stageSelect, { target: { value: "first_codelivery" } });

		await waitFor(() => {
			const patchCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes(
						"/v2/admin/gtm/partners/org-partner-1/playbook",
					) && init?.method === "PATCH",
			);
			expect(patchCall).toBeTruthy();
			expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
				enablement_stage: "first_codelivery",
			});
		});

		const financingSelect = screen.getByLabelText(
			"Financing model for Civic Bridges Collective",
		);
		fireEvent.change(financingSelect, { target: { value: "infra_split" } });

		await waitFor(() => {
			const patchCalls = fetchMock.mock.calls.filter(
				([url, init]) =>
					String(url).includes(
						"/v2/admin/gtm/partners/org-partner-1/playbook",
					) && init?.method === "PATCH",
			);
			expect(patchCalls.length).toBeGreaterThanOrEqual(2);
			expect(JSON.parse(String(patchCalls[1]?.[1]?.body))).toEqual({
				financing_model: "infra_split",
			});
		});
	});

	it("updates media asset editorial stage via PATCH and renders partner kit badge and external link", async () => {
		renderGtm("/en-US/staff/workflows/gtm?tab=media");

		expect(
			await screen.findByText("Brabant citizen assembly walkthrough"),
		).toBeTruthy();
		expect(screen.getAllByText("Partner kit").length).toBeGreaterThan(0);
		const link = screen.getByRole("link", { name: /Open/ });
		expect(link.getAttribute("href")).toBe(
			"https://youtube.com/watch?v=demo123",
		);

		const editorialSelect = screen.getByLabelText(
			"Editorial stage for Brabant citizen assembly walkthrough",
		);
		fireEvent.change(editorialSelect, { target: { value: "published" } });

		await waitFor(() => {
			const patchCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes("/v2/admin/gtm/resources/asset-1/editorial") &&
					init?.method === "PATCH",
			);
			expect(patchCall).toBeTruthy();
			expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
				editorial_stage: "published",
			});
		});
	});

	it("logs acquisition spend via POST /api/v2/admin/gtm/costs and deletes via DELETE", async () => {
		renderGtm("/en-US/staff/workflows/gtm?tab=economics");

		await screen.findByText("Acquisition spend ledger");
		fireEvent.click(screen.getByRole("button", { name: "Log spend" }));
		const dialog = await screen.findByRole("dialog");

		fireEvent.change(within(dialog).getByLabelText(/Period month/), {
			target: { value: "2026-12" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Amount \(EUR\)/), {
			target: { value: "750" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Cost category/), {
			target: { value: "event_sponsorship" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Channel/), {
			target: { value: "event" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Save spend" }));

		await waitFor(() => {
			const postCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes("/v2/admin/gtm/costs") &&
					init?.method === "POST",
			);
			expect(postCall).toBeTruthy();
			const body = JSON.parse(String(postCall?.[1]?.body));
			expect(body).toMatchObject({
				amount_cents: 75000,
				channel: "event",
				cost_category: "event_sponsorship",
				currency: "EUR",
				period_month: "2026-12",
			});
		});

		fireEvent.click(screen.getByRole("button", { name: "Delete" }));
		expect(hasDelete()).toBe(false);
		expect((await screen.findByRole("dialog")).textContent).toContain(
			"EUR 1200.00",
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Delete spend entry" }),
		);
		await waitFor(() => {
			const deleteCall = fetchMock.mock.calls.find(
				([url, init]) =>
					String(url).includes("/v2/admin/gtm/costs/cost-1") &&
					init?.method === "DELETE",
			);
			expect(deleteCall).toBeTruthy();
		});
	});
});

async function chooseOrg(field: RegExp, query: string, match: RegExp) {
	const dialog = within(screen.getByRole("dialog"));
	fireEvent.change(dialog.getByLabelText(field), { target: { value: query } });
	fireEvent.click(await dialog.findByRole("button", { name: match }));
}

function hasDelete() {
	return fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE");
}
function buttonDisabled(name: string) {
	return (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
}
runFeature(gtmCases, () => ({
	"Given a relationship connects Eindhoven to Tilburg": async () => {
		renderGtm();
		await screen.findByText("Gemeente Eindhoven");
	},
	"Given Jules can only see network activity": () =>
		renderGtm(undefined, ["staff:gtm_signals"]),
	"Given Jules is logging acquisition spend": async () => {
		renderGtm("/en-US/staff/workflows/gtm?tab=economics");
		fireEvent.click(await screen.findByRole("button", { name: /Log.*spend/i }));
		await screen.findByRole("dialog");
	},
	"Given two organisations called North Library have different owners":
		async () => {
			renderGtm();
			fireEvent.click(
				await screen.findByRole("button", { name: "Log relationship" }),
			);
			await screen.findByRole("dialog");
			expect(
				fetchMock.mock.calls.some(([url]) =>
					String(url).includes("/crm/organisations"),
				),
			).toBe(false);
		},
	"Then it offers no relationship editor": () =>
		expect(
			screen.queryByRole("button", { name: "Log relationship" }),
		).toBeNull(),
	"Then saving spend is unavailable": () =>
		expect(buttonDisabled("Save spend")).toBe(true),
	"Then saving unattributed spend is available": () =>
		expect(buttonDisabled("Save spend")).toBe(false),
	"Then the dashboard requests just the network and that organisation's counts":
		async () => {
			await screen.findByText("No recorded activity in the last eight weeks.");
			expect(
				fetchMock.mock.calls.map(([url]) => String(url).split("/v2/admin/")[1]),
			).toEqual(["gtm/network?weeks=52", "gtm/orgs/org-id/signals"]);
		},
	"Then the direction and both owners are visible": () => {
		expect(screen.getByText(/Lee.*→ Introduced by →.*Jo/)).toBeTruthy();
		expect(buttonDisabled("Save relationship")).toBe(true);
	},
	"Then the relationship cannot be saved": () => {
		expect(
			screen.getByText("Choose two different organisations."),
		).toBeTruthy();
		expect(buttonDisabled("Save relationship")).toBe(true);
	},
	"Then the relationship remains and no deletion is requested": async () => {
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(hasDelete()).toBe(false);
		expect(screen.getByText("Gemeente Eindhoven")).toBeTruthy();
	},
	"Then the review names both organisations and the relationship": async () => {
		expect((await screen.findByRole("dialog")).textContent).toContain(
			"Gemeente Eindhoven → Introduced by → Gemeente Tilburg",
		);
		expect(hasDelete()).toBe(false);
	},
	"Then the saved relationship uses the two selected records in order":
		async () => {
			await waitFor(() => {
				const posts = fetchMock.mock.calls.filter(
					([url, init]) =>
						String(url).includes("/gtm/relations") && init.method === "POST",
				);
				expect(posts).toHaveLength(1);
				expect(JSON.parse(posts[0][1].body)).toMatchObject({
					confidence: "reported",
					relation_kind: "introduced_by",
					source_org_id: "north-1",
					target_org_id: "north-2",
				});
			});
		},
	"When Jules asks to delete the relationship": () =>
		fireEvent.click(screen.getByRole("button", { name: "Delete" })),
	"When Jules cancels": () =>
		fireEvent.click(screen.getByRole("button", { name: "Cancel" })),
	"When Jules changes the target to the other North Library": async () => {
		fireEvent.click(
			screen.getByRole("button", { name: /Change Target organisation/i }),
		);
		await chooseOrg(/Target organisation/, "North", /North Library · Jo/);
	},
	"When Jules chooses the same organisation at both ends": async () => {
		await chooseOrg(/Source organisation/, "North", /North Library · Lee/);
		await chooseOrg(/Target organisation/, "North", /North Library · Lee/);
	},
	"When Jules clears the optional partner": () =>
		fireEvent.change(screen.getByLabelText("Partner organisation"), {
			target: { value: "" },
		}),
	"When Jules opens the new organisation on the map": async () =>
		fireEvent.click(await screen.findByText("New organisation")),
	"When Jules records the introduction as reported": () => {
		fireEvent.change(
			within(screen.getByRole("dialog")).getByLabelText(/Confidence/),
			{ target: { value: "reported" } },
		);
		fireEvent.click(screen.getByRole("button", { name: "Save relationship" }));
	},
	"When Jules types a partner name without choosing a result": () =>
		fireEvent.change(screen.getByLabelText("Partner organisation"), {
			target: { value: "North" },
		}),
}));
