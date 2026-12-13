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
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { theme } from "@/theme";
import { AutomationDetailDrawer } from "./AutomationDetailDrawer";
import { AutomationFlowGraph, layoutFlow } from "./AutomationFlowGraph";
import {
	AutomationRunForm,
	buildInput,
	schemaFields,
} from "./AutomationRunForm";
import { AutomationRunsPage } from "./AutomationRunsPage";
import { AutomationsPage } from "./AutomationsPage";
import {
	type AutomationDefinitionDto,
	type AutomationRunDto,
	type AutomationStepDef,
	type AutomationStepRunDto,
	formatCronTooltip,
	humanizeCron,
} from "./api";
import { ProposeAutomationModal } from "./ProposeAutomationModal";
import { stepsForRun } from "./RunDetailDrawer";
import { StepInspectorPane } from "./StepInspectorPane";
import { WorkflowAutomationsSection } from "./WorkflowAutomationsSection";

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

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});
}

type Route = (url: string, init?: RequestInit) => Response | undefined;

function mockFetch(route: Route) {
	return vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async (input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			return route(url, init) ?? jsonResponse({ views: [] });
		});
}

function renderUi(ui: ReactNode) {
	const qc = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false },
		},
	});
	qc.setQueryData(["v2", "me"], {
		directus_user_id: "test",
		is_staff: true,
		staff_policies: ["staff:automations", "staff:automations_run"],
	});
	return render(
		<I18nProvider i18n={i18n}>
			<MantineProvider theme={theme}>
				<QueryClientProvider client={qc}>
					<MemoryRouter initialEntries={["/en-US/staff/objects/automations"]}>
						{ui}
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);
}

const BRANCHING_STEPS: AutomationStepDef[] = [
	{ key: "start", kind: "trigger", label: "Every weekday", next: ["check"] },
	{
		key: "check",
		kind: "branch",
		label: "Overdue more than 30 days",
		next: ["remind", "escalate"],
	},
	{ key: "remind", kind: "notify", label: "Send reminder", next: ["log"] },
	{ key: "escalate", kind: "action", label: "Open ticket", next: ["log"] },
	{ key: "log", kind: "action", label: "Record activity" },
];

const AUTOMATION: AutomationDefinitionDto = {
	code_hash: "8c1f2a9d0e11aa",
	default_schedule: "30 8 * * 1-5",
	description: "Reminds customers about overdue invoices.",
	effective_schedule: "30 8 * * 1-5",
	enabled: true,
	event_name: null,
	failed_count_30d: 2,
	input_schema: {
		properties: {
			dry_limit: { maximum: 50, minimum: 1, type: "integer" },
			locale: { enum: ["en-US", "nl-NL"], type: "string" },
			note: { type: "string" },
			notify: { type: "boolean" },
		},
		required: ["locale"],
		type: "object",
	},
	last_run_at: "2026-12-08T07:30:00Z",
	last_status: "failed",
	name: "Overdue invoice reminders",
	next_run_at: "2026-12-10T07:30:00Z",
	run_count: 14,
	schedule_override: null,
	slug: "accounting.overdue_reminders",
	source_file:
		"dembrane/platform/packages/automations/src/accounting/overdue.ts",
	steps: BRANCHING_STEPS,
	timezone: "Europe/Amsterdam",
	trigger_kind: "schedule",
	updated_at: "2026-12-01T10:00:00Z",
	workflow_domain: "accounting",
};

function stepRun(
	partial: Partial<AutomationStepRunDto> & {
		step_key: string;
		step_index: number;
	},
): AutomationStepRunDto {
	return {
		attempt: 1,
		completed_at: null,
		duration_ms: 120,
		error_message: null,
		id: `sr-${partial.step_key}`,
		input_json: { a: 1 },
		logs: ["started"],
		output_json: { ok: true },
		run_id: "run-1",
		started_at: null,
		status: "succeeded",
		step_kind: "action",
		step_label: partial.step_key,
		...partial,
	};
}

const FAILED_RUN: AutomationRunDto = {
	actor_email: null,
	automation_name: AUTOMATION.name,
	automation_slug: AUTOMATION.slug,
	completed_at: null,
	created_at: "2026-12-08T07:30:00Z",
	dry_run: false,
	duration_ms: 4100,
	error_message: "Brevo timed out",
	id: "run-1",
	input_json: {},
	output_json: null,
	parent_run_id: null,
	resume_from_step_index: null,
	started_at: "2026-12-08T07:30:00Z",
	status: "failed",
	trigger_kind: "schedule",
	workflow_domain: "accounting",
};

