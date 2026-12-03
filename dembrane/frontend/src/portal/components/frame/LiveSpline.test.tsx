// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	LiveSpline,
	sampleSpectrum,
	spectrumPath,
	splinePath,
	targetOf,
} from "./LiveSpline";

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

/** Every y in a path, the curve's control points included. */
const allYs = (d: string) =>
	(d.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2 === 1);

const peak = (d: string) => Math.max(...allYs(d).map((y) => Math.abs(y - 12)));

/** A voice band of 22 bins, every one at `byte`. */
const band = (byte: number) => new Uint8Array(22).fill(byte);

const pathD = () =>
	screen
		.getByTestId("portal-channel-spline")
		.querySelector("path")
		?.getAttribute("d") ?? "";

const spline = (props: {
	level: () => number;
	frequencyData?: () => Uint8Array | null;
	paused?: boolean;
}) =>
	render(
		<MantineProvider>
			<LiveSpline
				level={props.level}
				frequencyData={props.frequencyData}
				tone="healthy"
				paused={!!props.paused}
			/>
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
	expect(pathD()).toBe(splinePath(targetOf(0.25), 0));
});

it("the level curve keeps soft and loud apart instead of filling at a whisper", () => {
	expect(targetOf(0)).toBe(0);
	expect(targetOf(0.05)).toBeLessThan(0.2);
	expect(targetOf(0.2)).toBeGreaterThan(targetOf(0.05) * 2);
	expect(targetOf(0.5)).toBeGreaterThan(targetOf(0.2));
	expect(targetOf(2)).toBe(1);
});

it("the spectrum line is flat at zero, pinned at both ends, and inside the box", () => {
	expect(allYs(spectrumPath(new Float32Array(36))).every((y) => y === 12)).toBe(
		true,
	);
	const loud = spectrumPath(new Float32Array(36).fill(1));
	expect(loud.startsWith("M 0 12")).toBe(true);
	expect(loud.endsWith(" 130.0 12.0")).toBe(true);
	expect(allYs(loud).every((y) => y >= 1 && y <= 23)).toBe(true);
	expect(peak(loud)).toBeGreaterThanOrEqual(9.5);
});

it("reads bytes under the floor as nothing and scales the rest", () => {
	const out = new Float32Array(36);
	sampleSpectrum(band(90), out);
	expect(out.every((v) => v === 0)).toBe(true);
	sampleSpectrum(band(255), out);
	expect(out.every((v) => v === 1)).toBe(true);
	sampleSpectrum(new Uint8Array(0), out);
	expect(out.every((v) => v === 0)).toBe(true);
	// Interpolates between bins: halfway from 110 to 255 across the band.
	sampleSpectrum(new Uint8Array([110, 255]), out);
	expect(out[0]).toBe(0);
	expect(out[35]).toBe(1);
	expect(out[17]).toBeGreaterThan(0.4);
	expect(out[17]).toBeLessThan(0.6);
});

it("draws the spectrum when there is one: soft is a ripple, loud a tall peak", () => {
	const heights = [90, 150, 200, 250].map((byte) => {
		cleanup();
		spline({ frequencyData: () => band(byte), level: () => 0 });
		runFrames(30);
		return peak(pathD());
	});
	const [silent, soft, normal, loud] = heights;
	expect(silent).toBe(0);
	expect(soft).toBeGreaterThan(1.5);
	expect(soft).toBeLessThan(4.5);
	expect(normal).toBeGreaterThan(4.5);
	expect(normal).toBeLessThan(8.5);
	expect(loud).toBeGreaterThan(8.5);
	expect(loud).toBeLessThanOrEqual(11);
});

it("falls back to the level line while the spectrum is null", () => {
	spline({ frequencyData: () => null, level: () => 0.25 });
	runFrames(30);
	expect(pathD().includes(" C ")).toBe(false);
	expect(ys(pathD()).some((y) => Math.abs(y - 12) > 1)).toBe(true);
});

it("under reduced motion the spectrum jumps to its target every 250 ms", () => {
	reducedMotion = true;
	spline({ frequencyData: () => band(255), level: () => 0 });
	act(() => {
		vi.advanceTimersByTime(300);
	});
	expect(raf).not.toHaveBeenCalled();
	expect(pathD()).toBe(spectrumPath(new Float32Array(36).fill(1)));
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
