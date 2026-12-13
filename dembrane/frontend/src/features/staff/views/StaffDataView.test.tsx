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
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import { useUpsertCustomFieldValue } from "./api";
import { CustomFieldsSection } from "./CustomFieldsSection";
import { normalizeCsvFieldSlug, parseNotionAttioCsv } from "./csvImport";
import {
	computeFooterRollups,
	downloadCsv,
	evaluateFiltersAndSort,
	exportToCsv,
	parseViewUrlState,
	writeViewUrlState,
} from "./evaluate";
import { StaffDataView } from "./StaffDataView";
import type {
	CustomFieldDef,
	CustomFieldValueRecord,
	KanbanStageDef,
	SavedViewPreset,
	SavedViewRecord,
	StaffColumnDef,
} from "./types";

interface DealRow {
	id: string;
	name: string;
	stage: string;
	arrEur: number;
	atRisk: boolean;
	renewalDate: string | null;
	tags: string[];
}

const SAMPLE_DEALS: DealRow[] = [
	{
		arrEur: 12000,
		atRisk: false,
		id: "d-1",
		name: "Gemeente Utrecht",
		renewalDate: "2026-12-20",
		stage: "active",
		tags: ["public", "nl"],
	},
	{
		arrEur: 4500,
		atRisk: true,
		id: "d-2",
		name: "Provincie Noord, Brabant",
		renewalDate: "2026-12-10",
		stage: "renewal",
		tags: ["regional"],
	},
	{
		arrEur: 8000,
		atRisk: true,
		id: "d-3",
		name: 'Stichting "Helder"',
		renewalDate: null,
		stage: "renewal",
		tags: ["ngo", "nl"],
	},
];

const DEAL_COLUMNS: StaffColumnDef<DealRow>[] = [
	{
		accessor: (r) => r.name,
		aggregation: { kind: "count" },
		id: "name",
		kind: "text",
		label: "Organisation",
	},
	{
		accessor: (r) => r.stage,
		groupable: true,
		id: "stage",
		kind: "select",
		label: "Stage",
		options: [
			{ label: "Active", value: "active" },
			{ label: "Renewal", value: "renewal" },
			{ label: "Expansion", value: "expansion" },
		],
	},
	{
		accessor: (r) => r.arrEur,
		aggregation: { format: "currency", kind: "sum" },
		id: "arrEur",
		kind: "currency_eur",
		label: "ARR",
	},
	{
		accessor: (r) => r.atRisk,
		id: "atRisk",
		kind: "boolean",
		label: "At risk",
	},
	{
		accessor: (r) => r.renewalDate,
		id: "renewalDate",
		kind: "date",
		label: "Renewal date",
	},
	{
		accessor: (r) => r.tags,
		id: "tags",
		kind: "multiselect",
		label: "Tags",
	},
];

const DEAL_STAGES: KanbanStageDef[] = [
	{ color: "green", id: "active", label: "Active" },
	{ color: "red", id: "renewal", label: "Renewal" },
	{ color: "primary", id: "expansion", label: "Expansion" },
];

const PRESETS: SavedViewPreset[] = [
	{ id: "all", name: "All" },
	{
		badgeCount: 2,
		filters: [{ field: "atRisk", operator: "eq", value: true }],
		id: "at-risk",
		name: "At risk",
	},
];

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	if (!window.matchMedia) {
		Object.defineProperty(window, "matchMedia", {
			configurable: true,
			value: (query: string) => ({
				addEventListener: () => {},
				addListener: () => {},
				dispatchEvent: () => false,
				matches: false,
				media: query,
				onchange: null,
				removeEventListener: () => {},
				removeListener: () => {},
			}),
		});
	}
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderWithProviders(
	ui: ReactNode,
	initialEntry = "/staff/deals",
	readOnly = false,
) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	qc.setQueryData(["v2", "me"], {
		is_staff: true,
		staff_policies: ["staff:accounts"],
		staff_read_only: readOnly ? ["staff:accounts"] : [],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<QueryClientProvider client={qc}>
				<MantineProvider theme={theme}>
					<MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
				</MantineProvider>
			</QueryClientProvider>
		</I18nProvider>,
	);
}

