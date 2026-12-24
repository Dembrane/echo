import { expect, type Page, test } from "@playwright/test";
import type { RoomFrame } from "../src/features/present-map/room/roomFrame";
import type { PilotSnapshot } from "../src/features/report-v2/contract/present-map.gen";

async function pair(page: Page, frame: RoomFrame) {
	await page.route("**/presenter-test", (route) =>
		route.fulfill({
			body: "<!doctype html><title>Presenter</title>",
			contentType: "text/html",
		}),
	);
	await page.goto("/presenter-test");
	return page.evaluate((view) => {
		const key = crypto.randomUUID();
		const channel = new BroadcastChannel(`dembrane-map-${key}`);
		channel.onmessage = ({ data }) => {
			if (data.type === "hello")
				channel.postMessage({ frame: view, type: "frame" });
		};
		setInterval(
			() => channel.postMessage({ id: view.stepId, type: "beat" }),
			2000,
		);
		return key;
	}, frame);
}

// Exercise the dashboard entry point, a real BroadcastChannel and the room's
// own fetch. The presenter tab knows references only, as in screenChannel.ts.
test("only a paired screen reads the room and a withdrawn point clears it", async ({
	context,
	page,
}) => {
	const path = "/present/screen/map";
	const projectId = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
	const endpoint = `/api/v2/bff/present/projects/${projectId}/map-pilot/room`;
	const reads: string[] = [];
	const conversationId = "roomconv0001";
	const id = "roompoint001";
	const other = "roompoint002";
	const revision = "r".repeat(20);
	const frame: RoomFrame = {
		entity: "points",
		ids: [id, other],
		layout: "columns",
		playback: true,
		projectId,
		revisions: [revision, revision],
		selectedId: id,
		stepId: "step-1",
	};
	const snapshot: PilotSnapshot = {
		audience: "room",
		conversations: [
			{
				id: conversationId,
				number: 4,
				recordedAt: "2026-03-04",
				title: "Room to walk",
			},
		],
		points: [
			{ id, phrase: "A bench in the shade" },
			{ id: other, phrase: "Keep the path clear" },
		].map(({ id, phrase }) => ({
			conversationId,
			evidence: null,
			id,
			kind: "need" as const,
			origin: "receipt" as const,
			phrase,
			revision,
			roomEligible: true,
			verbatim: false,
			verified: true,
		})),
		truncated: false,
	};
	const widgets: string[] = [];
	await context.route(
		/^https:\/\/(?:tally\.so|r\.dembrane\.com|[^/]+\.posthog\.com)\//,
		(route) => {
			widgets.push(route.request().url());
			return route.abort();
		},
	);
	await context.route("**/api/**", (route) => {
		const req = route.request();
		const resource = new URL(req.url()).pathname;
		reads.push(`${req.method()} ${resource}`);
		return resource === endpoint
			? route.fulfill({
					headers: { "Cache-Control": "no-store" },
					json: snapshot,
				})
			: route.fulfill({ json: {}, status: 403 });
	});
	const nonce = await pair(page, frame);

	const room = await context.newPage();
	await room.goto(path);
	await expect(room.getByText("The screen is clear.")).toBeVisible();
	expect(reads).toEqual([]);

	await room.goto(`${path}?open=1#${nonce}`);
	const viewer = room.getByTestId("room-reader");
	await expect(viewer).toContainText("A bench in the shade");
	await expect(viewer.getByTestId("focus-slide")).toBeVisible();
	if (await room.evaluate(() => document.fullscreenEnabled)) {
		await viewer.getByRole("button", { name: "Full screen" }).click();
		await viewer.getByRole("button", { name: "Exit fullscreen" }).click();
		await expect(viewer.getByTestId("focus-slide")).toBeVisible();
	}
	// Choosing a source in Slides changes the presentation itself. Following
	// a related item lower down is a detour and resumes the original sequence.
	const picker = viewer.getByTestId("presentation-content");
	const choose = async (label: string) => {
		await picker.click();
		await room.getByRole("menuitem", { exact: true, name: label }).click();
	};
	await expect(picker).toHaveAttribute("data-content", "points");
	await choose("Conversations");
	await expect(viewer.getByTestId("focus-slide").locator("h2")).toContainText(
		"Room to walk",
	);
	await viewer.getByTestId("presentation-popcorn").click();
	await expect(picker).toHaveAttribute("data-content", "conversations");
	await expect(viewer.getByTestId("popcorn-phrase").first()).toContainText(
		"Room to walk",
	);
	await viewer.getByTestId("presentation-map").click();
	await expect(picker).toHaveAttribute("data-content", "conversations");
	await expect(viewer.getByTestId("report-v2-layer-conversation")).toHaveCount(
		0,
	);
	await choose("Key points");
	await expect(picker).toHaveAttribute("data-content", "points");
	await expect(viewer.getByTestId("presentation-story")).toBeVisible();
	await viewer.getByTestId("presentation-story").click();
	await expect(viewer.getByTestId("presentation-story")).toHaveAttribute(
		"aria-expanded",
		"false",
	);
	await viewer.getByTestId("presentation-popcorn").click();
	await expect(viewer.getByTestId("popcorn-phrase").first()).toContainText(
		"A bench in the shade",
	);
	const stage = viewer.getByTestId("map-popcorn");
	const control = (name: string) =>
		stage.getByRole("button", { exact: true, name });
	await control("Pause").click();
	await control("List").click();
	await control("Keep the path clear").click();
	await control("Stage").click();
	await viewer
		.getByTestId("popcorn-phrase")
		.filter({ hasText: "A bench in the shade" })
		.click();
	const slide = viewer.getByTestId("focus-slide");
	await expect(slide).toBeVisible();
	await slide.getByRole("button", { name: "See this conversation" }).click();
	await expect(slide.locator("[data-branches]")).toContainText(
		"A bench in the shade",
	);
	await expect(slide).not.toContainText("Keep the path clear");
	await viewer.getByRole("button", { name: "Close slides" }).click();
	await expect(control("Play")).toBeVisible();
	await expect(stage.getByTestId("popcorn-phrase")).toHaveCount(1);
	await expect(stage.getByTestId("popcorn-phrase")).toContainText(
		"A bench in the shade",
	);
	expect(new URL(room.url()).hash).toBe("");
	expect(new URL(room.url()).search).toBe("");
	expect(reads.length).toBeGreaterThan(0);

	snapshot.points = snapshot.points.filter((p) => p.id !== id);
	await expect(room.getByText("The screen is clear.")).toBeVisible({
		timeout: 11000,
	});
	await expect(viewer).toHaveCount(0);
	expect(new Set(reads)).toEqual(new Set([`GET ${endpoint}`]));
	const before = reads.length;
	await room.reload();
	await expect(room.getByText("The screen is clear.")).toBeVisible();
	expect(reads).toHaveLength(before);
	expect(widgets).toEqual([]);
});

