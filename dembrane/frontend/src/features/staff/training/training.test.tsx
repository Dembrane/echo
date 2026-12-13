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
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { V2_ME_KEY } from "@/hooks/useV2Me";
import { theme } from "@/theme";
import { CertificateDetailDrawer } from "./CertificateDetailDrawer";
import {
	normalizeMetrics,
	normalizeOffering,
	normalizePractitioner,
	normalizeSession,
	StaffTrainingWorkspace,
} from "./index";

vi.mock("@/components/common/Toaster", () => ({
	toast: {
		error: vi.fn(),
		info: vi.fn(),
		success: vi.fn(),
	},
}));

const MOCK_METRICS = {
	active_practitioners: 42,
	expiring_60d: 5,
	issued_ytd: 29,
	monthly_issued: [
		{ issued: 8, month: "Oct" },
		{ issued: 11, month: "Nov" },
		{ issued: 10, month: "Dec" },
	],
	open_requests: 3,
	upcoming_sessions: 2,
};

const MOCK_TRAININGS = [
	{
		base_price_eur: 1500,
		created_at: "2026-11-10T10:00:00Z",
		extra_participants: 2,
		extra_price_eur: 200,
		grants_license: true,
		id: "tr-1",
		included_participants: 6,
		license_count: 0,
		notes: "Q4 facilitation cohort",
		org_id: "org-utrecht",
		org_member_count: 10,
		org_name: "Gemeente Utrecht",
		requested_by: "u-1",
		requested_by_email: "sanne@utrecht.nl",
		requested_by_name: "Sanne Bakker",
		scheduled_at: null,
		status: "requested",
		type: "online",
		updated_at: "2026-11-10T10:00:00Z",
	},
	{
		base_price_eur: 2400,
		created_at: "2026-10-05T10:00:00Z",
		extra_participants: 0,
		extra_price_eur: 250,
		grants_license: true,
		id: "tr-2",
		included_participants: 8,
		license_count: 0,
		notes: "Postponed indefinitely",
		org_id: "org-haarlem",
		org_member_count: 8,
		org_name: "Gemeente Haarlem",
		requested_by: "u-2",
		requested_by_email: "piet@haarlem.nl",
		requested_by_name: "Piet de Vries",
		scheduled_at: null,
		status: "cancelled",
		type: "in_person",
		updated_at: "2026-10-12T10:00:00Z",
	},
];

const MOCK_SESSIONS = [
	{
		attended_count: 1,
		capacity: 10,
		duration_minutes: 180,
		ends_at: "2026-12-20T12:00:00Z",
		id: "sess-1",
		location: "Utrecht HQ",
		meeting_url: "https://meet.google.com/abc-defg-hij",
		notes: "Bring workbooks",
		offering_id: "off-1",
		offering_title: "Facilitator certification",
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		registered_count: 2,
		starts_at: "2026-12-20T09:00:00Z",
		status: "scheduled",
		timezone: "Europe/Amsterdam",
		title: "December Cohort A",
		trainer_name: "Noor van Dijk",
		trainer_user_id: "staff-1",
		training_id: "tr-1",
	},
];

const MOCK_ATTENDANCE = [
	{
		app_user_id: "user-101",
		attended_at: null,
		certificate_code: null,
		email: "maya@utrecht.nl",
		id: "att-1",
		license_id: null,
		name: "Maya Vermeer",
		notes: null,
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		session_id: "sess-1",
		status: "registered",
	},
	{
		app_user_id: "user-102",
		attended_at: "2026-12-20T09:05:00Z",
		certificate_code: "CERT-2026-0091",
		email: "bram@utrecht.nl",
		id: "att-2",
		license_id: "lic-91",
		name: "Bram Jansen",
		notes: null,
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		session_id: "sess-1",
		status: "attended",
	},
];

