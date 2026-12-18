// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { IconContext } from "@phosphor-icons/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { tinyArtifact } from "../../contract/tiny.gen";
import { buildIndex } from "../../model/index";
import { StoryRail } from "./StoryRail";

function wrap(node: ReactNode) {
	return (
		<MantineProvider>
			<IconContext.Provider value={{ weight: "light" }}>
				<I18nProvider i18n={i18n}>{node}</I18nProvider>
			</IconContext.Provider>
		</MantineProvider>
	);
}

function mockRect(top: number, height: number): DOMRect {
	return {
		bottom: top + height,
		height,
		left: 0,
		right: 400,
		toJSON: () => ({}),
		top,
		width: 400,
		x: 0,
		y: top,
	};
}

describe("StoryRail scroll-spy", () => {
	const index = buildIndex(tinyArtifact);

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
		vi.restoreAllMocks();
	});

	function mockRaf(getNow: () => number = () => performance.now()) {
		let nextId = 1;
		const queue = new Map<number, FrameRequestCallback>();
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
			const id = nextId;
			nextId += 1;
			queue.set(id, cb);
			return id;
		});
		vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
			queue.delete(id);
		});
		return () => {
			const pending = Array.from(queue.values());
			queue.clear();
			for (const cb of pending) {
				cb(getNow());
			}
		};
	}

	function setupScrollGeometry(
		container: HTMLElement,
		containerHeight: number,
		sectionHeights: number[],
		flushRaf: () => void,
	) {
		let scrollTopValue = 0;
		Object.defineProperty(container, "scrollTop", {
			configurable: true,
			get: () => scrollTopValue,
			set: (v: number) => {
				scrollTopValue = v;
			},
		});
		container.getBoundingClientRect = () => mockRect(0, containerHeight);

		const sections = Array.from(container.querySelectorAll("section"));
		const naturalTops: number[] = [];
		let cursor = 16;
		for (let i = 0; i < sections.length; i += 1) {
			naturalTops.push(cursor);
			cursor += sectionHeights[i] ?? 240;
		}

		sections.forEach((sec, idx) => {
			const h = sectionHeights[idx] ?? 240;
			sec.getBoundingClientRect = () =>
				mockRect((naturalTops[idx] ?? 0) - scrollTopValue, h);
		});

		return {
			scrollTo(y: number) {
				scrollTopValue = y;
				fireEvent.scroll(container);
				flushRaf();
			},
			sections,
		};
	}

	it("locks scrollTop <= 16 to chapter 0 and does not jump to chapter 2 on the first small scroll", () => {
		const flushRaf = mockRaf();

		const onChapterChange = vi.fn();
		const { rerender } = render(
			wrap(
				<StoryRail
					activeChapter={0}
					index={index}
					onChapterChange={onChapterChange}
					onSelect={vi.fn()}
					onShowWholeMap={vi.fn()}
					onSurprise={vi.fn()}
				/>,
			),
		);

		const container = screen.getByTestId("report-v2-story-rail");
		// Tall rail (900px) with a short chapter 0 (160px): 20% = 180px would sit past ch 0.
		const geom = setupScrollGeometry(
			container,
			900,
			[160, 260, 260, 260],
			flushRaf,
		);

		// Small first scroll (12px <= 16px) stays on chapter 0.
		geom.scrollTo(12);
		expect(onChapterChange).not.toHaveBeenCalled();

		// Small scroll just past 16px (24px) still stays on chapter 0, never jumping immediately.
		geom.scrollTo(24);
		expect(onChapterChange).not.toHaveBeenCalled();

		// Scrolling until chapter 1's top crosses the reading line activates chapter 1.
		geom.scrollTo(80);
		expect(onChapterChange).toHaveBeenCalledWith(1);

		rerender(
			wrap(
				<StoryRail
					activeChapter={1}
					index={index}
					onChapterChange={onChapterChange}
					onSelect={vi.fn()}
					onShowWholeMap={vi.fn()}
					onSurprise={vi.fn()}
				/>,
			),
		);
		expect(geom.sections[1]?.getAttribute("data-active")).toBe("true");
		expect(geom.sections[0]?.getAttribute("data-active")).toBe("false");

		// Scrolling back to the top (<= 16px) always returns to chapter 0.
		onChapterChange.mockClear();
		geom.scrollTo(10);
		expect(onChapterChange).toHaveBeenCalledWith(0);
	});

	it("suppresses scroll-spy updates for 450 ms after a next/prev button jump", () => {
		let now = 1000;
		vi.spyOn(performance, "now").mockImplementation(() => now);
		const flushRaf = mockRaf(() => now);

		const onChapterChange = vi.fn();
		const { rerender } = render(
			wrap(
				<StoryRail
					activeChapter={0}
					index={index}
					onChapterChange={onChapterChange}
					onSelect={vi.fn()}
					onShowWholeMap={vi.fn()}
					onSurprise={vi.fn()}
				/>,
			),
		);

		const container = screen.getByTestId("report-v2-story-rail");
		const geom = setupScrollGeometry(
			container,
			600,
			[240, 240, 240, 240],
			flushRaf,
		);

		fireEvent.click(screen.getByTestId("report-v2-chapter-next"));
		expect(onChapterChange).toHaveBeenCalledTimes(1);
		expect(onChapterChange).toHaveBeenCalledWith(1);

		rerender(
			wrap(
				<StoryRail
					activeChapter={1}
					index={index}
					onChapterChange={onChapterChange}
					onSelect={vi.fn()}
					onShowWholeMap={vi.fn()}
					onSurprise={vi.fn()}
				/>,
			),
		);

		// Mid-smooth-scroll events within 450 ms must be ignored so they do not snap back to 0.
		onChapterChange.mockClear();
		now = 1200;
		geom.scrollTo(5);
		expect(onChapterChange).not.toHaveBeenCalled();

		// Once 450 ms have elapsed, scroll-spy resumes.
		now = 1500;
		geom.scrollTo(5);
		expect(onChapterChange).toHaveBeenCalledWith(0);
	});
});
