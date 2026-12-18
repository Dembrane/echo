// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	HISTORY,
	heightOf,
	historyPath,
	LiveSpline,
	SAMPLE_MS,
} from "./LiveSpline";

let reducedMotion = false;
let frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
let clock = 0;
const raf = vi.fn((cb: FrameRequestCallback) => {
	frames.set(nextFrame, cb);
	return nextFrame++;
});
const caf = vi.fn((id: number) => frames.delete(id));

beforeEach(() => {
	vi.useFakeTimers();
	reducedMotion = false;
	frames = new Map();
	clock = 1000;
	raf.mockClear();
	caf.mockClear();
	vi.stubGlobal("requestAnimationFrame", raf);
	vi.stubGlobal("cancelAnimationFrame", caf);
	vi.stubGlobal("matchMedia", (query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: query.includes("prefers-reduced-motion") && reducedMotion,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	}));
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

/** Runs `n` frames, `dt` ms apart (one sample each by default). */
const runFrames = (n: number, dt = SAMPLE_MS) =>
	act(() => {
		for (let i = 0; i < n; i++) {
			const pending = [...frames.values()];
			frames.clear();
			for (const cb of pending) cb(clock);
			clock += dt;
		}
	});

/** The curve's on-line points, the start included. */
const points = (d: string) => {
	const n = (d.match(/-?[\d.]+/g) ?? []).map(Number);
	const out: [number, number][] = [[n[0], n[1]]];
	for (let i = 2; i + 5 < n.length; i += 6) out.push([n[i + 4], n[i + 5]]);
	return out;
};

/** Every y in a path, the curve's control points included. */
const allYs = (d: string) =>
	(d.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2 === 1);

const peak = (d: string) => Math.max(...allYs(d).map((y) => Math.abs(y - 12)));

/** Where the line is furthest from the middle: [x, height]. */
const loudestPoint = (d: string) =>
	points(d).reduce(
		(best, [x, y]) =>
			Math.abs(y - 12) > best[1] ? [x, Math.abs(y - 12)] : best,
		[0, 0],
	);

const pathD = () =>
	screen
		.getByTestId("portal-channel-spline")
		.querySelector("path")
		?.getAttribute("d") ?? "";

const spline = (level: () => number, paused = false) =>
	render(
		<MantineProvider>
			<LiveSpline level={level} tone="healthy" paused={paused} />
		</MantineProvider>,
	);

it("the history line is flat at zero, pinned at both ends, and inside the box", () => {
	const flat = historyPath(new Float32Array(HISTORY));
	expect(allYs(flat).every((y) => y === 12)).toBe(true);
	expect(points(flat)).toHaveLength(HISTORY + 2);
	const loud = historyPath(new Float32Array(HISTORY).fill(10));
	expect(loud.startsWith("M 0 12")).toBe(true);
	expect(loud.endsWith(" 180.0 12.0")).toBe(true);
	expect(allYs(loud).every((y) => y >= 1 && y <= 23)).toBe(true);
	expect(peak(loud)).toBeGreaterThanOrEqual(9.5);
});

it("a new sample enters flat on the right and grows as it glides in", () => {
	const h = new Float32Array(HISTORY);
	h[HISTORY - 1] = 10;
	expect(allYs(historyPath(h, 0)).every((y) => y === 12)).toBe(true);
	expect(peak(historyPath(h, 0.5))).toBeGreaterThan(1);
});

it("each sample keeps its side of the middle as it moves one step left", () => {
	const h = new Float32Array(HISTORY);
	h[30] = 8;
	const before = loudestPoint(historyPath(h, 0, 0));
	const y = points(historyPath(h, 0, 0))[31][1];
	h.copyWithin(0, 1);
	h[HISTORY - 1] = 0;
	const after = loudestPoint(historyPath(h, 0, 1));
	expect(points(historyPath(h, 0, 1))[30][1]).toBe(y);
	expect(after[0]).toBeLessThan(before[0]);
	expect(after[1]).toBe(before[1]);
});

it("the level's height: silence flat, soft a ripple, normal mid, loud tall", () => {
	expect(heightOf(0)).toBe(0);
	expect(heightOf(0.008)).toBe(0);
	for (const soft of [0.02, 0.05]) {
		expect(heightOf(soft)).toBeGreaterThan(1.5);
		expect(heightOf(soft)).toBeLessThan(4.5);
	}
	for (const normal of [0.06, 0.15]) {
		expect(heightOf(normal)).toBeGreaterThan(4);
		expect(heightOf(normal)).toBeLessThan(8);
	}
	expect(heightOf(0.25)).toBeGreaterThan(8.5);
	expect(heightOf(2)).toBe(10);
});

it("soft and loud speech draw clearly different peaks on screen", () => {
	const heights = [0, 0.03, 0.1, 0.3].map((level) => {
		cleanup();
		spline(() => level);
		runFrames(HISTORY / 2);
		return peak(pathD());
	});
	const [silent, soft, normal, loud] = heights;
	expect(silent).toBe(0);
	expect(soft).toBeGreaterThan(1.5);
	expect(soft).toBeLessThan(normal - 1.5);
	expect(normal).toBeLessThan(loud - 1.5);
	expect(loud).toBeGreaterThan(8.5);
});

it("speech stays on the line after silence starts, travels left, then leaves", () => {
	let speaking = true;
	spline(() => (speaking ? 0.25 : 0));
	runFrames(2);
	speaking = false;
	runFrames(3);
	const [x1, h1] = loudestPoint(pathD());
	expect(h1).toBeGreaterThan(5);
	runFrames(10);
	const [x2, h2] = loudestPoint(pathD());
	expect(h2).toBeGreaterThan(5);
	expect(x2).toBeLessThan(x1 - 15);
	runFrames(HISTORY);
	expect(allYs(pathD()).every((y) => y === 12)).toBe(true);
});

it("a sound between samples still lands: each sample is the loudest since the last", () => {
	let reads = 0;
	spline(() => (++reads === 2 ? 0.25 : 0));
	// Three frames per sample; the sound is only on the second frame.
	runFrames(6, SAMPLE_MS / 3);
	expect(peak(pathD())).toBeGreaterThan(1);
});

it("glides between samples instead of jumping", () => {
	spline(() => 0.25);
	runFrames(20);
	// A frame on a sample, then one halfway to the next.
	runFrames(1, SAMPLE_MS / 2);
	const onSample = points(pathD())[1][0];
	runFrames(1);
	const halfway = points(pathD())[1][0];
	const step = 180 / (HISTORY + 1);
	expect(onSample).toBeCloseTo(step, 1);
	expect(halfway).toBeCloseTo(step / 2, 1);
});

it("runs no loop while paused", () => {
	spline(() => 0.25, true);
	runFrames(5);
	act(() => {
		vi.advanceTimersByTime(1000);
	});
	expect(raf).not.toHaveBeenCalled();
	expect(allYs(pathD()).every((y) => y === 12)).toBe(true);
});

it("pausing freezes the line where it is, and unmounting stops the loop", () => {
	const level = () => 0.25;
	const { rerender, unmount } = spline(level);
	runFrames(20);
	const live = pathD();
	expect(peak(live)).toBeGreaterThan(5);
	rerender(
		<MantineProvider>
			<LiveSpline level={level} tone="healthy" paused />
		</MantineProvider>,
	);
	expect(caf).toHaveBeenCalled();
	raf.mockClear();
	runFrames(10);
	expect(raf).not.toHaveBeenCalled();
	expect(pathD()).toBe(live);
	rerender(
		<MantineProvider>
			<LiveSpline level={level} tone="healthy" paused={false} />
		</MantineProvider>,
	);
	caf.mockClear();
	unmount();
	expect(caf).toHaveBeenCalled();
});

it("under reduced motion it runs no loop and steps one sample every 250 ms", () => {
	reducedMotion = true;
	const { unmount } = spline(() => 0.25);
	act(() => {
		vi.advanceTimersByTime(300);
	});
	expect(raf).not.toHaveBeenCalled();
	const one = new Float32Array(HISTORY);
	one[HISTORY - 1] = heightOf(0.25);
	expect(pathD()).toBe(historyPath(one, 1, 1));
	const clear = vi.spyOn(globalThis, "clearInterval");
	unmount();
	expect(clear).toHaveBeenCalled();
});

it("colours the line by tone", () => {
	render(
		<MantineProvider>
			<LiveSpline level={() => 0} tone="danger" paused />
		</MantineProvider>,
	);
	const el = screen.getByTestId("portal-channel-spline");
	expect(el.dataset.tone).toBe("danger");
	expect(el.style.color).toContain("--app-danger");
});