describe("layoutFlow", () => {
	it("puts branch targets side by side and merges them below", () => {
		const { rows, edges } = layoutFlow(BRANCHING_STEPS);
		expect(rows).toEqual([
			["start"],
			["check"],
			["remind", "escalate"],
			["log"],
		]);
		expect(edges).toContainEqual({ from: "check", to: "escalate" });
		expect(edges).toContainEqual({ from: "escalate", to: "log" });
	});

	it("defaults to a linear flow and survives a cycle", () => {
		const linear = layoutFlow([
			{ key: "a", kind: "trigger", label: "A" },
			{ key: "b", kind: "action", label: "B" },
		]);
		expect(linear.rows).toEqual([["a"], ["b"]]);
		const cyclic = layoutFlow([
			{ key: "a", kind: "action", label: "A", next: ["b"] },
			{ key: "b", kind: "action", label: "B", next: ["a"] },
		]);
		expect(cyclic.rows.flat().sort()).toEqual(["a", "b"]);
	});
});

describe("humanizeCron", () => {
	it("translates common cron expressions into plain English", () => {
		expect(humanizeCron("30 7 * * *")).toBe("Daily at 07:30");
		expect(humanizeCron("0 8 * * *")).toBe("Daily at 08:00");
		expect(humanizeCron("0 6 1 * *")).toBe("1st of month at 06:00");
		expect(humanizeCron("0 9 * * 1-5")).toBe("Weekdays at 09:00");
		expect(humanizeCron("0 7 * * 1-5")).toBe("Weekdays at 07:00");
		expect(humanizeCron("0 8 * * 1")).toBe("Mondays at 08:00");
		expect(humanizeCron("0 7 * * 1")).toBe("Mondays at 07:00");
		expect(humanizeCron("*/5 * * * *")).toBe("Every 5 minutes");
		expect(humanizeCron("*/10 * * * *")).toBe("Every 10 minutes");
		expect(humanizeCron("15 * * * *")).toBe("Hourly at :15");
		expect(humanizeCron("30 * * * *")).toBe("Hourly at :30");
		expect(humanizeCron("0 * * * *")).toBe("Every hour");
		expect(humanizeCron(null)).toBe("Manual");
	});

	it("handles optional timezone and falls back to raw expression for uncommon patterns", () => {
		expect(humanizeCron("0 9 * * 1-5", "Europe/Amsterdam")).toBe(
			"Weekdays at 09:00",
		);
		expect(humanizeCron("0 9 15 1 *")).toBe("0 9 15 1 *");
		expect(formatCronTooltip("0 9 * * 1-5", "Europe/Amsterdam")).toBe(
			"0 9 * * 1-5 · Europe/Amsterdam",
		);
		expect(formatCronTooltip("0 9 * * 1-5")).toBe("0 9 * * 1-5");
	});
});

describe("AutomationFlowGraph", () => {
	it("draws nodes with the run overlay, shows only sourceFile in the footer, and selects on click", () => {
		const onSelect = vi.fn();
		const { container } = renderUi(
			<AutomationFlowGraph
				steps={BRANCHING_STEPS}
				stepRuns={[
					stepRun({ step_index: 0, step_key: "start" }),
					stepRun({ status: "failed", step_index: 3, step_key: "escalate" }),
				]}
				selectedKey="escalate"
				onSelect={onSelect}
				sourceFile={AUTOMATION.source_file}
			/>,
		);
		const failed = container.querySelector('[data-step-key="escalate"]');
		expect(failed?.getAttribute("data-status")).toBe("failed");
		expect(failed?.getAttribute("aria-current")).toBe("step");
		expect(
			container.querySelector('[data-edge="check->remind"]'),
		).not.toBeNull();
		expect(
			container.querySelector('[data-edge="check->escalate"]'),
		).not.toBeNull();
		expect(screen.getByText(AUTOMATION.source_file)).toBeTruthy();
		expect(screen.queryByText(/8c1f2a9d0e11/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /Send reminder/ }));
		expect(onSelect).toHaveBeenCalledWith("remind");
	});
});

describe("StepInspectorPane", () => {
	it("runs again from the step's own index", async () => {
		const fetchSpy = mockFetch((url) =>
			url.includes("/v2/admin/automation-runs/run-1/retry")
				? jsonResponse({ run: { ...FAILED_RUN, id: "run-2" } }, 201)
				: undefined,
		);
		const onRetried = vi.fn();
		renderUi(
			<StepInspectorPane
				step={BRANCHING_STEPS[3]}
				stepRun={stepRun({
					error_message: "Brevo timed out",
					status: "failed",
					step_index: 7,
					step_key: "escalate",
				})}
				run={FAILED_RUN}
				onRetried={onRetried}
			/>,
		);
		expect(screen.getByText("Brevo timed out")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Run again from this step" }),
		);
		await waitFor(() => expect(onRetried).toHaveBeenCalled());
		const call = fetchSpy.mock.calls.find(([u]) =>
			String(u).includes("/retry"),
		);
		expect(call?.[1]?.method).toBe("POST");
		expect(JSON.parse(String(call?.[1]?.body))).toEqual({
			dry_run: false,
			from_step_index: 7,
		});
		expect(onRetried.mock.calls[0][0].id).toBe("run-2");
	});
});