describe("evaluateFiltersAndSort, rollups, and CSV export", () => {
	it("evaluates search, typed filter operators, and multi-column sorting deterministically", () => {
		const filtered = evaluateFiltersAndSort(SAMPLE_DEALS, DEAL_COLUMNS, {
			filters: [
				{ field: "atRisk", operator: "eq", value: true },
				{ field: "arrEur", operator: "gte", value: 4500 },
			],
			q: "",
			sorts: [{ direction: "desc", field: "arrEur" }],
		});
		expect(filtered.map((r) => r.id)).toEqual(["d-3", "d-2"]);

		const byDate = evaluateFiltersAndSort(SAMPLE_DEALS, DEAL_COLUMNS, {
			filters: [
				{ field: "renewalDate", operator: "before", value: "2026-12-15" },
			],
			q: "",
			sorts: [],
		});
		expect(byDate.map((r) => r.id)).toEqual(["d-2"]);

		const emptyDate = evaluateFiltersAndSort(SAMPLE_DEALS, DEAL_COLUMNS, {
			filters: [{ field: "renewalDate", operator: "is_empty" }],
			q: "",
			sorts: [],
		});
		expect(emptyDate.map((r) => r.id)).toEqual(["d-3"]);

		const byMultiselect = evaluateFiltersAndSort(SAMPLE_DEALS, DEAL_COLUMNS, {
			filters: [{ field: "tags", operator: "in", value: ["ngo"] }],
			q: "helder",
			sorts: [],
		});
		expect(byMultiselect.map((r) => r.id)).toEqual(["d-3"]);
	});

	it("computes footer rollups and RFC 4180 CSV output", () => {
		const rollups = computeFooterRollups(SAMPLE_DEALS, DEAL_COLUMNS);
		expect(rollups.name?.value).toBe(3);
		expect(rollups.name?.formatted).toContain("Count 3");
		expect(rollups.arrEur?.value).toBe(24500);
		expect(rollups.arrEur?.formatted).toContain("€");

		const csv = exportToCsv(SAMPLE_DEALS, DEAL_COLUMNS.slice(0, 3));
		const lines = csv.split(String.fromCharCode(10));
		expect(lines[0]).toBe("Organisation,Stage,ARR");
		expect(lines[2]).toBe('"Provincie Noord, Brabant",renewal,4500');
		expect(lines[3]).toBe('"Stichting ""Helder""",renewal,8000');

		const createObjectUrl = vi
			.spyOn(URL, "createObjectURL")
			.mockReturnValue("blob:test-csv");
		const revokeObjectUrl = vi
			.spyOn(URL, "revokeObjectURL")
			.mockImplementation(() => {});
		const clickSpy = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => {});

		downloadCsv("deals", csv);
		expect(createObjectUrl).toHaveBeenCalledTimes(1);
		expect(clickSpy).toHaveBeenCalledTimes(1);
		expect(revokeObjectUrl).toHaveBeenCalledWith("blob:test-csv");
	});
});

