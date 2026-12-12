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
import type { CustomFieldDef, CustomFieldValueRecord } from "../views/types";
import {
	formatRoleLabel,
	PeopleDirectory,
	type Person360,
	Person360Page,
	type PersonDirectoryItem,
	resolvePersonCustomFieldEntityId,
} from "./index";

const USER_ADA_ID = "11111111-1111-4111-8111-111111111111";
const ROOM_BRAM_ID = "room:22222222-2222-4222-8222-222222222222";
const ORG_EINDHOVEN_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_BRABANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TICKET_1_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DEAL_1_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const SAMPLE_PEOPLE: readonly PersonDirectoryItem[] = [
	{
		active_certifications_count: 2,
		app_user_id: USER_ADA_ID,
		created_at: "2026-09-12T10:00:00.000Z",
		display_name: "Ada Lovelace",
		email: "ada@eindhoven.nl",
		kind: "app_user",
		open_tickets_count: 1,
		organisations: [
			{
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				role: "admin",
			},
			{
				org_id: ORG_BRABANT_ID,
				org_name: "Provincie Noord-Brabant",
				role: "privacy_ai",
			},
		],
		person_id: USER_ADA_ID,
		signed_documents_count: 1,
	},
	{
		active_certifications_count: 0,
		app_user_id: null,
		created_at: "2026-10-03T14:30:00.000Z",
		display_name: "Bram Jansen",
		email: "bram@brabant.nl",
		kind: "crm_contact",
		open_tickets_count: 0,
		organisations: [
			{
				org_id: ORG_BRABANT_ID,
				org_name: "Provincie Noord-Brabant",
				role: "contract_purchasing",
			},
		],
		person_id: ROOM_BRAM_ID,
		signed_documents_count: 0,
	},
];

const SAMPLE_CUSTOM_FIELDS: readonly CustomFieldDef[] = [
	{
		archived_at: null,
		field_type: "text",
		id: "cf-job-title",
		label: "Job title",
		legacy_property_name: "Job Title",
		legacy_source: "attio",
		object_key: "person",
		options: null,
		position: 10,
		slug: "job_title",
	},
];

const SAMPLE_CUSTOM_VALUES: readonly CustomFieldValueRecord[] = [
	{
		entity_id: USER_ADA_ID,
		external_ref: "attio:person:ada-1",
		field_id: "cf-job-title",
		slug: "job_title",
		value: "Chief Participation Officer",
	},
];

const SAMPLE_ADA_360: Person360 = {
	certifications: {
		attendances: [
			{
				attended_at: "2026-10-15T15:00:00.000Z",
				ends_at: "2026-10-15T16:00:00.000Z",
				id: "att-1",
				license_id: "lic-1",
				notes: "Completed live facilitation lab",
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				session_id: "sess-1",
				session_title: "Practitioner cohort October",
				starts_at: "2026-10-15T13:00:00.000Z",
				status: "attended",
			},
		],
		licenses: [
			{
				certificate_code: "DEM-2026-0042",
				completed_at: "2026-10-16T12:00:00.000Z",
				created_at: "2026-10-01T09:00:00.000Z",
				expires_at: "2028-10-16T12:00:00.000Z",
				id: "lic-1",
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				status: "active",
				training_id: "tr-1",
			},
		],
	},
	deals_and_documents: {
		deals: [
			{
				created_at: "2026-10-01T08:00:00.000Z",
				expected_close_date: "2026-12-20",
				expected_value_cents: 2400000,
				id: DEAL_1_ID,
				kind: "plan",
				name: "Eindhoven citywide dialogue 2027",
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				stage: "negotiation",
				updated_at: "2026-11-28T11:00:00.000Z",
			},
		],
		signatures: [
			{
				document_id: "doc-1",
				document_kind: "dpa",
				document_title: "Data processing agreement v3",
				email: "ada@eindhoven.nl",
				id: "sig-1",
				method: "drawn",
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				signed_at: "2026-11-10T10:15:00.000Z",
				typed_name: "Ada Lovelace",
				typed_role: "Programme Lead",
			},
		],
		tasks: [
			{
				code: "sign_offer",
				created_at: "2026-11-20T09:00:00.000Z",
				document_id: "doc-2",
				due_on: "2026-12-18",
				id: "task-1",
				kind: "signature",
				org_id: ORG_EINDHOVEN_ID,
				org_name: "Gemeente Eindhoven",
				status: "open",
				submitted_at: null,
				title: "Countersign 2027 subscription offer",
			},
		],
	},
	organisations: [
		{
			access_granted_at: "2026-09-12T10:00:00.000Z",
			account_stage: "customer",
			created_at: "2026-09-12T10:00:00.000Z",
			labels: ["go_ahead"],
			org_id: ORG_EINDHOVEN_ID,
			org_name: "Gemeente Eindhoven",
			other: null,
			role: "admin",
			source: "org_membership",
		},
	],
	person: {
		app_user_id: USER_ADA_ID,
		created_at: "2026-09-12T10:00:00.000Z",
		display_name: "Ada Lovelace",
		email: "ada@eindhoven.nl",
		kind: "app_user",
		person_id: USER_ADA_ID,
	},
	response_feedback: [
		{
			chat_mode: "analysis",
			comment: "Clear synthesis of neighbourhood workshops",
			date_created: "2026-11-25T16:00:00.000Z",
			id: "fb-1",
			linked_ticket_id: TICKET_1_ID,
			project_id: "proj-1",
			rating: "up",
			reason: "accurate",
			target_id: "msg-1",
			target_type: "message",
			triage_status: "reviewed",
		},
	],
	support_tickets: [
		{
			category: "question",
			created_at: "2026-11-24T09:30:00.000Z",
			id: TICKET_1_ID,
			kind: "request",
			number: 108,
			org_id: ORG_EINDHOVEN_ID,
			org_name: "Gemeente Eindhoven",
			priority: "high",
			requester_email: "ada@eindhoven.nl",
			requester_user_id: USER_ADA_ID,
			resolved_at: null,
			scope: "workspace",
			status: "waiting_on_dembrane",
			subject: "SSO group mapping for facilitators",
			updated_at: "2026-11-26T14:00:00.000Z",
			workspace_id: "ws-1",
		},
	],
	workspaces: [
		{
			created_at: "2026-09-14T08:00:00.000Z",
			org_id: ORG_EINDHOVEN_ID,
			org_name: "Gemeente Eindhoven",
			role: "owner",
			workspace_id: "ws-1",
			workspace_name: "Stadsgesprek Mobiliteit",
		},
	],
};

