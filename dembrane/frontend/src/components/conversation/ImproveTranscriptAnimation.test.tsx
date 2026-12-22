// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
	ImproveTranscriptAnimation,
	ImproveTranscriptFrame,
	LOOP_SECONDS,
	resetPlayhead,
	sceneAt,
} from "./ImproveTranscriptAnimation";

i18n.load("en-US", {});
i18n.activate("en-US");

const visible = (t: number) => {
	const { container } = render(<ImproveTranscriptFrame t={t} />);
	const group = container.querySelector("svg > g");
	return Number(group?.getAttribute("opacity"));
};

describe("ImproveTranscriptFrame", () => {
	test("renders every frame of the loop", () => {
		for (let t = 0; t <= LOOP_SECONDS; t += 0.25)
			expect(visible(t)).toBeGreaterThanOrEqual(0);
	});

	test("the loop ends empty, as it starts, so it does not jump", () => {
		expect(visible(LOOP_SECONDS - 0.01)).toBeLessThan(0.01);
		const { container } = render(<ImproveTranscriptFrame t={0} />);
		// What a viewer sees: a shape's own opacity times every group around it.
		const seen = (el: Element | null): number =>
			el && el.tagName !== "svg"
				? Number(el.getAttribute("opacity") ?? 1) * seen(el.parentElement)
				: 1;
		const shown = [...container.querySelectorAll("rect, path, circle")].filter(
			(r) => seen(r) > 0.01 && Number(r.getAttribute("height") ?? 1) > 0.5,
		);
		expect(shown).toHaveLength(0);
	});

	test("one line per scene, in order, each fully shown at some point", () => {
		const seen = new Map<number, number>();
		let last = 0;
		for (let t = 0; t < LOOP_SECONDS; t += 0.05) {
			const { scene, opacity } = sceneAt(t);
			expect(scene).toBeGreaterThanOrEqual(last);
			last = scene;
			seen.set(scene, Math.max(seen.get(scene) ?? 0, opacity));
		}
		expect([...seen.keys()]).toEqual([0, 1, 2, 3]);
		for (const peak of seen.values()) expect(peak).toBeGreaterThan(0.99);
	});
});

describe("ImproveTranscriptAnimation", () => {
	// Frames by hand: each call to `play` runs the queued frame `seconds` later, 50 ms apart.
	let clock = 0;
	let queued: FrameRequestCallback[] = [];
	const play = (seconds: number) => {
		for (let i = 0; i < seconds * 20; i++)
			act(() => {
				clock += 50;
				const run = queued;
				queued = [];
				for (const f of run) f(clock);
			});
	};
	const loop = () => (
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<ImproveTranscriptAnimation />
			</MantineProvider>
		</I18nProvider>
	);
	const line = () => screen.getByTestId("improve-transcript-line").textContent;
	const FIRST = "While people talk, the text appears piece by piece.";
	const LAST = "Click a sentence to hear it from there.";

	beforeEach(() => {
		clock = 0;
		queued = [];
		resetPlayhead();
		window.matchMedia ??= ((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			matches: false,
			media: query,
			removeEventListener: () => {},
			removeListener: () => {},
		})) as unknown as typeof window.matchMedia;
		vi.spyOn(performance, "now").mockImplementation(() => clock);
		vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
			queued.push(f);
			return queued.length;
		});
		vi.stubGlobal("cancelAnimationFrame", () => {
			queued = [];
		});
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	test("plays through to the last scene", () => {
		render(loop());
		expect(line()).toBe(FIRST);
		play(16);
		expect(line()).toBe(LAST);
	});

	test("a re-render midway does not start it over", () => {
		const { rerender } = render(loop());
		play(8);
		const midway = line();
		expect(midway).not.toBe(FIRST);
		rerender(loop());
		play(0.5);
		expect(line()).toBe(midway);
		play(8);
		expect(line()).toBe(LAST);
	});

	test("a remount midway, as a refetch can cause, goes on from the same frame", () => {
		const first = render(loop());
		play(8);
		const midway = line();
		first.unmount();
		render(loop());
		play(0.5);
		expect(line()).toBe(midway);
		play(8);
		expect(line()).toBe(LAST);
	});

	test("opened again later, it starts from the beginning", () => {
		const first = render(loop());
		play(8);
		first.unmount();
		clock += 60_000;
		render(loop());
		play(0.5);
		expect(line()).toBe(FIRST);
	});
});
