// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LiveSpline, splinePath } from "./LiveSpline";

let reducedMotion = false;
let frames: FrameRequestCallback[] = [];
const raf = vi.fn((cb: FrameRequestCallback) => {
	frames.push(cb);
	return frames.length;
});

beforeEach(() => {
	vi.useFakeTimers();
	reducedMotion = false;
	frames = [];
	raf.mockClear();
	vi.stubGlobal("requestAnimationFrame", raf);
	vi.stubGlobal("cancelAnimationFrame", vi.fn());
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

const runFrames = (n: number) =>
	act(() => {
		for (let i = 0; i < n; i++) {
			const pending = frames;
			frames = [];
			for (const cb of pending) cb(0);
		}
	});

const ys = (d: string) =>
	[...d.matchAll(/[ML] ([\d.-]+) ([\d.-]+)/g)].map((m) => Number(m[2]));

const pathD = () =>
	screen
		.getByTestId("portal-channel-spline")
		.querySelector("path")
		?.getAttribute("d") ?? "";

const spline = (props: { level: () => number; paused?: boolean }) =>
	render(
		<MantineProvider>
			<LiveSpline level={props.level} tone="healthy" paused={!!props.paused} />
		</MantineProvider>,
	);

it("the path has 49 points across a 130 by 24 box", () => {
	const d = splinePath(1, 0.4);
	expect(ys(d)).toHaveLength(49);
	expect(ys(d).every((y) => y >= 0 && y <= 24)).toBe(true);
	expect(d.startsWith("M 0 12")).toBe(true);
	expect(d.endsWith(" 12.0")).toBe(true);
});

it("stays flat at level 0", () => {
	spline({ level: () => 0 });
	runFrames(30);
	expect(raf).toHaveBeenCalled();
	expect(ys(pathD()).every((y) => y === 12)).toBe(true);
});

it("moves with sound", () => {
	spline({ level: () => 0.25 });
	runFrames(30);
	expect(ys(pathD()).some((y) => Math.abs(y - 12) > 1)).toBe(true);
});

it("runs no loop while paused", () => {
	spline({ level: () => 0.25, paused: true });
	runFrames(5);
	act(() => {
		vi.advanceTimersByTime(1000);
	});
	expect(raf).not.toHaveBeenCalled();
	expect(ys(pathD()).every((y) => y === 12)).toBe(true);
});

it("runs no loop under reduced motion, and swells in place every 250 ms", () => {
	reducedMotion = true;
	spline({ level: () => 0.25 });
	act(() => {
		vi.advanceTimersByTime(300);
	});
	expect(raf).not.toHaveBeenCalled();
	expect(pathD()).toBe(splinePath(1, 0));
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