const SAMPLE_ROOM_360: Person360 = {
	...SAMPLE_ADA_360,
	certifications: { attendances: [], licenses: [] },
	deals_and_documents: { deals: [], signatures: [], tasks: [] },
	organisations: [
		{
			access_granted_at: "2026-10-03T14:30:00.000Z",
			account_stage: "pipeline",
			created_at: "2026-10-03T14:30:00.000Z",
			labels: ["contract_purchasing"],
			org_id: ORG_BRABANT_ID,
			org_name: "Provincie Noord-Brabant",
			other: null,
			role: "contract_purchasing",
			source: "room_person",
		},
	],
	person: {
		app_user_id: null,
		created_at: "2026-10-03T14:30:00.000Z",
		display_name: "Bram Jansen",
		email: "bram@brabant.nl",
		kind: "crm_contact",
		person_id: ROOM_BRAM_ID,
	},
	response_feedback: [],
	support_tickets: [],
	workspaces: [],
};

const LocationProbe = () => {
	const location = useLocation();
	return (
		<div data-testid="location-probe">
			{location.pathname}
			{location.search}
		</div>
	);
};

function renderWithProviders(
	ui: ReactElement,
	initialEntry = "/en-US/staff/people",
) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
		},
	});
	queryClient.setQueryData(V2_ME_KEY, {
		directus_user_id: "viewer",
		is_staff: true,
		staff_policies: ["staff:accounts"],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>
						{ui}
						<LocationProbe />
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

describe("PeopleDirectory", () => {
	it("renders StatStrip metrics, presets, org role & certification badges, custom fields, and navigates on row click", async () => {
		renderWithProviders(
			<PeopleDirectory
				people={SAMPLE_PEOPLE}
				customFields={SAMPLE_CUSTOM_FIELDS}
				customFieldValues={SAMPLE_CUSTOM_VALUES}
				enableRemoteViews={false}
			/>,
		);

		const strip = screen.getByRole("region", {
			name: "People directory metrics",
		});
		expect(within(strip).getByText("Total people")).toBeTruthy();
		expect(within(strip).getByText("Registered app users")).toBeTruthy();
		expect(within(strip).getByText("CRM-only contacts")).toBeTruthy();
		expect(within(strip).getByText("Certified hosts")).toBeTruthy();
		expect(within(strip).getByText("With open tickets")).toBeTruthy();

		// Presets
		const presetGroup = screen.getByRole("group", { name: "Preset views" });
		expect(
			within(presetGroup).getByRole("button", { name: /All people/i }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /App users/i }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /CRM contacts/i }),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", {
				name: /Certified hosts/i,
			}),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", {
				name: /Multi-org stakeholders/i,
			}),
		).toBeTruthy();
		expect(
			within(presetGroup).getByRole("button", { name: /Open tickets/i }),
		).toBeTruthy();

		// Viewing contacts never adds a bulk download shortcut.
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		expect(
			await screen.findByRole("button", { name: /Properties/i }),
		).toBeTruthy();
		expect(screen.queryByRole("button", { name: /Export CSV/i })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "View options" }));

		// Custom field column and value
		expect(screen.getByText("Job title")).toBeTruthy();
		expect(screen.getByText("Chief Participation Officer")).toBeTruthy();

		// Badges and wrapped organisations cell with SelectPills
		expect(screen.getByText(/Certified \(2\)/)).toBeTruthy();
		const orgPill = screen.getByText(/Gemeente Eindhoven · Admin/);
		expect(orgPill).toBeTruthy();
		expect(orgPill.closest("td")?.getAttribute("data-wrapped")).toBe("true");

		// Quick filter toggles cleanly
		const signedDocsQuickFilter = screen.getByRole("button", {
			name: "Has signed docs",
		});
		fireEvent.click(signedDocsQuickFilter);
		expect(screen.getByText("Ada Lovelace")).toBeTruthy();
		expect(screen.queryByText("Bram Jansen")).toBeNull();
		fireEvent.click(signedDocsQuickFilter);

		// Filter via CRM contacts preset
		fireEvent.click(
			within(presetGroup).getByRole("button", { name: /CRM contacts/i }),
		);
		await waitFor(() => {
			expect(screen.queryByText("Ada Lovelace")).toBeNull();
			expect(screen.getByText("Bram Jansen")).toBeTruthy();
		});

		// Clicking a room: row encodes person_id in the URL
		fireEvent.click(screen.getByText("Bram Jansen"));
		await waitFor(() => {
			expect(screen.getByTestId("location-probe").textContent).toContain(
				`/staff/people/${encodeURIComponent(ROOM_BRAM_ID)}`,
			);
		});
	});

	it("fetches people from GET /api/v2/admin/crm/people via TanStack Query", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input) => {
				const url = String(input);
				if (url.includes("/v2/admin/crm/people")) {
					return new Response(
						JSON.stringify({ people: SAMPLE_PEOPLE, total: 2 }),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				return new Response(JSON.stringify({ items: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		renderWithProviders(<PeopleDirectory enableRemoteViews={false} />);

		await waitFor(() => {
			expect(screen.getByText("Ada Lovelace")).toBeTruthy();
			expect(screen.getByText("Bram Jansen")).toBeTruthy();
		});
		expect(fetchSpy).toHaveBeenCalled();
	});
});

describe("Person360Page", () => {
	it("renders RecordPage 360 shell, 5-cell StatStrip, all 5 tabs, links, and CustomFieldsSection for UUID app users", async () => {
		renderWithProviders(
			<Routes>
				<Route
					path="/:language/staff/people/:personId"
					element={
						<Person360Page
							data={SAMPLE_ADA_360}
							customFields={SAMPLE_CUSTOM_FIELDS}
							customFieldValues={SAMPLE_CUSTOM_VALUES}
						/>
					}
				/>
			</Routes>,
			`/en-US/staff/people/${USER_ADA_ID}`,
		);

		expect(screen.getByRole("heading", { name: "Ada Lovelace" })).toBeTruthy();
		expect(screen.getAllByText("App user").length).toBeGreaterThan(0);
		expect(screen.getByText("Certified practitioner")).toBeTruthy();

		const strip = screen.getByRole("region", {
			name: "Person summary metrics",
		});
		expect(within(strip).getByText("Organisations")).toBeTruthy();
		expect(within(strip).getByText("Workspaces")).toBeTruthy();
		expect(within(strip).getByText("Active certificates")).toBeTruthy();
		expect(within(strip).getByText("Deals & signatures")).toBeTruthy();
		expect(within(strip).getByText("Support tickets")).toBeTruthy();

		// CustomFieldsSection rendered with Attio provenance
		expect(screen.getByLabelText("Job title")).toBeTruthy();
		expect(screen.getByText("Attio")).toBeTruthy();

		// Tab 1 (Overview): unified cross-channel Activity timeline
		const timeline = screen.getByTestId("person-activity-timeline");
		expect(
			within(timeline).getByRole("heading", { name: "Activity timeline" }),
		).toBeTruthy();
		const timelineItems = within(timeline).getAllByTestId(
			"activity-timeline-item",
		);
		expect(timelineItems.length).toBeGreaterThanOrEqual(5);
		expect(
			within(timeline).getByText("Clear synthesis of neighbourhood workshops"),
		).toBeTruthy();
		expect(
			within(timeline).getByText(/#108 SSO group mapping for facilitators/i),
		).toBeTruthy();

		// Tab 2: Organisations & workspaces
		fireEvent.click(
			screen.getByRole("tab", { name: /Organisations & workspaces/i }),
		);
		expect(screen.getByText("Stadsgesprek Mobiliteit")).toBeTruthy();
		const orgLinks = screen
			.getAllByRole("link")
			.filter((el) =>
				el
					.getAttribute("href")
					?.includes(`/staff/accounts/${ORG_EINDHOVEN_ID}`),
			);
		expect(orgLinks.length).toBeGreaterThan(0);

		// Tab 3: Deals & signatures
		fireEvent.click(screen.getByRole("tab", { name: /Deals & signatures/i }));
		expect(screen.getByText("Eindhoven citywide dialogue 2027")).toBeTruthy();
		expect(screen.getByText("Data processing agreement v3")).toBeTruthy();
		expect(
			screen.getByText("Countersign 2027 subscription offer"),
		).toBeTruthy();

		// Tab 4: Certificates & training
		fireEvent.click(
			screen.getByRole("tab", { name: /Certificates & training/i }),
		);
		expect(screen.getByText("Host certificates")).toBeTruthy();
		expect(screen.getByText("DEM-2026-0042")).toBeTruthy();
		expect(screen.getByText("Practitioner cohort October")).toBeTruthy();

		// Tab 5: Support & feedback
		fireEvent.click(screen.getByRole("tab", { name: /Support & feedback/i }));
		const ticketLink = screen.getByRole("link", {
			name: /#108 SSO group mapping for facilitators/i,
		});
		expect(ticketLink.getAttribute("href")).toContain(
			`/staff/support/${TICKET_1_ID}`,
		);
		expect(
			screen.getByText("Clear synthesis of neighbourhood workshops"),
		).toBeTruthy();
	});

	it("renders graceful custom-fields note when viewing a room: CRM contact without a UUID", () => {
		expect(resolvePersonCustomFieldEntityId(SAMPLE_ROOM_360.person)).toBeNull();

		renderWithProviders(
			<Routes>
				<Route
					path="/:language/staff/people/:personId"
					element={<Person360Page data={SAMPLE_ROOM_360} />}
				/>
			</Routes>,
			`/en-US/staff/people/${encodeURIComponent(ROOM_BRAM_ID)}`,
		);

		expect(screen.getByRole("heading", { name: "Bram Jansen" })).toBeTruthy();
		expect(screen.getAllByText("CRM contact").length).toBeGreaterThan(0);
		expect(screen.getByTestId("room-contact-custom-fields-note")).toBeTruthy();
		expect(
			screen.getByText(/currently a data room contact without a registered/i),
		).toBeTruthy();
	});

	it("fetches GET /api/v2/admin/crm/people/:personId and supports email copy", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText } });

		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input) => {
				const url = String(input);
				if (
					url.includes(
						`/v2/admin/crm/people/${encodeURIComponent(ROOM_BRAM_ID)}`,
					)
				) {
					return new Response(JSON.stringify(SAMPLE_ROOM_360), {
						headers: { "Content-Type": "application/json" },
						status: 200,
					});
				}
				return new Response(JSON.stringify({ items: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		renderWithProviders(
			<Routes>
				<Route
					path="/:language/staff/people/:personId"
					element={<Person360Page />}
				/>
			</Routes>,
			`/en-US/staff/people/${encodeURIComponent(ROOM_BRAM_ID)}`,
		);

		await waitFor(() => {
			expect(screen.getByRole("heading", { name: "Bram Jansen" })).toBeTruthy();
		});
		expect(fetchSpy).toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: /Copy email/i }));
		await waitFor(() => {
			expect(writeText).toHaveBeenCalledWith("bram@brabant.nl");
			expect(
				screen.getByRole("button", { name: /Copied email/i }),
			).toBeTruthy();
		});
	});

	it("preserves acronym capitalization in formatRoleLabel", () => {
		expect(formatRoleLabel("it_security")).toBe("IT security");
		expect(formatRoleLabel("dpo")).toBe("DPO");
		expect(formatRoleLabel("ai_lead")).toBe("AI lead");
		expect(formatRoleLabel("gdpr_reviewer")).toBe("GDPR reviewer");
	});
});
