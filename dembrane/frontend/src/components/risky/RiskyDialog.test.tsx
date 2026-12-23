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
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/lib/errors/read";
import { RiskyDialog } from "./RiskyDialog";
import { useRisky } from "./useRisky";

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

const PAGE = "/o/o1/settings/security";
const confirmed = vi.fn();

const Page = ({
	error,
	word = "example.org",
}: {
	error?: unknown;
	word?: string;
}) => {
	const risky = useRisky("sign-in:o1");
	const at = useLocation();
	return (
		<>
			<button type="button" onClick={() => risky.ask("stop")}>
				open
			</button>
			<span data-testid="at">{`${at.pathname}${at.search}`}</span>
			{risky.risk && (
				<RiskyDialog
					risky={risky}
					title="Stop requiring Microsoft sign-in?"
					word={word}
					confirmLabel="Stop requiring Microsoft"
					onConfirm={confirmed}
					error={error}
				>
					4 accounts
				</RiskyDialog>
			)}
		</>
	);
};

/** The page, for a session as the server reports it. */
const show = (
	session: () => { email: string; recent_sign_in: boolean },
	{
		error,
		at = PAGE,
		word,
	}: { error?: unknown; at?: string; word?: string } = {},
) => {
	confirmed.mockClear();
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async () =>
				new Response(JSON.stringify(session()), {
					headers: { "Content-Type": "application/json" },
				}),
		),
	);
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const tree = (failure?: unknown) => (
		<QueryClientProvider client={client}>
			<I18nProvider i18n={i18n}>
				<MantineProvider>
					<MemoryRouter initialEntries={[at]}>
						<Page error={failure} word={word} />
					</MemoryRouter>
				</MantineProvider>
			</I18nProvider>
		</QueryClientProvider>
	);
	const view = render(tree(error));
	return { fail: (failure: unknown) => view.rerender(tree(failure)), view };
};

const recent = () => ({ email: "ada@example.org", recent_sign_in: true });
const old = () => ({ email: "ada@example.org", recent_sign_in: false });
const open = () => fireEvent.click(screen.getByText("open"));
const confirmButton = () =>
	screen.getByTestId("risky-confirm") as HTMLButtonElement;
const type = (value: string) =>
	fireEvent.change(screen.getByRole("textbox"), { target: { value } });

describe("the guard dialog", () => {
	it("keeps the button off until the name is typed exactly", async () => {
		show(recent);
		open();
		await screen.findByRole("textbox");
		for (const wrong of ["", "example", "Example.org", "example .org"]) {
			type(wrong);
			expect(confirmButton().disabled).toBe(true);
		}
		fireEvent.submit(screen.getByRole("textbox").closest("form") as Element);
		expect(confirmed).not.toHaveBeenCalled();
		type("example.org");
		expect(confirmButton().disabled).toBe(false);
		fireEvent.click(confirmButton());
		expect(confirmed).toHaveBeenCalledWith("example.org");
	});

	it("forgives spaces around the name", async () => {
		show(recent);
		open();
		await screen.findByRole("textbox");
		type("  example.org ");
		expect(confirmButton().disabled).toBe(false);
	});

	it.each([
		["'s-Hertogenbosch", "’s-Hertogenbosch"],
		["’s-Hertogenbosch", "'s-Hertogenbosch"],
		["‘s-Hertogenbosch", "’s-Hertogenbosch"],
		['Wijk "Noord"', "Wijk “Noord”"],
		["Wijk “Noord”", 'Wijk "Noord"'],
	])("takes %s typed as %s", async (word, typed) => {
		show(recent, { word });
		open();
		await screen.findByRole("textbox");
		type(typed);
		expect(confirmButton().disabled).toBe(false);
		// The server compares them the same way, so what was typed is what it gets.
		fireEvent.click(confirmButton());
		expect(confirmed).toHaveBeenCalledWith(typed);
	});

	it("asks for a new login first when the last one is old, and goes there", async () => {
		show(old);
		open();
		await screen.findByText("This needs a login from the last 10 minutes.");
		expect(screen.queryByRole("textbox")).toBeNull();
		fireEvent.click(screen.getByText("Log in again"));
		const next = new URLSearchParams({ again: "1", next: PAGE });
		expect(screen.getByTestId("at").textContent).toBe(`/login?${next}`);
	});

	/** Leaves to log in again, then loads the page as the login sends it back. */
	const leaveAndReturn = async (
		session: () => { email: string; recent_sign_in: boolean },
		at = PAGE,
	) => {
		const first = show(old);
		open();
		fireEvent.click(await screen.findByText("Log in again"));
		first.view.unmount();
		return show(session, { at });
	};

	it("is open again after the same account logs in", async () => {
		await leaveAndReturn(recent);
		await screen.findByRole("textbox");
		fireEvent.click(screen.getByText("Cancel"));
		expect(sessionStorage.length).toBe(0);
	});

	it("refuses another account, naming both", async () => {
		await leaveAndReturn(() => ({
			email: "grace@example.org",
			recent_sign_in: true,
		}));
		await screen.findByText(
			"You logged in as grace@example.org. Log in again as ada@example.org.",
		);
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByTestId("risky-confirm")).toBeNull();
		screen.getByText("Log in again");
	});

	it("does not open on another page", async () => {
		await leaveAndReturn(recent, "/o/o2/settings/security");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("goes back to asking for a login when the server finds it old", async () => {
		let fresh = true;
		const page = show(() => (fresh ? recent() : old()));
		open();
		await screen.findByRole("textbox");
		fresh = false;
		page.fail(new ApiRequestError(403, { code: "auth.sign_in_again" }));
		// The page keeps its open dialog across the failure.
		if (!screen.queryByRole("dialog")) open();
		await waitFor(() => screen.getByText("Log in again"));
	});
});
