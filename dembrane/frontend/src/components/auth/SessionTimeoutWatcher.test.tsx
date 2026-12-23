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
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signIn, signInWithCode } from "@/lib/auth";
import {
	answersStillOut,
	clearTimedOut,
	rememberSessionState,
	reportTimedOut,
	type SessionState,
	timedOutReason,
	watchFetchForTimeouts,
} from "@/lib/sessionTimeout";
import {
	countdown,
	SessionTimeoutWatcher,
	warningFor,
} from "./SessionTimeoutWatcher";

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
	clearTimedOut();
	vi.unstubAllGlobals();
});

const state = (
	idleSeconds: number | null,
	absoluteSeconds: number | null,
): SessionState => {
	const at = (seconds: number | null) =>
		seconds === null
			? null
			: new Date(Date.now() + seconds * 1000).toISOString();
	return {
		absolute_expires_at: at(absoluteSeconds),
		absolute_minutes: absoluteSeconds === null ? null : 480,
		clock_offset_ms: 0,
		idle_expires_at: at(idleSeconds),
		idle_minutes: idleSeconds === null ? null : 15,
		server_time: new Date().toISOString(),
		strictest_org_name: "Example org",
	};
};

describe("warningFor", () => {
	it("says nothing without limits or while they are far off", () => {
		expect(warningFor(state(null, null))).toBeNull();
		expect(warningFor(state(121, 301))).toBeNull();
	});

	it("warns two minutes before the idle limit", () => {
		expect(warningFor(state(119, null))?.kind).toBe("idle");
		expect(warningFor(state(119, 3600))?.kind).toBe("idle");
	});

	it("warns five minutes before the end that staying active cannot move", () => {
		expect(warningFor(state(null, 299))?.kind).toBe("absolute");
		expect(warningFor(state(900, 299))?.kind).toBe("absolute");
		expect(warningFor(state(100, 90))?.kind).toBe("absolute");
	});

	it("asks to stay signed in when that limit comes first", () => {
		expect(warningFor(state(60, 200))?.kind).toBe("idle");
	});

	it("reads the server's clock", () => {
		const behind = { ...state(600, null), clock_offset_ms: 500_000 };
		expect(warningFor(behind)?.kind).toBe("idle");
	});

	it("counts down as a clock", () => {
		expect(countdown(120_000)).toBe("2:00");
		expect(countdown(8_100)).toBe("0:09");
	});
});

describe("timedOutReason", () => {
	it("names the limit that has run out when no answer said why", () => {
		rememberSessionState(state(60, null));
		expect(timedOutReason()).toBeNull();
		rememberSessionState(state(-1, 600));
		expect(timedOutReason()).toBe("idle");
		rememberSessionState(state(600, -1));
		expect(timedOutReason()).toBe("absolute");
	});
});

describe("watchFetchForTimeouts", () => {
	const answer = (body: unknown, status: number) =>
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(body), { status })),
		);

	it("hears the reason on any request and leaves the answer readable", async () => {
		const body = { code: "session.timed_out", params: { reason: "idle" } };
		answer(body, 401);
		const unwatch = watchFetchForTimeouts();
		const res = await fetch("/api/v2/workspaces");
		expect(timedOutReason()).toBe("idle");
		expect(await res.json()).toEqual(body);
		unwatch();
	});

	it("says nothing about any other refusal", async () => {
		answer({ code: "auth.session_expired" }, 401);
		const unwatch = watchFetchForTimeouts();
		await fetch("/api/v2/me");
		expect(timedOutReason()).toBeNull();
		unwatch();
	});
});

describe("answersStillOut", () => {
	it("waits for the answer that says why, however late it comes", async () => {
		let answer: (res: Response) => void = () => {};
		vi.stubGlobal(
			"fetch",
			vi.fn(
				() =>
					new Promise<Response>((resolve) => {
						answer = resolve;
					}),
			),
		);
		const unwatch = watchFetchForTimeouts();
		const asked = fetch("/api/v2/me");
		const heard = answersStillOut().then(() => timedOutReason());
		answer(
			new Response(
				JSON.stringify({
					code: "session.timed_out",
					params: { reason: "idle" },
				}),
				{ status: 401 },
			),
		);
		expect(await heard).toBe("idle");
		await asked;
		unwatch();
	});

	it("gives up on a request that never answers", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise<Response>(() => {})),
		);
		const unwatch = watchFetchForTimeouts();
		void fetch("/api/v2/slow");
		await answersStillOut(10);
		expect(timedOutReason()).toBeNull();
		unwatch();
	});
});

describe("a new sign-in", () => {
	it("starts with no time-out to explain, however it signed in", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("{}", { status: 200 })),
		);
		reportTimedOut("idle");
		await signInWithCode("host@example.org", "123456");
		expect(timedOutReason()).toBeNull();
		reportTimedOut("absolute");
		await signIn("host@example.org", "a-password");
		expect(timedOutReason()).toBeNull();
	});
});

describe("SessionTimeoutWatcher", () => {
	const mount = () => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const invalidate = vi.spyOn(client, "invalidateQueries");
		const view = render(
			<QueryClientProvider client={client}>
				<I18nProvider i18n={i18n}>
					<MantineProvider>
						<SessionTimeoutWatcher />
					</MantineProvider>
				</I18nProvider>
			</QueryClientProvider>,
		);
		return { invalidate, view };
	};

	const json = (body: unknown, status = 200) =>
		new Response(JSON.stringify(body), { status });

	it("pings when someone asks to stay signed in, and the warning closes", async () => {
		const fetched = vi.fn(async (url: string, _init?: RequestInit) =>
			json(
				String(url).endsWith("/activity") ? state(900, null) : state(90, null),
			),
		);
		vi.stubGlobal("fetch", fetched);
		mount();
		fireEvent.click(await screen.findByText("Stay signed in"));
		await waitFor(() =>
			expect(screen.queryByText("Stay signed in")).toBeNull(),
		);
		const [, init] =
			fetched.mock.calls.find(([url]) => String(url).endsWith("/activity")) ??
			[];
		const body = JSON.parse(String(init?.body));
		expect(body.input_age_ms).toBeGreaterThanOrEqual(0);
		expect(body.input_age_ms).toBeLessThan(5_000);
	});

	it("checks the signed-in state when the server says the session timed out", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				json(
					{ code: "session.timed_out", params: { reason: "absolute" } },
					401,
				),
			),
		);
		const unwatch = watchFetchForTimeouts();
		const { invalidate } = mount();
		await waitFor(() => expect(timedOutReason()).toBe("absolute"));
		expect(invalidate).toHaveBeenCalledWith(
			{ queryKey: ["auth", "session"] },
			{ cancelRefetch: false },
		);
		unwatch();
	});
});
