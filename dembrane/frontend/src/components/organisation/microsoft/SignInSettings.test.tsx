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
	within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SignInSettings } from "./SignInSettings";
import type { SignInConnection, SignInDomain, SignInState } from "./useSignIn";

vi.mock("@posthog/react", () => ({ usePostHog: () => null }));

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
	vi.unstubAllGlobals();
});

const connection = (
	over: Partial<SignInConnection> = {},
): SignInConnection => ({
	client_id: "33333333-3333-4333-8333-333333333333",
	enforced: false,
	entered_by_link_at: null,
	last_error: null,
	last_tested_at: null,
	last_tested_by: null,
	owners_keep_password: true,
	secret_expires_on: "2031-01-01",
	secret_last4: "0001",
	secret_state: "ok",
	status: "untested",
	tenant_id: "11111111-1111-4111-8111-111111111111",
	...over,
});

const domain = (over: Partial<SignInDomain> = {}): SignInDomain => ({
	check_stopped: false,
	check_until: null,
	domain: "example.org",
	id: "d1",
	last_checked_at: null,
	record_name: "_dembrane.example.org",
	record_value: "dembrane-verification=abc",
	verified: false,
	...over,
});

const signIn = (over: Partial<SignInState> = {}): SignInState => ({
	confirm_word: null,
	connection: connection(),
	domains: [],
	enforce: { allowed: false, needs_domain: true, needs_test: true },
	redirect_uri: "https://api.example.org/api/auth/org-sign-in/callback",
	setup: null,
	...over,
});

/** A tested connection with a verified domain: everything the requirement needs. */
const ready = (over: Partial<SignInConnection> = {}) =>
	signIn({
		confirm_word: "example.org",
		connection: connection({
			last_tested_at: "2026-12-01T09:00:00.000Z",
			last_tested_by: "Admin Person",
			status: "ok",
			...over,
		}),
		domains: [domain({ verified: true })],
		enforce: { allowed: true, needs_domain: false, needs_test: false },
	});

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
		status,
	});

type Call = { method: string; path: string; body: unknown };
type Answer = (call: Call) => Response | undefined;

/** The card over a server that holds `state` and answers changes with `answer`. */
const show = (
	state: SignInState,
	answer: Answer = () => undefined,
	at = "",
) => {
	const calls: Call[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const call = {
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method ?? "GET",
				path: String(input).split("/orgs/o1/sign-in")[1] ?? String(input),
			};
			calls.push(call);
			const answered = answer(call);
			if (answered) return answered;
			if (call.method === "GET" && call.path === "") return json(200, state);
			return json(404, {});
		}),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[`/o/o1/settings/security${at}`]}>
						<SignInSettings orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
};

const requireButton = () =>
	screen.getByTestId("sso-require") as HTMLButtonElement;

const text = (id: string) => screen.getByTestId(id).textContent;

