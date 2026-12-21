// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { IconContext } from "@phosphor-icons/react";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ReportV2Artifact } from "../contract/contract.gen";
import { multiArtifact } from "../contract/multi.gen";
import { tinyArtifact, tinyPublicArtifact } from "../contract/tiny.gen";
import type { MapCanvasProps, MapEngine } from "../types";
import { ReportV2 } from "./ReportV2";

const catalog = vi.hoisted(() => ({ ready: true }));
vi.mock("../i18n", () => ({
	useReportV2Catalog: () => catalog.ready,
}));

const capturedProps: MapCanvasProps[] = [];

const mockEngine: MapEngine = {
	destroy: vi.fn(),
	fitAll: vi.fn(),
	mount: vi.fn(),
	on: vi.fn(() => () => {}),
	positions: vi.fn(() => new Map()),
	refreshTokens: vi.fn(),
	resize: vi.fn(),
	setData: vi.fn(),
	setExternalHover: vi.fn(),
	setView: vi.fn(),
	zoomBy: vi.fn(),
};

vi.mock("./MapCanvas", () => ({
	MapCanvas: (props: MapCanvasProps) => {
		capturedProps.push(props);
		props.engineRef?.(mockEngine);
		return (
			<div aria-label={props.label} data-testid="mock-map-canvas" role="img">
				<button
					data-testid="mock-select-p101"
					onClick={() => props.onSelect("tiny-pop-101")}
					type="button"
				>
					Select 01.1
				</button>
				<button
					data-testid="mock-clear-canvas"
					onClick={() => props.onSelect(null)}
					type="button"
				>
					Clear
				</button>
			</div>
		);
	},
}));

function wrap(node: ReactNode) {
	return (
		<MantineProvider env="test">
			<IconContext.Provider value={{ weight: "light" }}>
				<I18nProvider i18n={i18n}>{node}</I18nProvider>
			</IconContext.Provider>
		</MantineProvider>
	);
}

