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
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import { ComplianceGovernancePanel } from "./ComplianceGovernancePanel";
import { FieldsAndViewsAdminPanel } from "./FieldsAndViewsAdminPanel";
import { StaffAndKeysPanel } from "./StaffAndKeysPanel";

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

function renderWithProviders(
	ui: ReactElement,
	initialEntry = "/en-US/staff/compliance",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "test",
		is_staff: true,
		staff_policies: ["staff:accounts", "staff:audit", "staff:privacy"],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						<Routes>
							<Route path="/:language/*" element={ui} />
						</Routes>
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

describe("ComplianceGovernancePanel", () => {
	it("renders compliance register stat strip, updates compliance status inline, and opens audit JSON drawer", async () => {
		const calls: { method: string; url: string; body?: unknown }[] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body: parsedBody, method, url });

			if (url.includes("/v2/admin/compliance") && method === "GET") {
				return jsonResponse({
					records: [
						{
							auto_detected: true,
							document: {
								id: "doc-1",
								kind: "dpa",
								reference: "DPA-2026-01",
								signed_at: "2026-11-01T10:00:00Z",
								status: "signed",
								title: "Signed DPA 2026",
							},
							document_id: "doc-1",
							effective_at: "2026-11-01T00:00:00Z",
							evidence_document_id: "doc-1",
							evidence_document_reference: "DPA-2026-01",
							evidence_document_status: "signed",
							evidence_document_title: "Signed DPA 2026",
							evidence_url: null,
							expires_at: "2027-11-01T00:00:00Z",
							external_url: null,
							framework: "dpa",
							id: "rec-1",
							notes: "Standard municipality DPA",
							org_id: "org-utrecht",
							org_name: "Gemeente Utrecht",
							owner_email: "privacy@utrecht.nl",
							status: "active",
							updated_at: "2026-11-01T10:00:00Z",
							updated_by: null,
						},
						{
							auto_detected: false,
							document: null,
							document_id: null,
							effective_at: null,
							evidence_document_id: null,
							evidence_document_reference: null,
							evidence_document_status: null,
							evidence_document_title: null,
							evidence_url: null,
							expires_at: null,
							external_url: null,
							framework: "gibit",
							id: "rec-2",
							notes: null,
							org_id: "org-utrecht",
							org_name: "Gemeente Utrecht",
							owner_email: null,
							status: "in_review",
							updated_at: "2026-12-01T10:00:00Z",
							updated_by: null,
						},
					],
					summary: {
						by_framework: { dpa: 1, gibit: 1 },
						by_status: { active: 1, in_review: 1 },
						total: 2,
					},
				});
			}

			if (
				url.includes("/v2/admin/crm/orgs/org-utrecht/compliance") &&
				method === "GET"
			) {
				return jsonResponse({
					documents: [
						{
							id: "doc-1",
							kind: "dpa",
							reference: "DPA-2026-01",
							status: "signed",
							title: "Signed DPA 2026",
						},
						{
							id: "doc-gibit-1",
							kind: "other",
							reference: "GIBIT-2026-02",
							status: "signed",
							title: "GIBIT Addendum v1.2",
						},
					],
					records: [],
				});
			}

			if (
				url.includes("/v2/admin/crm/orgs/org-utrecht/compliance/gibit") &&
				method === "PUT"
			) {
				return jsonResponse({
					auto_detected: false,
					document: null,
					document_id: null,
					effective_at: null,
					expires_at: null,
					external_url: null,
					framework: "gibit",
					id: "rec-2",
					notes: "Approved by CISO",
					org_id: "org-utrecht",
					org_name: "Gemeente Utrecht",
					owner_email: "ciso@utrecht.nl",
					status: "active",
					updated_at: "2026-12-08T12:00:00Z",
					updated_by: "staff-1",
				});
			}

			if (url.includes("/v2/admin/governance/staff-roster")) {
				return jsonResponse({
					active_support_sessions: [],
					available_policies: ["staff:audit", "staff:accounts"],
					staff_keys: [],
					staff_principals: [
						{
							audit_count_30d: 9,
							email: "jorim@example.test",
							id: "11111111-1111-4111-8111-111111111111",
							is_staff: true,
							last_audit_at: "2026-12-08T11:00:00Z",
							name: "Jorim",
							policies: ["staff:audit", "staff:accounts"],
							role: "Administrator",
							status: "active",
						},
					],
				});
			}

			if (url.includes("/v2/admin/governance/audit-events")) {
				return jsonResponse({
					count_30d: 9,
					items: [
						{
							action: "staff.compliance.upsert",
							created_at: "2026-12-08T11:45:00Z",
							detail: { framework: "gibit" },
							id: "ev-1",
							permission: "staff:accounts",
							request_id: "req-audit-99",
							staff_email: "jorim@example.test",
							staff_name: "Jorim",
							staff_user_id: "11111111-1111-4111-8111-111111111111",
							target_id: "org-utrecht",
							target_type: "organisation",
						},
					],
					permissions_facet: [{ count: 9, permission: "staff:accounts" }],
				});
			}

			return jsonResponse({});
		});

		renderWithProviders(<ComplianceGovernancePanel />);

		expect(
			await screen.findByText("Organisations with signed DPA"),
		).toBeTruthy();
		expect(
			(await screen.findAllByText("Gemeente Utrecht")).length,
		).toBeGreaterThan(0);

		const dpaDocLink = await screen.findByRole("link", {
			name: "Signed DPA 2026",
		});
		expect(dpaDocLink.getAttribute("href")).toContain(
			"/staff/accounts/org-utrecht/documents/doc-1",
		);
		expect(screen.getByText("DPA-2026-01")).toBeTruthy();
		expect(screen.getAllByText("signed").length).toBeGreaterThan(0);
		expect(
			within(screen.getByRole("table")).getByText("No document linked"),
		).toBeTruthy();

		// Open inline compliance modal for GIBIT row
		const updateButtons = await screen.findAllByRole("button", {
			name: /Update status/i,
		});
		fireEvent.click(updateButtons[1]);

		const notesInput = await screen.findByLabelText("Governance notes");
		fireEvent.change(notesInput, { target: { value: "Approved by CISO" } });
		fireEvent.click(screen.getByRole("button", { name: "Save status" }));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "PUT" &&
						c.url.includes("/v2/admin/crm/orgs/org-utrecht/compliance/gibit"),
				),
			).toBe(true);
		});

		// Switch to Staff audit log tab and open JSON drawer
		fireEvent.click(screen.getByRole("tab", { name: /Staff audit log/i }));
		const actionCell = await screen.findByText("staff.compliance.upsert");
		fireEvent.click(actionCell);

		expect(
			await screen.findByText("Structured event detail (JSON)"),
		).toBeTruthy();
		expect(screen.getAllByText(/req-audit-99/).length).toBeGreaterThan(0);
	});
});

