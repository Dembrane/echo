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
import {
	decideReceiptItem,
	editReceiptItem,
	generateReceiptBlock,
	reviseReceiptItem,
} from "@/lib/api";
import type { AudioOutletContext } from "../conversation/audio/outletContext";
import { PortalFrame } from "../frame/PortalFrame";
import { reviseChangedNothing } from "./ReceiptCard";
import { ReceiptDeck } from "./ReceiptDeck";

/** A fake receipt server: every route answers the whole view, `seq` rises on every write. */
const server = vi.hoisted(() => {
	const PLAN = [
		{ block: "title", id: "title" },
		{ block: "summary", id: "summary" },
		{ block: "popcorns", id: "popcorns" },
	];
	const s = {
		blocks: [] as string[],
		calls: [] as string[],
		exists: false,
		items: [] as Record<string, unknown>[],
		/** Until false, start and generate answer verify.no_chunks. */
		noChunks: false,
		/** Until false, start fails as a dropped connection does. */
		offline: false,
		ready: undefined as string[] | undefined,
		seq: 0,
		unlockAfter: 3,
	};
	const noChunks = () => ({
		response: { data: { code: "verify.no_chunks" }, status: 409 },
	});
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
		summary: [
			{
				...base("summary"),
				block: "summary",
				label: "Summary",
				text: "We spoke about the market.",
				topic_key: "",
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
			markdown: "",
			plan: PLAN,
			popcorn_kinds: ["need", "idea"],
			seq: s.seq,
			share_token: "share-token",
			title_max: 60,
			upgrade: { due: false, state: null },
		};
	};
	const bump = () => {
		s.seq += 1;
		return view();
	};
	return { base, bump, noChunks, PLAN, s, view, write };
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
	editReceiptItem: vi.fn(
		async (
			_c: string,
			id: string,
			{ approve, rev, ...change }: { approve: boolean; rev: number },
		) => {
			const item = server.s.items.find((i) => i.id === id);
			if (item)
				Object.assign(item, change, {
					rev: rev + 1,
					status: approve ? "approved" : "pending",
				});
			return server.bump();
		},
	),
	generateReceiptBlock: vi.fn(async (_c: string, id: string) => {
		server.s.calls.push(`generate ${id}`);
		if (server.s.noChunks) throw server.noChunks();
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
		if (server.s.offline)
			throw Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
		if (server.s.noChunks) throw server.noChunks();
		server.s.exists = true;
		return { ...server.bump(), ready_blocks: server.s.ready };
	}),
	upgradeReceiptPopcorns: vi.fn(async () => server.view()),
}));
vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock("@/components/error/notifyError", () => ({ notifyError: vi.fn() }));
vi.mock("@/hooks/useI18nNavigate", () => ({ useI18nNavigate: () => vi.fn() }));

const outlet = (): AudioOutletContext => ({
	chunksLanded: 0,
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

const tree = (ctx: AudioOutletContext, fresh: boolean, client: QueryClient) => (
	<QueryClientProvider client={client}>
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
							element={
								<PortalFrame channel={null}>
									<Outlet context={ctx} />
								</PortalFrame>
							}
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
	</QueryClientProvider>
);

const renderDeck = (ctx: AudioOutletContext, fresh: boolean) => {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const result = render(tree(ctx, fresh, client));
	return {
		...result,
		rerenderWith: (next: AudioOutletContext) =>
			result.rerender(tree(next, fresh, client)),
	};
};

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
		noChunks: false,
		offline: false,
		ready: undefined,
		seq: 0,
		unlockAfter: 3,
	});
	localStorage.clear();
	sessionStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

it("enters fresh: flushes the audio, starts the receipt and writes every block", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
	expect(server.s.calls).toEqual(
		expect.arrayContaining([
			"start",
			"generate title",
			"generate summary",
			"generate popcorns",
		]),
	);
	// Nothing is read before the receipt exists.
	expect(server.s.calls.indexOf("get")).toBeGreaterThan(
		server.s.calls.indexOf("start"),
	);
	expect(await screen.findByText("Market day")).toBeTruthy();
});

