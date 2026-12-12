// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { AcceptInviteRoute } from "./AcceptInviteRoute";

const navigate = vi.fn();
let signedIn = true;

vi.mock("@/hooks/useI18nNavigate", () => ({
	useI18nNavigate: () => navigate,
}));

vi.mock("@/components/auth/hooks", () => ({
	useAuthenticated: () => ({ isAuthenticated: signedIn, loading: false }),
	useCurrentUser: () => ({ data: { email: "invitee@example.org" } }),
	useLogoutMutation: () => ({ isPending: false, mutate: () => {} }),
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
	window.matchMedia =
		window.matchMedia ||
		((query: string) => ({
			addEventListener: () => {},
			addListener: () => {},
			dispatchEvent: () => false,
			matches: false,
			media: query,
			onchange: null,
			removeEventListener: () => {},
			removeListener: () => {},
		}));
});

afterEach(() => {
	cleanup();
	navigate.mockReset();
	signedIn = true;
	vi.unstubAllGlobals();
});

const stubByHash = (status: number, body: unknown) =>
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(JSON.stringify(body), { status })),
	);

const renderRoute = () =>
	render(
		<I18nProvider i18n={i18n}>
			<MantineProvider>
				<QueryClientProvider
					client={
						new QueryClient({ defaultOptions: { queries: { retry: false } } })
					}
				>
					<MemoryRouter
						initialEntries={[
							"/invite/accept?h=abc&iss=Spoof&role=owner&ws=Fake&email=invitee%40example.org",
						]}
					>
						<AcceptInviteRoute />
					</MemoryRouter>
				</QueryClientProvider>
			</MantineProvider>
		</I18nProvider>,
	);

it("sends a signed-in user who has not onboarded to onboarding", async () => {
	stubByHash(403, { code: "access.not_onboarded" });
	renderRoute();

	await waitFor(() =>
		expect(navigate).toHaveBeenCalledWith("/onboarding", { replace: true }),
	);
	expect(
		screen.queryByText("This invite link isn't valid for this account"),
	).toBeNull();
});

it("still says not valid when the invite is not found", async () => {
	stubByHash(200, { status: "not_found" });
	renderRoute();

	expect(
		await screen.findByText("This invite link isn't valid for this account"),
	).toBeTruthy();
	expect(navigate).not.toHaveBeenCalled();
});

const pending = {
	expires_at: "2026-12-17T14:00:00.000Z",
	org_id: "org",
	org_name: "Town",
	role: "billing",
	status: "pending",
	type: "org",
};

it("offers the exact Members role and its consequences after joining the room first", async () => {
	stubByHash(200, { ...pending, current_role: "member", is_member: true });
	renderRoute();
	const accept = await screen.findByRole("button", {
		name: "Accept Billing role",
	});
	expect(screen.getByText(/2026-12-17 14:00 UTC/)).toBeTruthy();
	expect(screen.getByText(/lose access to workspaces/i)).toBeTruthy();
	expect(screen.queryByText(/Spoof|Fake|owner/i)).toBeNull();
	fireEvent.click(accept);
	await waitFor(() =>
		expect(fetch).toHaveBeenCalledWith(
			expect.stringContaining("/accept-by-hash"),
			expect.objectContaining({
				body: JSON.stringify({ claimed_role: "billing", hash: "abc" }),
			}),
		),
	);
});

it.each(["billing", "admin"])(
	"does not offer a redundant or lower role to %s",
	async (current_role) => {
		stubByHash(200, { ...pending, current_role, is_member: true });
		renderRoute();
		expect(await screen.findByText(/already in Town/)).toBeTruthy();
		expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
	},
);

it("never displays untrusted URL details on a closed link", async () => {
	stubByHash(200, { status: "expired" });
	renderRoute();
	expect(await screen.findByText("This invite has expired")).toBeTruthy();
	expect(screen.queryByText(/Spoof|Fake|owner/i)).toBeNull();
	expect(document.title).not.toContain("Fake");
});

it.each([true, false])(
	"lets a visitor retry a failed lookup without starting signup or showing a revoked link (signed in %s)",
	async (auth) => {
		signedIn = auth;
		vi.stubGlobal(
			"fetch",
			vi
				.fn()
				.mockResolvedValueOnce(new Response("", { status: 503 }))
				.mockResolvedValueOnce(Response.json({ ...pending, is_member: false })),
		);
		renderRoute();
		const retry = await screen.findByRole("button", { name: "Try again" });
		expect(
			screen.queryByText(
				/no longer valid|isn't valid|Create an account to join/,
			),
		).toBeNull();
		fireEvent.click(retry);
		expect(await screen.findByText(/2026-12-17 14:00 UTC/)).toBeTruthy();
		expect(
			screen.getByRole("button", {
				name: auth ? "Accept and join" : "Create an account to join",
			}),
		).toBeTruthy();
	},
);