describe("StaffAndKeysPanel", () => {
	it("shows staff policy matrix, revokes active support sessions in 1 click, and shows CLI key guidance", async () => {
		const calls: { method: string; url: string }[] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			calls.push({ method, url });

			if (url.includes("/v2/admin/governance/staff-roster")) {
				return jsonResponse({
					active_support_sessions: [
						{
							created_at: "2026-12-08T09:00:00Z",
							expires_at: "2026-12-09T09:00:00Z",
							id: "sess-123",
							mode: "read_only",
							org_id: "org-eindhoven",
							org_name: "Gemeente Eindhoven",
							staff_email: "support@example.test",
							staff_name: "Sanne",
							staff_user_id: "staff-2",
							workspace_id: "ws-eindhoven",
							workspace_name: "Eindhoven Burgerberaad",
						},
					],
					available_policies: [
						"staff:audit",
						"staff:grant",
						"staff:support_join",
					],
					staff_keys: [
						{
							created_at: "2026-10-01T00:00:00Z",
							expires_at: "2027-10-01T00:00:00Z",
							id: "key-1",
							label: "sam-automation",
							last_used_at: "2026-12-08T10:00:00Z",
							name: "sam-automation",
							policies: ["staff:accounts"],
							revoked_at: null,
							scopes: ["staff:accounts"],
							staff_email: "sam@example.test",
							staff_user_id: "staff-sam",
						},
					],
					staff_principals: [
						{
							audit_count_30d: 21,
							email: "jorim@example.test",
							id: "staff-1",
							is_staff: true,
							last_audit_at: "2026-12-08T11:30:00Z",
							name: "Jorim",
							policies: ["staff:audit", "staff:grant", "staff:support_join"],
							role: "Administrator",
							status: "active",
						},
					],
				});
			}

			if (
				url.includes("/v2/admin/governance/support-sessions/sess-123/revoke") &&
				method === "POST"
			) {
				return jsonResponse({
					ended_at: "2026-12-08T12:00:00Z",
					expires_at: "2026-12-08T12:00:00Z",
					id: "sess-123",
					status: "revoked",
				});
			}

			return jsonResponse({});
		});

		renderWithProviders(<StaffAndKeysPanel />, "/en-US/staff/staff");

		expect(await screen.findByText("Named policy catalogue")).toBeTruthy();
		expect(screen.getByText("jorim@example.test")).toBeTruthy();

		// Active support sessions tab -> 1-click revoke
		fireEvent.click(
			screen.getByRole("tab", { name: /Active support sessions/i }),
		);
		expect(await screen.findByText("Eindhoven Burgerberaad")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Revoke session/i }));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes(
							"/v2/admin/governance/support-sessions/sess-123/revoke",
						),
				),
			).toBe(true);
		});

		// Staff API keys tab -> metadata + CLI note
		fireEvent.click(screen.getByRole("tab", { name: /Staff API keys/i }));
		expect(await screen.findByText("sam-automation")).toBeTruthy();
		expect(screen.getByText(/bun run accounts:staff-key/)).toBeTruthy();
	});
});