it("opens prepared cards in the host's order and asks only for unfinished blocks", async () => {
	server.s.blocks = ["summary", "title"];
	server.s.ready = ["title", "summary"];
	server.s.items = [...server.write.summary, ...server.write.title].map(
		(item) => ({ ...item }),
	);
	renderDeck(outlet(), true);
	expect(await screen.findByText("Market day")).toBeTruthy();
	expect(server.s.calls).toContain("generate popcorns");
	expect(server.s.calls).not.toContain("generate summary");
	expect(server.s.calls).not.toContain("generate title");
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
		await screen.findByText("Market day");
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
	await screen.findByText("Market day");
	expect(ctx.flushAudio).not.toHaveBeenCalled();
	expect(server.s.calls).not.toContain("start");
	expect(server.s.calls).not.toContain("generate title");
	expect(server.s.calls).toContain("generate summary");
});

it("never treats the server’s early finish threshold as approval of the remaining cards", async () => {
	server.s.unlockAfter = 2;
	const ctx = outlet();
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	expect(screen.getByTestId("portal-receipt-finish-button").textContent).toBe(
		"Wrap up",
	);

	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	expect(server.s.calls).toContain("decide title approved");
	expect(screen.getByTestId("portal-receipt-finish-button").textContent).toBe(
		"Wrap up",
	);

	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("More benches");
	const finish = await screen.findByTestId("portal-receipt-finish-button");
	expect(screen.getByTestId("portal-receipt-count").textContent).toBe(
		"2 of 3 checked",
	);

	await act(async () => {
		fireEvent.click(finish);
	});
	expect(ctx.finishRecording).not.toHaveBeenCalled();
	fireEvent.click(await screen.findByTestId("portal-review-no-time"));
	expect(ctx.finishRecording).not.toHaveBeenCalled();
	fireEvent.click(screen.getByTestId("portal-review-confirm-exit"));
	await waitFor(() => expect(ctx.finishRecording).toHaveBeenCalledTimes(1));
	expect(server.s.items.map((i) => i.status)).toEqual([
		"approved",
		"approved",
		"pending",
	]);
});

it("holds Revise back when it is tapped as soon as the card appears", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
	expect(
		await screen.findByText(
			"Say out loud what should change, then tap Rewrite.",
		),
	).toBeTruthy();
	// Only the flush on entering: the tap cut nothing.
	expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
	expect(screen.getByText("Market day")).toBeTruthy();
});

it("opens on the done card when everything is already checked", async () => {
	server.s.exists = true;
	server.s.blocks = ["title", "summary", "popcorns"];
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
	const done = await screen.findByTestId("portal-receipt-done");
	expect(done.textContent).toContain("Nice work, your receipt is ready");
	expect(screen.getByTestId("portal-receipt-done-count").textContent).toBe(
		"1 card checked",
	);

	// Finishing says so, and a second tap does not finish twice.
	let finish = () => {};
	ctx.finishRecording = vi.fn(
		() =>
			new Promise<void>((resolve) => {
				finish = resolve;
			}),
	);
	const button = screen.getByTestId("portal-receipt-finish-button");
	expect(button.textContent).toBe("Wrap up");
	await act(async () => {
		fireEvent.click(button);
	});
	await waitFor(() =>
		expect(button.textContent).toBe("Wrapping up your receipt"),
	);
	await act(async () => {
		fireEvent.click(button);
	});
	await waitFor(() => expect(ctx.finishRecording).toHaveBeenCalledTimes(1));
	await act(async () => finish());
	await waitFor(() => expect(button.textContent).toBe("Wrap up"));
});

it("tells the room what to do with the title, and not while Revise is held back", async () => {
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	expect(screen.getByTestId("portal-receipt-card-guide").textContent).toBe(
		"Say what should change, then swipe left to rewrite. Swipe right to approve.",
	);
	fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
	await screen.findByText("Say out loud what should change, then tap Rewrite.");
	expect(screen.queryByTestId("portal-receipt-card-guide")).toBeNull();
});

it("disables Revise while the recording is paused", async () => {
	const ctx = { ...outlet(), isRecording: false };
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	expect(
		(screen.getByTestId("portal-receipt-revise-button") as HTMLButtonElement)
			.disabled,
	).toBe(true);
	expect(screen.getByText("Recording is paused")).toBeTruthy();
});

it("marks the summary card for the preview highlight", async () => {
	renderDeck(outlet(), true);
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
		(
			approve?.element as {
				props: { children: { props: { to: string; replace: boolean } } };
			}
		).props.children.props,
	).toMatchObject({ replace: true, to: ".." });
	expect(verify?.children?.find((r) => r.index)).toBeTruthy();
});

