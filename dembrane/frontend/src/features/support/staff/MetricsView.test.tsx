// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { fakeApi, renderAt, setupDom } from "../testing";
import type { SupportMetrics } from "./api";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ i18n: { locale: "en-US" }, language: "en-US" }),
}));

const { MetricsView } = await import("./MetricsView");

beforeAll(setupDom);
afterEach(cleanup);

// Newest first, as the API returns them.
const metrics: SupportMetrics = {
	months: [
		{
			median_first_response_minutes: 200,
			median_resolve_minutes: null,
			month: "2026-11",
			opened: 7,
			resolved: 4,
			top_categories: [
				{ category: null, count: 2 },
				{ category: "billing", count: 1 },
			],
		},
		{
			median_first_response_minutes: 45,
			median_resolve_minutes: 2880,
			month: "2026-10",
			opened: 12,
			resolved: 9,
			top_categories: [{ category: "problem", count: 5 }],
		},
	],
	open: {
		all: 6,
		answered: 2,
		mine: 1,
		oldest_waiting_since: null,
		unassigned: 4,
		waiting_on_dembrane: 5,
	},
};

function show(data: SupportMetrics = metrics) {
	const calls = fakeApi(() => data);
	renderAt("/en-US/staff/support", <MetricsView />);
	return calls;
}

const tileText = (label: string) =>
	screen.getByText(label).closest(".mantine-Paper-root")?.textContent;

it("shows open now, this month against last month, and the medians", async () => {
	const calls = show();
	const open = await screen.findByTestId("support-metrics-open");
	expect(open.textContent).toBe(
		"Open now64 unassigned · 5 waiting on dembrane",
	);
	expect(tileText("Opened this month")).toBe("Opened this month7Last month 12");
	expect(tileText("Median first response")).toBe(
		"Median first response3 h 20 minLast month 45 min",
	);
	expect(tileText("Median time to resolve")).toBe(
		"Median time to resolveNoneLast month 2 d",
	);
	expect(calls.map((c) => c.path)).toEqual([
		"/v2/admin/support/metrics?months=6",
	]);
});

it("charts opened and resolved per month, oldest first, with a legend", async () => {
	show();
	const bars = await screen.findAllByTestId("support-metrics-month");
	expect(bars.map((b) => b.getAttribute("aria-label"))).toEqual([
		"October 2026: Opened 12, Resolved 9",
		"November 2026: Opened 7, Resolved 4",
	]);
	expect(screen.getByText("Oct")).toBeTruthy();
	expect(screen.getByText("Nov")).toBeTruthy();
	expect(screen.getAllByText("Opened").length).toBeGreaterThan(0);
	expect(screen.getAllByText("Resolved").length).toBeGreaterThan(0);
});

it("shows the same months as a table on request, newest first", async () => {
	show();
	fireEvent.click(await screen.findByRole("button", { name: "Show table" }));
	const rows = screen
		.getAllByTestId("support-metrics-row")
		.map((m) => m.closest("tr") as HTMLElement);
	expect(
		rows.map((r) =>
			within(r)
				.getAllByRole("cell")
				.map((c) => c.textContent)
				.filter(Boolean),
		),
	).toEqual([
		["November 2026", "7", "4", "3 h 20 min", "None"],
		["October 2026", "12", "9", "45 min", "2 d"],
	]);
	expect(screen.queryByTestId("support-metrics-month")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: "Show chart" }));
	expect(screen.getAllByTestId("support-metrics-month")).toHaveLength(2);
});

it("ranks this month's top categories, with Not set for none", async () => {
	show();
	const items = await screen.findAllByTestId("support-metrics-category");
	expect(items.map((i) => i.textContent)).toEqual(["Not set2", "Billing1"]);
	expect(
		screen.getByText(
			/Medians count requests only and leave out tickets dembrane opened\./,
		),
	).toBeTruthy();
});

it("handles a single month with no requests", async () => {
	show({
		months: [
			{
				median_first_response_minutes: null,
				median_resolve_minutes: null,
				month: "2026-11",
				opened: 0,
				resolved: 0,
				top_categories: [],
			},
		],
		open: {
			all: 0,
			answered: 0,
			mine: 0,
			oldest_waiting_since: null,
			unassigned: 0,
			waiting_on_dembrane: 0,
		},
	});
	expect((await screen.findByTestId("support-metrics-open")).textContent).toBe(
		"Open now00 unassigned · 0 waiting on dembrane",
	);
	expect(tileText("Opened this month")).toBe("Opened this month0");
	expect(tileText("Median first response")).toBe("Median first responseNone");
	expect(
		screen.getByText("Top categories this month").nextSibling?.textContent,
	).toBe("None");
});
