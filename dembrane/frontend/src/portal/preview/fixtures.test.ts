// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { portalDefaults } from "@/components/project/portal-editor/portalForm";
import { buildPreviewMessage } from "@/components/project/portal-editor/preview/buildPreviewMessage";
import { apiNoAuth, initiateConversation, type ReceiptView } from "@/lib/api";
import { DEFAULT_RECEIPT_TEMPLATE } from "@/lib/receiptTemplate";
import type { PopcornMapView } from "@/portal/components/map/types";
import {
	answerRequests,
	PREVIEW_CONVERSATION_ID,
	PREVIEW_SHARE_TOKEN,
	previewEntry,
	seedPreview,
} from "./fixtures";

vi.mock("@/components/common/Toaster", () => ({
	toast: { error: vi.fn(), success: vi.fn() },
}));

const seeded = (
	screen: "verify-deck" | "finish" = "verify-deck",
	shared = true,
) => {
	const client = new QueryClient();
	const message = buildPreviewMessage({
		highlight: null,
		legal: null,
		screen,
		tags: [],
		topics: {
			available_topics: [
				{ is_custom: false, key: "actions", translations: {} },
				{ is_custom: false, key: "agreements", translations: {} },
			],
			selected_topics: ["actions", "agreements"],
		} as never,
		values: {
			...portalDefaults({ id: "p1", language: "en" } as Project, [
				"actions",
				"agreements",
			]),
			is_receipt_map_shared: shared,
			is_verify_enabled: true,
			// Popcorns are off by default; the edit below is of a popcorn.
			receipt_template: {
				...DEFAULT_RECEIPT_TEMPLATE,
				popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
			},
		},
	});
	seedPreview(client, "p1", message);
	return client;
};

beforeAll(() => {
	i18n.load("en", {});
	i18n.activate("en");
});

let undo: (() => void) | null = null;
afterEach(() => {
	undo?.();
	undo = null;
});