it("starts on the first review card with one gesture hint per conversation", async () => {
	renderDeck(outlet(), true);
	const title = await screen.findByTestId("portal-receipt-card-title");
	expect(screen.queryByTestId("portal-receipt-instructions")).toBeNull();
	expect(screen.queryByTestId("portal-receipt-start-button")).toBeNull();
	expect(title.parentElement?.hasAttribute("data-hint")).toBe(true);
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	const summary = await screen.findByTestId("portal-receipt-card-summary");
	expect(summary.parentElement?.hasAttribute("data-hint")).toBe(false);
	cleanup();
	renderDeck(outlet(), false);
	await screen.findByTestId("portal-receipt-card-summary");
	expect(document.querySelector("[data-hint]")).toBeNull();
});

it("waits for the first audio, then shows card 1 without a tap", async () => {
	server.s.noChunks = true;
	const ctx = outlet();
	const { rerenderWith } = renderDeck(ctx, true);
	expect(await screen.findByTestId("portal-receipt-needs-audio")).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-error")).toBeNull();

	server.s.noChunks = false;
	rerenderWith({ ...ctx, chunksLanded: 1 });
	expect(await screen.findByText("Market day")).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-needs-audio")).toBeNull();
	// Only the first run cut a chunk.
	expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
});

/** How the open card came in: DeckCard's stack holds it. */
const entered = (block: string) =>
	screen.getByTestId(`portal-receipt-card-${block}`).parentElement?.dataset
		.enter;
/** The first card shows the two swipes once. */
const hinted = (block: string) =>
	screen.getByTestId(`portal-receipt-card-${block}`).parentElement?.dataset
		.hint !== undefined;

it("can return to the same unchecked card from either wrap-up step", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	for (const confirm of [false, true]) {
		fireEvent.click(screen.getByTestId("portal-receipt-finish-button"));
		if (confirm)
			fireEvent.click(await screen.findByTestId("portal-review-no-time"));
		fireEvent.click(await screen.findByTestId("portal-review-continue"));
		await waitFor(() =>
			expect(screen.queryByTestId("portal-review-continue")).toBeNull(),
		);
		expect(screen.getByText("Market day")).toBeTruthy();
	}
	expect(ctx.finishRecording).not.toHaveBeenCalled();
	expect(server.s.calls.filter((c) => c.startsWith("decide"))).toEqual([]);
});

it("goes back to Talk with Back while there is nothing to undo", async () => {
	const ctx = { ...outlet(), toTalk: vi.fn() };
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-undo-button"));
	expect(ctx.toTalk).toHaveBeenCalledTimes(1);
	expect(screen.getByText("Market day")).toBeTruthy();
});

it("undoes an approval: the card is back and pending is sent after the approval", async () => {
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	expect(entered("title")).toBe("next");
	expect(hinted("title")).toBe(true);
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	expect(entered("summary")).toBe("next");

	fireEvent.click(screen.getByTestId("portal-receipt-undo-button"));
	// Approval sends the card to the right. Undo brings it back from that side.
	expect(entered("title")).toBe("right");
	// The first card does not show the swipes again.
	expect(hinted("title")).toBe(false);
	expect(await screen.findByText("Market day")).toBeTruthy();
	await waitFor(() =>
		expect(server.s.calls.filter((c) => c.startsWith("decide"))).toEqual([
			"decide title approved",
			"decide title pending",
		]),
	);
	// The card it displaced comes next.
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	expect(await screen.findByText("We spoke about the market.")).toBeTruthy();
});

/** Every word on the card's buttons, by test id. */
const dockWords = () =>
	Object.fromEntries(
		[
			"portal-receipt-revise-button",
			"portal-receipt-edit-button",
			"portal-receipt-skip-button",
			"portal-receipt-leave-out-button",
			"portal-receipt-approve-button",
		].map((id) => [
			id.replace(/^portal-receipt-|-button$/g, ""),
			screen.queryByTestId(id)?.textContent?.trim() ?? null,
		]),
	);

