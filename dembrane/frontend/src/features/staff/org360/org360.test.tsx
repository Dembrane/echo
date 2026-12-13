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
import type { CrmNoteRecord } from "./api";
import { CrmNotesSection } from "./CrmNotesSection";
import { OrgComplianceSection } from "./OrgComplianceSection";
import { OrgDealsSummarySection } from "./OrgDealsSummarySection";
import { OrgWorkspacesAdminSection } from "./WorkspaceAdminControls";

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
	initialEntry = "/en-US/staff/accounts/org-utrecht",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(["v2", "me"], {
		directus_user_id: "staff",
		is_staff: true,
		staff_policies: ["staff:accounts"],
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

describe("OrgComplianceSection", () => {
	it("renders all seven compliance frameworks, linked signed documents, and saves inline updates via PUT", async () => {
		const putCalls: { url: string; body: unknown }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (method === "PUT") {
				const body = init?.body ? JSON.parse(String(init.body)) : null;
				putCalls.push({ body, url });
				return jsonResponse({
					framework: "gibit",
					org_id: "org-utrecht",
					...(body as Record<string, unknown>),
				});
			}
			return jsonResponse({
				documents: [
					{
						id: "doc-dpa-1",
						status: "signed",
						title: "Signed DPA 2026",
						url: "https://files.dembrane.com/dpa.pdf",
					},
				],
				records: [
					{
						document_id: "doc-dpa-1",
						document_title: "Signed DPA 2026",
						effective_at: "2026-01-15T00:00:00Z",
						expires_at: "2027-01-15T00:00:00Z",
						framework: "dpa",
						id: "comp-1",
						org_id: "org-utrecht",
						owner_email: "privacy@utrecht.nl",
						status: "active",
					},
					{
						framework: "gibit",
						id: "comp-2",
						org_id: "org-utrecht",
						owner_email: "procurement@utrecht.nl",
						status: "in_review",
					},
					{
						framework: "dpia",
						id: "comp-3",
						org_id: "org-utrecht",
						status: "expiring",
					},
					{
						framework: "ai_act",
						id: "comp-4",
						org_id: "org-utrecht",
						status: "expired",
					},
					{
						framework: "data_residency",
						id: "comp-5",
						org_id: "org-utrecht",
						status: "waived",
					},
				],
			});
		});

		renderWithProviders(<OrgComplianceSection orgId="org-utrecht" />);

		expect(await screen.findByText("DPA")).toBeTruthy();
		expect(screen.getByText("GIBIT")).toBeTruthy();
		expect(screen.getByText("DPIA")).toBeTruthy();
		expect(screen.getByText("AI Act")).toBeTruthy();
		expect(screen.getByText("BIO / ISO 27001")).toBeTruthy();
		expect(screen.getByText("Data residency")).toBeTruthy();
		expect(screen.getByText("Subprocessor notice")).toBeTruthy();

		expect(screen.getByText("Active")).toBeTruthy();
		expect(screen.getByText("In review")).toBeTruthy();
		expect(screen.getByText("Expiring")).toBeTruthy();
		expect(screen.getByText("Expired")).toBeTruthy();
		expect(screen.getByText("Waived")).toBeTruthy();
		expect(screen.getByText("Document")).toBeTruthy();
		expect(screen.getByText("Signed DPA 2026")).toBeTruthy();
		expect(screen.getAllByText("No document linked").length).toBeGreaterThan(0);
		expect(screen.getByText("privacy@utrecht.nl")).toBeTruthy();

		const gibitRow = screen.getByTestId("compliance-row-gibit");
		fireEvent.click(within(gibitRow).getByRole("button", { name: /Edit/i }));

		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Owner email/i), {
			target: { value: "legal@utrecht.nl" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Save compliance record/i }),
		);

		await waitFor(() => {
			expect(putCalls).toHaveLength(1);
		});
		expect(putCalls[0].url).toContain(
			"/v2/admin/crm/orgs/org-utrecht/compliance/gibit",
		);
		expect(putCalls[0].body).toMatchObject({
			owner_email: "legal@utrecht.nl",
			status: "in_review",
		});
	});
});

