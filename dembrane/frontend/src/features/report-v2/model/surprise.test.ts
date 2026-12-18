// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex } from "./index";
import { pickSurprise, randomIndex, seenStorageKey } from "./surprise";

describe("pickSurprise", () => {
	const index = buildIndex(tinyArtifact);

	beforeEach(() => {
		try {
			window.localStorage.clear();
		} catch {
			// ignore
		}
	});

	it("does not repeat until the entire pool is seen, then resets", () => {
		const poolSize = tinyArtifact.popcorns.length;
		const seenFirstPass = new Set<string>();
		let currentId: string | null = null;
		const recentThemes: string[] = [];

		for (let i = 0; i < poolSize; i += 1) {
			const pick = pickSurprise({
				currentId,
				entityMode: "popcorns",
				getRandomValues: (arr) => {
					arr[0] = 0;
					return arr;
				},
				index,
				matchIds: null,
				positions: new Map(),
				recentThemes,
				reportKey: "test-pool",
			});
			expect(pick).not.toBeNull();
			if (!pick) continue;
			expect(seenFirstPass.has(pick.id)).toBe(false);
			seenFirstPass.add(pick.id);
			currentId = pick.id;
			if (pick.themeId) recentThemes.push(pick.themeId);
		}
		expect(seenFirstPass.size).toBe(poolSize);

		// Next pick resets the pool and returns a valid id without throwing.
		const afterReset = pickSurprise({
			currentId,
			entityMode: "popcorns",
			getRandomValues: (arr) => {
				arr[0] = 0;
				return arr;
			},
			index,
			matchIds: null,
			positions: new Map(),
			recentThemes,
			reportKey: "test-pool",
		});
		expect(afterReset).not.toBeNull();
		expect(afterReset?.id).not.toBe(currentId);
	});

	it("works when localStorage throws", () => {
		const getSpy = vi
			.spyOn(Storage.prototype, "getItem")
			.mockImplementation(() => {
				throw new Error("storage blocked");
			});
		const setSpy = vi
			.spyOn(Storage.prototype, "setItem")
			.mockImplementation(() => {
				throw new Error("storage blocked");
			});

		try {
			const pick = pickSurprise({
				currentId: null,
				entityMode: "popcorns",
				index,
				matchIds: null,
				positions: new Map(),
				recentThemes: [],
				reportKey: "throws",
			});
			expect(pick).not.toBeNull();
			expect(seenStorageKey("throws")).toBe("report_v2_seen_throws");
		} finally {
			getSpy.mockRestore();
			setSpy.mockRestore();
		}
	});

	it("prefers the farthest 65% from the current node in the current layout", () => {
		const positions = new Map<string, { x: number; y: number }>([
			["tiny-pop-101", { x: 0, y: 0 }],
			["tiny-pop-102", { x: 1, y: 0 }],
			["tiny-pop-103", { x: 2, y: 0 }],
			["tiny-pop-201", { x: 100, y: 0 }],
			["tiny-pop-202", { x: 200, y: 0 }],
		]);
		const matchIds = new Set([
			"tiny-pop-101",
			"tiny-pop-102",
			"tiny-pop-103",
			"tiny-pop-201",
			"tiny-pop-202",
		]);
		const pick = pickSurprise({
			currentId: "tiny-pop-101",
			entityMode: "popcorns",
			getRandomValues: (arr) => {
				arr[0] = 0;
				return arr;
			},
			index,
			matchIds,
			positions,
			recentThemes: [],
			reportKey: "distance",
		});
		expect(pick?.id).toBe("tiny-pop-202");
	});

	it("uses rejection sampling in randomIndex", () => {
		let calls = 0;
		const idx = randomIndex(3, (arr) => {
			calls += 1;
			// 0xffffffff is rejected because 2^32 % 3 === 1
			arr[0] = calls === 1 ? 0xffffffff : 5;
			return arr;
		});
		expect(calls).toBe(2);
		expect(idx).toBe(2);
	});

	it("pools both Popcorns and Conversations in both mode", () => {
		const total =
			tinyArtifact.popcorns.length + tinyArtifact.conversations.length;
		const seen = new Set<string>();
		let currentId: string | null = null;

		for (let i = 0; i < total; i += 1) {
			const pick = pickSurprise({
				currentId,
				entityMode: "both",
				getRandomValues: (arr) => {
					arr[0] = 0;
					return arr;
				},
				index,
				matchIds: null,
				positions: new Map(),
				recentThemes: [],
				reportKey: "test-both-pool",
			});
			expect(pick).not.toBeNull();
			if (!pick) continue;
			seen.add(pick.id);
			currentId = pick.id;
		}

		expect(seen.size).toBe(total);
		expect(seen.has(tinyArtifact.popcorns[0]?.id ?? "")).toBe(true);
		expect(seen.has(tinyArtifact.conversations[0]?.id ?? "")).toBe(true);
	});
});
