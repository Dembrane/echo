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
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { V2_ME_KEY } from "@/hooks/useV2Me";
import { theme } from "@/theme";
import {
	commissionStatusBadgeColor,
	commissionStatusLabel,
	formatBpsPercent,
	formatEurCents,
	handoffStatusBadgeColor,
	handoffStatusLabel,
	Partner360Page,
	PartnersHubPanel,
	partnerStatusBadgeColor,
	partnerStatusLabel,
	referralKindBadgeColor,
	referralStatusBadgeColor,
	referralStatusLabel,
} from "./index";

const LocationDisplay = () => {
	const location = useLocation();
	return (
		<div data-testid="current-location">
			{location.pathname}
			{location.search}
		</div>
	);
};

function renderWithProviders(
	ui: ReactElement,
	initialEntry = "/en-US/staff/partners",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(V2_ME_KEY, {
		directus_user_id: "viewer",
		is_staff: true,
		staff_policies: ["staff:partners"],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<Routes>
							<Route
								path="/:language/staff/partners"
								element={
									<>
										{ui}
										<LocationDisplay />
									</>
								}
							/>
							<Route
								path="/:language/staff/partners/:partnerOrgId"
								element={
									<>
										{ui}
										<LocationDisplay />
									</>
								}
							/>
							<Route
								path="*"
								element={
									<>
										{ui}
										<LocationDisplay />
									</>
								}
							/>
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

const SAMPLE_DIRECTORY = {
	partners: [
		{
			accrued_commission_cents: 450_000,
			agreement_signed_at: "2026-01-15T00:00:00Z",
			approved_commission_cents: 150_000,
			certified_practitioner_count: 6,
			default_commission_bps: 2000,
			managed_workspaces_count: 4,
			notes: "Strategic public sector consultancy.",
			org_id: "org-berenschot",
			org_name: "Berenschot",
			paid_commission_cents: 900_000,
			partner_manager_email: "jorim@example.test",
			partner_manager_name: "Jorim",
			pending_handoffs_count: 1,
			referral_code: "BERENSCHOT26",
			referrals_count: 3,
			status: "active",
			tier: "strategic",
		},
		{
			accrued_commission_cents: 120_000,
			agreement_signed_at: "2026-04-01T00:00:00Z",
			approved_commission_cents: 0,
			certified_practitioner_count: 2,
			default_commission_bps: 1500,
			managed_workspaces_count: 1,
			notes: null,
			org_id: "org-twynstra",
			org_name: "TwynstraGudde",
			paid_commission_cents: 300_000,
			partner_manager_email: null,
			partner_manager_name: null,
			pending_handoffs_count: 0,
			referral_code: "TG26",
			referrals_count: 1,
			status: "active",
			tier: "registered",
		},
	],
	summary: {
		accrued_commission_cents: 720_000,
		active_partners_count: 2,
		managed_workspaces_count: 5,
		paid_commission_cents: 1_200_000,
		pending_handoffs_count: 1,
	},
};

const SAMPLE_WORKSPACES = {
	managed_workspaces: [
		{
			client_org_id: "org-utrecht",
			client_org_name: "Gemeente Utrecht",
			client_owner_email: "lead@utrecht.nl",
			client_owner_name: "Sanne de Vries",
			handoff_status: "pending",
			partner_org_id: "org-berenschot",
			partner_org_name: "Berenschot",
			workspace_id: "ws-utrecht-1",
			workspace_name: "Utrecht Climate Assembly",
		},
		{
			client_org_id: "org-delft",
			client_org_name: "Gemeente Delft",
			client_owner_email: "civic@delft.nl",
			client_owner_name: "Pieter Bakker",
			handoff_status: "none",
			partner_org_id: "org-twynstra",
			partner_org_name: "TwynstraGudde",
			workspace_id: "ws-delft-1",
			workspace_name: "Delft Mobility Dialogue",
		},
	],
};

const SAMPLE_REFERRALS = {
	referrals: [
		{
			client_org_id: "org-utrecht",
			client_org_name: "Gemeente Utrecht",
			created_at: "2026-10-12T10:00:00Z",
			id: "ref-1",
			kind: "co_sell",
			notes: "Joint municipality tender",
			partner_org_id: "org-berenschot",
			partner_org_name: "Berenschot",
			status: "accepted",
		},
	],
};

const SAMPLE_COMMISSIONS = {
	commissions: [
		{
			client_org_id: "org-utrecht",
			client_org_name: "Gemeente Utrecht",
			commission_cents: 300_000,
			created_at: "2026-11-01T10:00:00Z",
			currency: "EUR",
			description: "Utrecht annual licence",
			gross_cents: 1_500_000,
			id: "com-1",
			paid_at: null,
			partner_org_id: "org-berenschot",
			partner_org_name: "Berenschot",
			payout_reference: null,
			rate_bps: 2000,
			status: "accrued",
		},
		{
			client_org_id: "org-delft",
			client_org_name: "Gemeente Delft",
			commission_cents: 150_000,
			created_at: "2026-10-15T10:00:00Z",
			currency: "EUR",
			description: "Delft pilot engagement",
			gross_cents: 1_000_000,
			id: "com-2",
			paid_at: "2026-11-05T10:00:00Z",
			partner_org_id: "org-twynstra",
			partner_org_name: "TwynstraGudde",
			payout_reference: "SEPA-2026-1105",
			rate_bps: 1500,
			status: "paid",
		},
	],
};

const SAMPLE_PARTNER_360 = {
	certified_practitioners: [
		{
			display_name: "Eva Jansen",
			email: "eva@berenschot.nl",
			expires_at: "2027-06-01T00:00:00Z",
			granted_at: "2026-06-01T00:00:00Z",
			id: "lic-1",
			status: "active",
			training_id: "tr-1",
			training_name: "Facilitator Certification",
			user_id: "u-eva",
		},
	],
	commissions: [SAMPLE_COMMISSIONS.commissions[0]],
	managed_workspaces: [SAMPLE_WORKSPACES.managed_workspaces[0]],
	partner: SAMPLE_DIRECTORY.partners[0],
	referrals: SAMPLE_REFERRALS.referrals,
};

function createFetchMock() {
	const requests: Array<{
		url: string;
		method: string;
		body?: unknown;
	}> = [];

	const fetchSpy = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			let body: unknown;
			if (typeof init?.body === "string") {
				try {
					body = JSON.parse(init.body);
				} catch {
					body = init.body;
				}
			}
			requests.push({ body, method, url });

			const jsonResponse = (data: unknown, status = 200) =>
				new Response(JSON.stringify(data), {
					headers: { "Content-Type": "application/json" },
					status,
				});

			if (url.includes("/v2/admin/views")) {
				return jsonResponse({ views: [] });
			}
			if (url.includes("/v2/admin/fields")) {
				return jsonResponse({
					fields: [
						{
							field_type: "text",
							id: "cf-region",
							label: "Primary region",
							object_key: "partner",
							slug: "primary_region",
						},
					],
				});
			}
			if (url.includes("/v2/admin/field-values")) {
				return jsonResponse({
					values: [
						{
							entity_id: "org-berenschot",
							field_id: "cf-region",
							id: "cfv-1",
							object_key: "partner",
							value: "NL",
						},
					],
				});
			}
			if (url.includes("/v2/admin/partners-prm/directory")) {
				return jsonResponse(SAMPLE_DIRECTORY);
			}
			if (url.includes("/v2/admin/partners-prm/managed-workspaces")) {
				return jsonResponse(SAMPLE_WORKSPACES);
			}
			if (
				url.includes("/v2/admin/partners-prm/workspaces/") &&
				url.endsWith("/handoff") &&
				method === "POST"
			) {
				return jsonResponse({
					workspace: {
						...SAMPLE_WORKSPACES.managed_workspaces[0],
						handoff_status: "completed",
					},
				});
			}
			if (url.includes("/v2/admin/partners-prm/referrals")) {
				if (method === "POST") {
					return jsonResponse({
						referral: {
							id: "ref-new",
							...(body as Record<string, unknown>),
							partner_org_name: "Berenschot",
						},
					});
				}
				if (method === "PATCH") {
					return jsonResponse({
						referral: {
							...SAMPLE_REFERRALS.referrals[0],
							...(body as Record<string, unknown>),
						},
					});
				}
				return jsonResponse(SAMPLE_REFERRALS);
			}
			if (
				url.includes("/v2/admin/partners-prm/commissions/bulk-payout") &&
				method === "POST"
			) {
				const payload = body as {
					entry_ids: string[];
					payout_reference: string;
				};
				return jsonResponse({
					commission_ids: payload.entry_ids,
					payout_reference: payload.payout_reference,
					updated_count: payload.entry_ids.length,
				});
			}
			if (url.includes("/v2/admin/partners-prm/commissions")) {
				if (method === "POST") {
					return jsonResponse({
						commission: {
							id: "com-new",
							...(body as Record<string, unknown>),
							partner_org_name: "Berenschot",
						},
					});
				}
				return jsonResponse(SAMPLE_COMMISSIONS);
			}
			if (url.includes("/v2/admin/partners-prm/")) {
				if (method === "PUT") {
					return jsonResponse({
						partner: {
							...SAMPLE_DIRECTORY.partners[0],
							...(body as Record<string, unknown>),
						},
					});
				}
				return jsonResponse(SAMPLE_PARTNER_360);
			}

			return jsonResponse({});
		});

	return { fetchSpy, requests };
}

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

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("partners formatting helpers", () => {
	it("formats EUR cents and basis points cleanly", () => {
		expect(formatEurCents(450_000)).toBe("€4,500");
		expect(formatEurCents(12_550)).toBe("€125.50");
		expect(formatBpsPercent(2000)).toBe("20%");
		expect(formatBpsPercent(1250)).toBe("12.5%");
	});

	it("maps every partner, referral, commission, and handoff status to allowed semantic colors and sentence-case labels", () => {
		const allowed = new Set(["primary", "green", "red", "gray"]);
		for (const s of ["prospect", "active", "paused", "churned"]) {
			expect(allowed.has(partnerStatusBadgeColor(s))).toBe(true);
			expect(partnerStatusLabel(s)).not.toContain("_");
		}
		for (const s of ["submitted", "accepted", "won", "lost"]) {
			expect(allowed.has(referralStatusBadgeColor(s))).toBe(true);
			expect(referralStatusLabel(s)).not.toContain("_");
		}
		for (const s of ["accrued", "approved", "paid", "void"]) {
			expect(allowed.has(commissionStatusBadgeColor(s))).toBe(true);
			expect(commissionStatusLabel(s)).not.toContain("_");
		}
		for (const k of ["referral", "co_sell", "managed_delivery"]) {
			expect(allowed.has(referralKindBadgeColor(k))).toBe(true);
		}
		for (const h of [
			"none",
			"pending",
			"initiated",
			"in_progress",
			"completed",
			"cancelled",
		]) {
			expect(allowed.has(handoffStatusBadgeColor(h))).toBe(true);
			expect(handoffStatusLabel(h)).not.toContain("_");
		}
		expect(partnerStatusLabel("pending_review")).toBe("Pending review");
	});
});

describe("PartnersHubPanel", () => {
	it("renders 5-cell StatStrip, directory presets, and navigates to Partner 360 on row click", async () => {
		createFetchMock();
		renderWithProviders(<PartnersHubPanel />);

		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});

		const metricsRegion = screen.getByRole("region", {
			name: "Partnership metrics",
		});
		expect(within(metricsRegion).getByText("Active partners")).toBeTruthy();
		expect(
			within(metricsRegion).getByText("Managed client workspaces"),
		).toBeTruthy();
		expect(within(metricsRegion).getByText("Pending handoffs")).toBeTruthy();
		expect(within(metricsRegion).getByText("Accrued commissions")).toBeTruthy();
		expect(within(metricsRegion).getByText("Paid commissions")).toBeTruthy();
		expect(within(metricsRegion).getByText("€7,200")).toBeTruthy();
		expect(within(metricsRegion).getByText("€12,000")).toBeTruthy();

		// Filter via preset: Registered shows only TwynstraGudde
		fireEvent.click(screen.getByRole("button", { name: /^Registered/ }));
		await waitFor(() => {
			expect(screen.queryByText("Berenschot")).toBeNull();
			expect(screen.getByText("TwynstraGudde")).toBeTruthy();
		});

		// Filter back to All and click Berenschot row
		fireEvent.click(screen.getByRole("button", { name: /^All/ }));
		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});
		fireEvent.click(screen.getByText("Berenschot"));

		await waitFor(() => {
			expect(screen.getByTestId("current-location").textContent).toContain(
				"/en-US/staff/partners/org-berenschot",
			);
		});
	});

	it("opens Enroll partner modal and submits PUT /partners-prm/:orgId", async () => {
		const { requests } = createFetchMock();
		renderWithProviders(<PartnersHubPanel />);

		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});

		fireEvent.click(screen.getByRole("button", { name: "Enroll partner" }));
		const dialog = await screen.findByRole("dialog");

		fireEvent.change(within(dialog).getByLabelText(/Organisation ID/), {
			target: { value: "org-new-partner" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Referral code/), {
			target: { value: "NEWPARTNER" },
		});

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Enroll partner" }),
		);

		await waitFor(() => {
			const putCall = requests.find(
				(r) =>
					r.method === "PUT" &&
					r.url.includes("/v2/admin/partners-prm/org-new-partner"),
			);
			expect(putCall).toBeDefined();
			expect(putCall?.body).toMatchObject({
				default_commission_bps: 1500,
				referral_code: "NEWPARTNER",
				status: "active",
				tier: "registered",
			});
		});
	});

	it("handles Managed workspaces & handoffs tab and submits workspace handoff", async () => {
		const { requests } = createFetchMock();
		renderWithProviders(<PartnersHubPanel />);

		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});

		fireEvent.click(
			screen.getByRole("tab", { name: /Managed workspaces & handoffs/ }),
		);

		await waitFor(() => {
			expect(screen.getByText("Utrecht Climate Assembly")).toBeTruthy();
		});

		fireEvent.click(screen.getByRole("button", { name: "Complete handoff" }));
		const dialog = await screen.findByRole("dialog");
		expect(
			within(dialog).getByText("Initiate / complete handoff"),
		).toBeTruthy();

		fireEvent.click(
			within(dialog).getByRole("button", { name: "Complete handoff" }),
		);

		await waitFor(() => {
			const postCall = requests.find(
				(r) =>
					r.method === "POST" &&
					r.url.includes(
						"/v2/admin/partners-prm/workspaces/ws-utrecht-1/handoff",
					),
			);
			expect(postCall).toBeDefined();
			expect(postCall?.body).toMatchObject({
				action: "complete",
			});
		});
	});

	it("logs a referral and updates referral status in Referrals & co-sell tab", async () => {
		const { requests } = createFetchMock();
		renderWithProviders(<PartnersHubPanel />);

		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});

		fireEvent.click(screen.getByRole("tab", { name: /Referrals & co-sell/ }));

		await waitFor(() => {
			expect(screen.getByText("Joint municipality tender")).toBeTruthy();
		});

		// Update existing referral status
		const statusSelect = screen.getByLabelText(
			"Referral status for Gemeente Utrecht",
		);
		fireEvent.change(statusSelect, { target: { value: "won" } });

		await waitFor(() => {
			const patchCall = requests.find(
				(r) =>
					r.method === "PATCH" &&
					r.url.includes("/v2/admin/partners-prm/referrals/ref-1"),
			);
			expect(patchCall).toBeDefined();
			expect(patchCall?.body).toMatchObject({ status: "won" });
		});

		// Log new referral
		fireEvent.click(screen.getByRole("button", { name: "Log referral" }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(
			within(dialog).getByLabelText(/Client organisation name/),
			{
				target: { value: "Gemeente Eindhoven" },
			},
		);
		fireEvent.change(within(dialog).getByLabelText(/Engagement kind/), {
			target: { value: "managed_delivery" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Log referral" }),
		);

		await waitFor(() => {
			const postCall = requests.find(
				(r) =>
					r.method === "POST" &&
					r.url.includes("/v2/admin/partners-prm/referrals"),
			);
			expect(postCall).toBeDefined();
			expect(postCall?.body).toMatchObject({
				client_org_name: "Gemeente Eindhoven",
				kind: "managed_delivery",
				partner_org_id: "org-berenschot",
			});
		});
	});

	it("renders Commission ledger EUR sums and executes bulk payout with reference", async () => {
		const { requests } = createFetchMock();
		renderWithProviders(<PartnersHubPanel />);

		await waitFor(() => {
			expect(screen.getByText("Berenschot")).toBeTruthy();
		});

		fireEvent.click(screen.getByRole("tab", { name: /Commission ledger/ }));

		await waitFor(() => {
			expect(screen.getByText("Utrecht annual licence")).toBeTruthy();
		});

		// Footer rollup shows EUR sum (3000 + 1500 = 4500)
		expect(screen.getByText("Sum €4,500")).toBeTruthy();

		// Select first commission row and click bulk payout action
		const checkboxes = screen.getAllByRole("checkbox");
		// checkboxes[0] is select-all, checkboxes[1] is row 1
		fireEvent.click(checkboxes[1]);

		const bulkBtn = await screen.findByRole("button", {
			name: "Mark paid with payout reference",
		});
		fireEvent.click(bulkBtn);

		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Payout reference/), {
			target: { value: "SEPA-2026-1208" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: "Mark paid" }));

		await waitFor(() => {
			const postCall = requests.find(
				(r) =>
					r.method === "POST" &&
					r.url.includes("/v2/admin/partners-prm/commissions/bulk-payout"),
			);
			expect(postCall).toBeDefined();
			expect(postCall?.body).toMatchObject({
				entry_ids: ["com-1"],
				payout_reference: "SEPA-2026-1208",
			});
		});
	});
});

