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
import { toast } from "@/components/common/Toaster";
import { theme } from "@/theme";
import { OrgDataRoomSection } from "./OrgDataRoomSection";
import { SharedWorkspacesPanel } from "./SharedWorkspacesPanel";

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

function LocationProbe() {
	const location = useLocation();
	return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderWithProviders(
	ui: ReactElement,
	initialEntry = "/en-US/staff/shared-workspaces",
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
						<LocationProbe />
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

const LIST_FIXTURE = {
	items: [
		{
			conversation_count: 5,
			created_at: "2026-11-10T10:00:00Z",
			last_viewed_at: "2026-12-07T14:30:00Z",
			last_viewed_by_email: "sanne@utrecht.nl",
			observer_count: 4,
			org_id: "org-utrecht",
			org_name: "Gemeente Utrecht",
			project_count: 3,
			provisioned: true,
			room_item_count: 4,
			total_views: 19,
			workspace_id: "ws-utrecht",
			workspace_name: "dembrane x Gemeente Utrecht",
		},
		{
			conversation_count: 0,
			created_at: null,
			last_viewed_at: null,
			last_viewed_by_email: null,
			observer_count: 0,
			org_id: "org-delft",
			org_name: "Gemeente Delft",
			project_count: 0,
			provisioned: false,
			room_item_count: 0,
			total_views: 0,
			workspace_id: null,
			workspace_name: null,
		},
	],
};

const DETAIL_PROVISIONED_FIXTURE = {
	conversations: [
		{
			duration_seconds: 1520,
			has_transcript: true,
			id: "conv-1",
			project_id: "proj-1",
			project_name: "Citizen assembly demo",
			recorded_at: "2026-12-01T10:00:00Z",
			title: "Discovery call with programme lead",
		},
	],
	members: [
		{
			email: "sanne@utrecht.nl",
			id: "mem-1",
			name: "Sanne de Vries",
			role: "observer",
		},
	],
	org_id: "org-utrecht",
	org_name: "Gemeente Utrecht",
	projects: [
		{
			conversation_count: 6,
			id: "proj-1",
			kind: "demo",
			name: "Citizen assembly demo",
		},
	],
	provisioned: true,
	room_items: [
		{
			description: "Security architecture and EU hosting summary.",
			external_url: "https://trust.dembrane.com",
			id: "item-1",
			kind: "document",
			last_viewed_at: "2026-12-07T14:30:00Z",
			last_viewed_by_email: "sanne@utrecht.nl",
			org_id: "org-utrecht",
			pinned: true,
			position: 0,
			target_id: null,
			title: "Security & GDPR overview",
			view_count: 7,
			visible_to_client: true,
		},
	],
	total_views: 7,
	view_events: [
		{
			duration_seconds: 145,
			id: "ev-1",
			room_item_id: "item-1",
			room_item_title: "Security & GDPR overview",
			viewed_at: "2026-12-07T14:30:00Z",
			viewer_email: "sanne@utrecht.nl",
		},
	],
	workspace: {
		created_at: "2026-11-10T10:00:00Z",
		id: "ws-utrecht",
		name: "dembrane x Gemeente Utrecht",
	},
};

const DETAIL_UNPROVISIONED_FIXTURE = {
	conversations: [],
	members: [],
	org_id: "org-delft",
	org_name: "Gemeente Delft",
	projects: [],
	provisioned: false,
	room_items: [],
	total_views: 0,
	view_events: [],
	workspace: null,
};

describe("SharedWorkspacesPanel", () => {
	it("renders stat strip metrics, presets, workspace links, and opens SplitDrawer on row click", async () => {
		const fetchMock = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input) => {
				const url = String(input);
				if (url.includes("/v2/admin/shared-workspaces")) {
					return jsonResponse(LIST_FIXTURE);
				}
				if (url.includes("/v2/admin/orgs/org-utrecht/shared-workspace")) {
					return jsonResponse(DETAIL_PROVISIONED_FIXTURE);
				}
				if (
					url.includes("/v2/admin/views") ||
					url.includes("/v2/admin/fields")
				) {
					return jsonResponse({ items: [] });
				}
				return jsonResponse({});
			});

		renderWithProviders(<SharedWorkspacesPanel />);

		expect(
			await screen.findByText("Provisioned shared workspaces"),
		).toBeTruthy();
		expect(screen.getByText("Shared projects & demos")).toBeTruthy();
		expect(screen.getByText("Shared call transcripts")).toBeTruthy();
		expect(screen.getByText("Client observers")).toBeTruthy();
		expect(screen.getByText("Total data room views")).toBeTruthy();

		expect(await screen.findByText("Gemeente Utrecht")).toBeTruthy();
		const openWorkspaceBtn = screen.getByRole("button", {
			name: /Open workspace/i,
		});
		expect(openWorkspaceBtn).toBeTruthy();

		const newDemoLink = screen.getByRole("link", { name: /New demo/i });
		expect(newDemoLink.getAttribute("href")).toContain(
			"/en-US/staff/accounts/new-demo?org_id=org-utrecht",
		);

		fireEvent.click(screen.getByText("Gemeente Utrecht"));

		expect(await screen.findByTestId("org-data-room-section")).toBeTruthy();
		expect(
			(await screen.findAllByText("Security & GDPR overview")).length,
		).toBeGreaterThanOrEqual(2);

		expect(
			fetchMock.mock.calls.some(([url]) =>
				String(url).includes(
					"/v2/admin/shared-workspaces?include_unprovisioned=true",
				),
			),
		).toBe(true);
	});

	it("switches to Unprovisioned orgs preset and provisions a workspace via modal", async () => {
		const postCalls: { url: string; body: unknown }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (
				method === "POST" &&
				url.includes("/v2/admin/orgs/org-delft/shared-workspace")
			) {
				postCalls.push({
					body: init?.body ? JSON.parse(String(init.body)) : null,
					url,
				});
				return jsonResponse({
					...DETAIL_UNPROVISIONED_FIXTURE,
					provisioned: true,
					workspace: {
						id: "ws-delft",
						name: "dembrane x Gemeente Delft",
					},
				});
			}
			if (url.includes("/v2/admin/shared-workspaces")) {
				return jsonResponse(LIST_FIXTURE);
			}
			if (url.includes("/v2/admin/orgs/org-delft/shared-workspace")) {
				return jsonResponse(DETAIL_UNPROVISIONED_FIXTURE);
			}
			return jsonResponse({ items: [] });
		});

		renderWithProviders(<SharedWorkspacesPanel />);

		const unprovisionedBtn = await screen.findByRole("button", {
			name: /Unprovisioned orgs/i,
		});
		fireEvent.click(unprovisionedBtn);

		expect(await screen.findByText("Gemeente Delft")).toBeTruthy();

		const provisionRowBtn = screen.getByRole("button", {
			name: /^Provision$/i,
		});
		fireEvent.click(provisionRowBtn);

		const dialog = await screen.findByRole("dialog");
		const submitBtn = within(dialog).getByRole("button", {
			name: /Provision workspace/i,
		});
		fireEvent.click(submitBtn);

		await waitFor(() => {
			expect(postCalls).toHaveLength(1);
		});
		expect(postCalls[0].body).toEqual({ auto_invite_org_admins: true });
	});
});

