// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AudioOutletContext } from "../conversation/audio/outletContext";
import { ReceiptDeck } from "./ReceiptDeck";

/** A fake receipt server: every route answers the whole view, `seq` rises on every write. */
const server = vi.hoisted(() => {
	const PLAN = [
		{ block: "title", id: "title" },
		{ block: "summary", id: "summary:gems", label: "Gems", topic_key: "gems" },
		{ block: "popcorns", id: "popcorns" },
	];
	const s = {
		blocks: [] as string[],
		calls: [] as string[],
		exists: false,
		items: [] as Record<string, unknown>[],
		seq: 0,
		unlockAfter: 3,
	};
	const base = (id: string) => ({
		decided_at: null,
		id,
		last_source: "ai_fast",
		previous: null,
		rev: 1,
		revising_at: null,
		shown_at: null,
		status: "pending",
	});
	const write = {
		popcorns: [
			{
				...base("p1"),
				block: "popcorn",
				importance_rank: 1,
				kind: "need",
				phrase: "More benches",
				quote: null,
			},
		],
		"summary:gems": [
			{
				...base("summary:gems"),
				block: "summary",
				label: "Gems",
				text: "We spoke about the market.",
				topic_key: "gems",
			},
		],
		title: [{ ...base("title"), block: "title", text: "Market day" }],
	} as Record<string, Record<string, unknown>[]>;
	const view = () => {
		const order = ["title", "summary", "demographics", "popcorn"];
		const items = [...s.items].sort(
			(a, b) =>
				order.indexOf(a.block as string) - order.indexOf(b.block as string),
		);
		return {
			artifact_id: "a1",
			blocks: [...s.blocks],
			conversation_id: "c1",
			finish_unlocked:
				s.items.filter((i) => i.status === "approved").length >= s.unlockAfter,
			items: items.map((i) => ({ ...i })),
			landscape_status: null,
			plan: PLAN,
			seq: s.seq,
			title_max: 60,
			upgrade: { due: false, state: null },
		};
	};
	const bump = () => {
		s.seq += 1;
		return view();
	};
	return { base, bump, PLAN, s, view, write };
});

vi.mock("@/lib/api", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/api")>()),
	decideReceiptItem: vi.fn(
		async (_c: string, id: string, body: { status: string }) => {
			server.s.calls.push(`decide ${id} ${body.status}`);
			const item = server.s.items.find((i) => i.id === id);
			if (item) item.status = body.status;
			return server.bump();
		},
	),
	editReceiptItem: vi.fn(async () => server.bump()),
	generateReceiptBlock: vi.fn(async (_c: string, id: string) => {
		server.s.calls.push(`generate ${id}`);
		if (!server.s.blocks.includes(id)) {
			server.s.blocks.push(id);
			server.s.items.push(...server.write[id].map((i) => ({ ...i })));
		}
		return server.bump();
	}),
	getReceipt: vi.fn(async () => {
		server.s.calls.push("get");
		if (!server.s.exists)
			throw {
				response: { data: { code: "verify.receipt_not_found" }, status: 404 },
			};
		return server.view();
	}),
	markReceiptSeen: vi.fn(async (_c: string, ids: string[]) => {
		for (const item of server.s.items)
			if (ids.includes(item.id as string) && !item.shown_at)
				item.shown_at = "2026-12-03T10:00:00.000Z";
		return server.bump();
	}),
	reviseReceiptItem: vi.fn(async () => server.bump()),
	startReceipt: vi.fn(async () => {
		server.s.calls.push("start");
		server.s.exists = true;
		return server.bump();
	}),
	upgradeReceiptPopcorns: vi.fn(async () => server.view()),
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/components/error/notifyError", () => ({ notifyError: vi.fn() }));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => vi.fn() }));

const outlet = (): AudioOutletContext => ({
	connectionHealthy: true,
	finishRecording: vi.fn(async () => {}),
	flushAudio: vi.fn(async () => ({
		landed: Promise.resolve(),
		until: "2026-12-03T10:00:05.000Z",
	})),
	isFinishing: false,
	isRecording: true,
	recordingTime: 60,
	speechMs: vi.fn(() => null),
});

const renderDeck = (ctx: AudioOutletContext, fresh: boolean) =>
	render(
		<QueryClientProvider
			client={
				new QueryClient({ defaultOptions: { queries: { retry: false } } })
			}
		>
			<MantineProvider>
				<I18nProvider i18n={i18n}>
					<MemoryRouter
						initialEntries={[
							{
								pathname: "/p1/conversation/c1/verify",
								state: fresh ? { fresh: true } : null,
							},
						]}
					>
						<Routes>
							<Route
								path="/:projectId/conversation/:conversationId"
								element={<Outlet context={ctx} />}
							>
								{/* As routes.tsx mounts it: the index of an element-less verify. */}
								<Route path="verify">
									<Route index element={<ReceiptDeck />} />
								</Route>
							</Route>
						</Routes>
					</MemoryRouter>
				</I18nProvider>
			</MantineProvider>
		</QueryClientProvider>,
	);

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
		};
	}
});

