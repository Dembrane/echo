// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { linkAt } from "@/features/report-v2/engine/draw/graph";
import { CARD_BOXES } from "@/features/report-v2/layout/compute";
import { computeMstPositions } from "@/features/report-v2/layout/mst";
import { buildIndex } from "@/features/report-v2/model/index";
import { StakeholderViews } from ".";
import { stakeholderGraph } from "./Network";
import { relationship, toneOf } from "./relationship";

vi.mock("@/features/report-v2/i18n", () => ({
	useReportV2Catalog: () => true,
}));

import { buildCells, pairKey, type StakeholderData } from "./model";

beforeAll(() => {
	vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
	i18n.load("en", {});
	i18n.activate("en");
	globalThis.ResizeObserver ??= class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
	window.matchMedia ||= (query: string) =>
		({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}) as MediaQueryList;
});

afterEach(cleanup);

// The built-in workshop sample's shape: 5 conversations, 6 groups, 10 related pairs.
// Each relation's aspect quotes are flattened, so r1 lists q5 twice; r8 is stored
// [board, staff]; r9 cites nothing. Table 1 (c1) is cited by no relation.
const q = (id: string, conversationId: string, text: string) => ({
	conversationId,
	conversationNumber: Number(conversationId.slice(1)),
	id,
	text,
});
const WORKSHOP: StakeholderData = {
	conversationCount: 5,
	quotes: [
		q("q1", "c1", "Nobody joins for the desks."),
		q("q3", "c2", "The ground floor should belong to the street."),
		q("q4", "c2", "Half of us pay precisely because it's quiet."),
		q("q5", "c3", "We're subsidising the people who need it least."),
		q(
			"q6",
			"c3",
			"Grants are rent with extra homework. Every pound comes with a report attached, and the reports are eating the programme manager.",
		),
		q("q7", "c3", "The café loses money making the place worth paying for."),
		q("q8", "c4", "The best event we ran was an accident."),
		q("q9", "c4", "Members don't want another panel."),
		q("q10", "c5", "Consensus is how we avoid deciding."),
		q(
			"q11",
			"c5",
			"The board knows the accounts and the members know the building.",
		),
	],
	relations: [
		{
			between: ["s1", "s2"],
			id: "r1",
			label: "the subsidy nobody chose",
			quoteIds: ["q5", "q5"],
		},
		{
			between: ["s1", "s3"],
			id: "r2",
			label: "gatekeeper, coach, or infrastructure",
			quoteIds: ["q8", "q9"],
		},
		{
			between: ["s1", "s5"],
			id: "r3",
			label: "openness versus quiet",
			quoteIds: ["q4"],
		},
		{
			between: ["s1", "s4"],
			id: "r4",
			label: "decisions fall between meetings",
			quoteIds: ["q10", "q11"],
		},
		{
			between: ["s3", "s6"],
			id: "r5",
			label: "the reports land on staff",
			quoteIds: ["q6"],
		},
		{
			between: ["s2", "s6"],
			id: "r6",
			label: "grants with conditions attached",
			quoteIds: ["q6"],
		},
		{
			between: ["s4", "s6"],
			id: "r7",
			keyword: "Money",
			label: "answers for the money",
			quoteIds: ["q6"],
			sentiment: -0.8,
		},
		{
			between: ["s4", "s3"],
			id: "r8",
			label: "delegates the day-to-day",
			quoteIds: ["q11"],
		},
		{
			between: ["s2", "s3"],
			id: "r9",
			label: "block bookings anchor the calendar",
			quoteIds: [],
		},
		{
			between: ["s3", "s5"],
			id: "r10",
			keyword: "Café",
			label: "the café faces the street",
			quoteIds: ["q3", "q7"],
			sentiment: 0.65,
		},
	],
	stakeholders: [
		{ id: "s1", name: "Individual members", rung: "voiced" },
		{ id: "s2", name: "Anchor organisations", rung: "named" },
		{ id: "s3", name: "Staff and programme team", rung: "voiced" },
		{ id: "s4", name: "The board", rung: "named" },
		{ id: "s5", name: "Neighbours and the street", rung: "named" },
		{ id: "s6", name: "Funders", rung: "named" },
	],
};

const show = (data: StakeholderData) =>
	render(
		<MantineProvider>
			<I18nProvider i18n={i18n}>
				<StakeholderViews data={data} />
			</I18nProvider>
		</MantineProvider>,
	);