it("offers the same three actions on a title, summary and point", async () => {
	const ctx = outlet();
	renderDeck(ctx, true);
	for (const text of [
		"Market day",
		"We spoke about the market.",
		"More benches",
	]) {
		await screen.findByText(text);
		expect(dockWords()).toEqual({
			approve: "Approve",
			edit: "Edit",
			"leave-out": null,
			revise: "Rewrite",
			skip: null,
		});
		fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	}
	await screen.findByTestId("portal-receipt-done");
	const finish = screen.getByTestId(
		"portal-receipt-finish-button",
	) as HTMLButtonElement;
	await waitFor(() => expect(finish.disabled).toBe(false));
	fireEvent.click(finish);
	await waitFor(() => expect(ctx.finishRecording).toHaveBeenCalledTimes(1));
	expect(screen.queryByTestId("portal-review-no-time")).toBeNull();
});

it("asks for spoken feedback before rewriting a point and never discards it", async () => {
	renderDeck(outlet(), true);
	for (const text of ["Market day", "We spoke about the market."]) {
		await screen.findByText(text);
		fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	}
	await screen.findByText("More benches");
	fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
	await screen.findByText("Say out loud what should change, then tap Rewrite.");
	expect(screen.getByText("More benches")).toBeTruthy();
	expect(server.s.calls).not.toContain("decide p1 dropped");
});

it("explains a voice rewrite once, on a card of its own, until Got it", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		// The rewrite runs until the test ends.
		vi.mocked(reviseReceiptItem).mockImplementationOnce(
			() => new Promise(() => {}),
		);
		renderDeck(outlet(), true);
		await screen.findByText("Market day");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(3000);
		});
		fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
		const card = await screen.findByTestId("portal-receipt-revise-explainer");
		expect(card.textContent).toContain("Rewriting Title in the background");
		// The explainer has the stage and the Dock: the next card waits behind it.
		expect(screen.queryByText("We spoke about the market.")).toBeNull();
		expect(screen.queryByTestId("portal-receipt-approve-button")).toBeNull();
		fireEvent.click(screen.getByTestId("portal-receipt-explainer-dismiss"));
		expect(screen.queryByTestId("portal-receipt-revise-explainer")).toBeNull();
		expect(await screen.findByText("We spoke about the market.")).toBeTruthy();
		expect(sessionStorage.getItem("portal_verify_revise_explained")).toBe("1");
	} finally {
		vi.useRealTimers();
	}
});

it("keeps waiting for the first audio through a dropped connection", async () => {
	server.s.noChunks = true;
	const ctx = outlet();
	const { rerenderWith } = renderDeck(ctx, true);
	expect(await screen.findByTestId("portal-receipt-needs-audio")).toBeTruthy();

	server.s.offline = true;
	const tried = server.s.calls.length;
	rerenderWith({ ...ctx, chunksLanded: 1 });
	await waitFor(() => expect(server.s.calls.length).toBeGreaterThan(tried));
	expect(screen.getByTestId("portal-receipt-needs-audio")).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-error")).toBeNull();

	server.s.offline = false;
	server.s.noChunks = false;
	rerenderWith({ ...ctx, chunksLanded: 2 });
	expect(await screen.findByText("Market day")).toBeTruthy();
	expect(screen.queryByTestId("portal-receipt-needs-audio")).toBeNull();
});

it("tries again every 8 seconds while recording, through a ticking recording time", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		server.s.noChunks = true;
		const ctx = outlet();
		const { rerenderWith } = renderDeck(ctx, true);
		expect(
			await screen.findByTestId("portal-receipt-needs-audio"),
		).toBeTruthy();
		server.s.noChunks = false;
		// The recording screen renders once a second; the retry timer must not restart.
		for (let second = 1; second <= 8; second++) {
			rerenderWith({ ...ctx, recordingTime: 60 + second });
			await act(async () => {
				await vi.advanceTimersByTimeAsync(1000);
			});
		}
		expect(await screen.findByText("Market day")).toBeTruthy();
		expect(ctx.flushAudio).toHaveBeenCalledTimes(1);
	} finally {
		vi.useRealTimers();
	}
});

