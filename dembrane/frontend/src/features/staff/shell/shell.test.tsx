// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { Badge, Button, MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SearchBlock } from "@/features/sidebar/blocks/SearchBlock";
import {
	canViewStaffNavItem,
	findStaffNavItemByPath,
	getStaffNavDescription,
	getStaffNavLabel,
	getStaffSectionTitle,
	getVisibleStaffNavSections,
	normalizeStaffSearchResponse,
	RecordPage,
	resolveAdminToStaffPath,
	resolveStaffLegacyRedirect,
	SplitDrawer,
	STAFF_LEGACY_TAB_REDIRECTS,
	STAFF_NAV_BY_ID,
	STAFF_NAV_ITEMS,
	STAFF_NAV_SECTIONS,
	StaffCommandPalette,
	StaffPageHeader,
} from "./index";
import { STAFF_POLICIES } from "./navConfig";
import {
	matchesTable,
	STAFF_TABLE_KEYS,
	STAFF_WORKFLOW_TABLES,
	staffNavigation,
	tableForRecord,
} from "./workflowTables";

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
	initialEntry = "/en-US/staff/overview",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
		},
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						{ui}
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

describe("navConfig", () => {
	it("does not redirect a name inherited from Object.prototype", () => {
		for (const key of ["constructor", "__proto__", "toString"]) {
			expect(resolveStaffLegacyRedirect(`/staff/${key}`)).toBeNull();
			expect(resolveStaffLegacyRedirect(key)).toBeNull();
		}
	});

	it("defines all staff sections, routes, triage badge support, and legacy redirects", () => {
		expect(STAFF_NAV_SECTIONS.map((s) => s.id)).toEqual([
			"top",
			"workflows",
			"objects",
		]);
		expect(STAFF_NAV_ITEMS).toHaveLength(39);
		expect(STAFF_POLICIES).toContain("staff:automations");
		expect(STAFF_POLICIES).toContain("staff:automations_run");
		expect(STAFF_NAV_BY_ID.triage.supportsBadgeCount).toBe(true);
		expect(STAFF_NAV_BY_ID.triage.to).toBe("/staff/triage");
		expect(STAFF_NAV_BY_ID.communications.to).toBe("/staff/communications");
		expect(STAFF_NAV_BY_ID["staff-members"].to).toBe("/staff/staff-members");
		const sectionIds = (id: string) =>
			STAFF_NAV_SECTIONS.find((s) => s.id === id)?.items.map((i) => i.id);
		expect(sectionIds("workflows")).toEqual([
			"support",
			"workflow-sales",
			"workflow-gtm",
			"communications",
			"workflow-renewals",
			"workflow-accounting",
			"workflow-analytics",
			"workflow-access",
		]);
		expect(sectionIds("objects")).toHaveLength(29);
		expect(Object.keys(STAFF_TABLE_KEYS).sort()).toEqual(
			sectionIds("objects")?.sort(),
		);
		const keys = Object.values(STAFF_TABLE_KEYS).flat();
		expect(new Set(keys).size).toBe(keys.length);
		for (const [id, records] of Object.entries(STAFF_TABLE_KEYS))
			for (const key of records) expect(tableForRecord(key)?.id).toBe(id);
		expect(tableForRecord("constructor")).toBeUndefined();
		expect(Object.keys(STAFF_WORKFLOW_TABLES).sort()).toEqual(
			sectionIds("workflows")?.sort(),
		);
		const shortcuts = new Set([
			...Object.values(STAFF_WORKFLOW_TABLES).flat(),
			"automations",
			"automation-runs",
		]);
		expect([...shortcuts].sort()).toEqual(sectionIds("objects")?.sort());
		const objectPaths: Record<string, string> = {
			"audit-log": "/staff/objects/audit-log",
			"automation-runs": "/staff/objects/automation-runs",
			automations: "/staff/objects/automations",
			campaigns: "/staff/objects/campaigns",
			"canned-replies": "/staff/objects/canned-replies",
			"email-consent": "/staff/objects/email-consent",
			"email-suppressions": "/staff/objects/email-suppressions",
			"in-app-banners": "/staff/objects/in-app-banners",
			policies: "/staff/objects/policies",
			"policy-grants": "/staff/objects/policy-grants",
			"staff-api-keys": "/staff/objects/staff-api-keys",
			"support-sessions": "/staff/objects/support-sessions",
			"system-access": "/staff/objects/system-access",
			systems: "/staff/objects/systems",
			tickets: "/staff/objects/tickets",
		};
		for (const [id, to] of Object.entries(objectPaths)) {
			expect(STAFF_NAV_BY_ID[id as keyof typeof STAFF_NAV_BY_ID].to).toBe(to);
		}
		for (const term of [
			"email",
			"campaigns",
			"flows",
			"marketing",
			"communications",
		]) {
			expect(STAFF_NAV_BY_ID.communications.keywords).toContain(term);
		}
		expect(new Set(STAFF_NAV_ITEMS.map((item) => item.to)).size).toBe(
			STAFF_NAV_ITEMS.length,
		);
		expect(STAFF_NAV_BY_ID["workflow-sales"].to).toBe("/staff/workflows/sales");
		expect(STAFF_NAV_BY_ID["workflow-gtm"].to).toBe("/staff/workflows/gtm");
		expect(STAFF_NAV_BY_ID["workflow-renewals"].to).toBe(
			"/staff/workflows/renewals",
		);
		expect(STAFF_NAV_BY_ID["workflow-accounting"].to).toBe(
			"/staff/workflows/accounting",
		);
		expect(STAFF_NAV_BY_ID["workflow-analytics"].to).toBe(
			"/staff/workflows/analytics",
		);
		expect(STAFF_NAV_BY_ID["workflow-access"].to).toBe(
			"/staff/workflows/access",
		);
		expect(STAFF_NAV_BY_ID["workflow-access"].requiredPolicies).toEqual([
			"staff:grant",
			"staff:audit",
		]);
		expect(STAFF_NAV_BY_ID.organisations.to).toBe("/staff/organisations");
		// Schemas live in code: no Fields & views page and no Staff & keys page.
		expect(STAFF_NAV_ITEMS.map((i) => i.to)).not.toContain("/staff/fields");
		expect(STAFF_NAV_ITEMS.map((i) => i.to)).not.toContain("/staff/staff");

		expect(STAFF_LEGACY_TAB_REDIRECTS["usage-and-billing"]).toBe(
			"/staff/subscriptions",
		);
		expect(STAFF_LEGACY_TAB_REDIRECTS.accounts).toBe("/staff/organisations");
		expect(STAFF_LEGACY_TAB_REDIRECTS["sign-ups"]).toBe(
			"/staff/organisations?preset=signups",
		);
		expect(STAFF_LEGACY_TAB_REDIRECTS.feedback).toBe(
			"/staff/response-feedback",
		);
		expect(STAFF_LEGACY_TAB_REDIRECTS["free-limits"]).toBe("/staff/plans");

		expect(resolveStaffLegacyRedirect("usage-and-billing")).toBe(
			"/staff/subscriptions",
		);
		expect(resolveStaffLegacyRedirect("/en-US/admin/sign-ups")).toBe(
			"/staff/organisations?preset=signups",
		);
		expect(resolveStaffLegacyRedirect("/en-US/staff/sign-ups")).toBe(
			"/staff/organisations?preset=signups",
		);
		expect(resolveStaffLegacyRedirect("accounts", "?q=utrecht")).toBe(
			"/staff/organisations?q=utrecht",
		);
		expect(resolveStaffLegacyRedirect("/admin/accounts?q=utrecht")).toBe(
			"/staff/organisations?q=utrecht",
		);
		expect(resolveStaffLegacyRedirect("/staff/accounts?q=utrecht")).toBe(
			"/staff/organisations?q=utrecht",
		);
		expect(
			resolveStaffLegacyRedirect("sign-ups", "?q=utrecht&stage=trial"),
		).toBe("/staff/organisations?preset=signups&q=utrecht&stage=trial");
		expect(resolveStaffLegacyRedirect("/en-US/admin/ai-costs?range=30d")).toBe(
			"/staff/subscriptions?view=ai-costs&range=30d",
		);
		expect(
			resolveStaffLegacyRedirect("sign-ups", "?preset=signups&q=utrecht"),
		).toBe("/staff/organisations?preset=signups&q=utrecht");
		expect(resolveStaffLegacyRedirect("/staff/unknown-route")).toBeNull();
		expect(resolveStaffLegacyRedirect("/staff/staff")).toBe(
			"/staff/workflows/access",
		);
		expect(resolveStaffLegacyRedirect("staff")).toBe("/staff/workflows/access");
		expect(resolveStaffLegacyRedirect("/en-US/staff/fields")).toBe(
			"/staff/overview",
		);
		expect(findStaffNavItemByPath("/en-US/staff/organisations/org-1")?.id).toBe(
			"organisations",
		);
		expect(findStaffNavItemByPath("/en-US/staff/workflows/sales")?.id).toBe(
			"workflow-sales",
		);
		expect(findStaffNavItemByPath("/en-US/staff/workflows/gtm")?.id).toBe(
			"workflow-gtm",
		);
		expect(findStaffNavItemByPath("/en-US/staff/staff")).toBeUndefined();
		expect(
			findStaffNavItemByPath("/en-US/staff/objects/staff-api-keys")?.id,
		).toBe("staff-api-keys");
		expect(findStaffNavItemByPath("/en-US/staff/workflows/access")?.id).toBe(
			"workflow-access",
		);
		expect(findStaffNavItemByPath("/en-US/staff/staff-members")?.id).toBe(
			"staff-members",
		);
		expect(findStaffNavItemByPath("/en-US/admin/organisations/org-1")?.id).toBe(
			"organisations",
		);

		expect(resolveAdminToStaffPath("/admin")).toBe("/staff/overview");
		expect(resolveAdminToStaffPath("/en-US/admin/")).toBe("/staff/overview");
		expect(resolveAdminToStaffPath("/admin/deals/123", "?foo=1", "#top")).toBe(
			"/staff/deals/123?foo=1#top",
		);
		expect(
			resolveAdminToStaffPath("/en-US/admin/accounts", "?q=utrecht", "#list"),
		).toBe("/staff/organisations?q=utrecht#list");
		expect(resolveAdminToStaffPath("/admin/sign-ups", "?stage=trial")).toBe(
			"/staff/organisations?preset=signups&stage=trial",
		);
		expect(resolveAdminToStaffPath("/admin/staff")).toBe(
			"/staff/workflows/access",
		);
	});

	it("provides Lingui runtime helpers for nav labels, descriptions, and section titles", () => {
		for (const item of STAFF_NAV_ITEMS) {
			expect(getStaffNavLabel(item.id)).toBe(item.label);
			expect(getStaffNavDescription(item.id)).toBe(item.description);
		}
		expect(getStaffSectionTitle("top")).toBeNull();
		expect(getStaffSectionTitle("workflows")).toBe("Workflows");
		expect(getStaffSectionTitle("objects")).toBe("Tables");
	});

	it("filters navigation items according to staff policies", () => {
		const supportOnly = { is_staff: true, staff_policies: ["staff:support"] };
		expect(canViewStaffNavItem(supportOnly, STAFF_NAV_BY_ID.support)).toBe(
			true,
		);
		expect(canViewStaffNavItem(supportOnly, STAFF_NAV_BY_ID.overview)).toBe(
			false,
		);
		expect(
			getVisibleStaffNavSections(supportOnly)
				.flatMap((s) => s.items.map((item) => item.id))
				.sort(),
		).toEqual([
			"canned-replies",
			"staff-members",
			"support",
			"tickets",
			"triage",
		]);
		for (const subject of [
			null,
			{ is_staff: false, staff_policies: [...STAFF_POLICIES] },
			{ is_staff: true },
			{ is_staff: true, staff_policies: ["staff:support_open"] },
		]) {
			expect(getVisibleStaffNavSections(subject)).toHaveLength(0);
		}
		expect(
			getVisibleStaffNavSections({
				is_staff: true,
				staff_policies: [...STAFF_POLICIES],
			}).flatMap((s) => s.items),
		).toHaveLength(39);
		const automationsOnly = {
			is_staff: true,
			staff_policies: ["staff:automations"],
		};
		const automationsIds = getVisibleStaffNavSections(automationsOnly).flatMap(
			(s) => s.items.map((i) => i.id),
		);
		expect(automationsIds).toContain("automations");
		expect(automationsIds).toContain("automation-runs");
		expect(automationsIds).not.toContain("workflow-access");
	});
	it("only accepts context for a visible workflow containing the selected table", () => {
		const me = { is_staff: true, staff_policies: ["staff:accounts"] };
		expect(staffNavigation(me, "deals", "gtm").workflow?.id).toBe(
			"workflow-gtm",
		);
		expect(staffNavigation(me, "deals", "accounting").workflow?.id).toBe(
			"workflow-sales",
		);
		expect(staffNavigation(me, "tickets", "support").workflow).toBeUndefined();
		expect(staffNavigation(me, "workflow-access").workflow).toBeUndefined();
		expect(staffNavigation(me).tables.map((item) => item.id)).not.toContain(
			"policy-grants",
		);
		expect(staffNavigation(null, "workflow-access").related).toHaveLength(0);
		expect(
			matchesTable(STAFF_NAV_BY_ID["policy-grants"], "staff policies"),
		).toBe(true);
		expect(
			matchesTable(STAFF_NAV_BY_ID["system-access"], "company_system_access"),
		).toBe(true);
	});
});