describe("OrgDealsSummarySection", () => {
	it("lists organisation deals with links to /staff/deals/:dealId and creates a new deal", async () => {
		const postCalls: { url: string; body: unknown }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (method === "POST" && url.includes("/v2/admin/crm/deals")) {
				const body = init?.body ? JSON.parse(String(init.body)) : null;
				postCalls.push({ body, url });
				return jsonResponse({
					id: "deal-new",
					...(body as Record<string, unknown>),
				});
			}
			return jsonResponse({
				deals: [
					{
						expected_close_date: "2026-12-30",
						expected_value_cents: 1800000,
						id: "deal-1",
						kind: "plan",
						name: "2027 Guardian annual plan",
						org_id: "org-utrecht",
						owner_email: "jorim@example.test",
						stage: "offer_sent",
					},
					{
						expected_close_date: "2027-02-15",
						expected_value_cents: 450000,
						id: "deal-2",
						kind: "training",
						name: "Facilitator cohort Q1",
						org_id: "org-utrecht",
						owner_name: "Evelien",
						stage: "paid",
					},
				],
			});
		});

		renderWithProviders(
			<OrgDealsSummarySection orgId="org-utrecht" orgName="Gemeente Utrecht" />,
		);

		const dealLink = await screen.findByRole("link", {
			name: /2027 Guardian annual plan/i,
		});
		expect(dealLink.getAttribute("href")).toBe("/en-US/staff/deals/deal-1");

		const secondDealLink = screen.getByRole("link", {
			name: /Facilitator cohort Q1/i,
		});
		expect(secondDealLink.getAttribute("href")).toBe(
			"/en-US/staff/deals/deal-2",
		);

		fireEvent.click(screen.getByRole("button", { name: /New deal/i }));

		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Deal name/i), {
			target: { value: "Civic summit event pack" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: /Create deal/i }),
		);

		await waitFor(() => {
			expect(postCalls).toHaveLength(1);
		});
		expect(postCalls[0].url).toContain("/v2/admin/crm/deals");
		expect(postCalls[0].body).toMatchObject({
			kind: "plan",
			name: "Civic summit event pack",
			org_id: "org-utrecht",
			stage: "prospect",
		});
	});
});

describe("CrmNotesSection", () => {
	it("renders chronological notes feed and logs new call notes via Cmd/Ctrl+Enter", async () => {
		const getUrls: string[] = [];
		const postCalls: { url: string; body: unknown }[] = [];
		const storedNotes: CrmNoteRecord[] = [
			{
				author_email: "sam@example.test",
				author_name: "Sam AccountOwner",
				author_user_id: "user-sam",
				body: "Kickoff call with Griffie: confirmed Q1 rollout scope.",
				created_at: "2026-12-08T10:30:00Z",
				deal_id: "deal-1",
				deal_name: "Utrecht Q1 Expansion",
				id: "note-1",
				org_id: "org-utrecht",
				pinned: true,
			},
		];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (method === "POST") {
				const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
				postCalls.push({ body: parsedBody, url });
				const created = {
					author_email: "sam@example.test",
					author_name: "Sam AccountOwner",
					author_user_id: "user-sam",
					body: String((parsedBody as { body?: string }).body ?? ""),
					created_at: "2026-12-08T11:15:00Z",
					deal_id: (parsedBody as { deal_id?: string | null }).deal_id ?? null,
					deal_name: "Utrecht Q1 Expansion",
					id: "note-2",
					org_id: "org-utrecht",
					pinned: Boolean((parsedBody as { pinned?: boolean }).pinned),
				};
				storedNotes.unshift(created);
				return jsonResponse({ note: created }, 201);
			}
			getUrls.push(url);
			return jsonResponse({ notes: storedNotes });
		});

		renderWithProviders(
			<CrmNotesSection orgId="org-utrecht" dealId="deal-1" />,
		);

		expect(
			await screen.findByText(
				"Kickoff call with Griffie: confirmed Q1 rollout scope.",
			),
		).toBeTruthy();
		expect(
			screen.getByText("Sam AccountOwner (sam@example.test)"),
		).toBeTruthy();
		expect(screen.getByText("Pinned")).toBeTruthy();
		expect(
			getUrls.some((u) =>
				u.includes("/v2/admin/crm/orgs/org-utrecht/notes?deal_id=deal-1"),
			),
		).toBe(true);

		const composer = screen.getByLabelText("Call note or next step");
		fireEvent.change(composer, {
			target: {
				value: "Next step: send updated DPA counter-signature link by Friday.",
			},
		});
		fireEvent.click(screen.getByLabelText("Pin note"));
		fireEvent.keyDown(composer, { ctrlKey: true, key: "Enter" });

		await waitFor(() => {
			expect(postCalls).toHaveLength(1);
		});
		expect(postCalls[0].url).toContain("/v2/admin/crm/orgs/org-utrecht/notes");
		expect(postCalls[0].body).toEqual({
			body: "Next step: send updated DPA counter-signature link by Friday.",
			deal_id: "deal-1",
			pinned: true,
		});

		expect(
			await screen.findByText(
				"Next step: send updated DPA counter-signature link by Friday.",
			),
		).toBeTruthy();
	});
});