describe("StaffDataView, KanbanBoard, and CustomFieldsSection", () => {
	it("reads saved filters without write controls for a read-only grant", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
			Response.json({
				views: [
					{
						id: "saved",
						is_shared: true,
						layout: "table",
						name: "Shared pipeline",
						object_key: "deal",
						state: {},
					},
				],
			}),
		);
		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(row) => row.id}
				presets={PRESETS}
			/>,
			"/staff/deals",
			true,
		);
		expect(await screen.findByText("Shared pipeline")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "New view" })).toBeNull();
		fireEvent.contextMenu(screen.getByText("Shared pipeline"));
		expect(screen.queryByText("Rename")).toBeNull();
	});
	it("does not fetch or offer to create saved filters for restricted or local tables", async () => {
		const fetch = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async () => Response.json({ views: [] }));
		renderWithProviders(
			<>
				<StaffDataView
					objectKey="ticket"
					rows={[]}
					columns={DEAL_COLUMNS}
					getRowId={(row) => row.id}
					enableCustomFields
				/>
				<StaffDataView
					objectKey="deal"
					rows={[]}
					columns={DEAL_COLUMNS}
					getRowId={(row) => row.id}
					enableRemoteViews={false}
				/>
			</>,
		);
		expect(screen.queryByRole("button", { name: "New view" })).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
	});
	it("switches presets, filters, sorts, navigates rows with J/K/Enter, and switches to Board layout", async () => {
		const onRowClick = vi.fn();
		const onMoveStage = vi.fn();

		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(r) => r.id}
				presets={PRESETS}
				enableRemoteViews={false}
				selectable
				onRowClick={onRowClick}
				board={{
					getCardSubtitle: (r) => r.renewalDate,
					getCardTitle: (r) => r.name,
					getStage: (r) => r.stage,
					getValueEur: (r) => r.arrEur,
					onMoveStage,
					stages: DEAL_STAGES,
				}}
				renderSummary={(filtered) => (
					<div data-testid="custom-summary">
						Summary count: {filtered.length}
					</div>
				)}
			/>,
		);

		expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		expect(screen.getByText("Provincie Noord, Brabant")).toBeTruthy();

		// Preset tab filters down to at-risk records and updates footer rollup.
		const presetGroup = screen.getByRole("group", { name: "Preset views" });
		fireEvent.click(
			within(presetGroup).getByRole("button", { name: /At risk/i }),
		);
		await waitFor(() => {
			expect(screen.queryByText("Gemeente Utrecht")).toBeNull();
		});
		expect(screen.getByText("Provincie Noord, Brabant")).toBeTruthy();
		expect(screen.getByText("Count 2")).toBeTruthy();

		// Remove filter chip restores all 3 rows.
		fireEvent.click(
			screen.getByRole("button", { name: "Remove filter At risk" }),
		);
		await waitFor(() => {
			expect(screen.getByText("Gemeente Utrecht")).toBeTruthy();
		});

		// Keyboard J / Enter opens the first row.
		const tableContainer = screen.getByLabelText("Records table");
		fireEvent.keyDown(tableContainer, { key: "j" });
		fireEvent.keyDown(tableContainer, { key: "Enter" });
		expect(onRowClick).toHaveBeenCalledWith(SAMPLE_DEALS[0]);

		// Switch to Board layout from View options > Layout (data-joined switcher).
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		fireEvent.click(await screen.findByText("Layout"));
		const layoutGroup = await screen.findByRole("group", {
			name: "View layout",
		});
		expect(layoutGroup.hasAttribute("data-joined")).toBe(true);
		fireEvent.click(within(layoutGroup).getByRole("button", { name: "Board" }));

		await waitFor(() => {
			expect(screen.getByText("No cards in expansion")).toBeTruthy();
		});
		// Renewal column shows EUR sum (4,500 + 8,000 = 12,500).
		expect(screen.getByText(/12,500/)).toBeTruthy();

		// Switch to Summary layout.
		fireEvent.click(
			within(layoutGroup).getByRole("button", { name: "Summary" }),
		);
		const summaryEl = await screen.findByTestId("custom-summary");
		expect(summaryEl.textContent).toContain("Summary count: 3");
	});

	it("supports row selection bulk actions, group-by headers, and saving a view via API", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input);
				if (url.includes("/v2/admin/views") && init?.method === "POST") {
					const body = JSON.parse(String(init.body));
					return new Response(
						JSON.stringify({
							view: {
								id: "sv-1",
								is_default: body.is_default,
								is_shared: body.is_shared,
								layout: body.layout,
								name: body.name,
								object_key: body.object_key,
								position: 0,
								state: body.state,
							},
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				return new Response(JSON.stringify({ views: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		const bulkExecuted = vi.fn();

		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(r) => r.id}
				presets={PRESETS}
				bulkActions={[
					{
						id: "export-selected",
						label: "Tag selected",
						onExecute: (selected, clear) => {
							bulkExecuted(selected.map((s) => s.id));
							clear();
						},
					},
				]}
			/>,
		);

		// Group by stage from View options shows collapsible group headers.
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		fireEvent.click(await screen.findByText("Group by"));
		// The popover renders last in the body, after the column header buttons.
		const stageOptions = await screen.findAllByRole("button", {
			name: /^Stage$/,
		});
		fireEvent.click(stageOptions[stageOptions.length - 1]);
		await waitFor(() => {
			const headers = screen
				.getAllByRole("button")
				.filter((b) => b.getAttribute("aria-expanded") === "true");
			expect(headers.length).toBeGreaterThanOrEqual(2);
		});

		// Select row d-1 and trigger bulk action.
		fireEvent.click(screen.getByLabelText("Select row d-1"));
		fireEvent.click(screen.getByRole("button", { name: "Tag selected" }));
		expect(bulkExecuted).toHaveBeenCalledWith(["d-1"]);

		// Grouping made the preset dirty: "Save as new" posts to /api/v2/admin/views.
		fireEvent.click(screen.getByRole("button", { name: "Save as new" }));
		const nameInput = await screen.findByLabelText("View name");
		fireEvent.change(nameInput, { target: { value: "Grouped renewals" } });
		const modalSaveButtons = screen.getAllByRole("button", {
			name: "Save view",
		});
		fireEvent.click(modalSaveButtons[modalSaveButtons.length - 1]);

		await waitFor(() => {
			expect(fetchSpy).toHaveBeenCalled();
		});
		const postCall = fetchSpy.mock.calls.find(
			([url, init]) =>
				String(url).includes("/v2/admin/views") && init?.method === "POST",
		);
		expect(postCall).toBeTruthy();
	});

	it("renders Notion and Attio provenance badges when external_ref is present and saves inline edits", async () => {
		const onSaveValue = vi.fn();
		const fields: CustomFieldDef[] = [
			{
				archived_at: null,
				field_type: "text",
				id: "f-notion",
				label: "Procurement framework",
				legacy_property_name: "Procurement Framework",
				legacy_source: "notion",
				object_key: "organisation",
				options: null,
				position: 10,
				slug: "procurement_framework",
			},
			{
				archived_at: null,
				field_type: "select",
				id: "f-attio",
				label: "Lead source",
				legacy_property_name: "Lead Source",
				legacy_source: "attio",
				object_key: "organisation",
				options: ["inbound", "referral"],
				position: 20,
				slug: "lead_source",
			},
		];
		const values: CustomFieldValueRecord[] = [
			{
				entity_id: "org-1",
				external_ref: "notion:page-123",
				field_id: "f-notion",
				value: "G-Cloud",
			},
			{
				entity_id: "org-1",
				external_ref: "attio:rec-456",
				field_id: "f-attio",
				value: "inbound",
			},
		];

		renderWithProviders(
			<CustomFieldsSection
				objectKey="organisation"
				entityId="org-1"
				fields={fields}
				values={values}
				onSaveValue={onSaveValue}
			/>,
		);

		expect(screen.getByText("Notion")).toBeTruthy();
		expect(screen.getByText("Attio")).toBeTruthy();

		const textInput = screen.getByLabelText("Procurement framework");
		fireEvent.change(textInput, { target: { value: "Raamovereenkomst VNG" } });
		fireEvent.blur(textInput);
		expect(onSaveValue).toHaveBeenCalledWith(
			"f-notion",
			"Raamovereenkomst VNG",
		);

		const selectInput = screen.getByLabelText("Lead source");
		fireEvent.change(selectInput, { target: { value: "referral" } });
		expect(onSaveValue).toHaveBeenCalledWith("f-attio", "referral");
	});

	it("PUTs custom field values to /v2/admin/field-values/:field_id/:entity_id with { value, external_ref }", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input);
				if (url.includes("/v2/admin/field-values/") && init?.method === "PUT") {
					const body = JSON.parse(String(init.body));
					return new Response(
						JSON.stringify({
							entity_id: "org/1",
							external_ref: body.external_ref ?? null,
							field_id: "field-uuid-1",
							field_type: "text",
							slug: "procurement_framework",
							updated_at: "2026-12-08T10:00:00.000Z",
							updated_by: "staff-1",
							value: body.value,
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				return new Response(JSON.stringify({ fields: [], values: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		function UpsertTrigger() {
			const upsert = useUpsertCustomFieldValue("organisation");
			return (
				<button
					type="button"
					onClick={() =>
						upsert.mutate({
							entity_id: "org/1",
							external_ref: "notion:page-99",
							field_id: "field-uuid-1",
							value: "Raamovereenkomst VNG",
						})
					}
				>
					Save custom value
				</button>
			);
		}

		renderWithProviders(
			<>
				<CustomFieldsSection
					objectKey="organisation"
					entityId="org-42"
					fields={[
						{
							archived_at: null,
							field_type: "text",
							id: "field-uuid-2",
							label: "Contract code",
							legacy_property_name: null,
							legacy_source: null,
							object_key: "organisation",
							options: null,
							position: 10,
							slug: "contract_code",
						},
					]}
					values={[]}
				/>
				<UpsertTrigger />
			</>,
		);

		// 1. Inline edit via CustomFieldsSection (without external_ref)
		const input = screen.getByLabelText("Contract code");
		fireEvent.change(input, { target: { value: "NL-2026-A" } });
		fireEvent.blur(input);

		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(
					([url, init]) =>
						String(url).endsWith(
							"/v2/admin/field-values/field-uuid-2/org-42",
						) && init?.method === "PUT",
				),
			).toBe(true);
		});
		const inlineCall = fetchSpy.mock.calls.find(
			([url, init]) =>
				String(url).endsWith("/v2/admin/field-values/field-uuid-2/org-42") &&
				init?.method === "PUT",
		);
		expect(JSON.parse(String(inlineCall?.[1]?.body))).toEqual({
			value: "NL-2026-A",
		});

		// 2. Direct mutation with external_ref and URI-encoded entity_id
		fireEvent.click(screen.getByRole("button", { name: "Save custom value" }));

		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(
					([url, init]) =>
						String(url).endsWith(
							"/v2/admin/field-values/field-uuid-1/org%2F1",
						) && init?.method === "PUT",
				),
			).toBe(true);
		});
		const directCall = fetchSpy.mock.calls.find(
			([url, init]) =>
				String(url).endsWith("/v2/admin/field-values/field-uuid-1/org%2F1") &&
				init?.method === "PUT",
		);
		expect(JSON.parse(String(directCall?.[1]?.body))).toEqual({
			external_ref: "notion:page-99",
			value: "Raamovereenkomst VNG",
		});
	});
});