const MOCK_PRACTITIONERS = [
	{
		app_user_id: "user-201",
		certificate_code: "CERT-2026-1001",
		completed_at: "2026-03-01T00:00:00Z",
		days_until_expiry: 25,
		expires_at: "2027-01-02T00:00:00Z",
		id: "lic-1",
		org_id: "org-utrecht",
		org_name: "Gemeente Utrecht",
		orgs: [
			{ id: "org-utrecht", name: "Gemeente Utrecht" },
			{ id: "org-delta", name: "Waterschap Delta" },
		],
		revoked_reason: null,
		status: "active",
		training_id: "tr-1",
		training_type: "online",
		user_email: "clara@utrecht.nl",
		user_name: "Clara Hendriks",
	},
	{
		app_user_id: "user-202",
		certificate_code: "CERT-2025-0444",
		completed_at: "2025-01-10T00:00:00Z",
		days_until_expiry: -30,
		expires_at: "2026-01-10T00:00:00Z",
		id: "lic-2",
		org_id: "org-haarlem",
		org_name: "Gemeente Haarlem",
		orgs: [{ id: "org-haarlem", name: "Gemeente Haarlem" }],
		revoked_reason: null,
		status: "expired",
		training_id: "tr-2",
		training_type: "in_person",
		user_email: "daan@haarlem.nl",
		user_name: "Daan Meijer",
	},
];

const MOCK_OFFERINGS = [
	{
		active: true,
		base_price_eur: 1500,
		delivery_type: "online",
		description: "Remote practitioner certification",
		duration_hours: 3,
		extra_price_eur: 200,
		grants_license: true,
		id: "off-1",
		included_participants: 6,
		slug: "facilitator-online",
		syllabus: ["Facilitation principles", "High-risk session protocols"],
		title: "Facilitator certification",
		updated_at: "2026-12-01T00:00:00Z",
		validity_days: 365,
	},
];

interface RecordedFetch {
	url: string;
	method: string;
	body: unknown;
}

function installFetchMock() {
	const calls: RecordedFetch[] = [];
	const mockFetch = vi.fn(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			const method = (init?.method ?? "GET").toUpperCase();
			let parsedBody: unknown;
			if (typeof init?.body === "string") {
				try {
					parsedBody = JSON.parse(init.body);
				} catch {
					parsedBody = init.body;
				}
			}
			calls.push({ body: parsedBody, method, url });

			const jsonResponse = (data: unknown, status = 200) =>
				new Response(JSON.stringify(data), {
					headers: { "Content-Type": "application/json" },
					status,
				});

			if (url.includes("/v2/admin/training/metrics")) {
				return jsonResponse(MOCK_METRICS);
			}
			if (url.includes("/v2/admin/training/sessions/sess-1/attendance")) {
				if (method === "GET")
					return jsonResponse({ attendance: MOCK_ATTENDANCE });
				return jsonResponse({
					attendance: MOCK_ATTENDANCE,
					issued_count: 2,
				});
			}
			if (url.includes("/v2/admin/training/sessions")) {
				if (method === "DELETE") {
					return jsonResponse({ id: "sess-1", status: "ok" });
				}
				if (method === "POST") {
					return jsonResponse({
						session: {
							...MOCK_SESSIONS[0],
							id: "sess-new",
							title: (parsedBody as { title?: string })?.title ?? "New session",
						},
					});
				}
				return jsonResponse({ sessions: MOCK_SESSIONS });
			}
			if (url.includes("/v2/admin/training/practitioners/bulk")) {
				return jsonResponse({ updated_count: 1 });
			}
			if (url.includes("/v2/admin/training/practitioners")) {
				return jsonResponse({ practitioners: MOCK_PRACTITIONERS });
			}
			if (url.includes("/v2/admin/training/offerings")) {
				if (method === "POST" || method === "PATCH") {
					return jsonResponse({
						offering: {
							...MOCK_OFFERINGS[0],
							...(parsedBody as Record<string, unknown>),
							id: method === "POST" ? "off-new" : "off-1",
						},
					});
				}
				return jsonResponse({ offerings: MOCK_OFFERINGS });
			}
			if (url.includes("/v2/admin/trainings")) {
				if (method === "POST") {
					return jsonResponse({
						...MOCK_TRAININGS[0],
						id: "tr-new",
					});
				}
				return jsonResponse(MOCK_TRAININGS);
			}
			if (url.includes("/v2/admin/views")) {
				return jsonResponse({ views: [] });
			}
			if (url.includes("/v2/admin/fields")) {
				return jsonResponse({ fields: [] });
			}
			if (url.includes("/v2/admin/field-values")) {
				return jsonResponse({ values: [] });
			}
			return jsonResponse({});
		},
	);

	vi.stubGlobal("fetch", mockFetch);
	return { calls, mockFetch };
}