describe("OrgDataRoomSection", () => {
	it("pins workspace inventory items, adds room items, toggles visibility, invites observers, and displays view log", async () => {
		const requests: { method: string; url: string; body: unknown }[] = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			if (method !== "GET") {
				requests.push({ body, method, url });
			}
			if (url.includes("/shared-workspace/members")) {
				return jsonResponse({ ok: true });
			}
			if (url.includes("/room-items/item-1") && method === "PATCH") {
				return jsonResponse({
					...DETAIL_PROVISIONED_FIXTURE.room_items[0],
					...(body as Record<string, unknown>),
				});
			}
			if (url.includes("/room-items") && method === "POST") {
				return jsonResponse({
					id: "item-new",
					org_id: "org-utrecht",
					...(body as Record<string, unknown>),
				});
			}
			if (url.includes("/shared-workspace")) {
				return jsonResponse(DETAIL_PROVISIONED_FIXTURE);
			}
			return jsonResponse({});
		});

		renderWithProviders(
			<OrgDataRoomSection orgId="org-utrecht" dealId="deal-42" />,
		);

		expect(await screen.findByText("dembrane x Gemeente Utrecht")).toBeTruthy();
		expect(screen.getByText("Citizen assembly demo")).toBeTruthy();
		expect(screen.getByText("Discovery call with programme lead")).toBeTruthy();
		expect(screen.getByText("Viewer engagement log")).toBeTruthy();
		expect(screen.getByText("sanne@utrecht.nl")).toBeTruthy();

		const pinButtons = screen.getAllByRole("button", {
			name: /Pin to data room/i,
		});
		fireEvent.click(pinButtons[0]);

		await waitFor(() => {
			expect(
				requests.some(
					(r) =>
						r.method === "POST" &&
						r.url.includes("/v2/admin/orgs/org-utrecht/room-items"),
				),
			).toBe(true);
		});

		fireEvent.click(
			screen.getByRole("button", {
				name: /Hide Security & GDPR overview from client/i,
			}),
		);
		await waitFor(() => {
			expect(
				requests.some(
					(r) =>
						r.method === "PATCH" &&
						r.url.includes("/v2/admin/orgs/org-utrecht/room-items/item-1"),
				),
			).toBe(true);
		});

		fireEvent.click(
			screen.getByRole("button", { name: /Invite client observer/i }),
		);
		const inviteDialog = await screen.findByRole("dialog");
		fireEvent.change(within(inviteDialog).getByLabelText(/Email address/i), {
			target: { value: "pieter@utrecht.nl" },
		});
		fireEvent.click(
			within(inviteDialog).getByRole("button", { name: /Send invitation/i }),
		);

		await waitFor(() => {
			expect(
				requests.some(
					(r) =>
						r.method === "POST" &&
						r.url.includes(
							"/v2/admin/orgs/org-utrecht/shared-workspace/members",
						),
				),
			).toBe(true);
		});

		fireEvent.click(screen.getByRole("button", { name: /Add room item/i }));
		const addItemDialog = await screen.findByRole("dialog", {
			name: /Add room item/i,
		});
		fireEvent.change(within(addItemDialog).getByLabelText(/Title/i), {
			target: { value: "Procurement checklist" },
		});
		fireEvent.click(
			within(addItemDialog).getByRole("button", { name: /Add item/i }),
		);

		await waitFor(() => {
			expect(
				requests.some(
					(r) =>
						r.method === "POST" &&
						r.url.includes("/v2/admin/orgs/org-utrecht/room-items") &&
						(r.body as { title?: string })?.title === "Procurement checklist",
				),
			).toBe(true);
		});
	});

	it("offers 1-click provisioning when an organisation has no shared workspace", async () => {
		const postSpy = vi.fn();
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			if (init?.method === "POST") {
				postSpy(url, init.body ? JSON.parse(String(init.body)) : null);
				return jsonResponse({
					...DETAIL_UNPROVISIONED_FIXTURE,
					provisioned: true,
					workspace: { id: "ws-delft", name: "dembrane x Gemeente Delft" },
				});
			}
			return jsonResponse(DETAIL_UNPROVISIONED_FIXTURE);
		});

		renderWithProviders(<OrgDataRoomSection orgId="org-delft" />);

		const provisionBtn = await screen.findByRole("button", {
			name: /Provision shared workspace/i,
		});
		fireEvent.click(provisionBtn);

		await waitFor(() => {
			expect(postSpy).toHaveBeenCalledTimes(1);
		});
		expect(postSpy.mock.calls[0][1]).toEqual({ auto_invite_org_admins: true });
	});

	it("renders the 4-cell Papermark engagement StatStrip and copies the client room link with toast feedback", async () => {
		const multiViewerFixture = {
			...DETAIL_PROVISIONED_FIXTURE,
			conversations: [
				...DETAIL_PROVISIONED_FIXTURE.conversations,
				{
					duration_seconds: 900,
					has_transcript: true,
					id: "conv-2",
					project_id: "proj-1",
					project_name: "Citizen assembly demo",
					recorded_at: "2026-12-03T11:00:00Z",
					title: "Stakeholder alignment review",
				},
			],
			room_items: [
				{
					...DETAIL_PROVISIONED_FIXTURE.room_items[0],
					id: "item-1",
					pinned: true,
					position: 0,
					title: "Security & GDPR overview",
					visible_to_client: true,
				},
				{
					description: "Draft pricing breakdown for internal review.",
					external_url: null,
					id: "item-2",
					kind: "document",
					last_viewed_at: null,
					last_viewed_by_email: null,
					org_id: "org-utrecht",
					pinned: false,
					position: 10,
					target_id: null,
					title: "Internal margin notes",
					view_count: 0,
					visible_to_client: false,
				},
				{
					description: "Executive pilot timeline.",
					external_url: "https://dembrane.com/pilot",
					id: "item-3",
					kind: "link",
					last_viewed_at: "2026-12-07T15:00:00Z",
					last_viewed_by_email: "pieter@utrecht.nl",
					org_id: "org-utrecht",
					pinned: false,
					position: 20,
					target_id: null,
					title: "Pilot rollout plan",
					view_count: 4,
					visible_to_client: true,
				},
			],
			total_views: 11,
			view_events: [
				{
					duration_seconds: 145,
					id: "ev-1",
					room_item_id: "item-1",
					room_item_title: "Security & GDPR overview",
					viewed_at: "2026-12-07T14:30:00Z",
					viewer_email: "sanne@utrecht.nl",
				},
				{
					duration_seconds: 90,
					id: "ev-2",
					room_item_id: "item-1",
					room_item_title: "Security & GDPR overview",
					viewed_at: "2026-12-07T14:45:00Z",
					viewer_email: "SANNE@utrecht.nl",
				},
				{
					duration_seconds: 60,
					id: "ev-3",
					room_item_id: "item-3",
					room_item_title: "Pilot rollout plan",
					viewed_at: "2026-12-07T15:00:00Z",
					viewer_email: "pieter@utrecht.nl",
				},
				{
					duration_seconds: 25,
					id: "ev-4",
					room_item_id: "item-3",
					room_item_title: "Pilot rollout plan",
					viewed_at: "2026-12-07T15:10:00Z",
					viewer_email: null,
				},
			],
		};

		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			jsonResponse(multiViewerFixture),
		);

		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText },
		});
		const toastSuccessSpy = vi
			.spyOn(toast, "success")
			.mockImplementation(() => "toast-id");

		renderWithProviders(<OrgDataRoomSection orgId="org-utrecht" />);

		const statsRegion = await screen.findByRole("region", {
			name: /Data room engagement metrics/i,
		});
		const statCells = Array.from(statsRegion.children);
		expect(statCells).toHaveLength(4);
		expect(
			within(statCells[0] as HTMLElement).getByText("Shared items"),
		).toBeTruthy();
		expect(within(statCells[0] as HTMLElement).getByText("2")).toBeTruthy();
		expect(
			within(statCells[1] as HTMLElement).getByText("Total client views"),
		).toBeTruthy();
		expect(within(statCells[1] as HTMLElement).getByText("11")).toBeTruthy();
		expect(
			within(statCells[2] as HTMLElement).getByText("Unique viewers"),
		).toBeTruthy();
		expect(within(statCells[2] as HTMLElement).getByText("2")).toBeTruthy();
		expect(
			within(statCells[3] as HTMLElement).getByText(
				"Shared transcripts & demos",
			),
		).toBeTruthy();
		expect(within(statCells[3] as HTMLElement).getByText("3")).toBeTruthy();

		const copyBtn = screen.getByRole("button", {
			name: /Copy client room link/i,
		});
		fireEvent.click(copyBtn);

		await waitFor(() => {
			expect(writeText).toHaveBeenCalledWith(
				`${window.location.origin}/o/org-utrecht/room`,
			);
		});
		expect(toastSuccessSpy).toHaveBeenCalledWith("Client room link copied");
	});

	it("sorts room items pinned-first and reorders items with ArrowUp and ArrowDown controls", async () => {
		const patches: { url: string; body: Record<string, unknown> }[] = [];
		const reorderFixture = {
			...DETAIL_PROVISIONED_FIXTURE,
			room_items: [
				{
					...DETAIL_PROVISIONED_FIXTURE.room_items[0],
					id: "item-unpinned",
					pinned: false,
					position: 0,
					title: "Unpinned brief",
				},
				{
					...DETAIL_PROVISIONED_FIXTURE.room_items[0],
					id: "item-pinned-b",
					pinned: true,
					position: 20,
					title: "Pinned second",
				},
				{
					...DETAIL_PROVISIONED_FIXTURE.room_items[0],
					id: "item-pinned-a",
					pinned: true,
					position: 10,
					title: "Pinned first",
				},
			],
		};

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			if (method === "PATCH") {
				const body = init?.body
					? (JSON.parse(String(init.body)) as Record<string, unknown>)
					: {};
				patches.push({ body, url });
				return jsonResponse({
					...reorderFixture.room_items[0],
					...body,
				});
			}
			return jsonResponse(reorderFixture);
		});

		renderWithProviders(<OrgDataRoomSection orgId="org-utrecht" />);

		await screen.findByTestId("room-item-item-pinned-a");

		const renderedItems = screen
			.getAllByTestId(/^room-item-/)
			.map((el) => el.getAttribute("data-testid"));
		expect(renderedItems).toEqual([
			"room-item-item-pinned-a",
			"room-item-item-pinned-b",
			"room-item-item-unpinned",
		]);

		const moveFirstUp = screen.getByRole("button", {
			name: /Move Pinned first up/i,
		});
		const moveSecondDown = screen.getByRole("button", {
			name: /Move Pinned second down/i,
		});
		const moveSecondUp = screen.getByRole("button", {
			name: /Move Pinned second up/i,
		});

		expect((moveFirstUp as HTMLButtonElement).disabled).toBe(true);
		expect((moveSecondDown as HTMLButtonElement).disabled).toBe(true);
		expect((moveSecondUp as HTMLButtonElement).disabled).toBe(false);

		fireEvent.click(moveSecondUp);

		await waitFor(() => {
			expect(patches).toHaveLength(2);
		});
		expect(patches).toEqual(
			expect.arrayContaining([
				{
					body: { position: 10 },
					url: expect.stringContaining(
						"/v2/admin/orgs/org-utrecht/room-items/item-pinned-b",
					),
				},
				{
					body: { position: 20 },
					url: expect.stringContaining(
						"/v2/admin/orgs/org-utrecht/room-items/item-pinned-a",
					),
				},
			]),
		);
	});

	it("calls join-staff before navigating when clicking Open workspace and Open shared workspace", async () => {
		const calls: Array<{ method: string; url: string }> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = String(input);
			const method = init?.method ?? "GET";
			calls.push({ method, url });
			if (url.includes("/shared-workspace/join-staff") && method === "POST") {
				return jsonResponse({
					created: true,
					ok: true,
					org_id: "org-utrecht",
					workspace_id: "ws-utrecht",
					workspace_url: "/w/ws-utrecht",
				});
			}
			if (url.includes("/v2/admin/shared-workspaces")) {
				return jsonResponse(LIST_FIXTURE);
			}
			if (url.includes("/v2/admin/orgs/org-utrecht/shared-workspace")) {
				return jsonResponse({
					...DETAIL_PROVISIONED_FIXTURE,
					view_events: [
						{
							duration_seconds: 95,
							id: "ev-backend-shape",
							item_title: "Backend Item Title",
							org_id: "org-utrecht",
							room_item_id: "unknown-item-id",
							viewed_at: "2026-12-08T10:00:00Z",
							viewer_email: "anouk@utrecht.nl",
						},
					],
				});
			}
			return jsonResponse({ items: [] });
		});

		renderWithProviders(<SharedWorkspacesPanel />);
		expect(await screen.findByText("Gemeente Utrecht")).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Open workspace/i }));
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes(
							"/v2/admin/orgs/org-utrecht/shared-workspace/join-staff",
						),
				),
			).toBe(true);
			expect(screen.getByTestId("location-probe").textContent).toBe(
				"/en-US/w/ws-utrecht",
			);
		});

		cleanup();
		calls.length = 0;

		renderWithProviders(<OrgDataRoomSection orgId="org-utrecht" />);
		expect(await screen.findByText("Backend Item Title")).toBeTruthy();

		fireEvent.click(
			screen.getByRole("button", { name: /Open shared workspace/i }),
		);
		await waitFor(() => {
			expect(
				calls.some(
					(c) =>
						c.method === "POST" &&
						c.url.includes(
							"/v2/admin/orgs/org-utrecht/shared-workspace/join-staff",
						),
				),
			).toBe(true);
			expect(screen.getByTestId("location-probe").textContent).toBe(
				"/en-US/w/ws-utrecht",
			);
		});
	});

	it("opens the Provision shared workspace modal automatically when ?new=1 is present", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/shared-workspaces")) {
				return jsonResponse(LIST_FIXTURE);
			}
			return jsonResponse({ items: [] });
		});

		renderWithProviders(
			<SharedWorkspacesPanel />,
			"/en-US/staff/shared-workspaces?new=1",
		);

		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText("Provision shared workspace")).toBeTruthy();
	});

	it("filters shared workspaces with quick filters and does not open drawer on Actions button click", async () => {
		const recentIso = new Date(Date.now() - 5 * 86_400_000).toISOString();
		const dynamicFixture = {
			...LIST_FIXTURE,
			items: LIST_FIXTURE.items.map((item) =>
				item.org_id === "org-utrecht"
					? { ...item, last_viewed_at: recentIso }
					: item,
			),
		};

		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/shared-workspaces")) {
				return jsonResponse(dynamicFixture);
			}
			if (url.includes("/join-staff")) {
				return jsonResponse({ workspace_id: "ws-utrecht" });
			}
			return jsonResponse({ items: [] });
		});

		renderWithProviders(<SharedWorkspacesPanel />);
		expect(await screen.findByText("Gemeente Utrecht")).toBeTruthy();

		// Switch from default "Provisioned" preset to "All" so unprovisioned orgs appear
		const presetGroup = screen.getByRole("group", { name: "Preset views" });
		fireEvent.click(within(presetGroup).getByRole("button", { name: /^All/ }));
		expect(screen.getByText("Gemeente Delft")).toBeTruthy();

		// "Never viewed" keeps only Gemeente Delft
		fireEvent.click(screen.getByRole("button", { name: "Never viewed" }));
		expect(screen.getByText("Gemeente Delft")).toBeTruthy();
		expect(screen.queryByText("Gemeente Utrecht")).toBeNull();
		fireEvent.click(within(presetGroup).getByRole("button", { name: /^All/ }));

		// "Viewed in 30 days" keeps only Gemeente Utrecht
		fireEvent.click(screen.getByRole("button", { name: "Viewed in 30 days" }));
		expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		expect(screen.queryByText("Gemeente Delft")).toBeNull();

		// Clicking Open workspace in Actions does not open the SplitDrawer
		fireEvent.click(screen.getByRole("button", { name: /Open workspace/i }));
		expect(screen.queryByTestId("org-data-room-section")).toBeNull();
	});
});