describe("Partner360Page", () => {
	it("renders 5-cell StatStrip, 5 tabs, inline profile edit modal, and Organisation 360 + CustomFieldsSection right rail", async () => {
		const { requests } = createFetchMock();
		renderWithProviders(
			<Partner360Page />,
			"/en-US/staff/partners/org-berenschot",
		);

		await waitFor(() => {
			expect(screen.getByRole("heading", { name: "Berenschot" })).toBeTruthy();
		});

		// 5-cell StatStrip
		const metricsRegion = screen.getByRole("region", {
			name: "Partner summary metrics",
		});
		expect(within(metricsRegion).getByText("Tier")).toBeTruthy();
		expect(within(metricsRegion).getByText("Commission rate")).toBeTruthy();
		expect(within(metricsRegion).getByText("Managed workspaces")).toBeTruthy();
		expect(
			within(metricsRegion).getByText("Certified practitioners"),
		).toBeTruthy();
		expect(within(metricsRegion).getByText("Accrued EUR")).toBeTruthy();
		expect(within(metricsRegion).getByText("20%")).toBeTruthy();
		expect(within(metricsRegion).getByText("€4,500")).toBeTruthy();

		// Right rail: Organisation 360 link + CustomFieldsSection
		const aside = screen.getByTestId("record-aside");
		const orgLink = within(aside).getByRole("link", {
			name: /Open Organisation 360/,
		});
		expect(orgLink.getAttribute("href")).toBe(
			"/en-US/staff/accounts/org-berenschot",
		);
		await waitFor(() => {
			expect(within(aside).getByText("Primary region")).toBeTruthy();
		});

		// Verify all 5 tabs render and switch to Certified practitioners
		expect(
			screen.getByRole("tab", { name: /Overview & agreement/ }),
		).toBeTruthy();
		expect(
			screen.getByRole("tab", { name: /Managed client workspaces/ }),
		).toBeTruthy();
		expect(
			screen.getByRole("tab", { name: /Referrals & co-sell deals/ }),
		).toBeTruthy();
		expect(screen.getByRole("tab", { name: /Commissions/ })).toBeTruthy();

		fireEvent.click(
			screen.getByRole("tab", { name: /Certified practitioners/ }),
		);
		await waitFor(() => {
			expect(screen.getByText("Eva Jansen")).toBeTruthy();
			expect(screen.getByText("Facilitator Certification")).toBeTruthy();
		});

		// Open inline profile edit modal and submit PUT
		fireEvent.click(
			screen.getByRole("button", { name: "Edit partner profile" }),
		);
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Tier/), {
			target: { value: "certified" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Save changes" }),
		);

		await waitFor(() => {
			const putCall = requests.find(
				(r) =>
					r.method === "PUT" &&
					r.url.includes("/v2/admin/partners-prm/org-berenschot"),
			);
			expect(putCall).toBeDefined();
			expect(putCall?.body).toMatchObject({
				tier: "certified",
			});
		});
	});

	it("shows partner.certified_practitioner_count directly when expired licences exist and forwards handoff notes", async () => {
		const requests: Array<{
			body: unknown;
			method: string;
			url: string;
		}> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const method = (init?.method ?? "GET").toUpperCase();
			let parsedBody: unknown = null;
			if (typeof init?.body === "string") {
				try {
					parsedBody = JSON.parse(init.body);
				} catch {
					parsedBody = init.body;
				}
			}
			requests.push({ body: parsedBody, method, url });

			if (
				method === "GET" &&
				url.endsWith("/v2/admin/partners-prm/org-berenschot")
			) {
				return new Response(
					JSON.stringify({
						commissions: [],
						managed_workspaces: [
							{
								client_org_id: "org-utrecht",
								client_org_name: "Gemeente Utrecht",
								client_owner_email: "dpo@utrecht.nl",
								created_at: "2026-06-01T10:00:00Z",
								handoff_state: "active_managed",
								handoff_status: null,
								partner_org_id: "org-berenschot",
								partner_org_name: "Berenschot",
								workspace_id: "ws-handoff-notes",
								workspace_name: "Utrecht Climate Dialogue",
							},
						],
						partner: {
							accrued_commission_cents: 0,
							certified_practitioners_count: 1,
							default_commission_bps: 2000,
							is_partner: true,
							managed_workspaces_count: 1,
							org_id: "org-berenschot",
							org_name: "Berenschot",
							paid_commission_cents: 0,
							pending_handoffs_count: 0,
							referrals_count: 0,
							status: "active",
							tier: "strategic",
						},
						practitioners: [
							{
								app_user_id: "u-active",
								display_name: "Eva Jansen",
								email: "eva@berenschot.nl",
								expires_at: "2027-06-01T00:00:00Z",
								license_id: "lic-active",
								status: "active",
								training_name: "Facilitator Certification",
							},
							{
								app_user_id: "u-expired",
								display_name: "Daan Pieters",
								email: "daan@berenschot.nl",
								expires_at: "2024-01-01T00:00:00Z",
								license_id: "lic-expired",
								status: "active",
								training_name: "Online",
							},
						],
						referrals: [],
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				);
			}
			if (
				method === "POST" &&
				url.includes(
					"/v2/admin/partners-prm/workspaces/ws-handoff-notes/handoff",
				)
			) {
				return new Response(
					JSON.stringify({
						client_org_id: "org-utrecht",
						client_org_name: "Gemeente Utrecht",
						handoff_state: "handoff_pending",
						handoff_status: "pending",
						partner_org_id: "org-berenschot",
						workspace_id: "ws-handoff-notes",
						workspace_name: "Utrecht Climate Dialogue",
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				);
			}
			return new Response(JSON.stringify({ items: [], views: [] }), {
				headers: { "Content-Type": "application/json" },
				status: 200,
			});
		});

		renderWithProviders(
			<Partner360Page />,
			"/en-US/staff/partners/org-berenschot",
		);

		await waitFor(() => {
			expect(screen.getByRole("heading", { name: "Berenschot" })).toBeTruthy();
		});

		// StatStrip shows 1 active certified practitioner, NOT Math.max(1, 2) = 2
		const metricsRegion = screen.getByRole("region", {
			name: "Partner summary metrics",
		});
		const practitionerLabel = within(metricsRegion).getByText(
			"Certified practitioners",
		);
		const practitionerCell = practitionerLabel.parentElement;
		expect(practitionerCell?.textContent).toContain("1");
		expect(practitionerCell?.textContent).not.toContain("2");

		// Expired practitioner row renders Expired badge
		fireEvent.click(
			screen.getByRole("tab", { name: /Certified practitioners/ }),
		);
		await waitFor(() => {
			expect(screen.getByText("Daan Pieters")).toBeTruthy();
			expect(screen.getByText("Expired")).toBeTruthy();
		});

		// Switch to Managed client workspaces and submit handoff with notes
		fireEvent.click(
			screen.getByRole("tab", { name: /Managed client workspaces/ }),
		);
		const handoffBtn = await screen.findByRole("button", {
			name: "Initiate handoff",
		});
		fireEvent.click(handoffBtn);

		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Handoff notes/), {
			target: { value: "Client DPO signed off on billing transfer" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Initiate handoff" }),
		);

		await waitFor(() => {
			const postCall = requests.find(
				(r) =>
					r.method === "POST" &&
					r.url.includes(
						"/v2/admin/partners-prm/workspaces/ws-handoff-notes/handoff",
					),
			);
			expect(postCall).toBeDefined();
			expect(postCall?.body).toMatchObject({
				action: "initiate",
				notes: "Client DPO signed off on billing transfer",
			});
		});
	});
});
