// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { readTrail, setTrailUser, TRAIL_KEY } from "@/lib/trail";
import { presentError } from "./present";
import { ApiRequestError } from "./read";
import { recentError } from "./recent";

const notFound = new ApiRequestError(404, {
	action: "none",
	code: "support.ticket_not_found",
	detail: "Ticket not found",
});
const T0 = new Date("2026-11-24T10:00:00.000Z");

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia ??= (() => ({
		addEventListener: () => {},
		matches: false,
		removeEventListener: () => {},
	})) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	setTrailUser(null);
	localStorage.clear();
	cleanup();
	act(() => i18n.activate("en-US"));
	vi.useRealTimers();
});

it("remembers the last error shown, by code and time, for 30 minutes", async () => {
	await presentError(notFound, i18n);
	expect(recentError()).toEqual({
		at: "2026-11-24T10:00:00.000Z",
		code: "support.ticket_not_found",
	});
	vi.setSystemTime(new Date(T0.getTime() + 30 * 60_000));
	expect(recentError()?.code).toBe("support.ticket_not_found");
	vi.setSystemTime(new Date(T0.getTime() + 30 * 60_000 + 1));
	expect(recentError()).toBeNull();
});

it("names an error without a code by its status, or as a network failure", async () => {
	await presentError(new ApiRequestError(502, null), i18n);
	expect(recentError()?.code).toBe("http_502");
	await presentError(new TypeError("Failed to fetch"), i18n);
	expect(recentError()?.code).toBe("network");
});

it("keeps the last API error when something that is not one is shown", async () => {
	await presentError(notFound, i18n);
	await presentError(new Error("boom"), i18n);
	expect(recentError()?.code).toBe("support.ticket_not_found");
});

it("forgets the last error when someone signs in or out", async () => {
	await presentError(notFound, i18n);
	emitAuthCacheBoundary();
	expect(recentError()).toBeNull();
});

it("keeps the time an error notice was first shown when the language changes", async () => {
	i18n.load("nl-NL", {});
	render(
		createElement(
			I18nProvider,
			{ i18n },
			createElement(
				MantineProvider,
				{ env: "test" },
				createElement(ErrorNotice, { error: notFound }),
			),
		),
	);
	await screen.findByRole("alert");
	vi.setSystemTime(new Date(T0.getTime() + 10 * 60_000));
	act(() => i18n.activate("nl-NL"));
	await screen.findByRole("alert");
	expect(recentError()?.at).toBe("2026-11-24T10:00:00.000Z");
});

it("keeps the last 3 errors shown, with the page each was shown on, in the trail", async () => {
	setTrailUser("u1");
	window.history.replaceState(null, "", "/en-US/w/ws/projects/p/home");
	for (const status of [500, 502, 503, 504])
		await presentError(new ApiRequestError(status, null), i18n);
	expect(readTrail()?.errors).toEqual(
		["http_502", "http_503", "http_504"].map((code) => ({
			at: "2026-11-24T10:00:00.000Z",
			code,
			path: "/w/ws/projects/p/home",
		})),
	);
});

it("names an error shown in another tab as the last error here", async () => {
	setTrailUser("u1");
	await presentError(notFound, i18n);
	const later = new Date(T0.getTime() + 60_000);
	localStorage.setItem(
		TRAIL_KEY,
		JSON.stringify({
			errors: [{ at: later.getTime(), code: "other.tab", path: "/w/x" }],
			pages: [],
			user: "u1",
		}),
	);
	vi.setSystemTime(new Date(T0.getTime() + 2 * 60_000));
	expect(recentError()).toEqual({ at: later.toISOString(), code: "other.tab" });
});

it("still names the last error when storage is blocked", async () => {
	setTrailUser("u1");
	const blocked = vi
		.spyOn(Storage.prototype, "getItem")
		.mockImplementation(() => {
			throw new DOMException("blocked", "SecurityError");
		});
	await presentError(notFound, i18n);
	expect(recentError()?.code).toBe("support.ticket_not_found");
	blocked.mockRestore();
});