describe("the Microsoft sign-in settings", () => {
	it("before setting up, lead to the setup page with one button", async () => {
		show(signIn({ connection: null }));
		await screen.findByTestId("sso-setup-start");
		const link = screen.getByRole("link", { name: "Set up Microsoft sign-in" });
		expect(link.getAttribute("href")).toMatch(
			/\/o\/o1\/settings\/security\/sign-in\/setup$/,
		);
		expect(screen.queryByText("Email domains")).toBeNull();
		expect(screen.queryByTestId("sso-require")).toBeNull();
	});

	it("while setting up, say where it stands and who started it", async () => {
		show(
			signIn({
				connection: null,
				domains: [domain()],
				setup: {
					link: {
						expires_at: "2026-12-14T10:00:00.000Z",
						made_at: "2026-12-07T10:00:00.000Z",
						made_by: "Sanne de Wit",
						state: "open",
					},
					started_at: "2026-12-04T10:00:00.000Z",
					started_by: "Sanne de Wit",
					tenant_id: "11111111-1111-4111-8111-111111111111",
				},
			}),
		);
		const box = await screen.findByTestId("sso-setup-progress");
		expect(box.textContent).toContain("Started by Sanne de Wit on Dec 4, 2026");
		expect(box.textContent).toContain("example.orgWaiting for DNS");
		expect(box.textContent).toContain("Waiting for Entra admin");
		expect(box.textContent).toContain("Not tested");
		screen.getByRole("link", { name: "Continue setup" });
	});

	it.each([
		[false, "Microsoft sign-in is set up. People on example.org can use it."],
		[true, "Microsoft sign-in is set up and required."],
	])("say how set-up ended, required: %s", async (enforced, words) => {
		show(ready({ enforced }), undefined, "?done=1");
		await screen.findByTestId("sso-connection");
		expect(text("sso-set-up")).toBe(words);
	});

	it("show a saved connection as not tested, with the requirement blocked", async () => {
		show(signIn({ domains: [domain()] }));
		await screen.findByTestId("sso-connection");
		expect(text("sso-status")).toBe("Not tested");
		expect(
			screen
				.getAllByRole("heading")
				.map((h) => `${h.tagName} ${h.textContent}`),
		).toEqual([
			"H2 Microsoft sign-in",
			"H3 Email domains",
			"H3 Require Microsoft sign-in",
		]);
		expect(text("sso-enforce-blocked")).toBe(
			"First verify a domain.First test the sign-in yourself.",
		);
		expect(requireButton().disabled).toBe(true);
		// The checkbox says what it does; nothing is written under it.
		expect(screen.queryByText(/A backup in case/)).toBeNull();
	});

	it("open on the details when the overview's Edit details led here", async () => {
		show(ready({ secret_state: "expiring" }), undefined, "?edit=connection");
		await screen.findByTestId("sso-connection-form");
		expect(screen.queryByTestId("sso-connection")).toBeNull();
		// The way to the details is not offered where they are already open.
		expect(screen.queryByRole("button", { name: "Edit details" })).toBeNull();
	});

	it("show the record a waiting domain needs", async () => {
		show(signIn({ domains: [domain()] }));
		await screen.findByText("Waiting for DNS");
		expect(
			(screen.getByLabelText("Record name") as HTMLInputElement).value,
		).toBe("_dembrane.example.org");
		expect(
			(screen.getByLabelText("Record value") as HTMLInputElement).value,
		).toBe("dembrane-verification=abc");
	});

	it.each([
		["record_not_found", /We could not find the record yet/],
		["dns_unavailable", /We could not look up the domain's DNS/],
		["claimed", /Another organisation has already verified this domain/],
	])("say what a DNS check found: %s", async (result, words) => {
		const state = signIn({ domains: [domain()] });
		show(state, (call) =>
			call.path === "/domains/d1/verify"
				? json(200, { ...state, check: { domain_id: "d1", result } })
				: undefined,
		);
		fireEvent.click(await screen.findByTestId("sso-domain-check"));
		await waitFor(() => expect(text("sso-domain-result")).toMatch(words));
	});

	it("say a test passed and who ran it", async () => {
		show(ready(), undefined, "?sso_test=ok");
		await screen.findByTestId("sso-connection");
		expect(text("sso-test-result")).toBe("The test sign-in worked.");
		expect(text("sso-status")).toBe("Test passed");
		screen.getByText("Tested by Admin Person on Dec 1, 2026");
		expect(requireButton().disabled).toBe(false);
	});

	it("say why a test failed, once, in the status line", async () => {
		show(
			signIn({
				connection: connection({
					last_error: "tenant_mismatch",
					status: "failed",
				}),
			}),
			undefined,
			"?sso_test=failed&sso_error=tenant_mismatch",
		);
		await screen.findByTestId("sso-connection");
		const words =
			"You signed in with an account from another tenant. Use an account from the tenant you entered.";
		expect(text("sso-test-error")).toBe(words);
		expect(text("sso-status")).toBe("Test failed");
		expect(screen.getAllByText(words)).toHaveLength(1);
		expect(screen.queryByTestId("sso-test-result")).toBeNull();
	});

	it("say a cancelled test in the status line, leaving the status as it was", async () => {
		show(ready(), undefined, "?sso_test=failed&sso_error=cancelled");
		await screen.findByTestId("sso-connection");
		expect(text("sso-test-error")).toBe("The test was cancelled.");
		expect(text("sso-status")).toBe("Test passed");
	});

	it("leave an expired secret to its own warning", async () => {
		show(
			signIn({
				connection: connection({
					last_error: "secret_expired",
					secret_state: "expired",
					status: "secret_expired",
				}),
			}),
			undefined,
			"?sso_test=failed&sso_error=secret_expired",
		);
		await screen.findByTestId("sso-secret-expired");
		expect(screen.queryByTestId("sso-test-error")).toBeNull();
	});

	it("count the accounts before requiring Microsoft, then say it is required", async () => {
		const state = ready();
		const calls = show(state, (call) => {
			if (call.path === "/impact")
				return json(200, {
					accounts: 4,
					domains: ["example.org"],
					outside_organisation: 1,
					you_keep_password: false,
				});
			if (call.path === "/enforce")
				return json(200, {
					...state,
					connection: { ...state.connection, enforced: true },
				});
			return undefined;
		});
		await screen.findByTestId("sso-connection");
		fireEvent.click(requireButton());
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain(
			"4 accounts on your verified domains will have to log in with Microsoft.",
		);
		expect(dialog.textContent).toContain(
			"1 of them is not in this organisation.",
		);
		expect(dialog.textContent).toContain(
			"You will have to log in with Microsoft too.",
		);
		expect(calls.some((c) => c.method === "PUT")).toBe(false);
		fireEvent.click(screen.getByTestId("sso-impact-confirm"));
		await screen.findByTestId("sso-enforced");
		expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
			enforced: true,
		});
		// Taking it away again is at the end of the page, not beside it.
		expect(screen.queryByText("Stop requiring Microsoft")).toBeNull();
	});

	it("only turn the owners' backup on here while Microsoft is required", async () => {
		show(ready({ enforced: true }));
		await screen.findByText(
			"Owners with two-step verification can still use their password",
		);
		expect(screen.queryByRole("checkbox")).toBeNull();
		// Nor is the connection or its last domain removed up here.
		expect(screen.queryByText("Remove connection")).toBeNull();
		expect(screen.queryByText("Remove")).toBeNull();
	});

	it("change the backup in one step while nothing is required", async () => {
		const state = ready();
		const calls = show(state, (call) =>
			call.path === "/enforce" ? json(200, state) : undefined,
		);
		fireEvent.click(await screen.findByRole("checkbox"));
		await waitFor(() =>
			expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
				owners_keep_password: false,
			}),
		);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keep one-step removal for each of two verified domains", async () => {
		show({
			...ready(),
			domains: [
				domain({ verified: true }),
				domain({ domain: "second.org", id: "d2", verified: true }),
			],
		});
		await screen.findByTestId("sso-domain-second.org");
		expect(screen.getAllByText("Remove")).toHaveLength(2);
	});

	const addDomain = async (domain: string) => {
		fireEvent.change(await screen.findByLabelText("Domain"), {
			target: { value: domain },
		});
		fireEvent.click(screen.getByRole("button", { name: "Add domain" }));
	};
	const posted = (calls: Call[]) =>
		calls.filter((c) => c.method === "POST" && c.path === "/domains");

	it("ask once before adding a domain while Microsoft is required", async () => {
		const calls = show(ready({ enforced: true }), (call) =>
			call.method === "POST" ? json(200, ready({ enforced: true })) : undefined,
		);
		await addDomain("@Second.org");
		const dialog = await screen.findByRole("dialog");
		expect(dialog.textContent).toContain("Add second.org?");
		expect(dialog.textContent).toContain(
			"Once its DNS record is found, people on second.org are logged out and can only log in with Microsoft.",
		);
		expect(screen.queryByTestId("risky-typed")).toBeNull();
		expect(posted(calls)).toEqual([]);
		fireEvent.click(screen.getByTestId("sso-add-domain-confirm"));
		await waitFor(() =>
			expect(posted(calls)).toMatchObject([
				{ body: { domain: "@Second.org" } },
			]),
		);
	});

	it("add a domain in one step while nothing is required", async () => {
		const calls = show(ready(), (call) =>
			call.method === "POST" ? json(200, ready()) : undefined,
		);
		await addDomain("second.org");
		await waitFor(() => expect(posted(calls)).toHaveLength(1));
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("leave removing a verified domain to the end of the page while required", async () => {
		show({
			...ready({ enforced: true }),
			confirm_word: "Gemeente Voorbeeldstad",
			domains: [
				domain({ verified: true }),
				domain({ domain: "second.org", id: "d2", verified: true }),
				domain({ domain: "third.org", id: "d3" }),
			],
		});
		const listed = await screen.findByTestId("sso-domain-second.org");
		expect(within(listed).queryByText("Remove")).toBeNull();
		within(screen.getByTestId("sso-domain-third.org")).getByText("Remove");
	});

	it("warn that a new tenant ID turns the requirement off", async () => {
		show(ready());
		fireEvent.click(await screen.findByText("Edit details"));
		expect(screen.queryByText(/A new tenant ID turns/)).toBeNull();
		fireEvent.change(screen.getByLabelText(/^Directory \(tenant\) ID/), {
			target: { value: "22222222-2222-4222-8222-222222222222" },
		});
		screen.getByText(/A new tenant ID turns the requirement off/);
	});

	it.each([
		["expiring", "sso-secret-expiring", /expires on Jan 1, 2031/],
		["expired", "sso-secret-expired", /The client secret has expired/],
	] as const)("say a secret is %s", async (secret_state, id, words) => {
		show(signIn({ connection: connection({ secret_state }) }));
		await screen.findByTestId(id);
		expect(text(id)).toMatch(words);
	});

	it("say what happens to logging in once the connection is removed", async () => {
		// Not set up yet: nobody signs in this way, so removing it is one step here.
		show(signIn(), (call) =>
			call.method === "DELETE"
				? json(200, signIn({ connection: null }))
				: undefined,
		);
		fireEvent.click(await screen.findByText("Remove connection"));
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByText("Remove connection"));
		await screen.findByTestId("sso-removed");
		screen.getByTestId("sso-setup-start");
	});

	it.each([
		["a phone", true, 1],
		["a wider screen", false, 0],
	])(
		"back from Microsoft on %s, show the requirement",
		async (_, phone, times) => {
			const scrolled = vi.fn();
			Element.prototype.scrollIntoView = scrolled;
			const media = window.matchMedia;
			window.matchMedia = (query: string) => ({
				...media(query),
				matches: phone && query === "(max-width: 639px)",
			});
			try {
				show(ready({ enforced: true }), undefined, "?sso_back=1");
				await screen.findByTestId("sso-enforced");
				expect(scrolled).toHaveBeenCalledTimes(times);
			} finally {
				window.matchMedia = media;
				// jsdom has none of its own.
				delete (Element.prototype as Partial<Element>).scrollIntoView;
			}
		},
	);

	describe("after a change that ends the admin's own session", () => {
		const PAGE = "/nl-NL/o/o1/settings/security";
		const MICROSOFT = "https://login.microsoftonline.com/authorize";
		const LOGIN = `http://localhost:3000/nl-NL/login?next=${encodeURIComponent(PAGE)}`;

		const BACK = `http://localhost:3000${PAGE}?sso_back=1`;

		/** Requires Microsoft, then says where the browser was sent. */
		const confirm = async (
			session: () => Response,
			start: () => Response = () => json(200, { url: MICROSOFT }),
		) => {
			const assign = vi.fn();
			vi.stubGlobal("location", {
				assign,
				origin: "http://localhost:3000",
				pathname: PAGE,
			});
			const state = ready();
			let required = false;
			const calls = show(state, (call) => {
				if (call.path.endsWith("/auth/get-session"))
					return required
						? session()
						: json(200, { user: { email: "admin@example.org" } });
				if (call.path.endsWith("/auth/org-sign-in/start")) return start();
				if (call.path === "/impact")
					return json(200, {
						accounts: 1,
						domains: ["example.org"],
						outside_organisation: 0,
						you_keep_password: false,
					});
				if (call.path === "/enforce") {
					required = true;
					return json(200, {
						...state,
						connection: { ...state.connection, enforced: true },
					});
				}
				return undefined;
			});
			await screen.findByTestId("sso-connection");
			fireEvent.click(requireButton());
			fireEvent.click(await screen.findByTestId("sso-impact-confirm"));
			const started = () =>
				calls.filter((c) => c.path.endsWith("/auth/org-sign-in/start"));
			return { assign, started };
		};

		it("go to Microsoft and come back to the same page", async () => {
			const { assign, started } = await confirm(() => json(200, null));
			await waitFor(() => expect(assign).toHaveBeenCalledWith(MICROSOFT));
			expect(started().map((c) => c.body)).toEqual([
				{
					callbackURL: BACK,
					email: "admin@example.org",
					errorCallbackURL: LOGIN,
					orgId: "o1",
				},
			]);
		});

		it("hold the dialog until the page is gone, with nothing left to call off", async () => {
			const { assign } = await confirm(() => json(200, null));
			await waitFor(() => expect(assign).toHaveBeenCalled());
			const button = screen.getByTestId(
				"sso-impact-confirm",
			) as HTMLButtonElement;
			expect(button.textContent).toBe("Require Microsoft sign-in");
			expect(button.querySelector(".mantine-Loader-root")).toBeTruthy();
			expect(button.getAttribute("data-loading")).toBeNull();
			expect(
				(screen.getByTestId("sso-impact-cancel") as HTMLButtonElement).disabled,
			).toBe(true);
			fireEvent.keyDown(button, { key: "Escape" });
			expect(screen.getByRole("dialog")).toBeTruthy();

			// The browser's back button shows the page as it was left: it moves on.
			fireEvent(window, new Event("pageshow"));
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			screen.getByTestId("sso-enforced");
		});

		it("go to the login page when Microsoft cannot be reached", async () => {
			const { assign } = await confirm(
				() => json(200, null),
				() => json(500, {}),
			);
			await waitFor(() => expect(assign).toHaveBeenCalledWith(LOGIN));
		});

		it.each([
			["the session lasted", () => json(200, { session: {}, user: {} })],
			["the session could not be looked up", () => json(500, {})],
		])("stay where %s", async (_, session) => {
			const { assign, started } = await confirm(session);
			await screen.findByTestId("sso-enforced");
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(started()).toHaveLength(0);
			expect(assign).not.toHaveBeenCalled();
		});
	});
});