function renderWorkspace(
	ui: ReactElement,
	initialEntry = "/en-US/staff/training",
	reader = false,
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
		staff_policies: reader
			? ["staff:training"]
			: ["staff:training", "staff:accounts"],
		staff_read_only: reader ? ["staff:training"] : [],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme} env="test">
				<QueryClientProvider client={queryClient}>
					<MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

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
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("Training normalizers", () => {
	it("normalizes DB-shaped offering, session, practitioner, and metrics payloads", () => {
		const offering = normalizeOffering({
			active: true,
			duration_minutes: 150,
			extra_participant_cents: 15000,
			format: "in_person",
			id: "o-1",
			included_participants: 8,
			license_duration_days: 730,
			name: "In-person academy",
			price_cents: 220000,
			syllabus: ["Intro", "Assessment"],
		});
		expect(offering.title).toBe("In-person academy");
		expect(offering.duration_hours).toBe(2.5);
		expect(offering.base_price_eur).toBe(2200);
		expect(offering.extra_price_eur).toBe(150);
		expect(offering.validity_days).toBe(730);
		expect(offering.delivery_type).toBe("in_person");

		const flatFeeOffering = normalizeOffering({
			active: true,
			extra_participant_cents: null,
			extra_price_eur: null,
			id: "o-flat",
			name: "Flat-fee workshop",
			price_cents: 180000,
		});
		expect(flatFeeOffering.extra_price_eur).toBeNull();

		const session = normalizeSession({
			id: "s-1",
			starts_at: "2026-12-22T10:00:00Z",
			title: "Cohort B",
			video_url: "https://meet.example/1",
		});
		expect(session.meeting_url).toBe("https://meet.example/1");
		expect(session.duration_minutes).toBe(120);

		const practitioner = normalizePractitioner({
			app_user_id: "u-1",
			certificate_code: "CERT-001",
			display_name: "Alex",
			id: "l-1",
			organisations: [{ id: "o-1", name: "Org A" }],
			status: "active",
		});
		expect(practitioner.user_name).toBe("Alex");
		expect(practitioner.orgs).toEqual([{ id: "o-1", name: "Org A" }]);

		const justExpired = normalizePractitioner({
			app_user_id: "u-2",
			display_name: "Sam",
			expires_at: new Date(Date.now() - 1000).toISOString(),
			id: "l-2",
			status: "active",
		});
		expect(justExpired.status).toBe("expired");
		expect(justExpired.days_until_expiry).toBe(-1);

		const metrics = normalizeMetrics({
			active_count: 10,
			expiring_within_60d: 2,
			monthly_certifications: [{ count: 4, label: "Nov" }],
			open_requests: 1,
			upcoming_sessions: 3,
			ytd_issued: 12,
		});
		expect(metrics.active_practitioners).toBe(10);
		expect(metrics.expiring_60d).toBe(2);
		expect(metrics.issued_ytd).toBe(12);
		expect(metrics.monthly_issued).toEqual([
			{ issued: 4, month: "Nov", renewed: undefined },
		]);
	});
});

