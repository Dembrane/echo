// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readTrail, setTrailUser } from "@/lib/trail";

const me = vi.hoisted(() => ({ id: "u1" as string | null }));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: ({ enabled }: { enabled: boolean }) => ({
		data: enabled && me.id ? { directus_user_id: me.id } : undefined,
	}),
}));

const { useTrailRecorder } = await import("./trail");

function Recorder({ signedIn }: { signedIn: boolean }) {
	useTrailRecorder(signedIn);
	return null;
}

const mount = (signedIn: boolean, at: string) => {
	const router = createMemoryRouter(
		[{ element: <Recorder signedIn={signedIn} />, path: "*" }],
		{ initialEntries: [at] },
	);
	render(<RouterProvider router={router} />);
	return router;
};
const paths = () => readTrail()?.pages.map((p) => p.path) ?? [];

let clock = Date.parse("2026-11-24T10:00:00.000Z");
// Each visit a few seconds after the last, so none reads as a redirect.
const later = () => {
	clock += 5000;
	vi.setSystemTime(clock);
};
beforeEach(() => {
	me.id = "u1";
	localStorage.clear();
	vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["Date"] });
	later();
});
afterEach(() => {
	cleanup();
	setTrailUser(null);
	vi.useRealTimers();
});

it("records each page the signed-in person opens, skipping Support", async () => {
	const router = mount(true, "/en-US/w/ws/projects/p/home");
	for (const to of [
		"/en-US/w/ws/projects/p/conversations/c?x=1",
		"/en-US/support",
		"/en-US/settings/account#top",
	]) {
		later();
		await act(() => router.navigate(to));
	}
	expect(paths()).toEqual([
		"/w/ws/projects/p/home",
		"/w/ws/projects/p/conversations/c",
		"/settings/account",
	]);
});

it("records nothing while signed out", async () => {
	// Pages that would be recorded for someone signed in.
	const router = mount(false, "/en-US/w/ws/home");
	later();
	await act(() => router.navigate("/en-US/w/ws/projects/p/home"));
	setTrailUser("u1");
	expect(readTrail()).toBeNull();
});

it("drops the trail of whoever used this browser before", () => {
	me.id = "u2";
	localStorage.setItem(
		"dembrane.support.trail",
		JSON.stringify({
			errors: [],
			pages: [{ at: Date.now(), path: "/theirs" }],
			user: "u1",
		}),
	);
	mount(true, "/en-US/w/ws/home");
	expect(paths()).toEqual(["/w/ws/home"]);
});