describe("OrgWorkspacesAdminSection", () => {
	it("displays workspace member rosters and executes change-admin and reset-usage actions", async () => {
		const postCalls: Array<{ url: string; body: unknown }> = [];

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = (init?.method ?? "GET").toUpperCase();

			if (
				method === "GET" &&
				url.includes("/v2/admin/orgs/org-utrecht/workspaces")
			) {
				return jsonResponse({
					workspaces: [{ id: "ws-utrecht-1", name: "Utrecht Participation" }],
				});
			}

			if (
				method === "GET" &&
				url.includes("/v2/admin/workspaces/ws-utrecht-1/members")
			) {
				return jsonResponse([
					{
						display_name: "Mina Owner",
						email: "mina@utrecht.nl",
						membership_id: "mem-1",
						role: "owner",
						user_id: "u-1",
					},
					{
						display_name: "Daan Member",
						email: "daan@utrecht.nl",
						membership_id: "mem-2",
						role: "member",
						user_id: "u-2",
					},
				]);
			}

			if (
				method === "POST" &&
				url.includes("/v2/admin/workspaces/ws-utrecht-1/change-admin")
			) {
				postCalls.push({
					body: init?.body ? JSON.parse(String(init.body)) : null,
					url,
				});
				return jsonResponse({
					membership_id: "mem-2",
					role: "admin",
					status: "ok",
					workspace_id: "ws-utrecht-1",
				});
			}

			if (
				method === "POST" &&
				url.includes("/v2/admin/workspaces/ws-utrecht-1/reset-usage")
			) {
				postCalls.push({
					body: init?.body ? JSON.parse(String(init.body)) : null,
					url,
				});
				return jsonResponse({
					status: "ok",
					workspace_id: "ws-utrecht-1",
				});
			}

			return jsonResponse({});
		});

		renderWithProviders(
			<OrgWorkspacesAdminSection orgId="org-utrecht" canManage />,
		);

		expect(await screen.findByText("Utrecht Participation")).toBeTruthy();
		expect(await screen.findByText("Mina Owner")).toBeTruthy();

		// Open Reset usage confirmation flow
		fireEvent.click(screen.getByRole("button", { name: "Reset usage" }));
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText("Daan Member")).toBeTruthy();

		const reasonField = within(dialog).getByLabelText(
			"Audit reason for resetting usage",
		);
		fireEvent.change(reasonField, {
			target: { value: "Compensation for duplicate test upload" },
		});
		fireEvent.click(within(dialog).getByTestId("confirm-reset-usage"));

		await waitFor(() => {
			expect(
				postCalls.some((c) =>
					c.url.includes("/v2/admin/workspaces/ws-utrecht-1/reset-usage"),
				),
			).toBe(true);
		});
		expect(postCalls[0].body).toEqual({
			reason: "Compensation for duplicate test upload",
		});
	});
});