beforeEach(() => {
	Object.assign(server.s, {
		blocks: [],
		calls: [],
		exists: false,
		items: [],
		seq: 0,
		unlockAfter: 3,
	});
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

const startChecking = async () => {
	const button = await screen.findByTestId("portal-receipt-start-button");
	await waitFor(() =>
		expect((button as HTMLButtonElement).disabled).toBe(false),
	);
	fireEvent.click(button);
};

it("enters fresh: flushes the audio, starts the receipt and writes every block", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	await startChecking();
	expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
	expect(server.s.calls).toEqual(
		expect.arrayContaining([
			"start",
			"generate title",
			"generate summary:gems",
			"generate popcorns",
		]),
	);
	// Nothing is read before the receipt exists.
	expect(server.s.calls.indexOf("get")).toBeGreaterThan(
		server.s.calls.indexOf("start"),
	);
	expect(await screen.findByText("Market day")).toBeTruthy();
});

it("enters without the cut when the flush hangs past five seconds", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		const ctx = outlet();
		ctx.flushAudio = vi.fn(() => new Promise<never>(() => {}));
		renderDeck(ctx, true);
		await act(async () => {
			await vi.advanceTimersByTimeAsync(5000);
		});
		await startChecking();
		expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
		expect(server.s.calls).toContain("start");
		expect(await screen.findByText("Market day")).toBeTruthy();
	} finally {
		vi.useRealTimers();
	}
});

it("on a reload reads the receipt and writes only the missing blocks", async () => {
	server.s.exists = true;
	server.s.blocks = ["title"];
	server.s.items = server.write.title.map((i) => ({ ...i }));
	server.s.seq = 4;
	const ctx = outlet();
	renderDeck(ctx, false);
	await startChecking();
	expect(ctx.flushAudio).not.toHaveBeenCalled();
	expect(server.s.calls).not.toContain("start");
	expect(server.s.calls).not.toContain("generate title");
	expect(server.s.calls).toContain("generate summary:gems");
});

it("approves a card, moves on, and shows Finish once the receipt unlocks it", async () => {
	server.s.unlockAfter = 2;
	const ctx = outlet();
	renderDeck(ctx, true);
	await startChecking();
	await screen.findByText("Market day");
	expect(screen.queryByTestId("portal-receipt-finish-button")).toBeNull();

	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	expect(server.s.calls).toContain("decide title approved");
	expect(screen.queryByTestId("portal-receipt-finish-button")).toBeNull();

	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("More benches");
	const finish = await screen.findByTestId("portal-receipt-finish-button");
	expect(screen.getByTestId("portal-receipt-count").textContent).toBe(
		"2 of 3 checked",
	);

	await act(async () => {
		fireEvent.click(finish);
	});
	await waitFor(() => expect(ctx.finishRecording).toHaveBeenCalledTimes(1));
});

it("holds Revise back when it is tapped as soon as the card appears", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	await startChecking();
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
	expect(
		await screen.findByText(
			"Say out loud what should change, then tap Revise.",
		),
	).toBeTruthy();
	// Only the flush on entering: the tap cut nothing.
	expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
	expect(screen.getByText("Market day")).toBeTruthy();
});

it("opens on the done card when everything is already checked", async () => {
	server.s.exists = true;
	server.s.blocks = ["title", "summary:gems", "popcorns"];
	server.s.items = [
		{
			...server.write.title[0],
			shown_at: "2026-12-03T10:00:00.000Z",
			status: "approved",
		},
	];
	server.s.seq = 7;
	const ctx = outlet();
	renderDeck(ctx, false);
	await startChecking();
	expect(await screen.findByTestId("portal-receipt-done")).toBeTruthy();
	expect(screen.getByTestId("portal-receipt-finish-button")).toBeTruthy();
});

it("disables Revise while the recording is paused", async () => {
	const ctx = { ...outlet(), isRecording: false };
	renderDeck(ctx, true);
	await startChecking();
	await screen.findByText("Market day");
	expect(
		(screen.getByTestId("portal-receipt-revise-button") as HTMLButtonElement)
			.disabled,
	).toBe(true);
	expect(screen.getByText("Recording is paused")).toBeTruthy();
});

it("marks the summary card for the preview highlight", async () => {
	renderDeck(outlet(), true);
	await startChecking();
	fireEvent.click(await screen.findByTestId("portal-receipt-approve-button"));
	expect(await screen.findByTestId("portal-receipt-card-summary")).toBeTruthy();
});

it("redirects the old approve address to the deck", async () => {
	// The recording screen, which routes.tsx imports, reads MediaRecorder at load.
	vi.stubGlobal("MediaRecorder", { isTypeSupported: () => false });
	const { participantRoutes } = await import("../../routes");
	const conversation = participantRoutes[0].children?.find(
		(r) => r.path === "conversation/:conversationId",
	);
	const verify = conversation?.children?.find((r) => r.path === "verify");
	const approve = verify?.children?.find((r) => r.path === "approve");
	expect(
		(approve?.element as { props: { to: string; replace: boolean } }).props,
	).toMatchObject({ replace: true, to: ".." });
	expect(verify?.children?.find((r) => r.index)).toBeTruthy();
});