describe("RecordPage", () => {
	it("renders breadcrumbs, health strip, URL-synced tabs, actions, and right rail", () => {
		const onTabChange = vi.fn();
		renderWithProviders(
			<RecordPage
				backTo="/staff/organisations"
				backLabel="Organisations"
				title="Gemeente Utrecht"
				badges={<Badge color="green">Active</Badge>}
				primaryAction={<Button variant="filled">New quote</Button>}
				secondaryActions={<Button variant="outline">Log note</Button>}
				healthStrip={<div>MRR EUR 2,400</div>}
				tabs={[
					{
						label: "Summary",
						panel: <div>Summary body</div>,
						value: "summary",
					},
					{
						count: 4,
						label: "Workspaces",
						panel: <div>Workspaces body</div>,
						value: "workspaces",
					},
				]}
				onTabChange={onTabChange}
				asideTitle="Properties"
				aside={<div>Tier: Civic</div>}
			/>,
			"/en-US/staff/organisations/org-utrecht",
		);

		expect(
			screen.getByRole("navigation", { name: "Breadcrumbs" }),
		).toBeTruthy();
		expect(screen.getByText("Organisations")).toBeTruthy();
		expect(
			screen.getByRole("heading", { level: 2, name: "Gemeente Utrecht" }),
		).toBeTruthy();
		expect(screen.getByTestId("record-health-strip").textContent).toContain(
			"MRR EUR 2,400",
		);
		expect(screen.getByText("Summary body")).toBeTruthy();
		expect(screen.getByTestId("record-aside").textContent).toContain(
			"Tier: Civic",
		);

		fireEvent.click(screen.getByRole("tab", { name: /Workspaces/ }));
		expect(onTabChange).toHaveBeenCalledWith("workspaces");
		expect(screen.getByText("Workspaces body")).toBeTruthy();
		expect(screen.getByTestId("current-location").textContent).toContain(
			"tab=workspaces",
		);
	});
});

