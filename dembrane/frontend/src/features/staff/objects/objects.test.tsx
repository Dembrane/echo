// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import {
	AuditLogObjectPage,
	CampaignsObjectPage,
	ConsentObjectPage,
	InAppBannersObjectPage,
	PoliciesObjectPage,
	PolicyGrantsObjectPage,
	StaffApiKeysObjectPage,
	SuppressionsObjectPage,
	TicketsObjectPage,
} from "./index";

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

	if (typeof globalThis.ResizeObserver === "undefined") {
		globalThis.ResizeObserver = class ResizeObserver {
			disconnect() {}
			observe() {}
			unobserve() {}
		};
	}
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

function renderWithProviders(
	ui: ReactElement,
	initialEntry = "/en-US/staff/objects",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "dir-1",
		is_staff: true,
		staff_policies: [
			"staff:accounts",
			"staff:grant",
			"staff:audit",
			"staff:billing",
			"staff:support_open",
			"staff:announcements",
			"staff:communications_send",
			"staff:automations",
		],
		staff_read_only: [],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<Routes>
							<Route path="*" element={ui} />
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

describe("Staff Objects pages (8 extracted StaffDataView pages)", () => {
	it("TicketsObjectPage renders atomic ticket columns and links Open to /staff/support?ticket=...", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/support/tickets-meta")) {
				return jsonResponse({
					tickets: {
						"t-1": {
							labels: [],
							priority: "urgent",
							sla_due_at: null,
							snoozed_until: null,
							ticket_id: "t-1",
						},
					},
				});
			}
			if (url.includes("/v2/admin/support/tickets?")) {
				return jsonResponse({
					more: false,
					next: null,
					org: null,
					tickets: [
						{
							assignee_name: "Jorim",
							assignee_user_id: "staff-1",
							category: "billing",
							created_at: "2026-12-08T10:00:00Z",
							first_response_at: null,
							id: "t-1",
							kind: "customer",
							last_message: null,
							number: 10420,
							opened_by: "user-1",
							org_id: "org-utrecht",
							org_name: "Gemeente Utrecht",
							requester_email: "alice@utrecht.nl",
							requester_name: "Alice Jansen",
							requester_user_id: "user-1",
							resolved_at: null,
							scope: "org",
							source: "app",
							status: "waiting_on_dembrane",
							subject: "Invoice VAT reference update",
							suggested_category: null,
							updated_at: "2026-12-08T11:00:00Z",
							waiting_since: "2026-12-08T10:00:00Z",
							workspace_id: null,
							workspace_name: null,
						},
					],
				});
			}
			return jsonResponse({});
		});

		renderWithProviders(<TicketsObjectPage />);

		expect(await screen.findByText("#10420")).toBeTruthy();
		expect(screen.getByText("Invoice VAT reference update")).toBeTruthy();
		expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		expect(screen.getByText("Alice Jansen")).toBeTruthy();
		expect(await screen.findByText("Urgent")).toBeTruthy();
		const openLinks = screen.getAllByRole("link", { name: "Open" });
		expect(openLinks[0]?.getAttribute("href")).toContain(
			"/staff/support?ticket=t-1",
		);
	});

	it("CampaignsObjectPage renders atomic title and subject columns and triggers onOpenCampaign on Edit", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/communications/campaigns")) {
				return jsonResponse({
					campaigns: [
						{
							approvedAt: null,
							approvedByStaffUserId: null,
							audienceFilter: { base: "org_members" },
							bodyMarkdownByLocale: { "en-US": "Hello" },
							completedAt: null,
							createdAt: "2026-12-01T09:00:00Z",
							createdByStaffUserId: "staff-1",
							failedCount: 0,
							id: "camp-42",
							messageClass: "product",
							recipientCount: 120,
							scheduledAt: "2026-12-15T09:00:00Z",
							sentCount: 0,
							sourceResourceId: null,
							sourceResourceVersionId: null,
							status: "draft",
							subjectByLocale: { "en-US": "December release highlights" },
							suppressedCount: 0,
							title: "Q4 Product Release",
							topic: "product_updates",
							updatedAt: "2026-12-01T09:00:00Z",
						},
					],
					total: 1,
				});
			}
			return jsonResponse({});
		});

		const onOpenCampaign = vi.fn();
		renderWithProviders(
			<CampaignsObjectPage onOpenCampaign={onOpenCampaign} />,
		);

		expect(await screen.findByText("Q4 Product Release")).toBeTruthy();
		expect(screen.getByText("December release highlights")).toBeTruthy();

		const editButtons = screen.getAllByRole("button", { name: "Edit" });
		fireEvent.click(editButtons[0] as HTMLElement);
		expect(onOpenCampaign).toHaveBeenCalledWith("camp-42");
	});

	it("InAppBannersObjectPage lists banners and retires active banners", async () => {
		const calls: Array<{ method: string; url: string }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			calls.push({ method, url });
			if (url.includes("/v2/me/announcements") && method === "GET") {
				return jsonResponse([
					{
						created_at: "2026-12-05T08:00:00Z",
						expires_at: "2027-01-05T08:00:00Z",
						id: "banner-1",
						level: "urgent",
						translations: [
							{
								languages_code: "en-US",
								message: "Planned maintenance window.",
								title: "Maintenance Friday",
							},
						],
					},
				]);
			}
			return jsonResponse({ ok: true });
		});

		renderWithProviders(<InAppBannersObjectPage />);

		expect(await screen.findByText("Maintenance Friday")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: /Retire now/i }));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "PATCH" &&
						c.url.includes("/v2/admin/announcements/banner-1"),
				),
			).toBe(true);
		});
	});

	it("ConsentObjectPage renders per-topic subscription columns and consent ledger", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/communications/contacts")) {
				return jsonResponse({
					contacts: [
						{
							email: "marieke@utrecht.nl",
							suppressed: false,
							suppressionReason: null,
							topics: {
								events_and_community: {
									legalBasis: null,
									status: "unset",
									updatedAt: null,
								},
								onboarding_tips: {
									legalBasis: "soft_opt_in",
									status: "subscribed",
									updatedAt: "2026-12-04T12:00:00Z",
								},
								product_updates: {
									legalBasis: "explicit_consent",
									status: "subscribed",
									updatedAt: "2026-12-06T12:00:00Z",
								},
								usage_reviews: {
									legalBasis: null,
									status: "unsubscribed",
									updatedAt: "2026-12-02T12:00:00Z",
								},
							},
						},
					],
					total: 1,
				});
			}
			if (url.includes("/v2/admin/communications/consent-events")) {
				return jsonResponse({
					events: [
						{
							action: "opt_in",
							appUserId: "u-1",
							createdAt: "2026-12-06T12:00:00Z",
							email: "marieke@utrecht.nl",
							emailHash: "sha256:abcd",
							id: "ce-1",
							legalBasis: "explicit_consent",
							source: "signup_checkbox",
							topic: "product_updates",
							wordingVersion: "v1_signup_2026_12",
						},
					],
					total: 1,
				});
			}
			return jsonResponse({});
		});

		renderWithProviders(<ConsentObjectPage />);

		expect(await screen.findAllByText("marieke@utrecht.nl")).toHaveLength(2);
		expect(screen.getByText("v1_signup_2026_12")).toBeTruthy();
	});

	it("SuppressionsObjectPage renders clean Reference rows with email hash hidden by default and opens Brevo CSV import modal", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/communications/suppressions")) {
				return jsonResponse({
					suppressions: [
						{
							createdAt: "2026-12-07T08:00:00Z",
							diagnostic: "550 unknown user",
							emailHash: "1234567890abcdef1234567890abcdef",
							provider: "postmark",
							reason: "hard_bounce",
							softBounceCount: 0,
						},
					],
					total: 1,
				});
			}
			return jsonResponse({});
		});

		renderWithProviders(<SuppressionsObjectPage />);

		expect(await screen.findByText("Suppressed #1")).toBeTruthy();
		expect(screen.queryByText(/sha256:1234567890ab/i)).toBeNull();
		expect(screen.getByText("postmark")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "Import Brevo CSV" }));
		expect(await screen.findByLabelText(/Paste CSV contents/i)).toBeTruthy();
	});

	const matrixFixture = {
		policies: [
			{
				can_grant_via_api_key: true,
				description: "View customers.",
				domain: "Accounts & CRM",
				policy: "staff:accounts",
			},
			{
				can_grant_via_api_key: false,
				description: "Review staff activity.",
				domain: "Governance & trust",
				policy: "staff:audit",
			},
		],
		principals: [
			{
				app_user_id: "u1",
				display_name: "Noor",
				email: "noor@example.test",
				grants: {
					"staff:accounts": {
						access: "read",
						expires_at: null,
						granted: true,
						granted_at: "2026-11-01T10:00:00Z",
						granted_by_email: "approver@example.test",
						reason: "Account support",
					},
					"staff:audit": { access: null, granted: false },
				},
			},
		],
	};
	function mockMatrix() {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
			jsonResponse(
				String(input).includes("/v2/admin/access/matrix") ? matrixFixture : {},
			),
		);
	}

	it("lists every policy with live descriptions and key eligibility, even without holders", async () => {
		mockMatrix();
		renderWithProviders(<PoliciesObjectPage />);
		expect(await screen.findByText("staff:accounts")).toBeTruthy();
		expect(screen.getByText("staff:audit")).toBeTruthy();
		expect(screen.getByText("View customers.")).toBeTruthy();
		expect(screen.getByText("Accounts & CRM")).toBeTruthy();
		expect(screen.getByText("Blocked")).toBeTruthy();
		expect(screen.getByText("Allowed")).toBeTruthy();
	});
	it("only shows held grants with level, approver, reason and expiry", async () => {
		mockMatrix();
		renderWithProviders(<PolicyGrantsObjectPage />);
		expect(await screen.findByText("Noor")).toBeTruthy();
		expect(screen.getByText("staff:accounts")).toBeTruthy();
		expect(screen.getByText("Read")).toBeTruthy();
		expect(screen.getByText("approver@example.test")).toBeTruthy();
		expect(screen.getByText("Account support")).toBeTruthy();
		expect(screen.getByText("No expiry")).toBeTruthy();
		expect(screen.queryByText("staff:audit")).toBeNull();
		expect(screen.queryByRole("button", { name: /export csv/i })).toBeNull();
	});

	it("StaffApiKeysObjectPage lists keys, mints a key with one-time raw_token display, and revokes a key", async () => {
		const calls: Array<{ method: string; url: string; body?: unknown }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			const body =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body, method, url });

			if (
				url.includes("/v2/admin/governance/staff-keys/key-1/revoke") &&
				method === "POST"
			) {
				return jsonResponse({
					ok: true,
					revoked_at: "2026-12-09T12:00:00Z",
				});
			}

			if (
				url.includes("/v2/admin/governance/staff-keys") &&
				method === "POST"
			) {
				return jsonResponse({
					key: {
						created_at: "2026-12-09T12:00:00Z",
						expires_at: "2027-03-09T12:00:00Z",
						id: "key-2",
						label: "ci-billing-sync",
						last_used_at: null,
						principal_app_user_id: "u-jorim",
						principal_email: "jorim@dembrane.com",
						principal_name: "Jorim",
						revoked_at: null,
						scopes: ["staff:accounts"],
						status: "active",
						token_prefix: "dmb_sk_new123",
					},
					raw_token: "dmb_sk_new123_super_secret_once_only",
				});
			}

			if (url.includes("/v2/admin/governance/staff-keys") && method === "GET") {
				return jsonResponse({
					keys: [
						{
							created_at: "2026-10-01T00:00:00Z",
							effective_scopes: [],
							expires_at: "2027-10-01T00:00:00Z",
							id: "key-1",
							label: "sam-automation",
							last_used_at: "2026-12-08T10:00:00Z",
							principal_app_user_id: "u-sam",
							principal_email: "sam@dembrane.com",
							principal_name: "Sam",
							revoked_at: null,
							scopes: ["staff:accounts"],
							status: "active",
							token_prefix: "dmb_sk_live99",
						},
					],
				});
			}

			if (url.includes("/v2/admin/governance/staff-roster")) {
				return jsonResponse({
					active_support_sessions: [],
					available_policies: [
						"staff:accounts",
						"staff:audit",
						"staff:grant",
						"staff:support_join",
					],
					staff_keys: [],
					staff_principals: [
						{
							audit_count_30d: 4,
							email: "jorim@dembrane.com",
							id: "u-jorim",
							is_staff: true,
							last_audit_at: "2026-12-08T10:00:00Z",
							name: "Jorim",
							policies: ["staff:accounts", "staff:grant"],
							role: "Founder",
							status: "active",
						},
					],
				});
			}

			return jsonResponse({});
		});

		renderWithProviders(<StaffApiKeysObjectPage />);

		expect(await screen.findByText("sam-automation")).toBeTruthy();
		expect(screen.getByText("dmb_sk_live99")).toBeTruthy();
		expect(screen.getByText("No active scopes")).toBeTruthy();

		// Revoke existing active key
		fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes("/v2/admin/governance/staff-keys/key-1/revoke"),
				),
			).toBe(true);
		});

		// Open Mint API key modal
		fireEvent.click(screen.getByRole("button", { name: "Mint API key" }));
		const labelInput = await screen.findByLabelText(/Key label/i);
		fireEvent.change(labelInput, { target: { value: "ci-billing-sync" } });

		// The issuer has billing, but this key holder does not.
		fireEvent.click(
			await screen.findByPlaceholderText(
				"Default: current signed-in staff user",
			),
		);
		fireEvent.click(
			await screen.findByRole("option", { name: "Jorim (jorim@dembrane.com)" }),
		);

		// Select scope in MultiSelect and confirm forbidden scopes are excluded
		const scopesInput = screen.getByPlaceholderText(
			"Select one or more scopes",
		);
		fireEvent.focus(scopesInput);
		fireEvent.click(scopesInput);
		expect(screen.queryByRole("option", { name: "staff:grant" })).toBeNull();
		expect(screen.queryByRole("option", { name: "staff:billing" })).toBeNull();
		expect(
			screen.queryByRole("option", { name: "staff:support_join" }),
		).toBeNull();
		fireEvent.click(
			await screen.findByRole("option", { name: "staff:accounts" }),
		);

		// Submit mint form (modal button)
		const mintButtons = screen.getAllByRole("button", { name: "Mint API key" });
		fireEvent.click(mintButtons[mintButtons.length - 1] as HTMLElement);

		expect(await screen.findByTestId("minted-raw-token")).toBeTruthy();
		expect(
			screen.getByText("dmb_sk_new123_super_secret_once_only"),
		).toBeTruthy();
		expect(screen.getByText(/Copy this API key now/i)).toBeTruthy();

		const postMint = calls.find(
			(c) =>
				c.method === "POST" &&
				c.url.endsWith("/v2/admin/governance/staff-keys"),
		);
		expect(postMint?.body).toMatchObject({
			expires_in_days: 90,
			label: "ci-billing-sync",
			principal_app_user_id: "u-jorim",
			scopes: ["staff:accounts"],
		});
		fireEvent.click(screen.getByRole("button", { name: "Done" }));
		expect(screen.queryByTestId("minted-raw-token")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Mint API key" }));
		expect(await screen.findByLabelText(/Key label/i)).toBeTruthy();
		expect(screen.queryByTestId("minted-raw-token")).toBeNull();
	});

	it("AuditLogObjectPage renders atomic Actor, Actor email, Target type, Target ID cells and opens JSON drawer", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/governance/audit-events")) {
				return jsonResponse({
					count_30d: 1,
					items: [
						{
							action: "staff.key.mint",
							created_at: "2026-12-08T15:30:00Z",
							detail: { label: "ci-sync" },
							id: "ev-1",
							permission: "staff:grant",
							request_id: "req-42",
							staff_email: "jorim@dembrane.com",
							staff_name: "Jorim",
							staff_user_id: "u-jorim",
							target_id: "key-99",
							target_type: "staff_api_key",
						},
					],
					permissions_facet: [{ count: 1, permission: "staff:grant" }],
				});
			}
			return jsonResponse({});
		});

		renderWithProviders(<AuditLogObjectPage />);

		expect(await screen.findByText("Jorim")).toBeTruthy();
		expect(screen.getByText("jorim@dembrane.com")).toBeTruthy();
		expect(screen.getByText("staff_api_key")).toBeTruthy();
		expect(screen.getByText("key-99")).toBeTruthy();

		fireEvent.click(screen.getByText("staff.key.mint"));
		expect(
			await screen.findByText("Structured event detail (JSON)"),
		).toBeTruthy();
		expect(screen.getByText("req-42")).toBeTruthy();
	});

	it("enforces zero bespoke Mantine <Table> markup across all 8 Object pages and refactored panels", () => {
		const filesToCheck = [
			"src/features/staff/objects/TicketsObjectPage.tsx",
			"src/features/staff/objects/CampaignsObjectPage.tsx",
			"src/features/staff/objects/InAppBannersObjectPage.tsx",
			"src/features/staff/objects/ConsentObjectPage.tsx",
			"src/features/staff/objects/SuppressionsObjectPage.tsx",
			"src/features/staff/objects/PoliciesObjectPage.tsx",
			"src/features/staff/objects/StaffApiKeysObjectPage.tsx",
			"src/features/staff/objects/AuditLogObjectPage.tsx",
			"src/features/staff/communications/CommunicationsPage.tsx",
			"src/features/staff/communications/InAppAnnouncementsPanel.tsx",
			"src/features/staff/governance/StaffAndKeysPanel.tsx",
		];

		for (const relPath of filesToCheck) {
			const content = readFileSync(resolve(process.cwd(), relPath), "utf8");
			expect(content, `${relPath} must not contain bespoke <Table`).not.toMatch(
				/<Table[\s.>]/,
			);
			expect(
				content,
				`${relPath} must not import Table from mantine`,
			).not.toMatch(/\bTable\b[\s,]*\}[\s]*from\s+"@mantine\/core"/);
		}
	});
});