describe("FieldsAndViewsAdminPanel", () => {
	it("seeds Notion & Attio legacy fields, creates custom fields, imports JSON rows, and deletes shared views", async () => {
		const calls: { method: string; url: string; body?: unknown }[] = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();
			const parsedBody =
				typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			calls.push({ body: parsedBody, method, url });

			if (url.includes("/v2/admin/fields/seed-legacy") && method === "POST") {
				return jsonResponse({
					fields: [
						{
							archived_at: null,
							field_type: "select",
							id: "f-seeded",
							label: "ICP Segment",
							legacy_source: "attio",
							object_key: "organisation",
							position: 10,
							slug: "icp_segment",
						},
					],
				});
			}

			if (url.includes("/v2/admin/fields/import") && method === "POST") {
				return jsonResponse({
					fields_created: [],
					object_key: "organisation",
					rows_processed: 1,
					skipped_slugs: [],
					source: "notion",
					values_upserted: 2,
				});
			}

			if (url.endsWith("/v2/admin/fields") && method === "POST") {
				return jsonResponse({
					archived_at: null,
					field_type: "text",
					id: "f-new",
					label: "Procurement portal",
					legacy_source: null,
					object_key: "organisation",
					position: 20,
					slug: "procurement_portal",
				});
			}

			if (url.includes("/v2/admin/fields") && method === "GET") {
				return jsonResponse({
					fields: [
						{
							archived_at: null,
							field_type: "select",
							id: "f-1",
							label: "ICP Segment",
							legacy_property_name: "ICP Segment",
							legacy_source: "attio",
							object_key: "organisation",
							position: 10,
							slug: "icp_segment",
						},
					],
				});
			}

			if (
				url.includes("/v2/admin/views/view-shared-1") &&
				method === "DELETE"
			) {
				return jsonResponse({ deleted: true });
			}

			if (url.includes("/v2/admin/views") && method === "GET") {
				return jsonResponse({
					views: [
						{
							id: "view-shared-1",
							is_default: true,
							is_shared: true,
							layout: "table",
							name: "Dutch municipalities",
							object_key: "organisation",
							position: 0,
							state: {},
						},
					],
				});
			}

			return jsonResponse({});
		});

		renderWithProviders(<FieldsAndViewsAdminPanel />, "/en-US/staff/fields");

		expect(await screen.findByText("ICP Segment")).toBeTruthy();
		expect(await screen.findByText("Dutch municipalities")).toBeTruthy();

		// 1-click seed legacy fields
		fireEvent.click(
			screen.getByRole("button", { name: "Seed Notion & Attio legacy fields" }),
		);
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes("/v2/admin/fields/seed-legacy"),
				),
			).toBe(true);
		});

		// Create new custom field modal
		fireEvent.click(screen.getByRole("button", { name: "New custom field" }));
		const labelInput = await screen.findByLabelText("Field label");
		fireEvent.change(labelInput, { target: { value: "Procurement portal" } });
		fireEvent.click(screen.getByRole("button", { name: "Create field" }));

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.endsWith("/v2/admin/fields") &&
						(c.body as { slug?: string })?.slug === "procurement_portal",
				),
			).toBe(true);
		});

		// Import Notion / Attio JSON modal
		fireEvent.click(
			screen.getByRole("button", { name: "Import Notion / Attio JSON" }),
		);
		fireEvent.click(
			await screen.findByRole("button", { name: "Import attributes" }),
		);

		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes("/v2/admin/fields/import") &&
						Array.isArray((c.body as { rows?: unknown[] })?.rows),
				),
			).toBe(true);
		});

		// Delete shared saved view
		fireEvent.click(screen.getByRole("button", { name: /Delete view/i }));
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "DELETE" &&
						c.url.includes("/v2/admin/views/view-shared-1"),
				),
			).toBe(true);
		});
	});
});