it("shows a voice rewrite: what changed, and who took part", async () => {
	const stamp = "2026-12-03T10:00:00.000Z";
	server.s.exists = true;
	server.s.blocks = ["title", "summary", "popcorns"];
	server.s.items = [
		{ ...server.write.title[0], shown_at: stamp, status: "approved" },
		{
			...server.write.summary[0],
			last_source: "voice_revise",
			previous: { text: "- Benches\n- Market" },
			shown_at: stamp,
			text: "- Benches\n- Market on Sunday",
		},
		{
			...server.base("demographics"),
			block: "demographics",
			rows: [
				{ key: "age", label: "Age", value: "40" },
				{ key: "place", label: "Place", value: "" },
			],
			shown_at: stamp,
		},
	];
	server.s.seq = 5;
	renderDeck(outlet(), false);

	const card = await screen.findByTestId("portal-receipt-card-summary");
	expect(card.querySelector("[data-model-label]")?.textContent).toBe(
		"Rewritten",
	);
	// The changes are marked in place on arrival, in reading order.
	const diff = screen.getByTestId("portal-receipt-diff");
	expect(diff.textContent?.replace(/\s+/g, " ").trim()).toBe(
		"Benches Market Market on Sunday",
	);
	// Bullets stay bullets, without a raw "- ".
	expect(diff.querySelectorAll("li")).toHaveLength(3);
	expect(card.querySelector("del")?.textContent?.trim()).toBe("Market");
	expect(card.querySelector("ins")?.textContent?.trim()).toBe(
		"Market on Sunday",
	);
	expect(screen.queryByText(/Show what changed/)).toBeNull();
	fireEvent.click(screen.getByText("Clean view"));
	expect(screen.queryByTestId("portal-receipt-diff")).toBeNull();
	expect(card.querySelector("ins, del")).toBeNull();
	expect(card.textContent).toContain("Market on Sunday");
	fireEvent.click(screen.getByText("Show changes"));
	expect(screen.getByTestId("portal-receipt-diff")).toBeTruthy();

	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByTestId("portal-receipt-card-demographics");
	expect(screen.getByText("Not said yet")).toBeTruthy();
	expect(
		screen.getByText(
			"Tell us out loud if you want to add or change any of these, then tap Rewrite.",
		),
	).toBeTruthy();
});

/** Revise the title once the tap guard allows it; `answer` is the server's reply. */
const reviseTitle = async (answer: () => Promise<unknown>) => {
	sessionStorage.setItem("portal_verify_revise_explained", "1");
	vi.mocked(reviseReceiptItem).mockImplementationOnce(answer as never);
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	await act(async () => {
		await vi.advanceTimersByTimeAsync(3000);
	});
	fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
	// The summary comes up while the title is away; the title returns after it.
	await screen.findByText("We spoke about the market.");
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	return screen.findByTestId("portal-receipt-card-title");
};

it("says no change was heard when a Revise brings back the same wording", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		const card = await reviseTitle(async () => {
			const title = server.s.items.find((i) => i.id === "title");
			Object.assign(title ?? {}, {
				last_source: "voice_revise",
				previous: { text: "Market day " },
				rev: 2,
			});
			return server.bump();
		});
		await waitFor(() =>
			expect(card.textContent).toContain(
				"No change heard yet. Say what should change, then tap Rewrite.",
			),
		);
		expect(card.querySelector("[data-model-label]")?.textContent).toBe(
			"No change",
		);
		expect(screen.queryByText(/Previously/)).toBeNull();
		expect(screen.getByTestId("portal-receipt-status").textContent).toBe("");
	} finally {
		vi.useRealTimers();
	}
});