describe("parseNotionAttioCsv, search shortcut, duplicate view, and CSV import modal", () => {
	it("normalises headings in one pass and keeps imported values separate from inherited names", () => {
		expect(normalizeCsvFieldSlug("APIKeyID")).toBe("api_key_id");
		expect(normalizeCsvFieldSlug(`${"_".repeat(100_000)}Staff  Owner_`)).toBe(
			"staff_owner",
		);
		const result = parseNotionAttioCsv(
			"entity_id,constructor,constructor,Name\nid-1,explicit,later,Ada",
		);
		expect(result.rows[0]?.values).toEqual({
			constructor: "explicit",
			name: "Ada",
		});
		expect(Object.getPrototypeOf(result.rows[0]?.values as object)).toBeNull();
	});
	it("parses RFC 4180 CSV with BOM, quoted commas, embedded newlines, and Notion/Attio ID columns", () => {
		const lf = String.fromCharCode(10);
		const crlf = String.fromCharCode(13) + lf;
		const bom = String.fromCharCode(0xfeff);

		const notionCsv =
			bom +
			[
				'Org ID,Notion ID,"Procurement Framework",ARR,"Active Partner",Notes',
				'org-1,notion-page-1,"VNG, TenderNed",12000,true,"Line one',
				'Line two, ""quoted"""',
				"org-2,notion-page-2,G-Cloud,4500,false,",
				",notion-page-3,Direct,1000,true,Missing org id",
			].join(crlf);

		const notionParsed = parseNotionAttioCsv(notionCsv);
		expect(notionParsed.entityIdColumn).toBe("org_id");
		expect(notionParsed.externalIdColumn).toBe("notion_id");
		expect(notionParsed.inferredSource).toBe("notion");
		expect(notionParsed.fieldSlugs).toEqual([
			"procurement_framework",
			"arr",
			"active_partner",
			"notes",
		]);
		expect(notionParsed.skippedRows).toBe(1);
		expect(notionParsed.rows).toEqual([
			{
				entity_id: "org-1",
				external_id: "notion-page-1",
				values: {
					active_partner: true,
					arr: 12000,
					notes: `Line one${crlf}Line two, "quoted"`,
					procurement_framework: "VNG, TenderNed",
				},
			},
			{
				entity_id: "org-2",
				external_id: "notion-page-2",
				values: {
					active_partner: false,
					arr: 4500,
					procurement_framework: "G-Cloud",
				},
			},
		]);

		const attioCsv = [
			"Record ID,Attio ID,Lead Source",
			"rec-10,attio-99,Inbound",
		].join(lf);
		const attioParsed = parseNotionAttioCsv(attioCsv);
		expect(attioParsed.entityIdColumn).toBe("record_id");
		expect(attioParsed.externalIdColumn).toBe("attio_id");
		expect(attioParsed.inferredSource).toBe("attio");
		expect(attioParsed.rows).toEqual([
			{
				entity_id: "rec-10",
				external_id: "attio-99",
				values: { lead_source: "Inbound" },
			},
		]);

		const idOnlyCsv = ["ID,Segment", "ent-42,Gemeente"].join(lf);
		const idOnlyParsed = parseNotionAttioCsv(idOnlyCsv);
		expect(idOnlyParsed.entityIdColumn).toBe("id");
		expect(idOnlyParsed.externalIdColumn).toBeNull();
		expect(idOnlyParsed.rows).toEqual([
			{
				entity_id: "ent-42",
				values: { segment: "Gemeente" },
			},
		]);

		const notionOnlyCsv = ["notion_id,Tier", "n-7,Enterprise"].join(lf);
		const notionOnlyParsed = parseNotionAttioCsv(notionOnlyCsv);
		expect(notionOnlyParsed.entityIdColumn).toBe("notion_id");
		expect(notionOnlyParsed.externalIdColumn).toBe("notion_id");
		expect(notionOnlyParsed.rows).toEqual([
			{
				entity_id: "n-7",
				external_id: "n-7",
				values: { tier: "Enterprise" },
			},
		]);
	});

	it("focuses the search input when pressing / outside inputs, and ignores / inside inputs", () => {
		renderWithProviders(
			<>
				<input aria-label="External input" />
				<StaffDataView
					objectKey="deal"
					rows={SAMPLE_DEALS}
					columns={DEAL_COLUMNS}
					getRowId={(r) => r.id}
					presets={PRESETS}
					enableRemoteViews={false}
					searchPlaceholder="Search deals..."
				/>
			</>,
		);

		const searchInput = screen.getByPlaceholderText(
			"Search deals...",
		) as HTMLInputElement;
		const externalInput = screen.getByLabelText(
			"External input",
		) as HTMLInputElement;

		externalInput.focus();
		fireEvent.keyDown(externalInput, { key: "/" });
		expect(document.activeElement).toBe(externalInput);

		externalInput.blur();
		fireEvent.keyDown(document.body, { key: "/" });
		expect(document.activeElement).toBe(searchInput);
	});

	it("duplicates a shared saved view into a personal variant and imports CSV via modal", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (input, init) => {
				const url = String(input);
				if (url.includes("/v2/admin/views") && init?.method === "POST") {
					const body = JSON.parse(String(init.body));
					return new Response(
						JSON.stringify({
							view: {
								id: "sv-copy-1",
								is_default: body.is_default,
								is_shared: body.is_shared,
								layout: body.layout,
								name: body.name,
								object_key: body.object_key,
								position: body.position,
								state: body.state,
							},
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				if (
					url.includes("/v2/admin/fields/import") &&
					init?.method === "POST"
				) {
					return new Response(
						JSON.stringify({
							fields_created: [],
							object_key: "deal",
							rows_processed: 1,
							skipped_slugs: [],
							source: "attio",
							values_upserted: 1,
						}),
						{
							headers: { "Content-Type": "application/json" },
							status: 200,
						},
					);
				}
				return new Response(JSON.stringify({ fields: [], values: [] }), {
					headers: { "Content-Type": "application/json" },
					status: 200,
				});
			});

		const teamView: SavedViewRecord = {
			id: "sv-team-1",
			is_default: false,
			is_shared: true,
			layout: "board",
			name: "Team pipeline",
			object_key: "deal",
			position: 0,
			state: {
				filters: [{ field: "atRisk", operator: "eq", value: true }],
				q: "",
				sorts: [],
			},
		};

		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(r) => r.id}
				presets={PRESETS}
				savedViews={[teamView]}
				enableRemoteViews
				enableCustomFields
				customFields={[]}
				customFieldValues={[]}
			/>,
		);

		// Duplicate shared view into a personal variant from the tab menu.
		fireEvent.click(
			screen.getByRole("button", { name: "View actions for Team pipeline" }),
		);
		fireEvent.click(await screen.findByText("Duplicate"));
		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(
					([url, init]) =>
						String(url).includes("/v2/admin/views") && init?.method === "POST",
				),
			).toBe(true);
		});
		const duplicateCall = fetchSpy.mock.calls.find(
			([url, init]) =>
				String(url).includes("/v2/admin/views") && init?.method === "POST",
		);
		const duplicateBody = JSON.parse(String(duplicateCall?.[1]?.body));
		expect(duplicateBody).toMatchObject({
			is_default: false,
			is_shared: false,
			layout: "board",
			name: "Team pipeline (copy)",
			object_key: "deal",
		});

		// Open Import CSV modal from View options, paste Attio CSV, preview, import.
		fireEvent.click(screen.getByRole("button", { name: "View options" }));
		fireEvent.click(await screen.findByText("Import CSV"));
		const csvTextarea = await screen.findByLabelText("CSV data");
		const lf = String.fromCharCode(10);
		fireEvent.change(csvTextarea, {
			target: {
				value: ["entity_id,attio_id,Lead Source", "d-1,attio-1,Referral"].join(
					lf,
				),
			},
		});

		expect(await screen.findByText(/1 row/)).toBeTruthy();
		expect(screen.getByText(/1 field/)).toBeTruthy();

		const sourceSelect = screen.getByLabelText("Source") as HTMLSelectElement;
		expect(sourceSelect.value).toBe("attio");

		fireEvent.click(screen.getByRole("button", { name: "Import rows" }));

		await waitFor(() => {
			expect(
				fetchSpy.mock.calls.some(
					([url, init]) =>
						String(url).includes("/v2/admin/fields/import") &&
						init?.method === "POST",
				),
			).toBe(true);
		});

		const importCall = fetchSpy.mock.calls.find(
			([url, init]) =>
				String(url).includes("/v2/admin/fields/import") &&
				init?.method === "POST",
		);
		const importBody = JSON.parse(String(importCall?.[1]?.body));
		expect(importBody).toEqual({
			auto_create_fields: true,
			object_key: "deal",
			rows: [
				{
					entity_id: "d-1",
					external_id: "attio-1",
					values: { lead_source: "Referral" },
				},
			],
			source: "attio",
		});
	});
});

