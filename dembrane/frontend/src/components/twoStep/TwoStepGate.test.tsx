// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TwoStepOrg } from "./api";
import { TwoStepGate } from "./TwoStepGate";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({
		data: {
			is_staff: false,
			orgs: [
				{ id: "o1", name: "Harbour" },
				{ id: "o2", name: "Meadow" },
			],
		},
	}),
}));
vi.mock("@/hooks/useWorkspace", () => ({
	useWorkspace: () => ({ workspaces: [{ id: "w1", org_id: "o1" }] }),
}));
vi.mock("@/components/language/LanguagePicker", () => ({
	LanguagePicker: () => null,
}));
vi.mock("@/components/common/Logo", () => ({ Logo: () => null }));
vi.mock("@/components/common/Toaster", () => ({ Toaster: () => null }));

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = ((query: string) => ({
		addEventListener: () => {},
		addListener: () => {},
		dispatchEvent: () => false,
		matches: false,
		media: query,
		onchange: null,
		removeEventListener: () => {},
		removeListener: () => {},
	})) as unknown as typeof window.matchMedia;
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

const org = (over: Partial<TwoStepOrg> = {}): TwoStepOrg => ({
	name: "Harbour",
	org_id: "o1",
	provider: null,
	skips_allowed: 2,
	skips_left: 2,
	state: "setup",
	...over,
});

const answer = (orgs: TwoStepOrg[]) =>
	new Response(
		JSON.stringify({ account_set_up: false, has_password: true, orgs }),
		{ headers: { "Content-Type": "application/json" } },
	);

/** The gate at a path, for someone who stands in Harbour as given. */
function show(path: string, asked: TwoStepOrg) {
	const calls: string[] = [];
	let standing = asked;
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url.replace(/^.*\/v2\//, ""));
			if (url.endsWith("/skip"))
				standing = { ...asked, skips_left: 1, state: "skipped" };
			return answer([standing]);
		}),
	);
	render(
		<QueryClientProvider client={new QueryClient()}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[path]}>
						<TwoStepGate>
							<p>the organisation</p>
						</TwoStepGate>
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
}

describe("the two-step gate", () => {
	it("offers setup with the skips left, and a skip opens the organisation", async () => {
		const calls = show("/w/w1/home", org());
		expect(
			(await screen.findByTestId("two-step-skips-left")).textContent,
		).toContain("2 more times");
		expect(screen.queryByText("the organisation")).toBeNull();
		fireEvent.click(screen.getByTestId("two-step-skip"));
		await screen.findByText("the organisation");
		expect(calls).toContain("me/two-step/skip");
	});

	it("has no skip once they are used up, and leads to the other organisations", async () => {
		show("/o/o1/overview", org({ skips_left: 0 }));
		await screen.findByTestId("two-step-screen");
		expect(screen.queryByTestId("two-step-skip")).toBeNull();
		expect(screen.getByTestId("two-step-open-other").textContent).toBe(
			"Open Meadow",
		);
		expect(screen.getByTestId("two-step-account")).toBeTruthy();
		expect(screen.getByTestId("two-step-help")).toBeTruthy();
		expect(screen.queryByText("the organisation")).toBeNull();
	});

	it("leaves another organisation and the person's own pages open", async () => {
		for (const path of ["/o/o2/overview", "/settings", "/support"]) {
			const calls = show(path, org({ skips_left: 0 }));
			await vi.waitFor(() => expect(calls).toContain("me/two-step"));
			await new Promise((r) => setTimeout(r, 20));
			expect(screen.getByText("the organisation")).toBeTruthy();
			expect(screen.queryByTestId("two-step-screen")).toBeNull();
			cleanup();
		}
	});
});
