// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useMicSilence } from "./useMicSilence";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const advance = (ms: number) =>
	act(() => {
		vi.advanceTimersByTime(ms);
	});

it("a pause in the conversation is not a dead microphone; eight seconds of nothing is", () => {
	const { result } = renderHook(() => useMicSilence(() => 0, false));
	advance(4000);
	expect(result.current).toBe(false);
	advance(5000);
	expect(result.current).toBe(true);
});

it("any sound clears it at once, and the count starts again", () => {
	let level = 0;
	const { result } = renderHook(() => useMicSilence(() => level, false));
	advance(9000);
	expect(result.current).toBe(true);
	level = 0.5;
	advance(100);
	expect(result.current).toBe(false);
	level = 0;
	advance(7000);
	expect(result.current).toBe(false);
	advance(2000);
	expect(result.current).toBe(true);
});

it("polls the level without ever resetting it", () => {
	const peek = vi.fn(() => 0.25);
	renderHook(() => useMicSilence(peek, false));
	advance(1000);
	expect(peek).toHaveBeenCalled();
	expect(peek.mock.results.every((r) => r.value === 0.25)).toBe(true);
});

it("a pause resets the count and is never silence", () => {
	const peek = vi.fn(() => 0);
	const { result, rerender } = renderHook(
		({ paused }) => useMicSilence(peek, paused),
		{ initialProps: { paused: false } },
	);
	advance(6000);
	rerender({ paused: true });
	advance(20000);
	expect(result.current).toBe(false);
	rerender({ paused: false });
	advance(6000);
	expect(result.current).toBe(false);
	advance(3000);
	expect(result.current).toBe(true);
});

it("with no meter it reports nothing", () => {
	const { result } = renderHook(() => useMicSilence(undefined, false));
	advance(20000);
	expect(result.current).toBe(false);
});

it("never labels an interrupted meter as a muted microphone", () => {
	const { result } = renderHook(() => useMicSilence(() => null, false));
	advance(20000);
	expect(result.current).toBe(false);
});