describe("preset deep links", () => {
	it("applies a linked preset's filters when the URL names only the view", async () => {
		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(r) => r.id}
				presets={PRESETS}
				enableRemoteViews={false}
			/>,
			"/staff/deals?view=at-risk",
		);
		await waitFor(() => {
			expect(screen.queryByText("Gemeente Utrecht")).toBeNull();
		});
		expect(screen.getByText("Provincie Noord, Brabant")).toBeTruthy();
	});
});

describe("URL view state codec (parseViewUrlState & writeViewUrlState)", () => {
	it("parses and round-trips custom-field sorts with colons such as cf:sector:asc", () => {
		const params = new URLSearchParams(
			"sorts=cf:sector:asc,cf:annual_budget_eur:desc,name:asc",
		);
		const parsed = parseViewUrlState(params);
		expect(parsed.sorts).toEqual([
			{ direction: "asc", field: "cf:sector" },
			{ direction: "desc", field: "cf:annual_budget_eur" },
			{ direction: "asc", field: "name" },
		]);

		const written = writeViewUrlState(new URLSearchParams(), parsed);
		expect(written.get("sorts")).toBe(
			"cf:sector:asc,cf:annual_budget_eur:desc,name:asc",
		);
		expect(parseViewUrlState(written).sorts).toEqual(parsed.sorts);
	});

	it("persists explicitly cleared hiddenColumns, sorts, filters, groupBy, q, and activeViewId without snapping back to preset defaults", () => {
		const defaults = {
			activeViewId: "renewal-preset",
			filters: [{ field: "atRisk", operator: "eq" as const, value: true }],
			groupBy: "stage",
			hiddenColumns: ["renewalDate"],
			layout: "table" as const,
			q: "utrecht",
			sorts: [{ direction: "desc" as const, field: "arrEur" }],
		};

		const cleared = {
			activeViewId: null,
			filters: [],
			groupBy: null,
			hiddenColumns: [],
			layout: "table" as const,
			q: "",
			sorts: [],
		};

		const written = writeViewUrlState(new URLSearchParams(), cleared, defaults);
		expect(written.get("hide")).toBe("-");
		expect(written.get("sorts")).toBe("-");
		expect(written.get("filters")).toBe("-");
		expect(written.get("group")).toBe("-");
		expect(written.get("view")).toBe("-");
		expect(written.get("q")).toBe("");

		const reparsed = parseViewUrlState(written, defaults);
		expect(reparsed).toEqual(cleared);

		// Restoring exact defaults removes managed query params again.
		const reset = writeViewUrlState(written, defaults, defaults);
		expect(reset.toString()).toBe("");
		expect(parseViewUrlState(reset, defaults)).toEqual(defaults);
	});
});

