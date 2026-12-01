// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	holdActive,
	noteActivity,
	startActivityTracker,
} from "./sessionActivity";

describe("startActivityTracker", () => {
	const ping = vi.fn();
	let tracker: ReturnType<typeof startActivityTracker>;
	const key = () => window.dispatchEvent(new Event("keydown"));
	const move = (screenX: number) =>
		window.dispatchEvent(new MouseEvent("pointermove", { screenX }));
	const seconds = (n: number) => vi.advanceTimersByTime(n * 1000);

	beforeEach(() => {
		vi.useFakeTimers({ now: new Date("2026-03-02T12:00:00Z") });
		ping.mockClear();
		tracker = startActivityTracker({ ping });
	});

	afterEach(() => {
		tracker.stop();
		vi.useRealTimers();
	});

	it("stays silent without input, whatever else the page does", () => {
		window.dispatchEvent(new Event("scroll"));
		window.dispatchEvent(new Event("focus"));
		seconds(600);
		expect(ping).not.toHaveBeenCalled();
	});

	it("pings at once on the first input, then at most once a minute", () => {
		key();
		expect(ping).toHaveBeenCalledTimes(1);
		for (let i = 0; i < 59; i++) {
			seconds(1);
			key();
		}
		expect(ping).toHaveBeenCalledTimes(1);
		seconds(1);
		expect(ping).toHaveBeenCalledTimes(2);
	});

	it("counts the last input of a minute when it ends, and then goes quiet", () => {
		key();
		seconds(30);
		key();
		seconds(30);
		expect(ping).toHaveBeenCalledTimes(2);
		seconds(600);
		expect(ping).toHaveBeenCalledTimes(2);
	});

	it("ignores a pointer move that goes nowhere", () => {
		move(10);
		expect(ping).toHaveBeenCalledTimes(1);
		seconds(61);
		move(10);
		expect(ping).toHaveBeenCalledTimes(1);
		move(11);
		expect(ping).toHaveBeenCalledTimes(2);
	});

	it("counts coming back to the tab", () => {
		const visibility = vi.spyOn(document, "visibilityState", "get");
		visibility.mockReturnValue("hidden");
		document.dispatchEvent(new Event("visibilitychange"));
		expect(ping).not.toHaveBeenCalled();
		visibility.mockReturnValue("visible");
		document.dispatchEvent(new Event("visibilitychange"));
		expect(ping).toHaveBeenCalledTimes(1);
		visibility.mockRestore();
	});

	it("leaves it to another tab that has just pinged", () => {
		tracker.heard({ at: Date.now(), inputAt: Date.now() });
		seconds(1);
		key();
		expect(ping).not.toHaveBeenCalled();
		seconds(59);
		expect(ping).toHaveBeenCalledTimes(1);
	});

	it("does not repeat input another tab has since reported", () => {
		key();
		seconds(10);
		key();
		seconds(10);
		tracker.heard({ at: Date.now(), inputAt: Date.now() });
		seconds(600);
		expect(ping).toHaveBeenCalledTimes(1);
	});

	it("says how long ago the input it reports was", () => {
		key();
		expect(ping).toHaveBeenLastCalledWith(0);
		seconds(45);
		key();
		seconds(15);
		expect(ping).toHaveBeenLastCalledWith(15_000);
	});

	it("reports input that another tab's older ping did not cover", () => {
		key();
		seconds(30);
		key();
		seconds(10);
		tracker.heard({ at: Date.now(), inputAt: Date.now() - 20_000 });
		seconds(20);
		expect(ping).toHaveBeenCalledTimes(2);
		expect(ping).toHaveBeenLastCalledWith(30_000);
	});

	it("keeps back input too old to report truthfully", () => {
		key();
		seconds(30);
		key();
		// The computer sleeps: the clock moves on before the waiting ping runs.
		vi.setSystemTime(Date.now() + 30 * 60_000);
		seconds(600);
		expect(ping).toHaveBeenCalledTimes(1);
		key();
		expect(ping).toHaveBeenLastCalledWith(0);
	});

	it("sends one ping for a press that asks to stay signed in", () => {
		window.dispatchEvent(new Event("pointerdown"));
		tracker.pingNow();
		expect(ping).toHaveBeenCalledTimes(1);
		seconds(6);
		tracker.pingNow();
		expect(ping).toHaveBeenCalledTimes(2);
	});

	it("keeps pinging while an upload or recording runs", () => {
		const release = holdActive();
		expect(ping).toHaveBeenCalledTimes(1);
		seconds(180);
		expect(ping).toHaveBeenCalledTimes(4);
		seconds(30);
		release();
		seconds(30);
		expect(ping).toHaveBeenCalledTimes(5);
		seconds(600);
		expect(ping).toHaveBeenCalledTimes(5);
	});

	it("counts once something done where the page sees no input", () => {
		noteActivity();
		expect(ping).toHaveBeenCalledTimes(1);
		seconds(600);
		expect(ping).toHaveBeenCalledTimes(1);
	});

	it("stops listening when stopped", () => {
		tracker.stop();
		key();
		expect(ping).not.toHaveBeenCalled();
	});
});
