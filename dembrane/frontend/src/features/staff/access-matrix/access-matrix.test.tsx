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
import roleCases from "../workflows/specs/roles.feature?raw";
import { runFeature } from "../workflows/specs/runFeature";
import {
	type AccessMatrixResponse,
	type CompanySystemAccessRow,
	type CompanySystemRow,
	StaffPolicyMatrixTab,
	SystemAccessObjectPage,
	SystemsObjectPage,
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

	if (!Element.prototype.scrollIntoView) {
		Element.prototype.scrollIntoView = () => {};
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
	initialEntry = "/en-US/staff/workflows/access",
	policies = ["staff:grant", "staff:audit", "staff:accounts"],
	readOnly: string[] = [],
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
		staff_policies: policies,
		staff_read_only: readOnly,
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

const SAMPLE_MATRIX: AccessMatrixResponse = {
	last_review: {
		completed_at: "2026-10-01T10:00:00Z",
		id: "rev-1",
		quarter_label: "2026-Q4",
		reviewer_email: "ciso@dembrane.com",
		snapshot_sha256:
			"abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
	},
	policies: [
		{
			can_grant_via_api_key: false,
			description:
				"Grant or revoke staff policies and manage staff API key authority.",
			domain: "Governance & trust",
			endpoint_summary: "POST /v2/admin/access/grants, .../revoke",
			policy: "staff:grant",
		},
		{
			can_grant_via_api_key: true,
			description: "Manage customer subscriptions, invoices, and plan tiers.",
			domain: "Billing",
			endpoint_summary: "GET/POST /v2/admin/billing/*",
			policy: "staff:billing",
		},
	],
	principals: [
		{
			active_policy_count: 2,
			app_user_id: "user-jorim",
			display_name: "Jorim",
			email: "jorim@dembrane.com",
			enforcement_mode: "explicit_grants",
			grants: {
				"staff:billing": {
					access: "write",
					expires_at: null,
					granted: true,
					granted_at: "2026-09-15T09:00:00Z",
					granted_by_email: "ciso@dembrane.com",
					reason: "Founder billing oversight",
				},
				"staff:grant": {
					access: "write",
					expires_at: null,
					granted: true,
					granted_at: "2026-09-15T09:00:00Z",
					granted_by_email: "ciso@dembrane.com",
					reason: "Primary security administrator",
				},
			},
			job_title: "Founder",
		},
		{
			active_policy_count: 0,
			app_user_id: "user-noor",
			display_name: "Noor Vermeer",
			email: "noor@dembrane.com",
			enforcement_mode: "explicit_grants",
			grants: {
				"staff:billing": {
					access: null,
					expires_at: null,
					granted: false,
					granted_at: null,
					granted_by_email: null,
					reason: null,
				},
				"staff:grant": {
					access: null,
					expires_at: null,
					granted: false,
					granted_at: null,
					granted_by_email: null,
					reason: null,
				},
			},
			job_title: "Customer Success",
		},
	],
	role_bundles: [
		{
			description: "Billing only",
			key: "billing_finance",
			label: "Finance",
			policies: ["staff:billing"],
		},
		{
			description: "Manage policies",
			key: "grant",
			label: "Granter",
			policies: ["staff:grant"],
		},
	],
	summary: {
		offboarding_alerts: 1,
		open_questions: 1,
		total_policies: 19,
		total_staff: 2,
		total_systems: 2,
		unowned_systems: 1,
	},
};

const SAMPLE_SYSTEMS: CompanySystemRow[] = [
	{
		approver_email: "ciso@dembrane.com",
		category: "engineering",
		criticality: "critical",
		id: "sys-github",
		last_reviewed_at: "2026-10-01T00:00:00Z",
		name: "GitHub",
		notes: "Primary source code repository.",
		owner_email: "cto@dembrane.com",
		read_levels: "Read",
		slug: "github",
		status: "verified",
		write_levels: "Owner / Maintain / Write",
	},
	{
		approver_email: null,
		category: "analytics",
		criticality: "standard",
		id: "sys-posthog",
		last_reviewed_at: null,
		name: "PostHog",
		notes: null,
		owner_email: null,
		read_levels: "Viewer",
		slug: "posthog",
		status: "review_due",
		write_levels: "Admin",
	},
];

const SAMPLE_ACCESS_ENTRIES: CompanySystemAccessRow[] = [
	{
		access_level: "Admin",
		approved_at: "2026-09-01T00:00:00Z",
		approved_by_email: "ciso@dembrane.com",
		can_admin: true,
		can_read: true,
		can_write: true,
		employment_status: "offboarded",
		id: "acc-1",
		needs_revocation: true,
		open_question: "Confirm token revoked in SSO",
		person_email: "alex.former@dembrane.com",
		person_name: "Alex Former",
		source: "manual",
		staff_app_user_id: null,
		system_id: "sys-github",
		system_name: "GitHub",
		updated_at: "2026-11-15T10:00:00Z",
	},
	{
		access_level: "Write",
		approved_at: "2026-10-01T00:00:00Z",
		approved_by_email: "cto@dembrane.com",
		can_admin: false,
		can_read: true,
		can_write: true,
		employment_status: "active",
		id: "acc-2",
		needs_revocation: false,
		open_question: null,
		person_email: "noor@dembrane.com",
		person_name: "Noor Vermeer",
		source: "live_sync",
		staff_app_user_id: "user-noor",
		system_id: "sys-posthog",
		system_name: "PostHog",
		updated_at: "2026-11-20T10:00:00Z",
	},
];

describe("Authorisation Matrix frontend module", () => {
	it("a read-only reviewer can see permissions without grant, role or sign-off actions", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			jsonResponse(SAMPLE_MATRIX),
		);
		renderWithProviders(
			<StaffPolicyMatrixTab />,
			"/en-US/staff/workflows/access",
			["staff:audit", "staff:grant"],
			["staff:audit", "staff:grant"],
		);
		expect(await screen.findByText("staff:billing")).toBeTruthy();
		expect(screen.queryByTestId("record-quarterly-review-btn")).toBeNull();
		expect(screen.queryByTestId("apply-staff-type-btn")).toBeNull();
		expect(screen.queryByTestId("change-staff-type-user-jorim")).toBeNull();
		expect(
			screen.queryByTestId("matrix-cell-user-jorim-staff:billing"),
		).toBeNull();
		expect(screen.getByTestId("export-matrix-csv-btn")).toBeTruthy();
	});
	it("renders Staff x Policy capabilities on StaffDataView with zero raw Table markup, hides raw endpoints/SHA-256 from main table, requires >= 8-char rationale, and calls grant & revoke endpoints", async () => {
		const source = readFileSync(
			resolve(import.meta.dirname, "StaffPolicyMatrixTab.tsx"),
			"utf8",
		);
		expect(source).toContain("<StaffDataView");
		expect(source).not.toMatch(/<Table[\s.>]/);

		const calls: Array<{ url: string; method: string; body?: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body: parsedBody, method, url });

			if (url.includes("/v2/admin/access/matrix") && method === "GET") {
				return jsonResponse(SAMPLE_MATRIX);
			}
			if (url.includes("/v2/admin/access/grants/revoke") && method === "POST") {
				return jsonResponse({ ok: true }, 200);
			}
			if (url.includes("/v2/admin/access/grants") && method === "POST") {
				return jsonResponse({ grant: { id: "g-1" }, ok: true }, 201);
			}
			return jsonResponse({});
		});

		renderWithProviders(<StaffPolicyMatrixTab />);

		expect(await screen.findByText("staff:grant")).toBeTruthy();
		expect(screen.getByText("staff:billing")).toBeTruthy();
		expect(screen.getAllByText("Jorim").length).toBeGreaterThanOrEqual(1);
		expect(screen.getAllByText("Noor Vermeer").length).toBeGreaterThanOrEqual(
			1,
		);
		// Raw API endpoints stay out of table cells and appear inside the modal on click
		expect(screen.queryByText("GET/POST /v2/admin/billing/*")).toBeNull();
		// Review banner hides raw SHA-256 hash from main pill
		const reviewBadgeText = screen.getByTestId("last-review-badge").textContent;
		expect(reviewBadgeText).toContain(
			"Last review: 2026-Q4 by ciso@dembrane.com",
		);
		expect(reviewBadgeText).not.toContain("abcdef1234");
		for (const format of ["csv", "md"]) {
			const button = screen.getByTestId(`export-matrix-${format}-btn`);
			expect(button.tagName).toBe("BUTTON");
			expect(button.hasAttribute("href")).toBe(false);
		}

		// Grant flow on Noor x staff:billing
		fireEvent.click(screen.getByTestId("matrix-cell-user-noor-staff:billing"));
		expect(await screen.findByTestId("grant-revoke-modal")).toBeTruthy();
		expect(screen.getByText("GET/POST /v2/admin/billing/*")).toBeTruthy();

		const submitBtn = screen.getByTestId("confirm-policy-mutation-btn");
		expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

		const rationaleInput = screen.getByTestId("policy-rationale-input");
		fireEvent.change(rationaleInput, { target: { value: "Too shr" } });
		expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

		fireEvent.change(rationaleInput, {
			target: { value: "Approved by CISO for Q4 renewals" },
		});
		expect((submitBtn as HTMLButtonElement).disabled).toBe(false);

		fireEvent.click(submitBtn);

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.endsWith("/v2/admin/access/grants") &&
						c.method === "POST" &&
						(c.body as { app_user_id?: string })?.app_user_id === "user-noor" &&
						(c.body as { policy?: string })?.policy === "staff:billing" &&
						(c.body as { reason?: string })?.reason ===
							"Approved by CISO for Q4 renewals",
				),
			).toBe(true);
		});

		// Revoke flow on Jorim x staff:billing
		fireEvent.click(screen.getByTestId("matrix-cell-user-jorim-staff:billing"));
		expect(await screen.findByText(/Founder billing oversight/)).toBeTruthy();

		fireEvent.change(screen.getByTestId("policy-rationale-input"), {
			target: { value: "Quarterly least-privilege cleanup" },
		});
		fireEvent.click(screen.getByTestId("confirm-policy-mutation-btn"));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.endsWith("/v2/admin/access/grants/revoke") &&
						c.method === "POST" &&
						(c.body as { app_user_id?: string })?.app_user_id ===
							"user-jorim" &&
						(c.body as { policy?: string })?.policy === "staff:billing",
				),
			).toBe(true);
		});
	});

	it("shows clear 409 error when revoking last staff:grant holder and records quarterly reviews", async () => {
		const calls: Array<{ url: string; method: string; body?: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body: parsedBody, method, url });

			if (url.includes("/v2/admin/access/matrix") && method === "GET") {
				return jsonResponse(SAMPLE_MATRIX);
			}
			if (url.includes("/v2/admin/access/grants/revoke") && method === "POST") {
				return jsonResponse(
					{ detail: "Last staff:grant holder cannot be removed" },
					409,
				);
			}
			if (url.includes("/v2/admin/access/reviews") && method === "POST") {
				return jsonResponse(
					{
						review: {
							completed_at: "2026-12-09T12:00:00Z",
							id: "rev-2",
							quarter_label: "2026-Q4",
							reviewer_email: "ciso@dembrane.com",
							snapshot_sha256: "1234567890abcdef",
						},
					},
					201,
				);
			}
			return jsonResponse({});
		});

		renderWithProviders(<StaffPolicyMatrixTab />);
		expect(await screen.findByText("staff:grant")).toBeTruthy();

		// Trigger 409 on last staff:grant revoke
		fireEvent.click(screen.getByTestId("matrix-cell-user-jorim-staff:grant"));
		fireEvent.change(await screen.findByTestId("policy-rationale-input"), {
			target: { value: "Attempting to remove final admin grant" },
		});
		fireEvent.click(screen.getByTestId("confirm-policy-mutation-btn"));

		expect(await screen.findByTestId("grant-revoke-error")).toBeTruthy();
		expect(screen.getByTestId("grant-revoke-error").textContent).toContain(
			"last remaining administrator",
		);

		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

		// Quarterly review sign-off modal
		fireEvent.click(screen.getByTestId("record-quarterly-review-btn"));
		expect(await screen.findByTestId("quarterly-review-modal")).toBeTruthy();

		fireEvent.change(screen.getByTestId("review-quarter-input"), {
			target: { value: "2026-Q4" },
		});
		fireEvent.change(screen.getByTestId("review-notes-input"), {
			target: { value: "All grants verified against Tidal Control." },
		});
		fireEvent.click(screen.getByTestId("submit-quarterly-review-btn"));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.endsWith("/v2/admin/access/reviews") &&
						c.method === "POST" &&
						(c.body as { quarter_label?: string })?.quarter_label ===
							"2026-Q4" &&
						(c.body as { notes?: string })?.notes ===
							"All grants verified against Tidal Control.",
				),
			).toBe(true);
		});
	});

	it("names exact staff types, counts mixed grants and previews changes before applying a role", async () => {
		const matrixWithRoles: AccessMatrixResponse = {
			...SAMPLE_MATRIX,
			principals: [
				{
					...SAMPLE_MATRIX.principals[0],
					role_match: {
						best_role_key: "cto_security",
						best_role_label: "CTO / Security",
						exact_match: true,
						extra_policies: [],
						missing_policies: [],
					},
				},
				{
					...SAMPLE_MATRIX.principals[1],
					active_policy_count: 2,
					grants: {
						"staff:accounts": {
							access: "write",
							expires_at: null,
							granted: true,
							granted_at: "2026-09-10T09:00:00Z",
							granted_by_email: "jorim@dembrane.com",
							reason: "Account management",
						},
						"staff:billing": {
							access: null,
							expires_at: null,
							granted: false,
							granted_at: null,
							granted_by_email: null,
							reason: null,
						},
						"staff:grant": {
							access: null,
							expires_at: null,
							granted: false,
							granted_at: null,
							granted_by_email: null,
							reason: null,
						},
						"staff:support": {
							access: "read",
							expires_at: null,
							granted: true,
							granted_at: "2026-09-10T09:00:00Z",
							granted_by_email: "jorim@dembrane.com",
							reason: "Support desk coverage",
						},
					},
					role_match: {
						best_role_key: "account_manager",
						best_role_label: "Account manager",
						exact_match: false,
						extra_policies: ["staff:support"],
						missing_policies: [],
					},
				},
			],
			role_bundles: [
				{
					description: "Handle support tickets and user feedback.",
					key: "support",
					label: "Support",
					policies: ["staff:support"],
				},
				{
					description: "Manage customer accounts and workspaces.",
					key: "account_manager",
					label: "Account manager",
					policies: ["staff:accounts"],
				},
				{
					description: "Manage billing rollups, invoices, and plan tiers.",
					key: "billing_finance",
					label: "Billing & finance",
					policies: ["staff:billing", "staff:set_tier", "staff:accounts"],
				},
				{
					description: "Full security, governance, and staff administration.",
					key: "cto_security",
					label: "CTO / Security",
					policies: ["staff:grant", "staff:billing"],
				},
				{
					description: "Read-only audit log and authorisation matrix access.",
					key: "auditor",
					label: "Auditor",
					policies: ["staff:audit"],
				},
			],
		};

		const calls: Array<{ url: string; method: string; body?: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body: parsedBody, method, url });

			if (url.includes("/v2/admin/access/matrix") && method === "GET") {
				return jsonResponse(matrixWithRoles);
			}
			if (url.includes("/v2/admin/access/apply-role") && method === "POST") {
				return jsonResponse({
					added: ["staff:billing", "staff:set_tier"],
					ok: true,
					removed: ["staff:support"],
					role_key: "billing_finance",
				});
			}
			return jsonResponse({});
		});

		renderWithProviders(<StaffPolicyMatrixTab />);

		expect(await screen.findByTestId("staff-types-summary-strip")).toBeTruthy();

		const jorimBadge = screen.getByTestId("staff-type-badge-user-jorim");
		expect(jorimBadge.textContent).toBe("CTO / Security");
		expect(jorimBadge.getAttribute("data-exact-match")).toBe("true");

		const noorBadge = screen.getByTestId("staff-type-badge-user-noor");
		expect(noorBadge.textContent).toBe("1 read only · 1 write");
		expect(noorBadge.getAttribute("data-exact-match")).toBe("false");

		// Review the proposed role for the selected person.
		fireEvent.click(screen.getByTestId("change-staff-type-user-noor"));
		expect(await screen.findByTestId("apply-staff-role-modal")).toBeTruthy();

		// Switch staff type to Billing & finance and inspect live diff preview
		const roleSelect = screen.getByTestId("apply-role-bundle-select");
		fireEvent.click(roleSelect);
		fireEvent.click(
			await screen.findByRole("option", { name: "Billing & finance" }),
		);

		expect(await screen.findByTestId("diff-add-staff:billing")).toBeTruthy();
		expect(screen.getByTestId("diff-add-staff:billing").textContent).toBe(
			"+ staff:billing",
		);
		expect(screen.getByTestId("diff-add-staff:set_tier").textContent).toBe(
			"+ staff:set_tier",
		);
		expect(screen.getByTestId("diff-remove-staff:support").textContent).toBe(
			"- staff:support",
		);

		const submitBtn = screen.getByTestId(
			"confirm-apply-role-btn",
		) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);

		const rationaleInput = screen.getByTestId("apply-role-rationale-input");
		fireEvent.change(rationaleInput, { target: { value: "Too shr" } });
		expect(submitBtn.disabled).toBe(true);

		fireEvent.change(rationaleInput, {
			target: { value: "CISO approved move to Billing & finance bundle" },
		});
		expect(submitBtn.disabled).toBe(false);

		fireEvent.click(submitBtn);

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.endsWith("/v2/admin/access/apply-role") &&
						c.method === "POST" &&
						(c.body as { app_user_id?: string })?.app_user_id === "user-noor" &&
						(c.body as { role_key?: string })?.role_key === "billing_finance" &&
						(c.body as { reason?: string })?.reason ===
							"CISO approved move to Billing & finance bundle",
				),
			).toBe(true);
		});
	});

	it("surfaces 403 and 409 errors cleanly in ApplyStaffRoleModal", async () => {
		let attempt = 0;

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (url.includes("/v2/admin/access/matrix") && method === "GET") {
				return jsonResponse(SAMPLE_MATRIX);
			}
			if (url.includes("/v2/admin/access/apply-role") && method === "POST") {
				attempt += 1;
				if (attempt === 1) {
					return jsonResponse({ detail: "Human staff:grant required" }, 403);
				}
				return jsonResponse(
					{ detail: "Last staff:grant holder cannot be removed" },
					409,
				);
			}
			return jsonResponse({});
		});

		renderWithProviders(<StaffPolicyMatrixTab />);
		expect(await screen.findByTestId("staff-types-summary-strip")).toBeTruthy();

		fireEvent.click(screen.getByTestId("apply-staff-type-btn"));
		expect(await screen.findByTestId("apply-staff-role-modal")).toBeTruthy();

		await chooseRoleOption("principal", /Jorim/);
		await chooseRoleOption("bundle", /Finance/);
		fireEvent.change(screen.getByTestId("apply-role-rationale-input"), {
			target: { value: "Quarterly CISO role standardisation" },
		});
		fireEvent.click(screen.getByTestId("confirm-apply-role-btn"));

		expect(await screen.findByTestId("apply-role-error")).toBeTruthy();
		expect(screen.getByTestId("apply-role-error").textContent).toContain(
			"staff:grant policy in an active human session",
		);

		fireEvent.click(screen.getByTestId("confirm-apply-role-btn"));
		await waitFor(() => {
			expect(screen.getByTestId("apply-role-error").textContent).toContain(
				"last remaining administrator",
			);
		});
	});

	it("SystemsObjectPage uses StaffDataView with zero raw Table markup and renders atomic system rows", async () => {
		const source = readFileSync(
			resolve(import.meta.dirname, "SystemsObjectPage.tsx"),
			"utf8",
		);
		expect(source).toContain("<StaffDataView");
		expect(source).not.toMatch(/<Table[\s.>]/);

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/access/systems")) {
				return jsonResponse({ systems: SAMPLE_SYSTEMS });
			}
			return jsonResponse({ fields: [], values: [], views: [] });
		});

		renderWithProviders(<SystemsObjectPage />);

		expect(await screen.findByText("GitHub")).toBeTruthy();
		expect(screen.getByText("PostHog")).toBeTruthy();
		expect(screen.getByText("cto@dembrane.com")).toBeTruthy();

		fireEvent.click(screen.getByTestId("add-system-btn"));
		expect(await screen.findByTestId("system-editor-form")).toBeTruthy();
	});

	it("SystemAccessObjectPage uses StaffDataView with zero raw Table markup, surfaces offboarding alerts, and filters on click", async () => {
		const source = readFileSync(
			resolve(import.meta.dirname, "SystemAccessObjectPage.tsx"),
			"utf8",
		);
		expect(source).toContain("<StaffDataView");
		expect(source).not.toMatch(/<Table[\s.>]/);

		const patchCalls: Array<{ url: string; body: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (
				url.includes("/v2/admin/access/system-access/") &&
				method === "PATCH"
			) {
				const body =
					typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
				patchCalls.push({ body, url });
				return jsonResponse({
					entry: { ...SAMPLE_ACCESS_ENTRIES[0], ...body },
				});
			}
			if (url.includes("/v2/admin/access/system-access")) {
				return jsonResponse({ entries: SAMPLE_ACCESS_ENTRIES });
			}
			if (url.includes("/v2/admin/access/systems")) {
				return jsonResponse({ systems: SAMPLE_SYSTEMS });
			}
			return jsonResponse({ fields: [], values: [], views: [] });
		});

		renderWithProviders(<SystemAccessObjectPage />);

		expect(await screen.findByText("Alex Former")).toBeTruthy();
		expect(screen.getByText("Noor Vermeer")).toBeTruthy();

		const alertStrip = screen.getByTestId("offboarding-alerts-strip");
		expect(alertStrip.textContent).toContain("1 offboarding access alert");

		// 1-click filter to offboarding alerts
		fireEvent.click(screen.getByTestId("filter-offboarding-alerts-btn"));

		await waitFor(() => {
			expect(screen.getByText("Alex Former")).toBeTruthy();
			expect(screen.queryByText("Noor Vermeer")).toBeNull();
		});

		// Mark revoked on Alex Former
		fireEvent.click(screen.getByRole("button", { name: "Mark revoked" }));

		await waitFor(() => {
			expect(patchCalls.length).toBe(1);
			expect(patchCalls[0]?.url).toContain(
				"/v2/admin/access/system-access/acc-1",
			);
			expect(
				(patchCalls[0]?.body as { access_level?: string })?.access_level,
			).toBe("None");
			expect(
				(patchCalls[0]?.body as { needs_revocation?: boolean })
					?.needs_revocation,
			).toBe(false);
		});
	});
});