describe("AutomationRunForm", () => {
	it("uses only supplied field values, even when a name exists on the prototype", () => {
		const fields = schemaFields({
			properties: JSON.parse(
				'{"__proto__":{"type":"object"},"constructor":{"type":"string"}}',
			),
		});
		expect(buildInput(fields, {})).toEqual({});
		const values = Object.fromEntries([
			["__proto__", '{"a":1}'],
			["constructor", "label"],
		]);
		const input = buildInput(fields, values);
		expect(Object.getPrototypeOf(input)).toBeNull();
		expect(JSON.parse(JSON.stringify(input))).toEqual(
			JSON.parse('{"__proto__":{"a":1},"constructor":"label"}'),
		);
	});

	it("reads JSON Schema into typed fields and builds the input", () => {
		const fields = schemaFields(AUTOMATION.input_schema);
		expect(fields.map((f) => [f.name, f.type, f.required])).toEqual([
			["dry_limit", "integer", false],
			["locale", "enum", true],
			["note", "string", false],
			["notify", "boolean", false],
		]);
		expect(
			buildInput(fields, { locale: "nl-NL", note: "", notify: false }),
		).toEqual({
			locale: "nl-NL",
			notify: false,
		});
	});

	it("shows the dry run impact, then names the policy on a 403 live run", async () => {
		const fetchSpy = mockFetch((url) => {
			if (url.endsWith("/dry-run"))
				return jsonResponse({
					impact: {
						affected_count: 2,
						items: [
							{
								action: "Send reminder",
								entity_id: "o1",
								label: "Gemeente Delft",
							},
							{
								action: "Skip",
								detail: "Opted out",
								label: "Gemeente Utrecht",
							},
						],
						summary: "2 organisations would be reminded",
					},
					run: {
						...FAILED_RUN,
						dry_run: true,
						id: "dry-1",
						status: "succeeded",
					},
				});
			if (url.endsWith("/run"))
				return jsonResponse({ detail: "forbidden" }, 403);
			return undefined;
		});
		renderUi(<AutomationRunForm automation={AUTOMATION} />);
		fireEvent.click(screen.getByRole("button", { name: "Dry run" }));
		await screen.findByText("2 organisations would be reminded");
		expect(screen.getByText("Gemeente Delft")).toBeTruthy();
		expect(screen.getByText("Opted out")).toBeTruthy();

		fireEvent.click(
			screen.getByRole("button", { name: "Promote to live run" }),
		);
		const alert = await screen.findByTestId("live-run-error");
		expect(alert.textContent).toContain("staff:automations_run");
		const live = fetchSpy.mock.calls.find(([u]) => String(u).endsWith("/run"));
		const body = JSON.parse(String(live?.[1]?.body));
		expect(body.input).toEqual({});
		expect(typeof body.idempotency_key).toBe("string");
	});
});

describe("ProposeAutomationModal", () => {
	it("creates a new-automation ticket and links to it", async () => {
		const fetchSpy = mockFetch((url) =>
			url.endsWith("/automations/propose-new")
				? jsonResponse(
						{ subject: "x", ticket_id: "tk-9", ticket_number: 42 },
						201,
					)
				: undefined,
		);
		renderUi(
			<ProposeAutomationModal
				opened
				mode="new"
				domain="renewals"
				onClose={() => {}}
			/>,
		);
		fireEvent.change(screen.getByLabelText(/Title/), {
			target: { value: "Remind about DPA renewals" },
		});
		fireEvent.change(screen.getByLabelText(/When should it run/), {
			target: { value: "60 days before the DPA ends" },
		});
		fireEvent.change(screen.getByLabelText(/What should happen/), {
			target: { value: "Email the owner" },
		});
		fireEvent.click(screen.getByRole("button", { name: "Create ticket" }));
		const link = await screen.findByRole("link", { name: /Open ticket #42/ });
		expect(link.getAttribute("href")).toContain("/staff/support/tk-9");
		const call = fetchSpy.mock.calls.find(([u]) =>
			String(u).endsWith("/propose-new"),
		);
		expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
			desired_outcome: "Email the owner",
			title: "Remind about DPA renewals",
			trigger_description: "60 days before the DPA ends",
			workflow_domain: "renewals",
		});
	});
});

