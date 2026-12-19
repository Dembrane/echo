// @vitest-environment jsdom
import { createHash, webcrypto } from "node:crypto";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	PARTICIPANT_TOKEN_HEADER,
	setParticipantToken,
} from "@/lib/participantToken";
import { CardVisible } from "./cardVisibility";
import { recordVisit, useCardVisit, useResumeVisits } from "./useCardVisit";
import { resumeVisits } from "./visitQueue";

const sent = vi.fn(
	async (_url: string, _args: RequestInit) =>
		new Response(null, { status: 204 }),
);
const events = () =>
	sent.mock.calls.map(([, args]) => JSON.parse(String(args.body)));
const card = {
	source: "ai",
	text: "Which service matters most?",
	type: "explore",
} as const;

beforeEach(() => {
	sessionStorage.clear();
	sent.mockClear();
	vi.stubGlobal("crypto", webcrypto);
	vi.stubGlobal("fetch", sent);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("only records completed visits and closes the specific card on exit, even with effect replays", async () => {
	setParticipantToken("order", "secret");
	const { result, rerender, unmount } = renderHook(
		({ key }: { key: string | null }) =>
			useCardVisit("order", key, key ? { ...card } : null),
		{ initialProps: { key: null as string | null }, wrapper: StrictMode },
	);
	expect(events()).toHaveLength(0);
	rerender({ key: "one" });
	rerender({ key: "one" });
	act(() => result.current("good"));
	rerender({ key: "two" });
	unmount();
	await waitFor(() => expect(events()).toHaveLength(5));
	const history = events();
	expect(history.map((e) => e.data.type)).toEqual([
		"explore",
		"rating",
		"left",
		"explore",
		"left",
	]);
	expect(history[0].data).toEqual({
		fingerprint: createHash("sha256").update(card.text).digest("hex"),
		source: "ai",
		type: "explore",
	});
	expect(history[1].data.visit).toBe(history[0].event_id);
	expect(history[2].data.visit).toBe(history[0].event_id);
	expect(history[4].data.visit).toBe(history[3].event_id);
	expect(history[0].event_id).not.toBe(history[3].event_id);
	expect(sent.mock.calls[0][1].headers).toHaveProperty(
		PARTICIPANT_TOKEN_HEADER,
		"secret",
	);
	expect(JSON.stringify(history)).not.toContain(card.text);
});

it("leaves hidden or prefetched cards out and starts a fresh interval after returning", async () => {
	const visibility = vi
		.spyOn(document, "visibilityState", "get")
		.mockReturnValue("hidden");
	setParticipantToken("hidden", "token");
	const { unmount } = renderHook(
		() =>
			useCardVisit("hidden", "v1", { item_id: "title", rev: 1, type: "shown" }),
		{ wrapper: StrictMode },
	);
	expect(events()).toHaveLength(0);
	for (const state of ["visible", "hidden", "visible"] as const) {
		visibility.mockReturnValue(state);
		document.dispatchEvent(new Event("visibilitychange"));
	}
	unmount();
	await waitFor(() =>
		expect(events().map((e) => e.data.type)).toEqual([
			"shown",
			"left",
			"shown",
			"left",
		]),
	);
	expect(events()[0].data).toMatchObject({ item_id: "title", rev: 1 });
});

it("ends the current card visit while the agenda covers the deck", async () => {
	setParticipantToken("agenda", "token");
	let visible = true;
	const { unmount, rerender } = renderHook(
		() => useCardVisit("agenda", "v1", card),
		{
			wrapper: ({ children }: { children: ReactNode }) =>
				createElement(CardVisible.Provider, { value: visible }, children),
		},
	);
	visible = false;
	rerender();
	rerender();
	await waitFor(() =>
		expect(events().map((e) => e.data.type)).toEqual(["explore", "left"]),
	);
	visible = true;
	rerender();
	unmount();
	await waitFor(() =>
		expect(events().map((e) => e.data.type)).toEqual([
			"explore",
			"left",
			"explore",
			"left",
		]),
	);
	expect(events()[2].event_id).not.toBe(events()[0].event_id);
});

it("holds an offline rating behind its visit without storing the question or token and resumes once", async () => {
	const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
	setParticipantToken("offline", "private-key");
	const { unmount } = renderHook(() => useResumeVisits("offline"));
	const visit = recordVisit("offline", card);
	if (!visit) throw new Error("Missing visit");
	recordVisit("offline", { rating: "bad", type: "rating", visit });
	const stored = () => sessionStorage.getItem("portal:visits:offline");
	await waitFor(() => expect(JSON.parse(stored() ?? "[]")).toHaveLength(2));
	expect(stored()).not.toContain(card.text);
	expect(stored()).not.toContain("private-key");
	expect(events()).toHaveLength(0);
	online.mockReturnValue(true);
	window.dispatchEvent(new Event("online"));
	resumeVisits("offline");
	await waitFor(() => expect(stored()).toBeNull());
	expect(events().map((e) => e.data.type)).toEqual(["explore", "rating"]);
	expect(events()[1].data.visit).toBe(visit);
	unmount();
});

it("does not use a dashboard session or a different conversation's token", async () => {
	setParticipantToken("other", "token");
	expect(recordVisit("no-token", card)).toBeNull();
	expect(recordVisit(undefined, card)).toBeNull();
	expect(sent).not.toHaveBeenCalled();
});
