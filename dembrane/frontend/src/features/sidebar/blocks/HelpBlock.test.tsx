// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { Route, Routes } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import {
	type Call,
	fakeApi,
	renderAt,
	setupDom,
} from "@/features/support/testing";

vi.mock("@/components/release/ReleaseVideoModal", () => ({
	ReleaseVideoModal: () => null,
}));
vi.mock("@/features/sidebar/hooks/useHelpModals", () => ({
	useHelpModals: () => ({ openFeedback: () => {} }),
}));
vi.mock("@/features/sidebar/hooks/useSidebarView", () => ({
	useSidebarView: () => ({ backTo: "/o" }),
}));

const { HelpBlock } = await import("./HelpBlock");
const { RailProvider } = await import("../shell/rail");
const { HelpView } = await import("../views/HelpView");

beforeAll(setupDom);
afterEach(cleanup);

const helps = [
	["HelpBlock", HelpBlock],
	["HelpView", HelpView],
] as const;

const SUMMARY = "/v2/support/summary";
const asked = (calls: Call[]) => calls.filter((c) => c.path === SUMMARY);

function show(Help: () => ReactNode, answer: (c: Call) => unknown) {
	const calls = fakeApi(answer);
	renderAt(
		"/en-US/w/ws-a/projects",
		<Routes>
			<Route path="/:language/w/:workspaceId/projects" element={<Help />} />
			<Route path="/:language/support" element={<output>support</output>} />
		</Routes>,
	);
	return calls;
}

const support = () => screen.getByRole("button", { name: /^Support/ });

it.each(helps)(
	"%s shows how many tickets wait on the person beside Support",
	async (_, Help) => {
		show(Help, () => ({ waiting_on_you: 2 }));
		await waitFor(() => expect(within(support()).getByText("2")).toBeTruthy());
	},
);

it.each(helps)(
	"%s shows nothing beside Support when nothing waits",
	async (_, Help) => {
		const calls = show(Help, () => ({ waiting_on_you: 0 }));
		await waitFor(() => expect(asked(calls)).toHaveLength(1));
		await act(() => Promise.resolve());
		expect(support().textContent).toBe("Support");
	},
);

it.each(helps)(
	"%s never waits on the count: Support works before it answers and after it fails",
	async (_, Help) => {
		const calls = show(
			Help,
			() => new Response(JSON.stringify({ detail: "boom" }), { status: 500 }),
		);
		expect(support().textContent).toBe("Support");
		await waitFor(() => expect(asked(calls).length).toBeGreaterThan(0));
		fireEvent.click(support());
		expect(await screen.findByText("support")).toBeTruthy();
	},
);

it("asks again when the person comes back to the tab", async () => {
	let waiting = 1;
	show(HelpBlock, () => ({ waiting_on_you: waiting }));
	await waitFor(() => expect(within(support()).getByText("1")).toBeTruthy());
	waiting = 0;
	act(() => {
		window.dispatchEvent(new Event("visibilitychange"));
	});
	await waitFor(() => expect(support().textContent).toBe("Support"));
});

it("in the collapsed sidebar, a dot on Help says something waits until Help is opened", async () => {
	show(
		() => (
			<RailProvider inRail>
				<HelpBlock />
			</RailProvider>
		),
		() => ({ waiting_on_you: 2 }),
	);
	const help = screen.getByRole("button", { name: /^Help/ });
	await waitFor(() =>
		expect(within(help).getByTestId("rail-badge-dot")).toBeTruthy(),
	);
	fireEvent.click(help);
	expect(within(help).queryByTestId("rail-badge-dot")).toBeNull();
});

it("in the collapsed sidebar, no dot on Help when nothing waits", async () => {
	const calls = show(
		() => (
			<RailProvider inRail>
				<HelpBlock />
			</RailProvider>
		),
		() => ({ waiting_on_you: 0 }),
	);
	await waitFor(() => expect(asked(calls)).toHaveLength(1));
	await act(() => Promise.resolve());
	expect(screen.queryByTestId("rail-badge-dot")).toBeNull();
});