// ECHO-1062: the host clicks through the preview; the portal's own requests are answered
// inside the frame, and nothing else is.
describe("answerRequests", () => {
	it("starts the made-up conversation without sending anything", async () => {
		const send = vi.spyOn(window, "fetch");
		const xhr = vi.spyOn(window, "XMLHttpRequest");
		undo = answerRequests(seeded(), "p1");
		const conversation = await initiateConversation({
			name: "Table 3",
			pin: "",
			projectId: "p1",
			source: "PORTAL_AUDIO",
			tagIdList: [],
		});
		expect(conversation.id).toBe(PREVIEW_CONVERSATION_ID);
		expect(send).not.toHaveBeenCalled();
		expect(xhr).not.toHaveBeenCalled();
	});

	it("previews the new participant frame even before an upgrade", () => {
		expect(seeded().getQueryData(["participantProject", "p1"])).toMatchObject({
			is_card_portal_enabled: true,
		});
	});

	it("shows the thank-you screen's receipt as checked", () => {
		const view = seeded("finish").getQueryData([
			"verify",
			"receipt",
			PREVIEW_CONVERSATION_ID,
		]) as ReceiptView;
		expect(view.items.length).toBeGreaterThan(0);
		expect(view.items.every((i) => i.status === "approved")).toBe(true);
		expect(view.finish_unlocked).toBe(true);
	});

	it("answers the receipt, and keeps a check or an edit in the frame", async () => {
		undo = answerRequests(seeded(), "p1");
		const path = `/verify/receipt/${PREVIEW_CONVERSATION_ID}`;
		const view = (await apiNoAuth.get(path)) as ReceiptView;
		expect(view.seq).toBe(1);
		const started = (await apiNoAuth.post(`${path}/start`)) as ReceiptView;
		expect(started.items.map((i) => i.id)).toEqual(view.items.map((i) => i.id));
		const approved = (await apiNoAuth.post(`${path}/items/title/decision`, {
			rev: 1,
			status: "approved",
		})) as ReceiptView;
		expect(approved.seq).toBe(2);
		expect(approved.items.find((i) => i.id === "title")?.status).toBe(
			"approved",
		);
		const edited = (await apiNoAuth.put(`${path}/items/p1`, {
			approve: true,
			phrase: "More benches",
			rev: 1,
		})) as ReceiptView;
		expect(edited.items.find((i) => i.id === "p1")).toMatchObject({
			phrase: "More benches",
			rev: 2,
			status: "approved",
		});
		await expect(
			apiNoAuth.post(`${path}/items/title/revise`, {}),
		).rejects.toThrow("sends nothing");
	});

	it("saves a batch on the example receipt without leaving the frame", async () => {
		undo = answerRequests(seeded("finish"), "p1");
		const path = `/verify/receipt/${PREVIEW_CONVERSATION_ID}`;
		const view = (await apiNoAuth.put(`${path}/items`, {
			changes: [
				{
					edit: { text: "One market" },
					from: "approved",
					id: "title",
					rev: 1,
					status: "approved",
				},
				{ from: "approved", id: "p1", rev: 1, status: "dropped" },
			],
		})) as ReceiptView;
		expect(view.seq).toBe(2);
		expect(view.items.find((i) => i.id === "title")).toMatchObject({
			rev: 2,
			text: "One market",
		});
		expect(view.items.find((i) => i.id === "p1")?.status).toBe("dropped");
	});

	it("unlocks Finish once min(3, cards) are decided, an undo included", async () => {
		const client = seeded();
		undo = answerRequests(client, "p1");
		const path = `/verify/receipt/${PREVIEW_CONVERSATION_ID}`;
		// The deck keeps each answer in the cache, as here.
		const decide = async (id: string, status: string) => {
			const view = (await apiNoAuth.post(`${path}/items/${id}/decision`, {
				rev: 1,
				status,
			})) as ReceiptView;
			client.setQueryData(["verify", "receipt", PREVIEW_CONVERSATION_ID], view);
			return view;
		};
		await decide("title", "approved");
		// Undo: back to pending, no wording changed.
		const undone = await decide("title", "pending");
		expect(undone.items.find((i) => i.id === "title")).toMatchObject({
			decided_at: null,
			status: "pending",
		});
		await decide("title", "dropped");
		expect((await decide("summary", "approved")).finish_unlocked).toBe(false);
		expect((await decide("p1", "dropped")).finish_unlocked).toBe(true);
	});

	it("has no receipt while Verify is off", () => {
		const client = new QueryClient();
		const message = buildPreviewMessage({
			highlight: null,
			legal: null,
			screen: "finish",
			tags: [],
			topics: undefined,
			values: portalDefaults({ id: "p1", language: "en" } as Project),
		});
		seedPreview(client, "p1", message);
		expect(
			client.getQueryData(["verify", "receipt", PREVIEW_CONVERSATION_ID]),
		).toBeUndefined();
	});

	it("refuses anything it does not answer", async () => {
		undo = answerRequests(seeded(), "p1");
		await expect(
			apiNoAuth.post("/participant/projects/p1/conversations/x/chunks", {}),
		).rejects.toThrow("sends nothing");
		await expect(apiNoAuth.get("/participant/projects/p2")).rejects.toThrow(
			"sends nothing",
		);
		await expect(apiNoAuth.post("/verify/generate", {})).rejects.toThrow(
			"sends nothing",
		);
	});
});

