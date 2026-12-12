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
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import { getOrgDataRoomCatalog } from "./api";
import { PublicManifestModal } from "./PublicManifestModal";
import { ResourcesPage } from "./ResourcesPage";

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
	globalThis.ResizeObserver ??= class {
		disconnect() {}
		observe() {}
		unobserve() {}
	};
	Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
	});

const locale = (over: Record<string, unknown>) => ({
	current_version: null,
	draft_planned_version: null,
	draft_title: null,
	draft_updated_at: null,
	has_draft: false,
	has_unpublished_changes: false,
	locale: "en",
	version_count: 0,
	...over,
});

const resource = (over: Record<string, unknown>) => ({
	archived: false,
	audiences: ["all"],
	compliance_frameworks: [],
	contract_signable: false,
	default_in_room: true,
	id: "r1",
	locales: [],
	org_id: null,
	org_name: null,
	owner_email: "legal@dembrane.com",
	public_section: "legal",
	publish_to_trust_page: true,
	resource_type: "legal",
	slug: "dpa",
	sort_order: 0,
	updated_at: "2026-12-01T00:00:00Z",
	visibility: "public",
	...over,
});

describe("ResourcesPage", () => {
	it("lists resources with their versions, counts drafts, and filters by presets and search", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes("/v2/admin/views")) {
				return json({ views: [] });
			}
			return json({
				git_mirror: {
					branch: "main",
					enabled: true,
					preview_base_url: "http://localhost:4322",
					repo_dir: "/repo",
				},
				resources: [
					resource({
						locales: [
							locale({
								current_version: {
									effective_date: "2026-11-01",
									git_commit_sha: "abcdef1234567",
									git_mirror_path: null,
									id: "v1",
									published_at: "2026-11-01T00:00:00Z",
									published_by_email: null,
									release_notes: "",
									sha256: "f00",
									summary: "",
									title: "Data processing agreement",
									version: "3.1",
								},
								has_unpublished_changes: true,
							}),
						],
					}),
					resource({
						id: "r2",
						locales: [
							locale({
								draft_title: "Penetration test report",
								has_draft: true,
								has_unpublished_changes: false,
							}),
						],
						org_id: "org-1",
						org_name: "Gemeente Utrecht",
						resource_type: "security",
						slug: "pentest",
						visibility: "org_specific",
					}),
				],
			});
		});

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<QueryClientProvider
						client={
							new QueryClient({ defaultOptions: { queries: { retry: false } } })
						}
					>
						<MemoryRouter>
							<ResourcesPage />
						</MemoryRouter>
					</QueryClientProvider>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(await screen.findByText("Data processing agreement")).toBeTruthy();
		expect(screen.getByText("Penetration test report")).toBeTruthy();
		expect(screen.getByText("v3.1")).toBeTruthy();
		expect(screen.getByText("dpa")).toBeTruthy();
		expect(screen.getByTitle(/Commit abcdef1/)).toBeTruthy();
		expect(screen.getByText("dembrane-site on main")).toBeTruthy();
		const stats = screen.getByRole("region", { name: "Resource counts" });
		expect(within(stats).getByText("Unpublished drafts")).toBeTruthy();

		// Preset: Public (site)
		fireEvent.click(screen.getByRole("button", { name: /Public \(site\)/ }));
		expect(screen.getByText("Data processing agreement")).toBeTruthy();
		expect(screen.queryByText("Penetration test report")).toBeNull();

		// Preset: Org-specific
		fireEvent.click(screen.getByRole("button", { name: /Org-specific/ }));
		expect(screen.queryByText("Data processing agreement")).toBeNull();
		expect(screen.getByText("Penetration test report")).toBeTruthy();

		// Preset: Unpublished changes
		fireEvent.click(
			screen.getByRole("button", { name: /Unpublished changes/ }),
		);
		expect(screen.getByText("Data processing agreement")).toBeTruthy();
		expect(screen.queryByText("Penetration test report")).toBeNull();

		// Preset: All + search by slug/organisation
		fireEvent.click(screen.getByRole("button", { name: /^All/ }));
		fireEvent.click(screen.getByRole("button", { name: "Search" }));
		fireEvent.change(
			screen.getByLabelText("Search by title, slug, organisation, or audience"),
			{
				target: { value: "utrecht" },
			},
		);
		expect(screen.queryByText("Data processing agreement")).toBeNull();
		expect(screen.getByText("Penetration test report")).toBeTruthy();
	});
});

