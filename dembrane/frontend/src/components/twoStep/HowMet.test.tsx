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
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SignInState } from "@/components/organisation/microsoft/useSignIn";
import type { OrgTwoStep, TwoStepMember } from "./api";
import { OrgTwoStepCard } from "./OrgTwoStepCard";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));
vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "en-US" }),
}));
vi.mock("@/hooks/useV2Me", () => ({
	useV2Me: () => ({
		data: {
			email: "owner@example.org",
			orgs: [{ id: "o1", name: "Harbour", role: "owner" }],
		},
	}),
}));

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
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
	if (!globalThis.ResizeObserver) {
		globalThis.ResizeObserver = class {
			disconnect() {}
			observe() {}
			unobserve() {}
		} as unknown as typeof ResizeObserver;
	}
});

afterEach(() => {
	cleanup();
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

interface Server {
	required?: boolean;
	/** No Microsoft connection at all. */
	connected?: boolean;
	only?: boolean;
	verified?: boolean;
	tested?: boolean;
	confirmed?: boolean;
	tokenSays?: boolean;
	backup?: boolean;
	members?: TwoStepMember[];
}

const member = (over: Partial<TwoStepMember> = {}): TwoStepMember => ({
	email: "sam@example.org",
	name: "Sam",
	resettable: true,
	role: "member",
	skips_left: null,
	status: "app",
	user_id: "u1",
	...over,
});

const twoStep = (s: Server): OrgTwoStep => ({
	confirm_word: "Harbour",
	lacking: 0,
	me: { meets: true, set_up: true },
	members: s.members ?? [],
	providers: [
		{
			confirmed: s.confirmed
				? { at: "2026-12-01T09:00:00.000Z", by_name: "Ada" }
				: null,
			connected: s.connected !== false,
			only: s.only === true,
			provider: "microsoft",
			token_says: s.tokenSays === true,
		},
	],
	required: s.required !== false,
	skips_allowed: 2,
});

const signIn = (s: Server): SignInState => {
	const verified = s.verified !== false;
	const tested = s.tested !== false;
	return {
		confirm_word: verified ? "example.org" : null,
		connection:
			s.connected === false
				? null
				: {
						client_id: "c",
						enforced: s.only === true,
						entered_by_link_at: null,
						last_error: null,
						last_tested_at: tested ? "2026-12-01T09:00:00.000Z" : null,
						last_tested_by: tested ? "Ada" : null,
						owners_keep_password: s.backup !== false,
						secret_expires_on: null,
						secret_last4: "0001",
						secret_state: "ok",
						status: tested ? "ok" : "untested",
						tenant_id: "t",
					},
		domains: [
			{
				check_stopped: false,
				check_until: null,
				domain: "example.org",
				id: "d1",
				last_checked_at: null,
				record_name: "_dembrane.example.org",
				record_value: "v",
				verified,
			},
		],
		enforce: {
			allowed: verified && tested,
			needs_domain: !verified,
			needs_test: !tested,
		},
		redirect_uri: "https://api.example.org/callback",
		setup: null,
	};
};

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

type Call = { method: string; path: string; body: unknown };
type Answer = (call: Call) => Response | undefined;

/** The card over a server that holds `server`; a change to the requirement is kept. */
const show = (server: Server, answer: Answer = () => undefined) => {
	const calls: Call[] = [];
	const now = { ...server };
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const call = {
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method ?? "GET",
				path: String(input).replace(/^.*\/api/, ""),
			};
			calls.push(call);
			const answered = answer(call);
			if (answered) return answered;
			const p = call.path;
			if (p.endsWith("/me/session"))
				return json(200, { email: "owner@example.org", recent_sign_in: true });
			if (p.endsWith("/auth/get-session"))
				return json(200, { session: {}, user: {} });
			if (p.endsWith("/me/two-step"))
				return json(200, { account_set_up: true, codes_due: false, orgs: [] });
			if (p.endsWith("/sign-in/impact"))
				return json(200, {
					accounts: 4,
					domains: ["example.org"],
					outside_organisation: 1,
					you_keep_password: false,
				});
			if (p.endsWith("/sign-in/enforce")) {
				const body = call.body as { enforced?: boolean };
				if (body.enforced !== undefined) now.only = body.enforced;
				else now.backup = true;
				return json(200, signIn(now));
			}
			if (p.endsWith("/sign-in")) return json(200, signIn(now));
			if (p.endsWith("/two-step")) return json(200, twoStep(now));
			return json(404, {});
		}),
	);
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={["/o/o1/settings/security/sign-in"]}>
						<OrgTwoStepCard orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
};

const radio = async (name: string) =>
	(await screen.findByRole("radio", { name })) as HTMLInputElement;
const changes = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