// The host taps "See the map" on the receipt screen: the read-only receipt and its map.
describe("the map in the preview", () => {
	const mapOf = (client: QueryClient) =>
		client.getQueryData(["verify", "receipt-map", "p1", PREVIEW_SHARE_TOKEN]) as
			| PopcornMapView
			| undefined;

	it("only shows this group's points when the host turns off the project map", () => {
		const map = mapOf(seeded("finish", false));
		expect(map?.scope).toBe("own");
		expect(map?.nodes).toHaveLength(4);
		expect(map?.nodes.every((n) => n.mine)).toBe(true);
		expect(map?.edges).toHaveLength(3);
	});

	it("seeds a dozen Popcorns, four of them the receipt's, on one tree", () => {
		const map = mapOf(seeded("finish"));
		if (!map) throw new Error("no map seeded");
		expect(map.nodes).toHaveLength(12);
		expect(map.nodes.filter((n) => n.mine)).toHaveLength(4);
		const ids = map.nodes.map((n) => n.id);
		expect(new Set(ids).size).toBe(12);
		expect([...ids].sort()).toEqual(ids);
		expect(new Set(map.nodes.map((n) => n.phrase)).size).toBe(12);
		expect(map.nodes.every((n) => n.mine || n.quote === null)).toBe(true);
		expect(map.focus && ids.includes(map.focus)).toBe(true);
		// A spanning tree: n - 1 edges reaching every node from the first.
		expect(map.edges).toHaveLength(11);
		const reached = new Set([ids[0]]);
		for (const e of map.edges) {
			expect(reached.has(e.source)).toBe(true);
			expect(e.distance).toBeGreaterThan(0);
			expect(e.distance).toBeLessThanOrEqual(1);
			reached.add(e.target);
		}
		expect(reached.size).toBe(12);
	});

	it("answers the share link's receipt and map reads from the cache", async () => {
		undo = answerRequests(seeded("finish"), "p1");
		const shared = (await apiNoAuth.get("/verify/receipt/shared")) as {
			items: { block: string }[];
		};
		expect(shared.items.some((i) => i.block === "popcorn")).toBe(true);
		expect(shared.items.some((i) => i.block === "demographics")).toBe(false);
		const map = (await apiNoAuth.get(
			"/verify/receipt/shared/map",
		)) as PopcornMapView;
		expect(map.nodes).toHaveLength(12);
	});

	it("removes the previous map when its step is switched off, keeping the receipt", () => {
		const client = seeded("finish");
		expect(mapOf(client)).toBeDefined();
		const message = buildPreviewMessage({
			highlight: null,
			legal: null,
			screen: "map",
			tags: [],
			topics: undefined,
			values: {
				...portalDefaults({ id: "p1", language: "en" } as Project),
				is_verify_enabled: true,
				portal_card_settings: {
					explore: [],
					hostImages: [],
					journey: { map: false, order: [], receipt: true },
				},
				receipt_template: {
					...DEFAULT_RECEIPT_TEMPLATE,
					popcorns: { ...DEFAULT_RECEIPT_TEMPLATE.popcorns, on: true },
				},
			},
		});
		seedPreview(client, "p1", message);
		expect(mapOf(client)).toBeUndefined();
		expect(
			client.getQueryData([
				"verify",
				"receipt-shared",
				"p1",
				PREVIEW_SHARE_TOKEN,
			]),
		).toMatchObject({ map_enabled: false });
	});

	it("has no map while Popcorns are off", () => {
		const client = new QueryClient();
		seedPreview(
			client,
			"p1",
			buildPreviewMessage({
				highlight: null,
				legal: null,
				screen: "finish",
				tags: [],
				topics: undefined,
				values: {
					...portalDefaults({ id: "p1", language: "en" } as Project),
					is_verify_enabled: true,
				},
			}),
		);
		expect(mapOf(client)).toBeUndefined();
		expect(
			client.getQueryData([
				"verify",
				"receipt-shared",
				"p1",
				PREVIEW_SHARE_TOKEN,
			]),
		).toBeUndefined();
	});
});

describe("previewEntry", () => {
	it("opens each screen at the portal's own address", () => {
		expect(previewEntry("map", "en", "p1")).toBe(
			`/en-US/p1/receipt?k=${PREVIEW_SHARE_TOKEN}&view=map`,
		);
		expect(previewEntry("explore", "nl", "p1")).toBe(
			`/nl-NL/p1/conversation/${PREVIEW_CONVERSATION_ID}?echo=1`,
		);
		expect(previewEntry("verify-deck", "en", "p1")).toBe(
			`/en-US/p1/conversation/${PREVIEW_CONVERSATION_ID}/verify`,
		);
	});
});