const panel = () => screen.getByRole("region", { name: "Cited passages" });

describe("buildCells", () => {
	it("counts distinct conversations per pair on the workshop sample", () => {
		const { cells, pairsOf } = buildCells(WORKSHOP);
		const counts = [...cells.values()].map((c) => c.conversations).sort();
		// Eight pairs cite one conversation, one cites two, one cites none; 5 of 15 are empty.
		expect(counts).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
		expect(cells.get(pairKey("s3", "s4"))?.relations[0].id).toBe("r8");
		expect(cells.get(pairKey("s1", "s2"))?.quotes).toHaveLength(1);
		// Quote q6 stands behind three pairs but one conversation; q11 behind two.
		expect(pairsOf.get("q6")?.size).toBe(3);
		expect(pairsOf.get("q11")?.size).toBe(2);
		for (const other of ["s2", "s3", "s4"]) {
			const cell = cells.get(pairKey(other, "s6"));
			expect(cell?.conversations).toBe(1);
			expect(cell?.shared).toBe(true);
		}
		expect(cells.get(pairKey("s3", "s5"))?.shared).toBe(false);
	});

	it("ignores unknown passages, unknown groups and a group paired with itself", () => {
		const { cells } = buildCells({
			...WORKSHOP,
			relations: [
				{
					between: ["s1", "s2"],
					id: "a",
					label: "x",
					quoteIds: ["gone", "q1"],
				},
				{ between: ["s1", "nobody"], id: "b", label: "x", quoteIds: ["q1"] },
				{ between: ["s3", "s3"], id: "c", label: "x", quoteIds: ["q1"] },
			],
		});
		expect([...cells.keys()]).toEqual([pairKey("s1", "s2")]);
		expect(cells.get(pairKey("s1", "s2"))?.conversations).toBe(1);
	});
});

describe("relationship colour and wording", () => {
	it("keeps the original scale and never averages opposing assessments into neutral", () => {
		expect([-0.55, -0.15, 0, 0.15, 0.55].map(toneOf)).toEqual([
			"strained",
			"friction",
			"neutral",
			"steady",
			"working",
		]);
		const { cells } = buildCells(WORKSHOP);
		const cell = cells.get(pairKey("s4", "s6"));
		if (!cell) throw new Error("Missing fixture relationship");
		expect(relationship(cell)).toMatchObject({
			keyword: "Money",
			tone: "strained",
		});
		expect(
			relationship({
				...cell,
				relations: [
					...cell.relations,
					{ ...cell.relations[0], sentiment: 0.8 },
				],
			}),
		).toMatchObject({ keyword: "Mixed", tone: undefined });
		expect(relationship({ ...cell, quotes: [] })).toMatchObject({
			tone: undefined,
		});
	});

	it("labels older analyses from the relationship description, without quoting the source as a label", () => {
		const [first, second] = WORKSHOP.stakeholders;
		const pair = {
			...WORKSHOP.relations[0],
			between: [first.id, second.id] as [string, string],
			label: "Who pays the café rent?",
			quoteIds: ["shared"],
		};
		const data = {
			...WORKSHOP,
			quotes: [q("shared", "c1", "Our café has been here for years.")],
			relations: [pair],
		};
		const cell = buildCells(data).cells.get(pairKey(first.id, second.id));
		if (!cell) throw new Error("Missing pair");
		expect(relationship(cell).keyword).toBe("café");
		expect(pair.keyword).toBeUndefined();
		expect(stakeholderGraph([first, second], [cell]).links[0].keyword).toBe(
			"café",
		);
		const { cells } = buildCells({
			...data,
			relations: [{ ...pair, label: "" }],
		});
		expect(relationship([...cells.values()][0]).keyword).not.toBe("café");
	});

	it("uses only documented links, even with multiple cycles and an isolated group", () => {
		const { cells } = buildCells(WORKSHOP);
		const graph = stakeholderGraph(
			[
				...WORKSHOP.stakeholders,
				{ id: "s7", name: "Volunteers", rung: "named" },
			],
			[...cells.values()],
		);
		expect(graph.links).toHaveLength(10);
		expect(graph.links.some((l) => l.a === "s7" || l.b === "s7")).toBe(false);
		expect(graph.links.find((l) => l.keyword === "Money")).toMatchObject({
			color: "#ff134e",
		});
		expect(graph.links.find((l) => l.id === pairKey("s2", "s3"))).toMatchObject(
			{ color: undefined, dashed: true },
		);
		const index = buildIndex({
			conversations: [],
			graph,
			measures: [],
			popcorns: [],
			themes: [],
			views: [],
		});
		const placed = computeMstPositions(index, "popcorns", CARD_BOXES);
		expect(
			new Set([...placed.values()].map(({ x, y }) => [x, y].join(","))).size,
		).toBe(7);
		expect(index.popcorns.size).toBe(0);
		expect(index.popcornEdges).toHaveLength(0);
	});

	it("hits a line at every zoom but not its extension or an invisible end", () => {
		const points = new Map([
			["a", { alpha: 1, x: 0, y: 0 }],
			["b", { alpha: 1, x: 120, y: 0 }],
		]);
		const links = [
			{ a: "a", b: "b", distance: 0.5, id: "edge", keyword: "Routes" },
		];
		expect(linkAt(links, points, 60, 8, 1)).toBe("edge");
		expect(linkAt(links, points, 60, 8, 2)).toBeNull();
		expect(linkAt(links, points, 140, 0, 1)).toBeNull();
		points.set("a", { alpha: 0, x: 0, y: 0 });
		expect(linkAt(links, points, 60, 0, 1)).toBeNull();
	});
});

