import { describe, expect, it } from "vitest";
import type { ReceiptItemView, ReceiptView } from "@/lib/api";
import { finishUnlocked, newerView } from "./receiptRules";

const view = (seq: number, over: Partial<ReceiptView> = {}): ReceiptView => ({
	artifact_id: "a1",
	blocks: [],
	conversation_id: "c1",
	finish_unlocked: false,
	items: [],
	landscape_status: null,
	markdown: "",
	plan: [],
	seq,
	share_token: "share-token",
	title_max: 60,
	upgrade: { due: false, state: null },
	...over,
});

const item = (id: string, revising_at: string | null): ReceiptItemView => ({
	block: "title",
	decided_at: null,
	id,
	last_source: "ai_fast",
	previous: null,
	rev: 1,
	revising_at,
	shown_at: null,
	status: "pending",
	text: "A title",
});

describe("finishUnlocked", () => {
	it("follows the view's finish_unlocked", () => {
		expect(finishUnlocked(view(1, { finish_unlocked: true }))).toBe(true);
		expect(finishUnlocked(view(1))).toBe(false);
	});

	it("is false without a receipt", () => {
		expect(finishUnlocked(null)).toBe(false);
		expect(finishUnlocked(undefined)).toBe(false);
	});
});

describe("newerView", () => {
	it("takes the first view", () => {
		const next = view(1);
		expect(newerView(undefined, next)).toBe(next);
		expect(newerView(null, next)).toBe(next);
	});

	it("takes a view with a higher seq", () => {
		const next = view(3);
		expect(newerView(view(2), next)).toBe(next);
	});

	it("keeps the cached view when an older or equal one arrives late", () => {
		const cached = view(5);
		expect(newerView(cached, view(4))).toBe(cached);
		expect(newerView(cached, view(5))).toBe(cached);
	});

	it("ignores an older view arriving after a newer one, whatever it holds", () => {
		const cached = view(5, { items: [item("t", "2026-12-03T10:00:00Z")] });
		const older = view(4, {
			items: [item("t", null)],
			upgrade: { due: true, state: "running" },
		});
		expect(newerView(cached, older)).toBe(cached);
	});

	it("takes a view of the same seq whose revising_at went stale, so polling ends", () => {
		const cached = view(5, { items: [item("t", "2026-12-03T10:00:00Z")] });
		const next = view(5, { items: [item("t", null)] });
		expect(newerView(cached, next)).toBe(next);
	});

	it("keeps the cached view when the same seq sets revising_at again", () => {
		const cached = view(5, { items: [item("t", null)] });
		expect(
			newerView(
				cached,
				view(5, { items: [item("t", "2026-12-03T10:00:00Z")] }),
			),
		).toBe(cached);
	});

	it("takes a view of the same seq whose upgrade became due", () => {
		const cached = view(5, { upgrade: { due: false, state: "running" } });
		const next = view(5, { upgrade: { due: true, state: "running" } });
		expect(newerView(cached, next)).toBe(next);
		expect(newerView(next, cached)).toBe(next);
	});
});