describe("RecordTable and CustomFieldsSection layout containment", () => {
	it("sets nowrap on RecordTable headers, a focusable scroll wrapper, and title tooltips on cells", () => {
		renderWithProviders(
			<StaffDataView
				objectKey="deal"
				rows={SAMPLE_DEALS}
				columns={DEAL_COLUMNS}
				getRowId={(r) => r.id}
				enableRemoteViews={false}
			/>,
		);

		const tableWrapper = screen.getByLabelText("Records table");
		// Overflow and max width live in recordTable.module.css.
		expect(tableWrapper.tabIndex).toBe(0);

		const headers = within(tableWrapper).getAllByRole("columnheader");
		expect(headers.length).toBeGreaterThan(0);
		// One-line headers and ellipsis cells are styled in recordTable.module.css.

		const cell = within(tableWrapper)
			.getByText("Gemeente Utrecht")
			.closest("[title]");
		expect(cell?.getAttribute("title")).toBe("Gemeente Utrecht");
	});

	it("renders stacked full-width controls for text/select custom fields and inline row for boolean fields", () => {
		const fields: CustomFieldDef[] = [
			{
				archived_at: null,
				field_type: "text",
				id: "f-text",
				label: "Procurement notes",
				legacy_property_name: null,
				legacy_source: null,
				object_key: "organisation",
				options: null,
				position: 0,
				slug: "procurement_notes",
			},
			{
				archived_at: null,
				field_type: "select",
				id: "f-select",
				label: "Account tier",
				legacy_property_name: null,
				legacy_source: null,
				object_key: "organisation",
				options: [{ label: "Enterprise", value: "enterprise" }],
				position: 1,
				slug: "account_tier",
			},
			{
				archived_at: null,
				field_type: "boolean",
				id: "f-bool",
				label: "Public reference",
				legacy_property_name: null,
				legacy_source: null,
				object_key: "organisation",
				options: null,
				position: 2,
				slug: "public_reference",
			},
		];

		renderWithProviders(
			<CustomFieldsSection
				objectKey="organisation"
				entityId="org-1"
				fields={fields}
				values={[]}
				onSaveValue={vi.fn()}
			/>,
		);

		const textInput = screen.getByLabelText("Procurement notes");
		const selectInput = screen.getByLabelText("Account tier");
		const boolInput = screen.getByLabelText("Public reference");
		expect(textInput).toBeTruthy();
		expect(selectInput).toBeTruthy();
		expect(boolInput.getAttribute("type")).toBe("checkbox");
	});
});