describe("SplitDrawer", () => {
	it("supports button clicks and J/K/Esc keyboard navigation", () => {
		const onClose = vi.fn();
		const onPrevious = vi.fn();
		const onNext = vi.fn();

		renderWithProviders(
			<SplitDrawer
				opened
				mode="split"
				title="Ticket #42"
				subtitle="Waiting on staff"
				onClose={onClose}
				onPrevious={onPrevious}
				onNext={onNext}
				actions={<Button variant="outline">Assign</Button>}
			>
				<div>Drawer content body</div>
				<input aria-label="Reply field" />
			</SplitDrawer>,
		);

		expect(screen.getByText("Ticket #42")).toBeTruthy();
		expect(screen.getByText("Drawer content body")).toBeTruthy();

		fireEvent.keyDown(window, { key: "j" });
		expect(onNext).toHaveBeenCalledTimes(1);

		fireEvent.keyDown(window, { key: "k" });
		expect(onPrevious).toHaveBeenCalledTimes(1);

		// Typing inside an input must not trigger J/K navigation.
		const replyInput = screen.getByLabelText("Reply field");
		fireEvent.keyDown(replyInput, { key: "j" });
		expect(onNext).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByTestId("split-drawer-next"));
		expect(onNext).toHaveBeenCalledTimes(2);

		fireEvent.keyDown(window, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("names the dialog after the record and accepts a status badge below the title", () => {
		renderWithProviders(
			<SplitDrawer
				opened
				title="Deal #7"
				subtitle={<Badge>Proposal</Badge>}
				onClose={() => {}}
			>
				<div>Deal details</div>
			</SplitDrawer>,
		);

		expect(screen.getByRole("dialog", { name: "Deal #7" })).toBeTruthy();
		expect(screen.getByText("Proposal").closest("p")).toBeNull();
		expect(screen.getByTestId("split-drawer")).toBeTruthy();
		expect(screen.getByText("Deal #7")).toBeTruthy();
		expect(screen.getByText("Deal details")).toBeTruthy();
		const inner = document.querySelector(
			".mantine-Drawer-inner",
		) as HTMLElement | null;
		expect(inner).toBeTruthy();
		expect(inner?.style.flexDirection).not.toBe("column");
	});
});

describe("StaffPageHeader and StaffCommandPalette", () => {
	it("hides the command palette trigger by default", () => {
		renderWithProviders(
			<StaffPageHeader
				title="Organisations"
				description="Customer accounts and workspaces."
			/>,
		);

		expect(screen.queryByTestId("staff-command-trigger")).toBeNull();
	});

	it("opens unified SearchBlock via header button or Cmd+K without duplicating StaffCommandPalette, and merges live staff search results", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input) => {
				const url = String(input);
				if (url.includes("/v2/admin/search")) {
					return new Response(
						JSON.stringify({
							items: [
								{
									href: "/staff/accounts/org-utrecht",
									id: "org-utrecht",
									kind: "organisation",
									subtitle: "Civic plan",
									title: "Gemeente Utrecht",
								},
							],
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				if (url.includes("/home/search")) {
					return new Response(
						JSON.stringify({
							chats: [],
							conversations: [],
							projects: [],
							transcripts: [],
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				return new Response(
					JSON.stringify({
						display_name: "Jorim",
						is_staff: true,
						staff_policies: [...STAFF_POLICIES],
					}),
					{
						headers: { "Content-Type": "application/json" },
						status: 200,
					},
				);
			});

		renderWithProviders(
			<div>
				<SearchBlock />
				<StaffPageHeader
					title="Organisations"
					description="Customer accounts and workspaces."
					hideCommandTrigger={false}
					primaryAction={<Button variant="filled">New organisation</Button>}
				/>
				<StaffCommandPalette
					subject={{ is_staff: true, staff_policies: [...STAFF_POLICIES] }}
				/>
			</div>,
			"/en-US/staff/organisations",
		);

		// Wait for useV2Me to resolve so SearchBlock detects the staff surface.
		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalled();
		});

		// Clicking the header trigger opens SearchBlock and does NOT stack StaffCommandPalette.
		fireEvent.click(screen.getByTestId("staff-command-trigger"));
		const searchInput = await screen.findByPlaceholderText(
			"Search staff records, workflows, projects, transcripts…",
		);
		expect(screen.queryByTestId("staff-command-palette")).toBeNull();

		// Filter to live search query and navigate on Enter.
		fireEvent.change(searchInput, { target: { value: "Utrecht" } });
		await waitFor(() => {
			expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		});

		fireEvent.keyDown(searchInput, { key: "Enter" });
		await waitFor(() => {
			expect(screen.getByTestId("current-location").textContent).toBe(
				"/en-US/staff/accounts/org-utrecht",
			);
		});

		// Pressing Cmd+K opens only SearchBlock, never a duplicate StaffCommandPalette modal.
		fireEvent.keyDown(window, { key: "k", metaKey: true });
		await screen.findByPlaceholderText(
			"Search staff records, workflows, projects, transcripts…",
		);
		expect(screen.queryByTestId("staff-command-palette")).toBeNull();
	});

	it("normalizes both flat and bucketed search payloads with correct fallback hrefs and falls back gracefully on API failure", async () => {
		const normalized = normalizeStaffSearchResponse({
			deals: [{ id: "deal-1", title: "Utrecht renewal" }],
			organisations: [{ id: "org-1", name: "Gemeente Utrecht" }],
			partners: [{ id: "partner-1", name: "Partner Org" }],
			people: [{ email: "ada+1@example.com", id: "ada+1@example.com" }],
			results: [{ id: "t-9", kind: "ticket", subject: "SSO question" }],
			trainings: [{ id: "course-1", title: "Facilitation 101" }],
		});
		expect(normalized.map((item) => item.to)).toEqual([
			"/staff/support/t-9",
			"/staff/accounts/org-1",
			"/staff/people/ada%2B1%40example.com",
			"/staff/deals/deal-1",
			"/staff/partners/partner-1",
			"/staff/training",
		]);

		vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline"));

		renderWithProviders(
			<StaffCommandPalette
				defaultOpened
				subject={{ is_staff: true, staff_policies: [...STAFF_POLICIES] }}
			/>,
			"/en-US/staff/overview",
		);

		const searchInput = await screen.findByLabelText(
			"Filter staff pages and records",
		);
		fireEvent.change(searchInput, { target: { value: "Invoices" } });

		await waitFor(() => {
			expect(screen.getByText("Invoices")).toBeTruthy();
		});

		fireEvent.keyDown(searchInput, { key: "Enter" });
		await waitFor(() => {
			expect(screen.getByTestId("current-location").textContent).toBe(
				"/en-US/staff/invoices",
			);
		});
	});

	it("normalizes quote, offer, and training kinds in flat and bucketed search payloads", () => {
		const normalized = normalizeStaffSearchResponse({
			items: [
				{
					href: "/admin/accounts/org-1/documents/doc-1",
					id: "doc-1",
					kind: "quote",
					subtitle: "Gemeente Utrecht · sent",
					title: "Q-2026-44 · Deliberation Quote",
				},
				{
					id: "offer-2",
					kind: "offer",
					title: "Municipal Renewal Offer",
				},
				{
					id: "tr-1",
					kind: "training",
					subtitle: "foundational · remote",
					title: "Deliberation Foundations",
				},
			],
			quotes: [{ id: "quote-3", title: "Enterprise Proposal" }],
		});

		expect(
			normalized.map((item) => ({
				kind: item.kind,
				sectionLabel: item.sectionLabel,
				to: item.to,
			})),
		).toEqual([
			{
				kind: "quote",
				sectionLabel: "Quotes",
				to: "/staff/accounts/org-1/documents/doc-1",
			},
			{
				kind: "quote",
				sectionLabel: "Quotes",
				to: "/staff/quotes",
			},
			{
				kind: "training",
				sectionLabel: "Trainings",
				to: "/staff/training",
			},
			{
				kind: "quote",
				sectionLabel: "Quotes",
				to: "/staff/quotes",
			},
		]);
	});

	it("opens KeyboardShortcutsModal on '?' in /staff/*, guards editable targets, and ignores Ctrl+K on StaffCommandPalette", async () => {
		renderWithProviders(
			<div>
				<StaffCommandPalette
					subject={{ is_staff: true, staff_policies: [...STAFF_POLICIES] }}
				/>
				<input aria-label="Search input" />
				<textarea aria-label="Note input" />
				<select aria-label="Stage select">
					<option value="open">Open</option>
				</select>
				<div contentEditable="true" data-testid="rich-editor">
					Editable note
				</div>
			</div>,
			"/en-US/staff/triage",
		);

		// Typing '?' inside input, textarea, select, or contenteditable does not open modal.
		fireEvent.keyDown(screen.getByLabelText("Search input"), {
			key: "?",
			shiftKey: true,
		});
		fireEvent.keyDown(screen.getByLabelText("Note input"), {
			key: "?",
			shiftKey: true,
		});
		fireEvent.keyDown(screen.getByLabelText("Stage select"), {
			key: "?",
			shiftKey: true,
		});
		fireEvent.keyDown(screen.getByTestId("rich-editor"), {
			key: "?",
			shiftKey: true,
		});
		expect(screen.queryByTestId("staff-shortcuts-modal")).toBeNull();

		// Pressing '?' outside editable controls opens the shortcuts sheet with all groups.
		fireEvent.keyDown(window, { key: "?", shiftKey: true });
		const modal = await screen.findByTestId("staff-shortcuts-modal");
		expect(modal.textContent).toContain("Global");
		expect(modal.textContent).toContain("Command palette & search");
		expect(modal.textContent).toContain("Data views & tables");
		expect(modal.textContent).toContain("Move down / up rows");
		expect(modal.textContent).toContain("Triage & support inbox");
		expect(modal.textContent).toContain("Snooze 24 hours");
		expect(modal.textContent).toContain("⌘+Enter");

		// Close via close button, then confirm Ctrl+K does NOT open duplicate StaffCommandPalette.
		fireEvent.click(screen.getByTestId("staff-shortcuts-close"));
		await waitFor(() => {
			expect(screen.queryByTestId("staff-shortcuts-modal")).toBeNull();
		});

		fireEvent.keyDown(window, { ctrlKey: true, key: "k" });
		expect(screen.queryByTestId("staff-command-palette")).toBeNull();
	});

	it("does not open KeyboardShortcutsModal on '?' outside /staff/* routes", () => {
		renderWithProviders(
			<StaffCommandPalette
				subject={{ is_staff: true, staff_policies: [...STAFF_POLICIES] }}
			/>,
			"/en-US/projects",
		);

		fireEvent.keyDown(window, { key: "?", shiftKey: true });
		expect(screen.queryByTestId("staff-shortcuts-modal")).toBeNull();
	});
});