it("says so on the card when a Revise fails", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		const card = await reviseTitle(async () => {
			throw Object.assign(new Error("Network Error"), { code: "ERR_NETWORK" });
		});
		await waitFor(() =>
			expect(card.textContent).toContain(
				"Could not update this card just now. Tap Rewrite again, or tap Edit.",
			),
		);
		expect(card.querySelector("[data-model-label]")?.textContent).toBe(
			"Generated",
		);
		// Edit clears the note: it does not come back on Cancel.
		fireEvent.click(screen.getByTestId("portal-receipt-edit-button"));
		fireEvent.click(screen.getByTestId("portal-receipt-cancel-button"));
		await screen.findByTestId("portal-receipt-card-title");
		expect(
			screen.queryByTestId("portal-receipt-note-revise-failed"),
		).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

it("counts a Revise that changed only a popcorn's kind or quote as a change", () => {
	const popcorn = {
		...server.write.popcorns[0],
		last_source: "voice_revise",
		previous: { kind: "need", phrase: "More benches", quote: null },
	} as unknown as Parameters<typeof reviseChangedNothing>[0];
	expect(reviseChangedNothing(popcorn)).toBe(true);
	expect(
		reviseChangedNothing({ ...popcorn, kind: "observation" } as never),
	).toBe(false);
	expect(
		reviseChangedNothing({ ...popcorn, quote: "We need benches" } as never),
	).toBe(false);
});

it("lists what the Summary left out under it, and not while editing", async () => {
	const stamp = "2026-12-03T10:00:00.000Z";
	server.s.exists = true;
	server.s.blocks = ["title", "summary", "popcorns"];
	server.s.items = [
		{ ...server.write.title[0], shown_at: stamp, status: "approved" },
		{
			...server.write.summary[0],
			left_out: ["Parking near the square", "The bus timetable"],
			shown_at: stamp,
		},
	];
	server.s.seq = 5;
	renderDeck(outlet(), false);

	const card = await screen.findByTestId("portal-receipt-card-summary");
	const leftOut = screen.getByTestId("portal-receipt-left-out");
	expect(card.contains(leftOut)).toBe(true);
	expect(leftOut.textContent).toContain("Also heard, not in the summary");
	expect(
		[...leftOut.querySelectorAll("li")].map((li) => li.textContent),
	).toEqual(["Parking near the square", "The bus timetable"]);
	const hint = screen.getByTestId("portal-receipt-left-out-tip");
	expect(card.contains(hint)).toBe(false);
	expect(hint.textContent).toContain(
		"Want any of these kept? Say it out loud and tap Rewrite.",
	);

	fireEvent.click(screen.getByTestId("portal-receipt-edit-button"));
	expect(screen.queryByTestId("portal-receipt-left-out")).toBeNull();
	expect(screen.queryByTestId("portal-receipt-left-out-tip")).toBeNull();
	fireEvent.click(screen.getByTestId("portal-receipt-cancel-button"));
	expect(await screen.findByTestId("portal-receipt-left-out")).toBeTruthy();
});

it("shows no left-out list on a Summary that left nothing out", async () => {
	server.s.unlockAfter = 99;
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	expect(screen.queryByTestId("portal-receipt-left-out")).toBeNull();
});

it("says the next card is being made ready while the next block is written", async () => {
	const generate = vi.mocked(generateReceiptBlock);
	const real = generate.getMockImplementation();
	generate.mockImplementation(() => new Promise(() => {}));
	try {
		server.s.exists = true;
		server.s.blocks = ["title"];
		server.s.items = [
			{
				...server.write.title[0],
				shown_at: "2026-12-03T10:00:00.000Z",
				status: "approved",
			},
		];
		server.s.seq = 4;
		renderDeck(outlet(), false);
		const wait = await screen.findByTestId("portal-receipt-wait");
		expect(wait.textContent).toContain("Getting your next card ready...");
		expect(wait.textContent).not.toContain("Writing the next one");
	} finally {
		if (real) generate.mockImplementation(real);
	}
});

it("keeps a failed draft and waits for explicit approval after a successful save", async () => {
	server.s.unlockAfter = 0;
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-edit-button"));
	expect(screen.queryByTestId("portal-receipt-finish-button")).toBeNull();
	const field = () =>
		screen.getByTestId("portal-receipt-edit-field") as HTMLInputElement;
	fireEvent.change(field(), { target: { value: "Our Saturday market" } });
	vi.mocked(editReceiptItem).mockRejectedValueOnce(new Error("offline"));
	fireEvent.click(screen.getByTestId("portal-receipt-save-button"));
	await waitFor(() => expect(vi.mocked(editReceiptItem)).toHaveBeenCalled());
	await waitFor(() =>
		expect(field().closest("fieldset")?.disabled).toBe(false),
	);
	expect(field().value).toBe("Our Saturday market");
	fireEvent.click(screen.getByTestId("portal-receipt-save-button"));
	expect(await screen.findByText("Our Saturday market")).toBeTruthy();
	expect(server.s.calls).not.toContain("decide title approved");
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	await waitFor(() =>
		expect(server.s.calls).toContain("decide title approved"),
	);
	expect(vi.mocked(editReceiptItem).mock.calls.at(-1)?.[2]).toMatchObject({
		approve: false,
		rev: 1,
		text: "Our Saturday market",
	});
});

it("does not finish ahead of an outstanding decision", async () => {
	server.s.unlockAfter = 0;
	const ctx = outlet();
	renderDeck(ctx, true);
	await screen.findByText("Market day");
	let send = () => {};
	vi.mocked(decideReceiptItem).mockImplementationOnce(
		() =>
			new Promise((resolve) => {
				send = () => resolve(server.bump() as never);
			}),
	);
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	const finish = screen.getByTestId(
		"portal-receipt-finish-button",
	) as HTMLButtonElement;
	expect(finish.disabled).toBe(true);
	fireEvent.click(finish);
	expect(ctx.finishRecording).not.toHaveBeenCalled();
	await act(async () => send());
	await waitFor(() => expect(finish.disabled).toBe(false));
	fireEvent.click(finish);
	fireEvent.click(await screen.findByTestId("portal-review-no-time"));
	fireEvent.click(screen.getByTestId("portal-review-confirm-exit"));
	await waitFor(() => expect(ctx.finishRecording).toHaveBeenCalledTimes(1));
});

it.each(["cut", "upload"])(
	"does not buy a rewrite if the %s has timed out",
	async (part) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			sessionStorage.setItem("portal_verify_revise_explained", "1");
			const ctx = outlet();
			renderDeck(ctx, true);
			await screen.findByText("Market day");
			await act(async () => {
				await vi.advanceTimersByTimeAsync(3000);
			});
			const waiting = new Promise<never>(() => {});
			ctx.flushAudio = vi.fn(async () =>
				part === "cut"
					? waiting
					: { landed: waiting, until: new Date().toISOString() },
			);
			const before = vi.mocked(reviseReceiptItem).mock.calls.length;
			fireEvent.click(screen.getByTestId("portal-receipt-revise-button"));
			await screen.findByText("We spoke about the market.");
			await act(async () => {
				await vi.advanceTimersByTimeAsync(46_000);
			});
			fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
			expect(
				await screen.findByTestId("portal-receipt-note-audio"),
			).toBeTruthy();
			expect(vi.mocked(reviseReceiptItem).mock.calls).toHaveLength(before);
		} finally {
			vi.useRealTimers();
		}
	},
);

