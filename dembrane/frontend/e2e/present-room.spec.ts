import { expect, test } from "@playwright/test";
import type { RoomFrame } from "../src/features/present-map/room/roomFrame";
import type { PilotSnapshot } from "../src/features/report-v2/contract/present-map.gen";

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
	const revision = "r".repeat(20);
	const frame: RoomFrame = {
		entity: "points",
		ids: [id],
		layout: "columns",
		playback: true,
		projectId,
		revisions: [revision],
		selectedId: id,
		stepId: "step-1",
	};
	const snapshot: PilotSnapshot = {
		audience: "room",
		conversations: [
			{ id: conversationId, number: 4, recordedAt: "2026-03-04", title: null },
		],
		points: [
			{
				conversationId,
				evidence: null,
				id,
				kind: "need",
				origin: "receipt",
				phrase: "A bench in the shade",
				revision,
				roomEligible: true,
				verbatim: false,
				verified: true,
			},
		],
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
	await page.route("**/presenter-test", (route) =>
		route.fulfill({
			body: "<!doctype html><title>Presenter</title>",
			contentType: "text/html",
		}),
	);
	await page.goto("/presenter-test");
	const nonce = await page.evaluate((view) => {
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

	const room = await context.newPage();
	await room.goto(path);
	await expect(room.getByText("The screen is clear.")).toBeVisible();
	expect(reads).toEqual([]);

	await room.goto(`${path}?open=1#${nonce}`);
	const viewer = room.getByTestId("present-map-viewer");
	await expect(viewer).toContainText("A bench in the shade");
	await expect(viewer.getByRole("button")).toHaveCount(0);
	await expect(viewer.getByRole("searchbox")).toHaveCount(0);
	expect(new URL(room.url()).hash).toBe("");
	expect(new URL(room.url()).search).toBe("");
	expect(reads.length).toBeGreaterThan(0);

	snapshot.points = [];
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
