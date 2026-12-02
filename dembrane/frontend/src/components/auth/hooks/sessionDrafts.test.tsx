// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { emitAuthCacheBoundary } from "@/lib/authCacheBoundary";
import { keepDraft, readDraft } from "@/lib/drafts";
import { useAuthenticated, useLoginMutation, useLogoutMutation } from ".";

vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => vi.fn() }));
vi.mock("@posthog/react", () => ({ usePostHog: () => null }));

const ANNA = "0199a1bd-0000-7000-8000-00000000a001";
const BEN = "0199a1bd-0000-7000-8000-00000000b001";
const question = { fields: { subject: "Upload stuck" }, id: "d1", images: 0 };

// The auth server and /v2/me as the browser meets them; `who` is whoever signs in.
function serve(who: { me: string | null; session: boolean }) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			const path = new URL(url, "http://localhost").pathname;
			if (path.endsWith("/get-session"))
				return Response.json(who.session ? { session: {} } : null);
			if (path.endsWith("/v2/me"))
				return who.me
					? Response.json({ directus_user_id: who.me })
					: new Response(null, { status: 401 });
			return Response.json({});
		}),
	);
}

const wrapper = ({ children }: { children: ReactNode }) => (
	<QueryClientProvider client={new QueryClient()}>
		<MemoryRouter>{children}</MemoryRouter>
	</QueryClientProvider>
);

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	emitAuthCacheBoundary();
	sessionStorage.clear();
});

it("a session that runs out keeps the ask box, and signing back in brings it back", async () => {
	keepDraft(ANNA, "ask", question);
	serve({ me: null, session: false });
	renderHook(() => useAuthenticated(true), { wrapper });
	await waitFor(() => expect(fetch).toHaveBeenCalledWith(
		expect.stringContaining("/sign-out"),
		expect.anything(),
	));
	expect(readDraft(ANNA, "ask")?.fields.subject).toBe("Upload stuck");

	serve({ me: ANNA, session: true });
	const login = renderHook(() => useLoginMutation(), { wrapper });
	await act(() =>
		login.result.current.mutateAsync({ email: "anna@x.nl", password: "pw" }),
	);
	expect(readDraft(ANNA, "ask")?.fields.subject).toBe("Upload stuck");
});

it("signing in as someone else drops the last person's drafts", async () => {
	keepDraft(ANNA, "ask", question);
	serve({ me: BEN, session: true });
	const login = renderHook(() => useLoginMutation(), { wrapper });
	await act(() =>
		login.result.current.mutateAsync({ email: "ben@x.nl", password: "pw" }),
	);
	expect(readDraft(ANNA, "ask")).toBeNull();
});

it("signing out forgets every draft in this tab", async () => {
	keepDraft(ANNA, "ask", question);
	serve({ me: ANNA, session: true });
	const logout = renderHook(() => useLogoutMutation(), { wrapper });
	await act(() => logout.result.current.mutateAsync({ doRedirect: false }));
	expect(readDraft(ANNA, "ask")).toBeNull();
});