it("offers the enabled Popcorn types and saves the corrected type with the wording", async () => {
	renderDeck(outlet(), true);
	await screen.findByText("Market day");
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("We spoke about the market.");
	fireEvent.click(screen.getByTestId("portal-receipt-approve-button"));
	await screen.findByText("More benches");
	fireEvent.click(screen.getByTestId("portal-receipt-edit-button"));
	const select = screen.getByTestId(
		"portal-receipt-edit-kind",
	) as HTMLSelectElement;
	expect([...select.options].map((o) => o.value)).toEqual(["need", "idea"]);
	fireEvent.change(select, { target: { value: "idea" } });
	expect(screen.getByText("Popcorn · Idea")).toBeTruthy();
	expect(
		screen.getByRole("combobox", {
			description: "A suggestion that no one has committed to yet.",
			name: "Popcorn type",
		}),
	).toBe(select);
	fireEvent.change(screen.getByTestId("portal-receipt-edit-field"), {
		target: { value: "Try a longer bench" },
	});
	fireEvent.click(screen.getByTestId("portal-receipt-save-button"));
	await waitFor(() =>
		expect(vi.mocked(editReceiptItem).mock.calls.at(-1)?.[2]).toMatchObject({
			approve: false,
			kind: "idea",
			phrase: "Try a longer bench",
			rev: 1,
		}),
	);
});

it("checks prepared drafts only after the stopped recording lands, without cutting feedback", async () => {
	let complete!: () => void;
	const stoppedAudio = new Promise<void>((resolve) => {
		complete = resolve;
	});
	const ctx = { ...outlet(), chunksLanded: 1, stoppedAudio };
	renderDeck(ctx, true);
	await act(async () => {});
	expect(server.s.calls).not.toContain("start");
	expect(server.s.calls.filter((c) => c.startsWith("generate"))).toEqual([]);
	expect(ctx.flushAudio).not.toHaveBeenCalled();
	await act(async () => complete());
	await waitFor(() => expect(server.s.calls).toContain("generate summary"));
	expect(server.s.calls.filter((c) => c === "start")).toHaveLength(1);
});