async function chooseRoleOption(field: "principal" | "bundle", name: RegExp) {
	fireEvent.click(screen.getByTestId(`apply-role-${field}-select`));
	fireEvent.click(await screen.findByRole("option", { name }));
}
runFeature(roleCases, () => {
	let withRoles = true;
	let principals = SAMPLE_MATRIX.principals;
	const writes: string[] = [];
	const show = async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			if (init?.method === "POST") writes.push(String(input));
			return jsonResponse({
				...SAMPLE_MATRIX,
				principals,
				role_bundles: withRoles ? SAMPLE_MATRIX.role_bundles : undefined,
			});
		});
		renderWithProviders(<StaffPolicyMatrixTab />);
		await screen.findByTestId("staff-types-summary-strip");
	};
	const input = (key: string) => screen.getByTestId(key) as HTMLInputElement;
	const setExpiry = (value: string) =>
		fireEvent.change(input("policy-expiry-input"), { target: { value } });
	const disabled = (key: string) =>
		expect((screen.getByTestId(key) as HTMLButtonElement).disabled).toBe(true);
	const empty = () => {
		expect(input("apply-role-bundle-select").value).toBe("");
		expect(input("apply-role-rationale-input").value).toBe("");
		disabled("confirm-apply-role-btn");
	};
	return {
		"Given Jules can grant two staff roles": show,
		"Given one person can only read billing and another can write until a set date":
			() => {
				principals = SAMPLE_MATRIX.principals.map((person, i) => ({
					...person,
					active_policy_count: 1,
					grants: {
						"staff:billing": {
							...SAMPLE_MATRIX.principals[0].grants["staff:billing"],
							access: i === 0 ? "read" : "write",
							expires_at: i === 0 ? null : "2098-01-01T23:59:59Z",
						},
						"staff:grant": SAMPLE_MATRIX.principals[1].grants["staff:grant"],
					},
					role_match: {
						best_role_key: "billing_finance",
						best_role_label: "Finance",
						exact_match: true,
						extra_policies: [],
						missing_policies: [],
					},
				}));
			},
		"Given the role catalogue is unavailable": () => {
			withRoles = false;
		},
		"Then applying a locally guessed role is unavailable": () => {
			disabled("apply-staff-type-btn");
			expect(
				screen.getByTestId("staff-type-badge-user-jorim").textContent,
			).toBe("2 write");
			expect(screen.getByTestId("staff-type-badge-user-noor").textContent).toBe(
				"No active grants",
			);
			expect(screen.queryByTestId("change-staff-type-user-noor")).toBeNull();
			expect(writes).toEqual([]);
		},
		"Then Jules sees that the level stays the same and cannot submit a change":
			() => {
				expect(
					screen.getByTestId("apply-role-no-changes").textContent,
				).toContain("Access levels and expiry dates stay the same");
				disabled("apply-role-rationale-input");
				disabled("confirm-apply-role-btn");
				expect(writes).toEqual([]);
			},
		"Then neither the person nor the role is preselected": () => {
			expect(input("apply-role-principal-select").value).toBe("");
			empty();
		},
		"Then the form refuses that date without sending the change": () => {
			disabled("confirm-policy-mutation-btn");
			expect(screen.getByText("Choose today or a later date.")).toBeTruthy();
			expect(writes).toEqual([]);
		},
		"Then the matrix shows the limits on both grants instead of the Finance role":
			() => {
				expect(
					screen.getByTestId("staff-type-badge-user-jorim").textContent,
				).toBe("1 read only");
				expect(
					screen.getByTestId("staff-type-badge-user-noor").textContent,
				).toBe("1 write (1 temporary)");
				expect(
					screen.getByTestId("staff-types-summary-strip").textContent,
				).not.toContain("Finance");
			},
		"Then the preview names the recipient and shows permanent write access":
			() => {
				const preview = screen.getByTestId("apply-role-diff-preview");
				expect(preview.textContent).toContain(
					SAMPLE_MATRIX.principals[1].email,
				);
				expect(preview.textContent).toContain("write access and no expiry");
				expect(preview.textContent).toContain("+ staff:billing");
			},
		"Then the proposed access is read only and the end time is clear": () => {
			expect(
				(screen.getByRole("radio", { name: "Read only" }) as HTMLInputElement)
					.checked,
			).toBe(true);
			expect(screen.getByText(/23:59 UTC/)).toBeTruthy();
			expect(
				(screen.getByTestId("confirm-policy-mutation-btn") as HTMLButtonElement)
					.disabled,
			).toBe(false);
		},
		"Then the role and reason are cleared and no change is sent": () => {
			empty();
			expect(writes).toEqual([]);
		},
		"When Jules chooses a future date": () => setExpiry("2098-01-01"),
		"When Jules enters the reason and changes the person": async () => {
			fireEvent.change(input("apply-role-rationale-input"), {
				target: { value: "Approved for this quarter" },
			});
			expect(
				(screen.getByTestId("confirm-apply-role-btn") as HTMLButtonElement)
					.disabled,
			).toBe(false);
			await chooseRoleOption("principal", /Jorim/);
		},
		"When Jules opens Apply staff type": async () => {
			fireEvent.click(screen.getByTestId("apply-staff-type-btn"));
			await screen.findByTestId("apply-staff-role-modal");
		},
		"When Jules opens an empty grant and sets a past end date": async () => {
			fireEvent.click(
				screen.getByTestId("matrix-cell-user-noor-staff:billing"),
			);
			fireEvent.change(await screen.findByTestId("policy-rationale-input"), {
				target: { value: "Quarterly billing review" },
			});
			setExpiry("2000-01-01");
		},
		"When Jules opens the matrix": show,
		"When Jules selects Finance for the reader": async () => {
			fireEvent.click(
				screen.getByRole("button", { name: "Apply staff type to Jorim" }),
			);
			await screen.findByTestId("apply-staff-role-modal");
			empty();
			await chooseRoleOption("bundle", /Finance/);
		},
		"When Jules selects the second person and the billing role": async () => {
			await chooseRoleOption("principal", /Noor/);
			await chooseRoleOption("bundle", /Finance/);
		},
	};
});