describe("how members meet required two-step sign-in", () => {
	it("without a connection, offers an authenticator app and the way to set Microsoft up", async () => {
		show({ connected: false });
		const link = await screen.findByRole("link", {
			name: "Set up Microsoft sign-in to require it",
		});
		expect(link.getAttribute("href")).toMatch(/\/sign-in\/setup$/);
		screen.getByText("Authenticator app, with recovery codes.");
		expect(screen.queryByRole("radio")).toBeNull();
	});

	it("says what is missing before Microsoft only can be chosen", async () => {
		show({ tested: false, verified: false });
		expect((await radio("Microsoft only")).disabled).toBe(true);
		expect(screen.getByTestId("two-step-only-blocked").textContent).toBe(
			"For Microsoft only, first verify a domain." +
				"For Microsoft only, first test the sign-in yourself." +
				"For Microsoft only, first confirm below that your Microsoft requires two-step sign-in.",
		);
		expect((await radio("Authenticator app or Microsoft")).checked).toBe(true);
	});

	it("does not count Microsoft as two-step by itself", async () => {
		show({});
		expect((await radio("Microsoft only")).disabled).toBe(true);
		expect(screen.getByTestId("two-step-only-blocked").textContent).toBe(
			"For Microsoft only, first confirm below that your Microsoft requires two-step sign-in.",
		);
	});

	it.each([
		["the admin's confirmation", { confirmed: true }],
		["the test login's token", { tokenSays: true }],
	])("takes %s as grounds", async (_, grounds) => {
		show(grounds);
		expect((await radio("Microsoft only")).disabled).toBe(false);
		expect(screen.queryByTestId("two-step-only-blocked")).toBeNull();
	});

	it("names who it reaches, then requires Microsoft through the same call", async () => {
		const calls = show({ confirmed: true });
		fireEvent.click(await radio("Microsoft only"));
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("4 accounts");
		expect(changes(calls)).toEqual([]);
		fireEvent.click(screen.getByTestId("sso-impact-confirm"));
		await screen.findByTestId("two-step-only");
		expect(changes(calls)).toMatchObject([
			{ body: { enforced: true }, path: "/v2/orgs/o1/sign-in/enforce" },
		]);
		screen.getByText(
			"Members with another email address use an authenticator app.",
		);
	});

	it("goes back only with the domain typed out", async () => {
		const calls = show({ confirmed: true, only: true });
		fireEvent.click(await radio("Authenticator app or Microsoft"));
		const typed = await screen.findByTestId("risky-typed");
		fireEvent.change(typed, { target: { value: "example.org" } });
		await waitFor(() =>
			expect(
				(screen.getByTestId("risky-confirm") as HTMLButtonElement).disabled,
			).toBe(false),
		);
		fireEvent.click(screen.getByTestId("risky-confirm"));
		await waitFor(() =>
			expect(changes(calls)).toMatchObject([
				{ body: { confirm: "example.org", enforced: false } },
			]),
		);
	});

	it("shows Microsoft already required without the two-step requirement as it is", async () => {
		show({ only: true, required: false });
		await screen.findByText("Microsoft sign-in is required");
		expect(
			(screen.getByTestId("two-step-required") as HTMLInputElement).checked,
		).toBe(false);
		expect(screen.queryByRole("radio")).toBeNull();
		expect(screen.queryByText(/use an authenticator app/)).toBeNull();
		screen.getByText(
			"Owners with two-step sign-in can still use their password",
		);
	});

	it("says a code is asked too where Microsoft only has no grounds", async () => {
		show({ only: true });
		await screen.findByText(
			/Members are asked for an authenticator code too, until you confirm below/,
		);
	});

	it("turns the owners' backup on in one step", async () => {
		const calls = show({ backup: false, confirmed: true, only: true });
		fireEvent.click(
			await screen.findByLabelText(
				"Owners with two-step sign-in can still use their password",
			),
		);
		await waitFor(() =>
			expect(changes(calls)).toMatchObject([
				{ body: { owners_keep_password: true } },
			]),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("offers Reset only for someone no other organisation shares", async () => {
		show({
			members: [
				member(),
				member({
					email: "lena@example.org",
					name: "Lena",
					resettable: false,
					user_id: "u2",
				}),
			],
		});
		await screen.findByText("Lena");
		expect(screen.getAllByTestId("two-step-reset")).toHaveLength(1);
		const rows = screen.getAllByTestId("two-step-member");
		expect(rows[1]?.textContent).toContain(
			"Only dembrane support can reset this",
		);
		expect(rows[0]?.textContent).not.toContain("dembrane support");
	});

	describe("when requiring it ends the admin's own session", () => {
		const PAGE = "/nl-NL/o/o1/settings/security/sign-in";
		const MICROSOFT = "https://login.microsoftonline.com/authorize";

		const confirm = async (session: () => Response) => {
			const assign = vi.fn();
			vi.stubGlobal("location", {
				assign,
				origin: "http://localhost:3000",
				pathname: PAGE,
			});
			let required = false;
			const calls = show({ confirmed: true }, (call) => {
				if (call.path.endsWith("/auth/get-session"))
					return required
						? session()
						: json(200, { user: { email: "admin@example.org" } });
				if (call.path.endsWith("/auth/org-sign-in/start"))
					return json(200, { url: MICROSOFT });
				if (call.path.endsWith("/sign-in/enforce")) required = true;
				return undefined;
			});
			fireEvent.click(await radio("Microsoft only"));
			fireEvent.click(await screen.findByTestId("sso-impact-confirm"));
			const started = () =>
				calls.filter((c) => c.path.endsWith("/auth/org-sign-in/start"));
			return { assign, started };
		};

		it("goes to Microsoft and comes back to the same page", async () => {
			const { assign, started } = await confirm(() => json(200, null));
			await waitFor(() => expect(assign).toHaveBeenCalledWith(MICROSOFT));
			expect(started()).toMatchObject([
				{ body: { callbackURL: `http://localhost:3000${PAGE}?sso_back=1` } },
			]);
		});

		it("stays where the session lasted", async () => {
			const { assign, started } = await confirm(() =>
				json(200, { session: {}, user: {} }),
			);
			await screen.findByTestId("two-step-only");
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(started()).toHaveLength(0);
			expect(assign).not.toHaveBeenCalled();
		});
	});
});
