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
import { RemoveOrTurnOff } from "./RemoveOrTurnOff";
import type { SignInState } from "./useSignIn";

vi.mock("@/hooks/useLanguage", () => ({
	useLanguage: () => ({ language: "" }),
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

const domain = (name: string, verified = true) => ({
	check_stopped: false,
	check_until: null,
	domain: name,
	id: name,
	last_checked_at: null,
	record_name: "",
	record_value: "",
	verified,
});

const state = (
	over: { enforced?: boolean; backup?: boolean; domains?: string[] } = {},
): SignInState => {
	const domains = over.domains ?? ["example.org"];
	return {
		confirm_word:
			domains.length > 1 ? "Gemeente Voorbeeldstad" : (domains[0] ?? null),
		connection: {
			client_id: "c",
			enforced: over.enforced ?? true,
			entered_by_link_at: null,
			last_error: null,
			last_tested_at: null,
			last_tested_by: null,
			owners_keep_password: over.backup ?? true,
			secret_expires_on: null,
			secret_last4: "0001",
			secret_state: "ok",
			status: "ok",
			tenant_id: "t",
		},
		domains: domains.map((d) => domain(d)),
		enforce: { allowed: true, needs_domain: false, needs_test: false },
		redirect_uri: "",
		setup: null,
	};
};

const json = (body: unknown) =>
	new Response(JSON.stringify(body), {
		headers: { "Content-Type": "application/json" },
	});

type Call = { method: string; path: string; body: unknown };

const show = (
	before: SignInState,
	after: SignInState = before,
	accounts = 214,
) => {
	const calls: Call[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const path = String(input);
			const call = {
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
				method: init?.method ?? "GET",
				path: path.split("/orgs/o1/sign-in")[1] ?? path,
			};
			calls.push(call);
			if (path.endsWith("/me/session"))
				return json({ email: "ada@example.org", recent_sign_in: true });
			if (path.endsWith("/auth/get-session"))
				return json({ session: {}, user: { email: "ada@example.org" } });
			if (call.path.startsWith("/impact"))
				return json({ accounts, owners_with_backup: 3 });
			return json(call.method === "GET" ? before : after);
		}),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	render(
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter>
						<RemoveOrTurnOff orgId="o1" />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>,
	);
	return calls;
};

const rows = () =>
	screen
		.getAllByRole("button")
		.map((b) => b.textContent)
		.filter(Boolean);

const confirmWith = async (opener: string, word: string) => {
	fireEvent.click(await screen.findByText(opener));
	fireEvent.change(await screen.findByRole("textbox"), {
		target: { value: word },
	});
	fireEvent.click(screen.getByTestId("risky-confirm"));
};

describe("remove or turn off", () => {
	it("holds all four while Microsoft is required and one domain is verified", async () => {
		show(state());
		await screen.findByText("Remove or turn off");
		expect(rows()).toEqual([
			"Stop requiring Microsoft",
			"Remove backup",
			"Remove",
			"Remove connection",
		]);
	});

	it("leaves out what is not on, and domains while two are verified", async () => {
		show(state({ domains: ["example.org", "second.org"], enforced: false }));
		await screen.findByText("Remove or turn off");
		expect(rows()).toEqual(["Remove connection"]);
	});

	it.each([
		[
			"Stop requiring Microsoft",
			"214 accounts on your domains can use their password",
			{ body: { confirm: "example.org", enforced: false }, path: "/enforce" },
		],
		[
			"Remove backup",
			"3 owners can no longer use their password.",
			{
				body: { confirm: "example.org", owners_keep_password: false },
				path: "/enforce",
			},
		],
		[
			"Remove",
			"214 accounts on this domain log in with their password again.",
			{
				body: { confirm: "example.org" },
				method: "POST",
				path: "/domains/example.org/remove",
			},
		],
		[
			"Remove connection",
			"214 accounts can no longer log in with Microsoft",
			{ body: { confirm: "example.org" }, method: "POST", path: "/remove" },
		],
	] as const)(
		"%s counts who it affects and sends what was typed",
		async (opener, counted, sent) => {
			const calls = show(state());
			fireEvent.click(await screen.findByText(opener));
			await waitFor(() =>
				expect(screen.getByRole("dialog").textContent).toContain(counted),
			);
			fireEvent.change(await screen.findByRole("textbox"), {
				target: { value: "example.org" },
			});
			fireEvent.click(screen.getByTestId("risky-confirm"));
			await waitFor(() =>
				expect(calls.find((c) => c.method !== "GET")).toMatchObject(sent),
			);
		},
	);

	it("holds every verified domain's Remove while required", async () => {
		show(state({ domains: ["example.org", "second.org"] }));
		await screen.findByText("Remove or turn off");
		expect(rows()).toEqual([
			"Stop requiring Microsoft",
			"Remove backup",
			"Remove",
			"Remove",
			"Remove connection",
		]);
		expect(screen.queryByText("Last verified domain")).toBeNull();
	});

	it("guards removing one of several domains, by that domain and its accounts", async () => {
		const calls = show(state({ domains: ["example.org", "second.org"] }));
		fireEvent.click((await screen.findAllByText("Remove"))[1] as HTMLElement);
		await waitFor(() =>
			expect(screen.getByRole("dialog").textContent).toContain(
				"214 accounts on second.org can use their password or an emailed code again.",
			),
		);
		expect(screen.getByRole("dialog").textContent).not.toContain(
			"requirement turns off",
		);
		expect(calls.some((c) => c.path === "/impact?domain_id=second.org")).toBe(
			true,
		);
		// The domain, however it is cased; never the organisation's name.
		const typed = await screen.findByRole("textbox");
		fireEvent.change(typed, { target: { value: "Gemeente Voorbeeldstad" } });
		expect(
			(screen.getByTestId("risky-confirm") as HTMLButtonElement).disabled,
		).toBe(true);
		fireEvent.change(typed, { target: { value: " Second.ORG " } });
		fireEvent.click(screen.getByTestId("risky-confirm"));
		await waitFor(() =>
			expect(calls.find((c) => c.method !== "GET")).toMatchObject({
				body: { confirm: " Second.ORG " },
				method: "POST",
				path: "/domains/second.org/remove",
			}),
		);
	});

	it("stays away while setting up, which has its own Stop setup", async () => {
		const calls = show({
			...state({ enforced: false }),
			setup: {
				link: null,
				started_at: "2026-12-07T10:00:00.000Z",
				started_by: null,
				tenant_id: "t",
			},
		});
		await waitFor(() =>
			expect(calls.filter((c) => c.path === "")).toHaveLength(1),
		);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(screen.queryByText("Remove or turn off")).toBeNull();
	});

	it("counts who loses Microsoft when removing a connection nothing requires", async () => {
		show(state({ enforced: false }));
		fireEvent.click(await screen.findByText("Remove connection"));
		await waitFor(() =>
			expect(screen.getByRole("dialog").textContent).toContain(
				"214 accounts can no longer log in with Microsoft until you set it up again. Each domain needs verifying again.",
			),
		);
		expect(screen.getByRole("dialog").textContent).not.toContain("requirement");
	});

	it("says where it was asked that Microsoft is no longer required", async () => {
		show(state(), state({ enforced: false }));
		await confirmWith("Stop requiring Microsoft", "example.org");
		await screen.findByText("Microsoft sign-in is no longer required.");
	});

	it("counts one account in the singular", async () => {
		show(state(), state(), 1);
		fireEvent.click(await screen.findByText("Stop requiring Microsoft"));
		await waitFor(() =>
			expect(screen.getByRole("dialog").textContent).toContain(
				"1 account on your domains can use their password",
			),
		);
	});

	it("asks for the organisation's name where several domains are verified", async () => {
		show(state({ domains: ["example.org", "second.org"] }));
		await confirmWith("Remove connection", "Gemeente Voorbeeldstad");
	});

	it.each([
		["Remove", "/domains/example.org"],
		["Remove connection", ""],
	] as const)(
		"%s is asked once, with nothing typed, while nothing is required",
		async (opener, path) => {
			const calls = show(state({ enforced: false }));
			fireEvent.click(await screen.findByText(opener));
			const dialog = await screen.findByRole("dialog");
			expect(screen.queryByRole("textbox")).toBeNull();
			fireEvent.click(within(dialog).getByRole("button", { name: opener }));
			await waitFor(() =>
				expect(calls.find((c) => c.method !== "GET")).toEqual({
					body: undefined,
					method: "DELETE",
					path,
				}),
			);
			expect(calls.some((c) => c.path.endsWith("/me/session"))).toBe(false);
		},
	);
});