describe("stepsForRun", () => {
	it("falls back to the run's own steps when the code changed", () => {
		const runs = [
			stepRun({ step_index: 1, step_key: "new_b", step_label: "B" }),
			stepRun({ step_index: 0, step_key: "new_a", step_label: "A" }),
		];
		expect(stepsForRun(BRANCHING_STEPS, runs).map((s) => s.key)).toEqual([
			"new_a",
			"new_b",
		]);
		expect(
			stepsForRun(BRANCHING_STEPS, [
				stepRun({ step_index: 0, step_key: "start" }),
			]),
		).toHaveLength(5);
	});
});

describe("AutomationsPage", () => {
	it("lists automations in the records table with humanized schedules and stats", async () => {
		mockFetch((url) =>
			url.includes("/v2/admin/automations")
				? jsonResponse({ automations: [AUTOMATION] })
				: undefined,
		);
		renderUi(<AutomationsPage />);
		expect(await screen.findByText("Overdue invoice reminders")).toBeTruthy();
		expect(screen.getByText("accounting.overdue_reminders")).toBeTruthy();
		expect(screen.getByText("Weekdays at 08:30")).toBeTruthy();
		expect(screen.queryByText("30 8 * * 1-5")).toBeNull();
		expect(
			screen.getByRole("button", { name: "Propose new automation" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Inspect" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Propose change" })).toBeTruthy();
	});
});

describe("AutomationDetailDrawer", () => {
	it("shows humanized schedules and tucks code_hash into a collapsed Technical details block", async () => {
		mockFetch((url) =>
			url.includes(`/v2/admin/automations/${AUTOMATION.slug}`)
				? jsonResponse({ automation: AUTOMATION, recent_runs: [] })
				: undefined,
		);
		renderUi(
			<AutomationDetailDrawer slug={AUTOMATION.slug} onClose={() => {}} />,
		);
		expect(await screen.findByText("Weekdays at 08:30")).toBeTruthy();
		expect(screen.queryByText(AUTOMATION.code_hash)).toBeNull();

		fireEvent.click(screen.getByRole("tab", { name: "Code and audit" }));
		const summary = await screen.findByText("Technical details");
		const details = summary.closest("details");
		expect(details).not.toBeNull();
		expect(details?.open).toBe(false);
		expect(details?.textContent).toContain(AUTOMATION.code_hash);
	});
});

describe("AutomationRunsPage", () => {
	it("opens a failed run's trace with the failed step selected", async () => {
		const detail: AutomationRunDto = {
			...FAILED_RUN,
			steps: [
				stepRun({ step_index: 0, step_key: "start" }),
				stepRun({ step_index: 1, step_key: "check" }),
				stepRun({
					error_message: "Brevo timed out on send",
					status: "failed",
					step_index: 2,
					step_key: "escalate",
				}),
			],
		};
		mockFetch((url) => {
			if (url.includes("/v2/admin/automation-runs/run-1"))
				return jsonResponse({ run: detail });
			if (url.includes("/v2/admin/automation-runs"))
				return jsonResponse({ runs: [FAILED_RUN] });
			if (url.includes(`/v2/admin/automations/${AUTOMATION.slug}`))
				return jsonResponse({ automation: AUTOMATION, recent_runs: [] });
			return undefined;
		});
		renderUi(<AutomationRunsPage />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Inspect trace" }),
		);
		expect(await screen.findByText("Brevo timed out on send")).toBeTruthy();
		expect(
			screen.getByRole("button", { name: "Run again from failed step" }),
		).toBeTruthy();
	});
});

describe("WorkflowAutomationsSection", () => {
	it("lists only its domain's automations and pauses one", async () => {
		const fetchSpy = mockFetch((url, init) => {
			if (init?.method === "PATCH")
				return jsonResponse({ automation: { ...AUTOMATION, enabled: false } });
			if (url.includes("/v2/admin/automations"))
				return jsonResponse({ automations: [AUTOMATION] });
			return undefined;
		});
		renderUi(<WorkflowAutomationsSection domain="accounting" />);
		expect(await screen.findByText("Overdue invoice reminders")).toBeTruthy();
		const list = fetchSpy.mock.calls.find(([u]) =>
			String(u).includes("/v2/admin/automations?"),
		);
		expect(String(list?.[0])).toContain("domain=accounting");
		fireEvent.click(screen.getByRole("button", { name: "Pause" }));
		await waitFor(() => {
			const patch = fetchSpy.mock.calls.find(([, i]) => i?.method === "PATCH");
			expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ enabled: false });
		});
	});
});
