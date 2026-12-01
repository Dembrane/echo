// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { useAuthenticated } from "@/components/auth/hooks";
import { clearTimedOut, watchFetchForTimeouts } from "@/lib/sessionTimeout";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));

afterEach(() => {
	cleanup();
	clearTimedOut();
	vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status });

const Page = () => {
	useAuthenticated(true);
	return null;
};

const Address = () => <p data-testid="address">{useLocation().search}</p>;

// A page load asks several things at once. The session check can be told the session is
// gone before the request that ended it hears why.
it("the log in page says why even when the session check is answered first", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith("/auth/get-session")) return json(200, null);
			if (url.endsWith("/v2/me")) {
				await new Promise((resolve) => setTimeout(resolve, 100));
				return json(401, {
					code: "session.timed_out",
					params: { reason: "idle" },
				});
			}
			return json(200, {});
		}),
	);
	const unwatch = watchFetchForTimeouts();
	void fetch("/api/v2/me");
	render(
		<QueryClientProvider client={new QueryClient()}>
			<MemoryRouter initialEntries={["/projects"]}>
				<Routes>
					<Route path="/projects" element={<Page />} />
					<Route path="*" element={<Address />} />
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
	expect((await screen.findByTestId("address")).textContent).toContain(
		"reason=idle_timeout",
	);
	unwatch();
});