describe("StaffTrainingWorkspace", () => {
	it("renders the 5-cell StatStrip, TrendChart, Cancelled preset filter, and creates a training", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(<StaffTrainingWorkspace enableRemoteViews={false} />);

		// Top 5-cell StatStrip
		const statRegion = await screen.findByRole("region", {
			name: "Training overview metrics",
		});
		expect(await within(statRegion).findByText("42")).toBeTruthy();
		expect(within(statRegion).getByText("Certified hosts")).toBeTruthy();
		expect(within(statRegion).getByText("Expiring <60d")).toBeTruthy();
		expect(within(statRegion).getByText("5")).toBeTruthy();
		expect(within(statRegion).getByText("Open requests")).toBeTruthy();
		expect(within(statRegion).getByText("Upcoming sessions")).toBeTruthy();
		expect(within(statRegion).getByText("Issued YTD")).toBeTruthy();
		expect(within(statRegion).getByText("29")).toBeTruthy();

		// TrendChart
		expect(
			screen.getByRole("figure", {
				name: "Monthly host certificates issued",
			}),
		).toBeTruthy();

		// Requests table + Cancelled filter
		expect(await screen.findByText("Gemeente Utrecht")).toBeTruthy();
		expect(screen.getByText("Gemeente Haarlem")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Cancelled/ }));
		await waitFor(() => {
			expect(screen.queryByText("Gemeente Utrecht")).toBeNull();
			expect(screen.getByText("Gemeente Haarlem")).toBeTruthy();
		});

		// + Create training modal -> POST /api/v2/admin/trainings
		const createButtons = screen.getAllByRole("button", {
			name: /Create training/,
		});
		fireEvent.click(createButtons[0]);

		const dialog = await screen.findByRole("dialog");
		const orgInput = within(dialog).getByLabelText(/Organisation ID/);
		fireEvent.change(orgInput, { target: { value: "org-rotterdam" } });
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Create training" }),
		);

		await waitFor(() => {
			const postCall = calls.find(
				(c) => c.method === "POST" && c.url.endsWith("/v2/admin/trainings"),
			);
			expect(postCall).toBeTruthy();
			expect((postCall?.body as { org_id?: string })?.org_id).toBe(
				"org-rotterdam",
			);
		});
	});

	it("schedules cohort sessions and saves attendance with certificate issuance in SplitDrawer", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="sessions"
				enableRemoteViews={false}
			/>,
		);

		expect(await screen.findByText("December Cohort A")).toBeTruthy();

		// Open Schedule session modal
		const scheduleBtns = screen.getAllByRole("button", {
			name: /Schedule session/,
		});
		fireEvent.click(scheduleBtns[0]);
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Session title/), {
			target: { value: "January Cohort B" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Start date and time/), {
			target: { value: "2027-01-15T10:00" },
		});
		fireEvent.change(within(dialog).getByLabelText(/Trainer/), {
			target: { value: "Eline de Groot" },
		});
		expect(within(dialog).queryByLabelText(/^Video link$/)).toBeNull();
		fireEvent.change(within(dialog).getByLabelText(/Location or video link/), {
			target: { value: "https://meet.google.com/jan-cohort" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Schedule session" }),
		);

		await waitFor(() => {
			const postSession = calls.find(
				(c) =>
					c.method === "POST" && c.url.endsWith("/v2/admin/training/sessions"),
			);
			expect(postSession).toBeTruthy();
			const body = postSession?.body as Record<string, unknown>;
			expect(body.title).toBe("January Cohort B");
			expect(body.location_or_url).toBe("https://meet.google.com/jan-cohort");
			expect("location" in body).toBe(false);
			expect("meeting_url" in body).toBe(false);
		});

		// Open SplitDrawer attendance sheet
		fireEvent.click(screen.getByRole("button", { name: "Attendance" }));
		expect(await screen.findByText("Maya Vermeer")).toBeTruthy();
		expect(screen.getByText("Bram Jansen")).toBeTruthy();

		// Mark Maya Vermeer as Attended
		const mayaSelect = screen.getByLabelText(
			"Attendance status for Maya Vermeer",
		);
		fireEvent.change(mayaSelect, { target: { value: "attended" } });

		// Save & issue certificates to attended
		fireEvent.click(
			screen.getByRole("button", {
				name: "Save & issue certificates to attended",
			}),
		);

		await waitFor(() => {
			const saveCall = calls.find(
				(c) =>
					c.method === "PUT" &&
					c.url.includes("/v2/admin/training/sessions/sess-1/attendance"),
			);
			expect(saveCall).toBeTruthy();
			const payload = saveCall?.body as {
				issue_certificates?: boolean;
				attendees?: Array<{ name?: string; status?: string }>;
			};
			expect(payload.issue_certificates).toBe(true);
			expect(
				payload.attendees?.find((a) => a.name === "Maya Vermeer")?.status,
			).toBe("attended");
		});
	});

	it("lets training readers inspect a certificate without private account links or renewal controls", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="practitioners"
				enableRemoteViews={false}
			/>,
			undefined,
			true,
		);
		fireEvent.click(await screen.findByText("Clara Hendriks"));
		const drawer = within(await screen.findByTestId("split-drawer"));
		expect(drawer.getAllByText("CERT-2026-1001").length).toBeGreaterThan(0);
		expect(screen.queryByRole("link", { name: /Person 360/ })).toBeNull();
		expect(
			drawer.queryByRole("button", { name: /^(renew|revoke)\b/i }),
		).toBeNull();
		expect(calls.filter((c) => c.method !== "GET")).toHaveLength(0);
	});

	it("renders practitioners with certificate codes, multi-org badges, Person 360 links, and bulk renew/revoke", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="practitioners"
				enableRemoteViews={false}
			/>,
		);

		expect(await screen.findByText("Clara Hendriks")).toBeTruthy();
		expect(screen.getByText("CERT-2026-1001")).toBeTruthy();
		expect(screen.getByText("Gemeente Utrecht, Waterschap Delta")).toBeTruthy();

		// Person 360° link
		const profileLinks = screen.getAllByRole("link", { name: /Person 360°/ });
		expect(profileLinks[0].getAttribute("href")).toContain(
			"/staff/people/user-201",
		);

		// Filter Expiring within 60d
		fireEvent.click(
			screen.getByRole("button", { name: /Expiring within 60d/ }),
		);
		await waitFor(() => {
			expect(screen.getByText("Clara Hendriks")).toBeTruthy();
			expect(screen.queryByText("Daan Meijer")).toBeNull();
		});

		// Select Clara Hendriks and click Bulk renew +1y
		const rowCheckbox = screen.getByLabelText("Select row lic-1");
		fireEvent.click(rowCheckbox);

		fireEvent.click(screen.getByRole("button", { name: "Bulk renew +1y" }));
		await waitFor(() => {
			const renewCall = calls.find(
				(c) =>
					c.method === "POST" &&
					c.url.endsWith("/v2/admin/training/practitioners/bulk") &&
					(c.body as { action?: string })?.action === "renew",
			);
			expect(renewCall).toBeTruthy();
			expect(renewCall?.body).toMatchObject({
				action: "renew",
				extend_days: 365,
				license_ids: ["lic-1"],
			});
		});

		// Re-select Clara Hendriks (selection cleared after renew) and click Bulk revoke
		fireEvent.click(screen.getByLabelText("Select row lic-1"));
		fireEvent.click(screen.getByRole("button", { name: "Bulk revoke" }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText(/Revocation reason/), {
			target: { value: "Left organisation" },
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Revoke certificates" }),
		);

		await waitFor(() => {
			const revokeCall = calls.find(
				(c) =>
					c.method === "POST" &&
					c.url.endsWith("/v2/admin/training/practitioners/bulk") &&
					(c.body as { action?: string })?.action === "revoke",
			);
			expect(revokeCall).toBeTruthy();
			expect(revokeCall?.body).toMatchObject({
				action: "revoke",
				license_ids: ["lic-1"],
				reason: "Left organisation",
			});
		});
	});

	it("renders offerings table and supports creating and editing offerings", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="offerings"
				enableRemoteViews={false}
			/>,
		);

		expect(await screen.findByText("Facilitator certification")).toBeTruthy();

		// Edit existing offering
		fireEvent.click(
			screen.getByRole("button", { name: "Edit Facilitator certification" }),
		);
		const editDialog = await screen.findByRole("dialog");
		fireEvent.change(within(editDialog).getByLabelText(/^Title/), {
			target: { value: "Facilitator certification v2" },
		});
		fireEvent.click(
			within(editDialog).getByRole("button", { name: "Save offering" }),
		);

		await waitFor(() => {
			const patchCall = calls.find(
				(c) =>
					c.method === "PATCH" &&
					c.url.endsWith("/v2/admin/training/offerings/off-1"),
			);
			expect(patchCall).toBeTruthy();
			expect((patchCall?.body as { title?: string })?.title).toBe(
				"Facilitator certification v2",
			);
		});

		// Create new offering with Grants practitioner licence toggled off
		const newBtns = screen.getAllByRole("button", { name: /New offering/ });
		fireEvent.click(newBtns[0]);
		const createDialog = await screen.findByRole("dialog");
		fireEvent.change(within(createDialog).getByLabelText(/^Title/), {
			target: { value: "Advanced Dialogue Lab" },
		});
		const grantsSwitch = within(createDialog).getByLabelText(
			"Grants practitioner licence",
		);
		expect((grantsSwitch as HTMLInputElement).checked).toBe(true);
		fireEvent.click(grantsSwitch);
		expect((grantsSwitch as HTMLInputElement).checked).toBe(false);
		fireEvent.change(
			within(createDialog).getByLabelText(/Extra participant price/),
			{ target: { value: "" } },
		);
		fireEvent.click(
			within(createDialog).getByRole("button", { name: "Create offering" }),
		);

		await waitFor(() => {
			const postCall = calls.find(
				(c) =>
					c.method === "POST" && c.url.endsWith("/v2/admin/training/offerings"),
			);
			expect(postCall).toBeTruthy();
			const body = postCall?.body as Record<string, unknown>;
			expect(body.title).toBe("Advanced Dialogue Lab");
			expect(body.grants_license).toBe(false);
			expect(body.extra_price_eur).toBeNull();
			expect(body.extra_participant_cents).toBeNull();
		});
	});

	it("deletes a session after confirmation and enables custom fields on training and practitioner views", async () => {
		const { calls } = installFetchMock();
		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="sessions"
				enableRemoteViews={false}
			/>,
		);

		expect(await screen.findByText("December Cohort A")).toBeTruthy();

		// Trigger delete session confirmation modal
		fireEvent.click(
			screen.getByRole("button", {
				name: "Delete session December Cohort A",
			}),
		);
		const confirmDialog = await screen.findByRole("dialog");
		fireEvent.click(
			within(confirmDialog).getByRole("button", { name: "Delete session" }),
		);

		await waitFor(() => {
			const delCall = calls.find(
				(c) =>
					c.method === "DELETE" &&
					c.url.endsWith("/v2/admin/training/sessions/sess-1"),
			);
			expect(delCall).toBeTruthy();
		});

		// Switch to Requests & engagements (training) and Practitioners tabs to verify custom fields load
		fireEvent.click(
			screen.getByRole("tab", { name: /Requests & engagements/ }),
		);
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.includes("/v2/admin/fields") &&
						c.url.includes("object_key=training"),
				),
			).toBe(true);
		});

		fireEvent.click(
			screen.getByRole("tab", { name: /Certified hosts & certificates/ }),
		);
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.url.includes("/v2/admin/fields") &&
						c.url.includes("object_key=practitioner"),
				),
			).toBe(true);
		});
	});

	it("opens CertificateDetailDrawer on certified host row click, supports J/K stepping, copies summary, and runs single renew/revoke", async () => {
		const { calls } = installFetchMock();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.assign(navigator, { clipboard: { writeText } });

		renderWorkspace(
			<StaffTrainingWorkspace
				defaultTab="practitioners"
				enableRemoteViews={false}
			/>,
		);

		const claraCell = await screen.findByText("Clara Hendriks");
		fireEvent.click(claraCell);

		const drawer = await screen.findByTestId("split-drawer");
		expect(within(drawer).getByText("Clara Hendriks")).toBeTruthy();
		expect(
			within(drawer).getAllByText("CERT-2026-1001").length,
		).toBeGreaterThan(0);
		expect(within(drawer).getByText("Expiring <60d")).toBeTruthy();
		expect(within(drawer).getByText("1 Mar 2026")).toBeTruthy();
		expect(within(drawer).getByText("2 Jan 2027")).toBeTruthy();
		expect(within(drawer).getByText("25 days remaining")).toBeTruthy();
		expect(
			within(drawer).getAllByText("Gemeente Utrecht").length,
		).toBeGreaterThan(0);
		expect(within(drawer).getByText("Waterschap Delta")).toBeTruthy();

		const personLink = within(drawer).getByRole("link", {
			name: /Person 360°/,
		});
		expect(personLink.getAttribute("href")).toContain("/staff/people/user-201");

		// Copy certificate verification summary
		fireEvent.click(
			within(drawer).getByRole("button", {
				name: "Copy certificate verification summary",
			}),
		);
		await waitFor(() => {
			expect(writeText).toHaveBeenCalledTimes(1);
		});
		const copiedText = writeText.mock.calls[0][0] as string;
		expect(copiedText).toContain("Certified host: Clara Hendriks");
		expect(copiedText).toContain("CERT-2026-1001");
		expect(copiedText).toContain("Gemeente Utrecht");
		expect(copiedText).toContain("Waterschap Delta");

		// J steps to next practitioner (Daan Meijer), K steps back to Clara Hendriks
		fireEvent.keyDown(window, { key: "j" });
		await waitFor(() => {
			expect(within(drawer).getByText("Daan Meijer")).toBeTruthy();
			expect(
				within(drawer).getAllByText("CERT-2025-0444").length,
			).toBeGreaterThan(0);
			expect(within(drawer).getByText("Expired 30 days ago")).toBeTruthy();
		});

		fireEvent.keyDown(window, { key: "k" });
		await waitFor(() => {
			expect(within(drawer).getByText("Clara Hendriks")).toBeTruthy();
		});

		// Single-certificate Renew +1 year
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Renew +1 year" }),
		);
		await waitFor(() => {
			const renewCall = calls.find(
				(c) =>
					c.method === "POST" &&
					c.url.endsWith("/v2/admin/training/practitioners/bulk") &&
					(c.body as { action?: string })?.action === "renew",
			);
			expect(renewCall).toBeTruthy();
			expect(renewCall?.body).toMatchObject({
				action: "renew",
				extend_days: 365,
				license_ids: ["lic-1"],
			});
		});

		// Single-certificate Revoke
		fireEvent.click(within(drawer).getByRole("button", { name: "Revoke" }));
		fireEvent.change(within(drawer).getByLabelText(/Revocation reason/), {
			target: { value: "Credential audit failure" },
		});
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Confirm revoke" }),
		);

		await waitFor(() => {
			const revokeCall = calls.find(
				(c) =>
					c.method === "POST" &&
					c.url.endsWith("/v2/admin/training/practitioners/bulk") &&
					(c.body as { action?: string })?.action === "revoke",
			);
			expect(revokeCall).toBeTruthy();
			expect(revokeCall?.body).toMatchObject({
				action: "revoke",
				license_ids: ["lic-1"],
				reason: "Credential audit failure",
			});
		});
	});

	it("never displays 'Expires today' in CertificateDetailDrawer for an already-expired certificate", async () => {
		installFetchMock();
		renderWorkspace(
			<CertificateDetailDrawer
				opened
				onClose={vi.fn()}
				license={{
					app_user_id: "user-expired-0",
					certificate_code: "CERT-2025-0999",
					completed_at: "2025-12-08T10:00:00Z",
					days_until_expiry: 0,
					expires_at: "2026-12-08T09:59:59Z",
					id: "lic-exp-0",
					org_id: "org-utrecht",
					org_name: "Gemeente Utrecht",
					orgs: [{ id: "org-utrecht", name: "Gemeente Utrecht" }],
					revoked_reason: null,
					status: "expired",
					training_id: "tr-old",
					training_type: "online",
					user_email: "nora@utrecht.nl",
					user_name: "Nora Verhagen",
				}}
			/>,
		);

		const drawer = await screen.findByTestId("split-drawer");
		expect(within(drawer).queryByText("Expires today")).toBeNull();
		expect(
			within(drawer).getAllByText("Expired").length,
		).toBeGreaterThanOrEqual(2);
	});
});
