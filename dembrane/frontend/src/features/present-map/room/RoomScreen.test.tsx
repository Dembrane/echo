// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { MantineProvider } from "@mantine/core";
import {
	act,
	cleanup,
	fireEvent,
	render,
	renderHook,
	screen,
	within,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { PilotSnapshot } from "@/features/report-v2/contract/present-map.gen";
import { bff } from "@/lib/bff";
import { ApiRequestError } from "@/lib/errors/read";
import { mapScreenPath } from "../paths";
import { captureStep } from "../story";
import { initialPilotView } from "../viewer/model";
import { roomArtifact } from "./artifact";
import { RoomPreview } from "./RoomPreview";
import { RoomScreen } from "./RoomScreen";
import { frameFor, openingFrame, RoomFrame, resolveRoom } from "./roomFrame";
import { ROOM_REFRESH_MS, ROOM_TIMEOUT_MS, useRoomRead } from "./useRoomRead";

vi.mock("@/lib/bff", () => ({ bff: { get: vi.fn(), post: vi.fn() } }));
vi.mock("../i18n", () => ({ usePilotCatalog: () => true }));
vi.mock("@/features/report-v2/i18n", () => ({
	useReportV2Catalog: () => true,
}));
vi.mock("./Presentation", () => ({
	Presentation: ({
		content: { snapshot },
	}: {
		content: { snapshot: PilotSnapshot };
	}) => {
		if (snapshot.audience !== "room")
			throw new Error("The room can only display its own read-only view");
		return (
			<article>
				{snapshot.points.map((p) => (
					<span key={p.id}>{p.phrase}</span>
				))}
			</article>
		);
	},
}));

const projectId = "12345678-4321-4123-a321-0123456789ab";
const room: PilotSnapshot = {
	audience: "room",
	conversations: [
		{ id: "source000001", number: 3, recordedAt: "2026-02-20", title: null },
	],
	points: ["A covered bench", "Room to pass"].map((phrase, i) => ({
		conversationId: "source000001",
		evidence: null,
		id: `point000000${i}`,
		kind: "need",
		origin: "receipt",
		phrase,
		revision: "abcdefghijk123456789",
		roomEligible: true,
		verbatim: false,
		verified: true,
	})),
	truncated: false,
};
const host: PilotSnapshot = {
	...room,
	audience: "host",
	conversations: room.conversations.map((c) => ({
		...c,
		title: "PRIVATE_SEARCH",
	})),
	points: [
		...room.points.map((p) => ({ ...p, evidence: "PRIVATE_PASSAGE" })),
		{
			...room.points[0],
			id: "pointprivate",
			phrase: "PRIVATE_PHRASE",
			roomEligible: false,
		},
	],
};
const steps = host.points.map(({ id }, index) => {
	const step = captureStep(
		host,
		{ ...initialPilotView, query: "PRIVATE_SEARCH", selectedId: id },
		`step-${index}`,
	);
	if (!step) throw new Error("Missing step");
	return step;
});
const frame = frameFor(projectId, steps[0]);
if (!frame) throw new Error("Invalid frame in the test fixture");

class TestChannel {
	static open = new Set<TestChannel>();
	static messages: unknown[] = [];
	onmessage: ((event: MessageEvent) => void) | null = null;
	constructor(readonly name: string) {
		TestChannel.open.add(this);
	}
	close() {
		TestChannel.open.delete(this);
	}
	postMessage(data: unknown) {
		TestChannel.messages.push(data);
		for (const peer of TestChannel.open) {
			if (peer !== this && peer.name === this.name)
				queueMicrotask(() => {
					if (TestChannel.open.has(peer))
						peer.onmessage?.(
							new MessageEvent("message", { data: structuredClone(data) }),
						);
				});
		}
	}
}

beforeAll(() => {
	i18n.load("en-US", {});
	i18n.activate("en-US");
	window.matchMedia = vi.fn().mockImplementation((media) => ({
		addEventListener() {},
		matches: false,
		media,
		removeEventListener() {},
	}));
});
beforeEach(() => {
	vi.useFakeTimers({
		toFake: [
			"Date",
			"setInterval",
			"setTimeout",
			"clearTimeout",
			"clearInterval",
		],
	});
	vi.stubGlobal("BroadcastChannel", TestChannel);
	vi.spyOn(window, "open").mockImplementation(() => null);
	vi.mocked(bff.get).mockResolvedValue(room);
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	vi.mocked(bff.get).mockReset();
	window.history.replaceState({}, "", "/");
	TestChannel.open.clear();
	TestChannel.messages = [];
});
const tick = (duration = 0) =>
	act(async () => {
		await vi.advanceTimersByTimeAsync(duration);
	});
const wrap = (child: ReactNode) => (
	<I18nProvider i18n={i18n}>
		<MantineProvider>{child}</MantineProvider>
	</I18nProvider>
);
function Host() {
	const [activeId, setId] = useState(steps[0].chapter.id);
	return (
		<RoomPreview
			projectId={projectId}
			story={{ activeId, steps, undo: [] }}
			snapshot={host}
			onStep={setId}
			onExit={() => {}}
		/>
	);
}

async function pair() {
	const controller = render(wrap(<Host />));
	await tick();
	expect(window.open).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", { name: "Show in room" }));
	const [url, target, features] = vi.mocked(window.open).mock.calls[0];
	expect(target).toBe("_blank");
	expect(features).toContain("noopener");
	expect(String(url)).toMatch(/^\/present\/screen\/map#[0-9a-f-]{36}$/);
	window.history.replaceState({}, "", String(url));
	const audience = render(wrap(<RoomScreen />));
	await tick();
	expect(window.location.hash).toBe("");
	const display = within(audience.container);
	expect(display.getByText("A covered bench")).toBeTruthy();
	expect(display.queryByText("Room to pass")).toBeNull();
	expect(screen.getByText("This view is on the room screen.")).toBeTruthy();
	return { controller, display };
}

describe("the same-computer room screen", () => {
	it("admits a waiting screen only for the explicit opening of a live stage", () => {
		const opening = openingFrame(projectId);
		const waiting = {
			...room,
			awaiting: "first" as const,
			conversations: [],
			points: [],
		};
		expect(RoomFrame.safeParse(opening).success).toBe(true);
		expect(RoomFrame.safeParse({ ...opening, live: undefined }).success).toBe(
			false,
		);
		expect(resolveRoom(frame, waiting)).toBeNull();
		expect(
			resolveRoom(opening, {
				...waiting,
				joinUrl: "https://portal.example.test",
			}),
		).toBeNull();
		expect(resolveRoom(opening, waiting)?.snapshot.points).toHaveLength(0);
		expect(
			resolveRoom(opening, { ...waiting, awaiting: "reading" }),
		).toBeNull();
		expect(
			resolveRoom(opening, { ...waiting, awaiting: undefined }),
		).toBeNull();
		expect(resolveRoom(opening, room)?.snapshot.points).toEqual(room.points);
		expect(
			resolveRoom(opening, {
				...room,
				points: room.points.map((p) => ({ ...p, spokenAt: "PRIVATE" })),
			}),
		).toBeNull();
		expect(
			resolveRoom(opening, {
				...room,
				conversations: room.conversations.map((c) => ({
					...c,
					durationSeconds: 30,
				})),
			}),
		).toBeNull();
	});
	it("starts with the whole room, then keeps every matching point, including a lone objection", () => {
		const result = resolveRoom(openingFrame(projectId, "conversations"), {
			...room,
			points: [
				{ ...room.points[0], kind: "need" },
				{ ...room.points[1], kind: "need" },
				{
					...room.points[0],
					id: "point0000003",
					kind: "objection",
					phrase: "Keep the pavement clear",
				},
			],
		});
		if (!result) throw new Error("Missing room view");
		const artifact = roomArtifact(result, "en-US");
		const chapters = artifact.chapters;
		expect(chapters.map((c) => c.stage.savedView?.ids.length)).toEqual([
			3, 2, 1,
		]);
		expect(chapters[1].stage.savedView?.ids).toEqual(
			room.points.map((p) => p.id),
		);
		expect(chapters[2].body).toBe("Keep the pavement clear");
		expect(
			chapters.every(
				(c) =>
					c.stage.camera.type === "fit_all" && c.stage.focusIds.length === 0,
			),
		).toBe(true);
	});

	it("offers only conversation views and uses approved summaries for shared words before the first point", () => {
		const opening = openingFrame(projectId, "conversations");
		const result = resolveRoom(opening, {
			...room,
			conversations: ["A sheltered bench.", "Put the bench under a tree."].map(
				(summary, i) => ({
					...room.conversations[0],
					id: `source00000${i + 1}`,
					number: i + 1,
					summary,
				}),
			),
			points: [],
		});
		if (!result) throw new Error("Missing room view");
		const artifact = roomArtifact(result, "en-US");
		expect(artifact.popcorns).toEqual([]);
		expect(artifact.meta.verifyEnabled).toBe(true);
		expect(artifact.views.map((v) => v.id)).toEqual([
			"connections",
			"frames",
			"days",
		]);
		for (const view of artifact.views)
			expect(view.entityModes).toEqual(["conversations"]);
		expect(artifact.conversations[0].mstNeighbors.map((n) => n.id)).toEqual([
			"source000002",
		]);
	});

	it("uses receipt text only with an explicit conversation opening and switches to points as they arrive", () => {
		const opening = openingFrame(projectId, "conversations");
		const first = {
			...room,
			conversations: [
				{
					...room.conversations[0],
					summary: "A seat where the first bus stops.",
				},
			],
			points: [],
		};
		expect(RoomFrame.safeParse(opening).success).toBe(true);
		expect(JSON.stringify(opening)).not.toContain("A seat");
		expect(
			resolveRoom(opening, {
				...first,
				awaiting: "first",
				conversations: [],
			})?.snapshot.awaiting,
		).toBe("first");
		expect(resolveRoom(opening, first)?.view.entity).toBe("conversations");
		expect(resolveRoom(openingFrame(projectId), first)).toBeNull();
		expect(
			resolveRoom(opening, {
				...first,
				conversations: first.conversations.map((c) => ({
					...c,
					revision: "PRIVATE",
				})),
			}),
		).toBeNull();
		expect(resolveRoom(frame, first)).toBeNull();
		expect(resolveRoom(opening, { ...first, conversations: [] })).toBeNull();
		expect(
			resolveRoom(opening, { ...first, conversations: room.conversations }),
		).toBeNull();
		expect(
			resolveRoom(opening, { ...room, conversations: first.conversations }),
		).toBeNull();
		expect(resolveRoom(opening, room)?.view.entity).toBe("points");
	});
	it("only transmits references and refuses host, changed, duplicated, hidden or contaminated data", () => {
		expect(RoomFrame.safeParse({ ...frame, body: "PRIVATE" }).success).toBe(
			false,
		);
		expect(JSON.stringify(frame)).not.toContain("PRIVATE");
		expect(resolveRoom(frame, host)).toBeNull();
		expect(
			resolveRoom(
				{
					...frame,
					ids: [frame.ids[0], frame.ids[0]],
					revisions: [...frame.revisions, ...frame.revisions],
				},
				room,
			),
		).toBeNull();
		for (const changes of [
			{ revision: "other" },
			{ roomEligible: false },
			{ evidence: "PRIVATE" },
			{ possibleSource: true as const },
		])
			expect(
				resolveRoom(frame, {
					...room,
					points: [{ ...room.points[0], ...changes }],
				}),
			).toBeNull();
		expect(
			resolveRoom(frame, {
				...room,
				conversations: [
					{ ...room.conversations[0], recordedAt: "2026-02-20T14:35:10Z" },
				],
			}),
		).toBeNull();
	});
	it("opens an unpaired address without fetching a project", async () => {
		window.history.replaceState({}, "", mapScreenPath);
		render(wrap(<RoomScreen />));
		await tick();
		expect(screen.getByText("The screen is clear.")).toBeTruthy();
		expect(bff.get).not.toHaveBeenCalled();
	});
	it("advances on command, blanks private steps, and clears on request", async () => {
		const { display } = await pair();
		expect(bff.get).toHaveBeenCalledTimes(2);
		fireEvent.click(screen.getByRole("button", { name: "Next" }));
		await tick();
		expect(display.getByText("Room to pass")).toBeTruthy();
		expect(display.queryByText("A covered bench")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Next" }));
		await tick();
		expect(display.queryByRole("article")).toBeNull();
		expect(
			screen.getByText(/This view is private or has changed/),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Previous" }));
		await tick();
		expect(display.getByText("Room to pass")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Clear screen" }));
		await tick();
		expect(display.queryByRole("article")).toBeNull();
		for (const word of [
			"PRIVATE",
			"pointprivate",
			"A covered bench",
			"Room to pass",
		])
			expect(JSON.stringify(TestChannel.messages)).not.toContain(word);
		expect(
			vi
				.mocked(bff.get)
				.mock.calls.every(
					([path]) => path === `/present/projects/${projectId}/map-pilot/room`,
				),
		).toBe(true);
		expect(bff.post).not.toHaveBeenCalled();
	});
	it("blanks a withdrawn point on reread and rejects a revoked session", async () => {
		const { display } = await pair();
		vi.mocked(bff.get).mockResolvedValue({
			...room,
			points: room.points.slice(1),
		});
		await tick(ROOM_REFRESH_MS);
		expect(display.queryByRole("article")).toBeNull();
		vi.mocked(bff.get).mockResolvedValue(room);
		await tick(ROOM_REFRESH_MS);
		expect(display.getByText("A covered bench")).toBeTruthy();
		vi.mocked(bff.get).mockRejectedValue(new ApiRequestError(403, {}));
		await tick(ROOM_REFRESH_MS);
		expect(display.queryByRole("article")).toBeNull();
	});
	it("clears on disconnection and requests fresh access before showing anything again", async () => {
		const { display, controller } = await pair();
		const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
		act(() => window.dispatchEvent(new Event("offline")));
		await tick();
		expect(display.queryByRole("article")).toBeNull();
		online.mockReturnValue(true);
		act(() => window.dispatchEvent(new Event("online")));
		await tick();
		expect(display.getByText("A covered bench")).toBeTruthy();
		controller.unmount();
		await tick();
		expect(display.queryByRole("article")).toBeNull();
	});
	it("expires a silent projector connection even with a working API", async () => {
		const { display } = await pair();
		for (const link of TestChannel.open) link.onmessage = null;
		await tick(12_000);
		expect(display.queryByRole("article")).toBeNull();
		expect(screen.getByText(/room screen did not respond/)).toBeTruthy();
	});
	it("keeps the same view until a recheck actually changes the projection", async () => {
		const read = renderHook(() => useRoomRead(frame, true));
		await tick();
		const initial = read.result.current.content;
		expect(initial).toBeDefined();
		vi.mocked(bff.get).mockResolvedValue(structuredClone(room));
		await tick(ROOM_REFRESH_MS);
		expect(bff.get).toHaveBeenCalledTimes(2);
		expect(read.result.current.content).toBe(initial);
		vi.mocked(bff.get).mockResolvedValue({ ...room, points: [] });
		await tick(ROOM_REFRESH_MS);
		expect(read.result.current.state).toBe("blank");
		expect(read.result.current.content).toBeUndefined();
	});
	it("prevents a hanging response from restoring the last frame", async () => {
		const read = renderHook(() => useRoomRead(frame, true));
		await tick();
		expect(read.result.current.state).toBe("ready");
		let finish: (v: unknown) => void = () => {};
		vi.mocked(bff.get).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		await tick(ROOM_REFRESH_MS + ROOM_TIMEOUT_MS);
		expect(read.result.current.state).toBe("blank");
		await act(async () => finish(room));
		expect(read.result.current.state).toBe("blank");
		await tick(ROOM_REFRESH_MS);
		expect(read.result.current.state).toBe("ready");
	});
});