describe("StakeholderViews", () => {
	it("draws a half grid that tells cited, uncited and empty pairs apart", () => {
		show(WORKSHOP);
		const grid = screen.getByRole("table", {
			name: "Stakeholder relationships",
		});
		expect(within(grid).getAllByRole("button")).toHaveLength(10);
		expect(within(grid).getAllByText("No relationship found")).toHaveLength(5);
		expect(
			within(grid).getByRole("button", {
				name: "The board · Funders, Money, Strained, 1 conversation cited, Shares a passage with another pair",
			}).textContent,
		).toBe("Money*");
		expect(
			within(grid).getByRole("button", {
				name: "Staff and programme team · Neighbours and the street, Café, Working well, 2 conversations cited",
			}).textContent,
		).toBe("Café");
		const uncited = within(grid).getByRole("button", {
			name: /^Anchor organisations · Staff and programme team, .*Relationship found, no passage cited/,
		});
		expect(uncited.hasAttribute("data-tone")).toBe(false);
		fireEvent.click(uncited);
		expect(panel().textContent).toContain(
			"No passage is cited for this relationship.",
		);
		expect(panel().textContent).not.toContain("No relationship found");
	});

	it("shows no passage until a pair is selected", () => {
		const { container } = show(WORKSHOP);
		for (const quote of WORKSHOP.quotes)
			expect(container.innerHTML).not.toContain(quote.text);
		// The opaque ids never reach the page as text.
		expect(screen.queryAllByText(/\b(s\d|q\d+|r\d+|c\d)\b/)).toHaveLength(0);
	});

	it("opens one remark behind three funder pairs and walks between them", () => {
		show(WORKSHOP);
		fireEvent.click(
			screen.getByRole("button", {
				name: /^Staff and programme team · Funders,/,
			}),
		);
		const text = panel().textContent ?? "";
		expect(text).toContain("Grants are rent with extra homework.");
		expect(text).toContain("1 conversation cited");
		expect(text).toContain("Conversation 03");
		expect(text).toContain("Spoke for themselves");
		expect(text).toContain("Named by others");
		expect(text).toContain("“the reports land on staff”");
		expect(text).toContain("Check which relationships it supports.");
		fireEvent.click(
			within(panel()).getByRole("button", { name: "The board · Funders" }),
		);
		expect(panel().textContent).toContain("“answers for the money”");
		expect(
			screen
				.getByRole("button", { name: /^The board · Funders,/ })
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("keeps the selected pair across the network and back", () => {
		show(WORKSHOP);
		fireEvent.click(
			screen.getByRole("button", { name: /^Individual members · The board,/ }),
		);
		fireEvent.click(screen.getByRole("radio", { name: "Network" }));
		expect(screen.queryByRole("table")).toBeNull();
		const list = screen.getByRole("list", { name: "Relationships" });
		expect(within(list).getAllByRole("button")).toHaveLength(10);
		expect(
			within(list)
				.getByRole("button", { name: /^Individual members · The board/ })
				.getAttribute("aria-pressed"),
		).toBe("true");
		expect(panel().textContent).toContain(
			"Consensus is how we avoid deciding.",
		);
		// One tap on another pair in the network opens its passages.
		fireEvent.click(
			within(list).getByRole("button", {
				name: /^Individual members · Neighbours/,
			}),
		);
		expect(panel().textContent).toContain("Half of us pay precisely");
		fireEvent.click(screen.getByRole("radio", { name: "Grid" }));
		expect(
			screen
				.getByRole("button", {
					name: /^Individual members · Neighbours and the street,/,
				})
				.getAttribute("aria-pressed"),
		).toBe("true");
	});

	it("keeps a distant pair in view below the sticky headings when the panel opens", () => {
		show(WORKSHOP);
		const table = screen.getByRole("table");
		const grid = table.parentElement as HTMLElement;
		const corner = table.querySelector("thead td") as HTMLElement;
		const cell = within(table).getByRole("button", {
			name: /^The board · Funders,/,
		});
		Object.defineProperties(grid, {
			clientHeight: { value: 160 },
			clientWidth: { value: 260 },
		});
		grid.getBoundingClientRect = () => new DOMRect(30, 100, 260, 160);
		corner.getBoundingClientRect = () => new DOMRect(30, 100, 100, 60);
		cell.getBoundingClientRect = () =>
			new DOMRect(400 - grid.scrollLeft, 420 - grid.scrollTop, 76, 76);
		fireEvent.click(cell);
		const box = cell.getBoundingClientRect();
		expect(box.left).toBeGreaterThanOrEqual(130);
		expect(box.right).toBeLessThanOrEqual(290);
		expect(box.top).toBeGreaterThanOrEqual(160);
		expect(box.bottom).toBeLessThanOrEqual(260);
	});

	it("brings the passages into sight on each tap, not on a change of view", () => {
		const scrolled = vi.fn();
		Element.prototype.scrollIntoView = scrolled;
		show(WORKSHOP);
		const cell = screen.getByRole("button", { name: /^The board · Funders,/ });
		fireEvent.click(cell);
		expect(scrolled).toHaveBeenCalledTimes(1);
		expect(scrolled.mock.contexts[0]).toBe(panel());
		fireEvent.click(cell);
		expect(scrolled).toHaveBeenCalledTimes(2);
		fireEvent.click(screen.getByRole("radio", { name: "Network" }));
		expect(scrolled).toHaveBeenCalledTimes(2);
		Reflect.deleteProperty(Element.prototype, "scrollIntoView");
	});

	it("names every rung and keeps groups without a relationship", () => {
		show({
			conversationCount: 1,
			quotes: [],
			relations: [{ between: ["a", "b"], id: "r", label: "x", quoteIds: [] }],
			stakeholders: [
				{ id: "a", name: "Tenants", rung: "voiced" },
				{ id: "b", name: "Landlords", rung: "named" },
				{ id: "c", name: "Council", rung: "inferred" },
				{ id: "d", name: "Visitors", rung: "unknown" },
			],
		});
		const key = screen.getByRole("heading", {
			name: "Who spoke",
		}).parentElement;
		for (const words of [
			"Spoke for themselves",
			"Named by others",
			"Inferred by a language model",
			"Not recorded",
		])
			expect(key?.textContent).toContain(words);
		expect(screen.getAllByText("No relationship found")).toHaveLength(5);
	});

	it("uses the shared map canvas and keeps long or isolated names in the key", () => {
		const data = {
			...WORKSHOP,
			stakeholders: [
				...WORKSHOP.stakeholders,
				{
					id: "s7",
					name: "National association of neighbourhood groups",
					rung: "named" as const,
				},
			],
		};
		const { container } = show(data);
		fireEvent.click(screen.getByRole("radio", { name: "Network" }));
		expect(
			screen.getByRole("img", { name: "Stakeholder network" }).tagName,
		).toBe("CANVAS");
		expect(container.querySelector("svg[viewBox='0 0 100 100']")).toBeNull();
		expect(
			screen.getByText("National association of neighbourhood groups"),
		).toBeTruthy();
		expect(
			screen.getByRole("button", { name: /^The board · Funders,/ }),
		).toBeTruthy();
	});
	it("renders nothing without two groups to pair", () => {
		const { container } = show({
			...WORKSHOP,
			relations: [],
			stakeholders: [{ id: "s1", name: "Individual members", rung: "voiced" }],
		});
		// MantineProvider's own <style> is all that renders.
		expect(container.querySelector(":not(style)")).toBeNull();
	});
});