describe("ReportV2", () => {
	beforeAll(() => {
		i18n.load("en-US", {});
		i18n.activate("en-US");
		if (typeof window !== "undefined" && !window.matchMedia) {
			Object.defineProperty(window, "matchMedia", {
				value: () => ({
					addEventListener: () => {},
					addListener: () => {},
					dispatchEvent: () => false,
					matches: false,
					media: "",
					onchange: null,
					removeEventListener: () => {},
					removeListener: () => {},
				}),
				writable: true,
			});
		}
	});

	afterEach(() => {
		cleanup();
		capturedProps.length = 0;
		vi.clearAllMocks();
		window.history.replaceState(null, "", window.location.pathname);
	});

	it("does not render a map with untranslated labels while the language is loading", () => {
		catalog.ready = false;
		const report = () =>
			wrap(<ReportV2 artifact={tinyArtifact} reportKey="cold-load" />);
		try {
			const { rerender } = render(report());
			expect(screen.queryByTestId("report-v2-root")).toBeNull();
			catalog.ready = true;
			rerender(report());
			expect(screen.getByTestId("report-v2-root")).toBeTruthy();
		} finally {
			catalog.ready = true;
		}
	});

	it("fits each saved subset and clears the previous selection when advancing", () => {
		const [a, b] = tinyArtifact.popcorns;
		if (!a || !b) throw new Error("Missing points");
		const artifact: ReportV2Artifact = {
			...tinyArtifact,
			chapters: tinyArtifact.chapters.slice(0, 2).map((chapter, i) => ({
				...chapter,
				stage: {
					...chapter.stage,
					entityMode: "popcorns",
					savedView: {
						ids: [i ? b.id : a.id],
						layout: "connections",
						playback: false,
						selectedId: null,
					},
				},
			})),
		};
		render(
			wrap(
				<ReportV2 artifact={artifact} reportKey="subset" initialChapter={0} />,
			),
		);
		const canvas = () => capturedProps.at(-1) as MapCanvasProps;
		expect(canvas().view.arrangeIds).toEqual(new Set([a.id, a.conversationId]));
		act(() => canvas().onSelect(a.id));
		act(() => canvas().onSelect(null));
		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));
		expect(canvas().view.arrangeIds).toEqual(new Set([b.id, b.conversationId]));
		expect(canvas().camera).toEqual({ type: "fit_all" });
	});

	it("opens a saved view at the overview, preserving close-ups for an explicit click", () => {
		const point = tinyArtifact.popcorns[0];
		if (!point) throw new Error("missing point");
		const artifact: ReportV2Artifact = {
			...tinyArtifact,
			chapters: tinyArtifact.chapters.map((chapter) => ({
				...chapter,
				stage: {
					...chapter.stage,
					camera: { id: point.id, type: "closeup" },
					focusIds: [point.id],
				},
			})),
		};
		render(
			wrap(
				<ReportV2 artifact={artifact} reportKey="opening" initialChapter={0} />,
			),
		);
		const canvas = () =>
			capturedProps[capturedProps.length - 1] as MapCanvasProps;
		expect(canvas().camera).toEqual({ type: "fit_all" });
		expect(canvas().view.focusIds?.has(point.id)).toBe(true);
		act(() => canvas().onSelect(point.id));
		expect(canvas().camera).toEqual({ id: point.id, type: "closeup" });
	});

	it("isolates an actual group tree, keeps it while reading a card and returns to the previous map", () => {
		render(
			wrap(
				<ReportV2
					artifact={multiArtifact}
					reportKey="groups"
					initialViewId="projects"
				/>,
			),
		);
		const canvas = () =>
			capturedProps[capturedProps.length - 1] as MapCanvasProps;
		const project = multiArtifact.projects?.[0];
		if (!project) throw new Error("missing project");
		const conversation = multiArtifact.conversations.find(
			(c) => c.projectId === project.id,
		);
		const theme = multiArtifact.themes[0];
		if (!conversation || !theme) throw new Error("missing group");
		for (const id of [project.id, conversation.id, theme.id]) {
			act(() => canvas().onSelect(id));
			expect(canvas().view.viewId).toBe("mst");
			expect(canvas().view.entityMode).toBe("popcorns");
			expect(canvas().view.selectedId).toBeNull();
			expect(canvas().index.popcornEdges.length).toBe(
				canvas().index.popcorns.size - 1,
			);
			expect(canvas().index.popcornEdges.length).toBe(
				multiArtifact.subsetTrees?.[id]?.edges.length,
			);
			expect(canvas().camera).toEqual({ type: "fit_all" });
			const pid = canvas().index.artifact.popcorns[0]?.id as string;
			act(() => canvas().onSelect(pid));
			expect(canvas().view.selectedId).toBe(pid);
			expect(canvas().index.popcorns.size).toBeLessThan(
				multiArtifact.popcorns.length,
			);
			fireEvent.click(screen.getByTestId("mock-clear-canvas"));
			expect(canvas().index.artifact).toBe(multiArtifact);
			expect(canvas().view.viewId).toBe("projects");
			expect(canvas().camera).toEqual({ type: "fit_all" });
		}
	});

	it("opens the public report on its cover and remembers the written introduction after visiting a point", () => {
		render(
			wrap(<ReportV2 artifact={tinyPublicArtifact} reportKey="opening" />),
		);
		const cover = screen.getByTestId("report-v2-cover");
		const intro = screen.getByTestId("report-v2-chapter-intro");
		const count = screen.getByTestId("report-v2-chapter-counter");
		const prev = screen.getByTestId("report-v2-chapter-prev");
		expect(cover.parentElement?.firstElementChild).toBe(cover);
		expect(cover.nextElementSibling).toBe(intro);
		expect(cover.querySelector("h1")?.textContent).toBe(
			tinyPublicArtifact.meta.title,
		);
		expect(cover.textContent).toContain(
			"3 conversations · 8 Popcorns · 2 themes",
		);
		expect(cover.textContent).toContain(
			"This report was made using language models. Participants verified all 8 key points and 1 of 2 summaries.",
		);
		expect(cover.textContent).not.toContain("AI");
		expect(cover.textContent).not.toContain("a selection of contributions");
		expect(cover.dataset.active).toBe("true");
		expect(prev.hasAttribute("disabled")).toBe(true);
		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));
		expect(count.textContent).toBe("2 / 5");
		expect(intro.dataset.active).toBe("true");
		fireEvent.click(screen.getByTestId("mock-select-p101"));
		fireEvent.click(screen.getByTestId("report-v2-rail-back"));
		expect(screen.getByTestId("report-v2-chapter-intro").dataset.active).toBe(
			"true",
		);
		fireEvent.click(screen.getByTestId("report-v2-chapter-prev"));
		expect(screen.getByTestId("report-v2-cover").dataset.active).toBe("true");
	});

	it("replaces a counts-only intro, with a specific caveat for a limited word-based report", () => {
		const plain: ReportV2Artifact = {
			...tinyArtifact,
			chapters: tinyArtifact.chapters.map((chapter) => ({
				...chapter,
				author: "template",
				body: null,
				title: null,
			})),
			kindSummaries: [],
			meta: {
				...tinyArtifact.meta,
				ai: { story: false, themes: false, views: false },
				capped: true,
				counts: { conversations: 1, popcorns: 1, themes: 1 },
				title: "  ",
				vectorSource: "lexical",
				verifyEnabled: false,
			},
		};
		render(wrap(<ReportV2 artifact={plain} reportKey="plain" />));
		const cover = screen.getByTestId("report-v2-cover");
		expect(cover.querySelector("h1")?.textContent).toBe("Conversation report");
		expect(cover.textContent).toContain("1 conversation · 1 Popcorn · 1 theme");
		expect(cover.textContent).toContain("a selection of contributions");
		expect(cover.textContent).toContain("This map groups similar words.");
		expect(cover.textContent).not.toContain("language models");
		expect(cover.textContent).not.toContain("verified");
		expect(cover.textContent).not.toContain("AI");
		expect(screen.queryByTestId("report-v2-chapter-intro")).toBeNull();
		expect(screen.getByTestId("report-v2-chapter-counter").textContent).toBe(
			"1 / 4",
		);
		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));
		expect(screen.getByTestId("report-v2-chapter-hub").dataset.active).toBe(
			"true",
		);
		fireEvent.click(screen.getByTestId("report-v2-chapter-prev"));
		expect(cover.dataset.active).toBe("true");
	});

	it("keeps explicit chapter links pointing at the saved chapters", () => {
		render(
			wrap(
				<ReportV2
					artifact={tinyPublicArtifact}
					reportKey="linked"
					initialChapter={1}
				/>,
			),
		);
		expect(screen.getByTestId("report-v2-chapter-hub").dataset.active).toBe(
			"true",
		);
		expect(screen.getByTestId("report-v2-chapter-counter").textContent).toBe(
			"3 / 5",
		);
	});

	it("renders host artifact, shows quote and demographics, and loads transcript only when opened", () => {
		const renderTranscript = vi.fn((dbId: string) => (
			<p>Transcript content for {dbId}</p>
		));

		render(
			wrap(
				<ReportV2
					artifact={tinyArtifact}
					renderTranscript={renderTranscript}
					reportKey="test-host"
				/>,
			),
		);

		expect(
			screen.getByRole("heading", { level: 1, name: "Tiny town listening" }),
		).toBeTruthy();
		expect(screen.getByTestId("report-v2-story-rail")).toBeTruthy();
		expect(screen.getByTestId("report-v2-chapter-counter").textContent).toBe(
			"1 / 5",
		);

		// Select Popcorn 01.1 via canvas.
		fireEvent.click(screen.getByTestId("mock-select-p101"));
		expect(screen.getByTestId("report-v2-popcorn-rail")).toBeTruthy();
		expect(screen.getByTestId("report-v2-popcorn-quote").textContent).toContain(
			"When my shift ends at eleven",
		);
		expect(window.location.hash).toBe("#node=01.1");

		// Open parent conversation in 1 tap.
		fireEvent.click(screen.getByTestId("report-v2-open-conversation"));
		expect(screen.getByTestId("report-v2-conversation-rail")).toBeTruthy();
		expect(
			screen.getByTestId("report-v2-conversation-demographics").textContent,
		).toContain("Area: North");

		// Transcript only renders after opening the toggle.
		const expectedDbId = tinyArtifact.host?.conversationIds["tiny-conv-01"];
		expect(expectedDbId).toBeDefined();
		expect(renderTranscript).not.toHaveBeenCalled();
		fireEvent.click(screen.getByTestId("report-v2-transcript-toggle"));
		expect(renderTranscript).toHaveBeenCalledWith(expectedDbId);
		expect(
			screen.getByTestId("report-v2-transcript-body").textContent,
		).toContain(`Transcript content for ${expectedDbId}`);

		// Back returns to Popcorn 01.1.
		fireEvent.click(screen.getByTestId("report-v2-rail-back"));
		expect(screen.getByTestId("report-v2-popcorn-rail")).toBeTruthy();

		// Clicking empty canvas returns to Story.
		fireEvent.click(screen.getByTestId("mock-clear-canvas"));
		expect(screen.getByTestId("report-v2-story-rail")).toBeTruthy();
	});

	it("renders public artifact with no quotes, no demographics, and private transcript note", () => {
		const { container } = render(
			wrap(
				<ReportV2
					artifact={tinyPublicArtifact}
					initialNodeCode="01.1"
					portalHref="/portal"
					reportKey="test-public"
				/>,
			),
		);

		expect(screen.getByTestId("report-v2-popcorn-rail")).toBeTruthy();
		expect(screen.queryByTestId("report-v2-popcorn-quote")).toBeNull();
		// None of the verbatim quote strings from tinyArtifact may appear anywhere.
		for (const p of tinyArtifact.popcorns) {
			if (p.quote) {
				expect(container.textContent).not.toContain(p.quote);
			}
		}

		// Public CTA pill is rendered.
		expect(screen.getAllByTestId("report-v2-add-voice").length).toBeGreaterThan(
			0,
		);

		// Open parent conversation -> no demographics, shows privacy note.
		fireEvent.click(screen.getByTestId("report-v2-open-conversation"));
		expect(screen.getByTestId("report-v2-conversation-rail")).toBeTruthy();
		expect(
			screen.queryByTestId("report-v2-conversation-demographics"),
		).toBeNull();
		expect(
			screen.getByTestId("report-v2-public-transcript-note").textContent,
		).toContain("Transcripts stay private.");
	});

	it("applies chapter stage colour, filter, spotlight, edges, and belowHorizon, and Show all clears the filter", () => {
		const ch0 = tinyArtifact.chapters[0];
		const ch1 = tinyArtifact.chapters[1];
		expect(ch0).toBeDefined();
		expect(ch1).toBeDefined();
		if (!ch0 || !ch1) return;

		const stagedArtifact: ReportV2Artifact = {
			...tinyArtifact,
			chapters: [
				ch0,
				{
					...ch1,
					stage: {
						belowHorizon: "hide",
						camera: { type: "fit_focus" },
						colorBy: "kind",
						entityMode: "popcorns",
						filter: { kinds: ["need"] },
						focusIds: ["tiny-pop-301", "tiny-pop-101"],
						highlightEdges: [
							{ a: "tiny-pop-301", b: "tiny-pop-101", label: "Shared concern" },
						],
						highlightThemeId: null,
						spotlightIds: ["tiny-pop-301"],
					},
				},
			],
		};

		render(wrap(<ReportV2 artifact={stagedArtifact} reportKey="test-stage" />));

		// Step through the cover and introduction to the second chapter.
		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));
		expect(capturedProps.at(-1)?.view.highlightEdges).toEqual([]);
		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));

		const stagedView = capturedProps.at(-1)?.view;
		expect(stagedView?.colorBy).toBe("kind");
		expect(stagedView?.belowHorizon).toBe("hide");
		expect(stagedView?.spotlightIds).toEqual(["tiny-pop-301"]);
		expect(stagedView?.highlightEdges).toEqual([
			{ a: "tiny-pop-301", b: "tiny-pop-101", label: "Shared concern" },
		]);
		expect(stagedView?.matchIds).not.toBeNull();

		// Clicking "Show all" clears the stage filter.
		fireEvent.click(screen.getByTestId("report-v2-show-all"));
		expect(capturedProps.at(-1)?.view.matchIds).toBeNull();

		// Picking a view from the top bar resets outside-the-story stage defaults.
		fireEvent.click(
			screen.getAllByTestId("report-v2-layout-themes")[0] as HTMLElement,
		);
		const outsideView = capturedProps.at(-1)?.view;
		expect(outsideView?.viewId).toBe("themes");
		expect(outsideView?.highlightEdges).toEqual([]);
		expect(outsideView?.spotlightIds).toEqual([]);
		expect(outsideView?.belowHorizon).toBe("dim");
		expect(outsideView?.colorBy).toBe("theme");
	});

	it("shows the dembrane logo, supports Both mode, Colour by conversation and kind, categories, and Arrange toggle", async () => {
		const catArtifact: ReportV2Artifact = {
			...tinyArtifact,
			measures: [
				...tinyArtifact.measures,
				{
					assignments: {
						"tiny-conv-01": "b1",
						"tiny-conv-02": "b2",
						"tiny-conv-03": null,
						"tiny-pop-101": "b1",
						"tiny-pop-102": "b1",
						"tiny-pop-103": "b3",
						"tiny-pop-201": "b2",
						"tiny-pop-202": "b2",
						"tiny-pop-203": "b2",
						"tiny-pop-301": "b1",
						"tiny-pop-302": null,
					},
					buckets: [
						{ description: "Riders", id: "b1", label: "Commuters" },
						{ description: "Residents", id: "b2", label: "Neighbours" },
						{ description: "Rare group", id: "b3", label: "Visitors" },
					],
					id: "m2",
					title: "Who is speaking",
					type: "categories",
				},
			],
			views: [
				...tinyArtifact.views,
				{
					entityModes: ["popcorns", "conversations"],
					id: "cat_who",
					origin: "explored",
					title: "Who is speaking",
					type: "grid",
					x: {
						by: "category",
						kind: "group",
						measureId: "m2",
						merged: ["b3"],
					},
				},
			],
		};

		render(wrap(<ReportV2 artifact={catArtifact} reportKey="test-ui" />));

		const brand = screen.getByTestId("report-v2-brand");
		expect(brand.querySelector("img")).not.toBeNull();

		// Popcorns and conversations on together are the "both" building block.
		const conversationButtons = screen.getAllByTestId(
			"report-v2-layer-conversation",
		);
		fireEvent.click(conversationButtons[0] as HTMLElement);
		expect(capturedProps.at(-1)?.view.entityMode).toBe("both");
		expect(capturedProps.at(-1)?.view.hiddenTypes).toEqual([]);

		// Kinds layout forces popcorns and offers no choice, so the toggle goes.
		const kindsButtons = screen.getAllByTestId("report-v2-layout-kinds");
		fireEvent.click(kindsButtons[0] as HTMLElement);
		expect(capturedProps.at(-1)?.view.entityMode).toBe("popcorns");
		expect(screen.queryByTestId("report-v2-layer-conversation")).toBeNull();

		// Open Legend and filter -> switch Colour by to categories measure, seeing Smaller groups and Not placed.
		fireEvent.click(screen.getByTestId("report-v2-legend-filter"));
		fireEvent.click(
			await screen.findByTestId("report-v2-color-by-category-m2"),
		);
		expect(capturedProps.at(-1)?.view.colorBy).toBe("category:m2");
		expect(screen.getByTestId("report-v2-category-legend-m2")).toBeTruthy();
		expect(screen.getByTestId("report-v2-bucket-small-m2").textContent).toBe(
			"Smaller groups",
		);
		expect(screen.getByTestId("report-v2-bucket-none-m2").textContent).toBe(
			"Not placed",
		);

		// Switch Colour by to Kind and Conversation.
		fireEvent.click(screen.getByTestId("report-v2-color-by-kind"));
		expect(capturedProps.at(-1)?.view.colorBy).toBe("kind");
		expect(screen.getByTestId("report-v2-kind-legend")).toBeTruthy();

		fireEvent.click(screen.getByTestId("report-v2-color-by-conversation"));
		expect(capturedProps.at(-1)?.view.colorBy).toBe("conversation");
		expect(screen.getByTestId("report-v2-conversation-legend")).toBeTruthy();

		const firstConv = tinyArtifact.conversations[0];
		expect(firstConv).toBeDefined();
		if (!firstConv) return;
		const swatch = screen.getByTestId(
			`report-v2-conversation-swatch-${firstConv.id}`,
		);
		expect(swatch.style.backgroundColor).not.toBe("");

		// Filtering activates the banner and Arrange toggle.
		fireEvent.click(
			screen.getByTestId(`report-v2-conversation-legend-${firstConv.id}`),
		);
		const arrangeBtn = screen.getByTestId("report-v2-arrange-toggle");
		expect(arrangeBtn.getAttribute("aria-pressed")).toBe("false");
		expect(capturedProps.at(-1)?.view.arrangeIds).toBeNull();

		fireEvent.click(arrangeBtn);
		expect(arrangeBtn.getAttribute("aria-pressed")).toBe("true");
		expect(arrangeBtn.textContent).toBe("Original positions");
		expect(capturedProps.at(-1)?.view.arrangeIds).not.toBeNull();

		// Clearing filters resets arranged and arrangeIds.
		fireEvent.click(screen.getByTestId("report-v2-show-all"));
		expect(capturedProps.at(-1)?.view.arrangeIds).toBeNull();
	});

	it("forwards rail and RichText hover to setExternalHover without re-rendering React", () => {
		render(
			wrap(
				<ReportV2
					artifact={tinyArtifact}
					initialNodeCode="01.1"
					reportKey="test-hover"
				/>,
			),
		);

		const rendersBeforeHover = capturedProps.length;
		const openConvBtn = screen.getByTestId("report-v2-open-conversation");

		fireEvent.mouseEnter(openConvBtn);
		expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(
			"tiny-conv-01",
		);
		fireEvent.mouseLeave(openConvBtn);
		expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(null);

		// Hovering a sibling popcorn row in PopcornRail also calls setExternalHover.
		const siblingBtn = screen.getByText(/^01\.2 · /).closest("button");
		expect(siblingBtn).not.toBeNull();
		if (siblingBtn) {
			fireEvent.focus(siblingBtn);
			expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(
				"tiny-pop-102",
			);
			fireEvent.blur(siblingBtn);
			expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(null);
		}

		// Zero React re-renders happened during hover/focus/leave/blur.
		expect(capturedProps.length).toBe(rendersBeforeHover);

		// Also verify RichText [[code|label]] link hover in StoryRail without re-rendering.
		fireEvent.click(screen.getByTestId("mock-clear-canvas"));
		const storyRendersBeforeHover = capturedProps.length;
		const refLink = screen
			.getByTestId("report-v2-story-rail")
			.querySelector('a[href^="#node="]');
		expect(refLink).not.toBeNull();
		if (refLink) {
			fireEvent.mouseEnter(refLink);
			expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(
				expect.any(String),
			);
			fireEvent.mouseLeave(refLink);
			expect(mockEngine.setExternalHover).toHaveBeenLastCalledWith(null);
		}
		expect(capturedProps.length).toBe(storyRendersBeforeHover);
	});
});
