// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
	formatTrendValue,
	MeterList,
	StageFunnelBar,
	StatStrip,
	TrendChart,
} from "./index";

beforeAll(() => {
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

afterEach(cleanup);

function renderWithMantine(ui: ReactNode) {
	return render(<MantineProvider env="test">{ui}</MantineProvider>);
}

describe("StatStrip", () => {
	it("renders KPI cells, tones, hints, and interactive buttons with active state", () => {
		const onSelectOpen = vi.fn();
		const onSelectDanger = vi.fn();

		renderWithMantine(
			<StatStrip
				ariaLabel="Support summary"
				items={[
					{
						active: true,
						hint: "4 unassigned",
						id: "open",
						label: "Open now",
						onClick: onSelectOpen,
						tone: "primary",
						value: "12",
					},
					{
						id: "resolved",
						label: "Resolved",
						tone: "positive",
						value: "48",
					},
					{
						id: "overdue",
						label: "Overdue",
						onClick: onSelectDanger,
						tone: "danger",
						value: "3",
					},
				]}
			/>,
		);

		const region = screen.getByRole("region", { name: "Support summary" });
		expect(region.hasAttribute("data-joined")).toBe(true);

		const openBtn = screen.getByRole("button", { name: /Open now/ });
		expect(openBtn.getAttribute("type")).toBe("button");
		expect(openBtn.getAttribute("aria-pressed")).toBe("true");
		expect(openBtn.textContent).toContain("4 unassigned");
		fireEvent.click(openBtn);
		expect(onSelectOpen).toHaveBeenCalledTimes(1);

		const overdueBtn = screen.getByRole("button", { name: /Overdue/ });
		expect(overdueBtn.getAttribute("aria-pressed")).toBeNull();
		fireEvent.click(overdueBtn);
		expect(onSelectDanger).toHaveBeenCalledTimes(1);

		// Non-clickable cell renders as static element, not a button
		expect(screen.queryByRole("button", { name: /Resolved/ })).toBeNull();
		expect(screen.getByText("Resolved")).toBeTruthy();
		expect(screen.getByText("48")).toBeTruthy();
	});

	it("returns null when items is empty", () => {
		const { container } = renderWithMantine(<StatStrip items={[]} />);
		expect(container.querySelector("[data-joined]")).toBeNull();
	});
});

describe("TrendChart", () => {
	const monthlyData = [
		{ month: "Oct", opened: 14, resolved: 11 },
		{ month: "Nov", opened: 9, resolved: 8 },
		{ month: "Dec", opened: 12, resolved: 12 },
	];

	it("renders a figure with aria-label and series legend across chart kinds", () => {
		for (const kind of ["area", "bar", "line"] as const) {
			renderWithMantine(
				<TrendChart
					title={`Tickets (${kind})`}
					subtitle="Last three months"
					data={monthlyData}
					xKey="month"
					kind={kind}
					format="number"
					height={240}
					series={[
						{ key: "opened", label: "Opened", tone: "primary" },
						{ key: "resolved", label: "Resolved", tone: "positive" },
					]}
				/>,
			);

			const figure = screen.getByRole("figure", { name: `Tickets (${kind})` });
			expect(figure).toBeTruthy();
			expect(screen.getByText("Opened")).toBeTruthy();
			expect(screen.getByText("Resolved")).toBeTruthy();
			cleanup();
		}
	});

	it("shows empty fallback when data is empty", () => {
		renderWithMantine(
			<TrendChart
				title="Revenue trend"
				data={[]}
				xKey="month"
				series={[{ key: "mrr", label: "MRR" }]}
				emptyMessage="No invoices recorded yet"
			/>,
		);

		expect(screen.getByRole("figure", { name: "Revenue trend" })).toBeTruthy();
		expect(screen.getByText("No invoices recorded yet")).toBeTruthy();
	});

	it("formats currency_eur, number, percent, and minutes values", () => {
		expect(formatTrendValue(1250, "currency_eur", "en-GB")).toBe("€1,250");
		expect(formatTrendValue(1250.5, "number", "en-GB")).toBe("1,250.5");
		expect(formatTrendValue(94.2, "percent", "en-GB")).toBe("94.2%");
		expect(formatTrendValue(45, "minutes", "en-GB")).toBe("45 min");
		expect(formatTrendValue(200, "minutes", "en-GB")).toBe("3 h 20 min");
		expect(formatTrendValue(2880, "minutes", "en-GB")).toBe("2 d");
	});
});

describe("StageFunnelBar", () => {
	it("renders proportional segments and interactive legend rows", () => {
		const onDraft = vi.fn();
		const onPaid = vi.fn();

		renderWithMantine(
			<StageFunnelBar
				title="Invoice statuses"
				items={[
					{
						active: true,
						count: 3,
						key: "draft",
						label: "Draft",
						onClick: onDraft,
						valueLabel: "€3,000",
					},
					{
						count: 7,
						key: "paid",
						label: "Paid",
						onClick: onPaid,
						tone: "positive",
						valueLabel: "€14,000",
					},
					{
						count: 0,
						key: "overdue",
						label: "Overdue",
						tone: "danger",
					},
				]}
			/>,
		);

		expect(
			screen.getByRole("figure", { name: "Invoice statuses" }),
		).toBeTruthy();
		expect(screen.getByText("30%")).toBeTruthy();
		expect(screen.getByText("70%")).toBeTruthy();
		expect(screen.getByText("0%")).toBeTruthy();
		expect(screen.getByText("€3,000")).toBeTruthy();

		const draftSegment = screen.getByRole("button", {
			name: "Draft: 3 (€3,000)",
		});
		expect(draftSegment.getAttribute("aria-pressed")).toBe("true");
		fireEvent.click(draftSegment);
		expect(onDraft).toHaveBeenCalledTimes(1);

		const paidRow = screen.getByRole("button", { name: /Paid.*70%/ });
		fireEvent.click(paidRow);
		expect(onPaid).toHaveBeenCalledTimes(1);
	});

	it("renders empty fallback when no stages are provided", () => {
		renderWithMantine(
			<StageFunnelBar
				title="Pipeline"
				items={[]}
				emptyMessage="No deals in pipeline"
			/>,
		);

		expect(screen.getByText("Pipeline")).toBeTruthy();
		expect(screen.getByText("No deals in pipeline")).toBeTruthy();
	});
});

describe("MeterList", () => {
	it("renders ranked bars with progressbar roles, value/cap, danger tone, and clicks", () => {
		const onOrgClick = vi.fn();

		renderWithMantine(
			<MeterList
				title="Organisation audio usage"
				items={[
					{
						hint: "Near cap",
						id: "org-1",
						label: "Gemeente Testdorp",
						max: 100,
						onClick: onOrgClick,
						value: 95,
					},
					{
						capLabel: "100 h",
						id: "org-2",
						label: "Municipality North",
						max: 100,
						tone: "primary",
						value: 40,
						valueLabel: "40 h",
					},
				]}
			/>,
		);

		const bars = screen.getAllByRole("progressbar");
		expect(bars).toHaveLength(2);
		expect(bars[0].getAttribute("aria-valuenow")).toBe("95");
		expect(bars[0].getAttribute("aria-valuemax")).toBe("100");
		expect(bars[0].getAttribute("aria-label")).toBe("Gemeente Testdorp");
		// >= 90% auto-selects danger color
		const firstFill = bars[0].firstElementChild as HTMLElement;
		expect(firstFill.style.backgroundColor).toBe("var(--mantine-color-red-7)");
		expect(firstFill.style.width).toBe("95%");

		const secondFill = bars[1].firstElementChild as HTMLElement;
		expect(secondFill.style.backgroundColor).toBe(
			"var(--mantine-color-primary-7)",
		);
		expect(screen.getByText("40 h")).toBeTruthy();
		expect(screen.getByText(/100 h/)).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: /Gemeente Testdorp/ }));
		expect(onOrgClick).toHaveBeenCalledTimes(1);
	});

	it("renders empty state when items is empty", () => {
		renderWithMantine(
			<MeterList items={[]} emptyMessage="No usage recorded" />,
		);
		expect(screen.getByText("No usage recorded")).toBeTruthy();
	});
});