test("live Popcorn opens on approved words, switches to the first point and clears on withdrawal", async ({
	context,
	page,
}) => {
	const projectId = "0b6f2c1e-6d3a-4c8e-9a1b-2f4d5e6a7b8c";
	const nonce = await pair(page, {
		entity: "conversations",
		ids: [],
		layout: "popcorn",
		live: true,
		playback: false,
		projectId,
		revisions: [],
		selectedId: null,
		stepId: "opening",
	});
	const c = {
		id: "roomconv0001",
		number: 1,
		recordedAt: "2026-03-04",
		title: null,
	};
	const snapshot: PilotSnapshot = {
		audience: "room",
		awaiting: "first",
		conversations: [],
		points: [],
		truncated: false,
	};
	const reads: string[] = [];
	await context.route("**/api/**", (route) => {
		const request = route.request();
		const path = new URL(request.url());
		reads.push(`${request.method()} ${path.pathname}${path.search}`);
		return route.fulfill({
			headers: { "Cache-Control": "no-store" },
			json: snapshot,
		});
	});
	const room = await context.newPage();
	await room.goto(`/present/screen/map#${nonce}`);
	await expect(room.getByTestId("room-opening")).toBeVisible();
	// A page restore forces a fresh authorised read without waiting on a poll.
	const refresh = () =>
		room.evaluate(() => window.dispatchEvent(new Event("pageshow")));
	const phrase = room.getByTestId("popcorn-phrase").first();
	delete snapshot.awaiting;
	snapshot.conversations = [
		{ ...c, summary: "- Shelter matters.\n- Leave space for a wheelchair." },
	];
	await refresh();
	await expect(phrase).toContainText("Shelter matters.");
	await expect(room.getByTestId("presentation-content")).toHaveCount(0);
	await phrase.click();
	const slide = room.getByTestId("focus-slide");
	await expect(slide).toContainText("Leave space for a wheelchair.");
	await expect(slide).not.toContainText("0 key points");
	snapshot.conversations = [c];
	snapshot.points = [
		{
			conversationId: c.id,
			evidence: null,
			id: "roompoint001",
			kind: "need",
			origin: "receipt",
			phrase: "Keep the path clear",
			revision: "r".repeat(20),
			roomEligible: true,
			verbatim: false,
			verified: true,
		},
	];
	await refresh();
	await expect(phrase).toContainText("Keep the path clear");
	await expect(room.getByTestId("presentation-content")).toHaveAttribute(
		"data-content",
		"points",
	);
	await expect(slide).toHaveCount(0);
	snapshot.conversations = [];
	snapshot.points = [];
	await refresh();
	await expect(room.getByText("The screen is clear.")).toBeVisible();
	await expect(phrase).toHaveCount(0);
	expect(new Set(reads)).toEqual(
		new Set([
			`GET /api/v2/bff/present/projects/${projectId}/map-pilot/room?opening=conversations`,
		]),
	);
});