describe("getOrgDataRoomCatalog", () => {
	it("survives payloads that are not a catalog", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			json({ items: [] }),
		);
		const catalog = await getOrgDataRoomCatalog("org-1");
		expect(catalog.resources).toEqual([]);
		expect(catalog.people).toEqual([]);
		expect(catalog.config.show_compliance_strip).toBe(true);
	});

	it("reads nested resources with their overrides", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			json({
				engagement: {
					seen_by: [
						{
							email: "cio@org.nl",
							labels: ["it_security"],
							open_count: 2,
							total_duration_seconds: 90,
						},
					],
				},
				resources: [
					{
						override: { hidden: true, staff_note: "Old DPA" },
						resource: { id: "r1", slug: "dpa", visibility: "nonsense" },
					},
				],
			}),
		);
		const catalog = await getOrgDataRoomCatalog("org-1");
		expect(catalog.resources[0]).toMatchObject({
			id: "r1",
			override: { hidden: true, pinned: false, staff_note: "Old DPA" },
			title: "dpa",
			visibility: "staff_only",
		});
		expect(catalog.engagement[0].dwell_seconds).toBe(90);
	});

	it("maps engagement.by_persona, per-resource seen_by, and buyer opened_count from the live backend shape", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			json({
				engagement: {
					by_persona: [
						{
							dwell_seconds: 245,
							label: "privacy_ai",
							opens: 7,
							viewers: 2,
						},
					],
					total_opens: 7,
					unique_viewers: 2,
				},
				people: [
					{
						access_granted_at: "2026-12-01T10:00:00Z",
						app_user_id: "u-1",
						email: "DPO@pzh.nl",
						id: "p1",
						labels: ["privacy_ai"],
						name: "Marieke",
					},
					{
						access_granted_at: "2026-12-02T10:00:00Z",
						app_user_id: null,
						email: "buyer@pzh.nl",
						id: "p2",
						labels: ["contract_purchasing"],
						name: "Bram",
					},
				],
				resources: [
					{
						audiences: ["privacy_ai"],
						current_version: {
							id: "v1",
							title: "Data Processing Agreement",
							version: "3.2",
						},
						id: "res-dpa",
						override: null,
						resource_type: "legal",
						seen_by: [
							{
								email: "dpo@pzh.nl",
								labels: ["privacy_ai"],
								last_opened_at: "2026-12-08T12:00:00Z",
								name: "Marieke",
								open_count: 5,
								total_duration_seconds: 180,
							},
						],
						slug: "dpa",
						title: "Data Processing Agreement",
						versions: [{ id: "v1", locale: "en", version: "3.2" }],
						visibility: "public",
					},
				],
			}),
		);
		const catalog = await getOrgDataRoomCatalog("org-pzh");
		expect(catalog.resources[0].current_version).toBe("3.2");
		expect(catalog.dwell_by_persona).toEqual([
			{ dwell_seconds: 245, label: "privacy_ai", open_count: 7 },
		]);
		expect(catalog.engagement).toEqual([
			{
				dwell_seconds: 180,
				email: "dpo@pzh.nl",
				labels: ["privacy_ai"],
				last_opened_at: "2026-12-08T12:00:00Z",
				name: "Marieke",
				open_count: 5,
				resource_id: "res-dpa",
				resource_title: "Data Processing Agreement",
			},
		]);
		expect(catalog.people).toMatchObject([
			{ email: "DPO@pzh.nl", opened_count: 5, status: "active" },
			{ email: "buyer@pzh.nl", opened_count: 0, status: "invited" },
		]);
	});
});

describe("PublicManifestModal", () => {
	it("reads title and version from nested entry.locales preferring en", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			json({
				generated_at: "2026-12-09T10:00:00Z",
				resources: [
					{
						locales: [
							{
								locale: "nl",
								title: "Verwerkersovereenkomst",
								version: "3.1",
							},
							{
								locale: "en",
								title: "Data Processing Agreement",
								version: "3.2",
							},
						],
						slug: "dpa",
					},
					{
						locales: [
							{
								locale: "nl",
								title: "Alleen Nederlands",
								version: "1.0",
							},
						],
						slug: "nl-only",
					},
				],
				source: "echo",
			}),
		);

		render(
			<MantineProvider theme={theme}>
				<I18nProvider i18n={i18n}>
					<QueryClientProvider
						client={
							new QueryClient({ defaultOptions: { queries: { retry: false } } })
						}
					>
						<PublicManifestModal opened onClose={() => {}} />
					</QueryClientProvider>
				</I18nProvider>
			</MantineProvider>,
		);

		expect(await screen.findByText("Data Processing Agreement")).toBeTruthy();
		expect(screen.getByText("v3.2")).toBeTruthy();
		expect(screen.getByText("Alleen Nederlands")).toBeTruthy();
		expect(screen.getByText("v1.0")).toBeTruthy();
	});
});
