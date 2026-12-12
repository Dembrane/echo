import { describe, expect, it } from "vitest";
import { RECEIPT_KINDS } from "../contract/contract.gen";
import { tinyArtifact, tinyPublicArtifact } from "../contract/tiny.gen";
import type { AnyArtifact } from "../types";
import { buildIndex, viewModes } from "./index";

const optionalFixtures = import.meta.glob<Record<string, unknown>>(
	["../contract/front-door.gen.ts", "../contract/large.gen.ts"],
	{ eager: true },
);

function loadedFixtures(): Array<{ name: string; artifact: AnyArtifact }> {
	const list: Array<{ name: string; artifact: AnyArtifact }> = [
		{ artifact: tinyArtifact, name: "tiny (host)" },
		{ artifact: tinyPublicArtifact, name: "tiny (public)" },
	];
	for (const [path, mod] of Object.entries(optionalFixtures)) {
		const prefix = path.includes("large") ? "large" : "front-door";
		for (const [key, value] of Object.entries(mod)) {
			if (
				key.endsWith("Artifact") &&
				value &&
				typeof value === "object" &&
				"popcorns" in value &&
				"conversations" in value &&
				"views" in value
			) {
				list.push({
					artifact: value as AnyArtifact,
					name: `${prefix}:${key}`,
				});
			}
		}
	}
	return list;
}

describe("buildIndex", () => {
	it("produces n - 1 deduplicated tree edges for both Popcorns and Conversations", () => {
		for (const { name, artifact } of loadedFixtures()) {
			const idx = buildIndex(artifact);
			expect(idx.popcornEdges.length, `${name} popcorn edges`).toBe(
				Math.max(0, artifact.popcorns.length - 1),
			);
			expect(idx.conversationEdges.length, `${name} conversation edges`).toBe(
				Math.max(0, artifact.conversations.length - 1),
			);

			for (const e of idx.popcornEdges) {
				expect(e.a < e.b).toBe(true);
			}
			for (const e of idx.conversationEdges) {
				expect(e.a < e.b).toBe(true);
			}
		}
	});

	it("detects host vs public artifacts and only includes quotes in search when present", () => {
		const hostIdx = buildIndex(tinyArtifact);
		const pubIdx = buildIndex(tinyPublicArtifact);

		expect(hostIdx.isHost).toBe(true);
		expect(pubIdx.isHost).toBe(false);

		const p101 = tinyArtifact.popcorns[0];
		expect(p101.quote).toBeTruthy();
		const hostSearch = hostIdx.search.get(p101.id) ?? "";
		const pubSearch = pubIdx.search.get(p101.id) ?? "";

		expect(hostSearch).toBe(hostSearch.toLowerCase());
		expect(hostSearch).toContain("eleven");
		expect(hostSearch).toContain(p101.code.toLowerCase());
		expect(pubSearch).not.toContain("eleven");
		expect(pubSearch).toContain(p101.phrase.toLowerCase());
	});

	it("indexes byCode, typeOf, kindMembers, themeMembers, views, viewById, measures, and viewModes", () => {
		const idx = buildIndex(tinyArtifact);

		expect(idx.byCode.get("01.1")).toBe("tiny-pop-101");
		expect(idx.byCode.get("01")).toBe("tiny-conv-01");
		expect(idx.typeOf.get("tiny-pop-101")).toBe("popcorn");
		expect(idx.typeOf.get("tiny-conv-01")).toBe("conversation");

		const kindOrder = [...idx.kindMembers.keys()];
		const expectedOrder = RECEIPT_KINDS.filter((k) =>
			tinyArtifact.popcorns.some((p) => p.kind === k),
		);
		expect(kindOrder).toEqual(expectedOrder);

		expect(idx.themeMembers.get("t1")?.popcorns.length).toBe(4);
		expect(idx.themeMembers.get("t2")?.popcorns.length).toBe(4);
		expect(idx.conversationMembers.get("tiny-conv-01")).toEqual([
			"tiny-pop-101",
			"tiny-pop-102",
			"tiny-pop-103",
		]);

		expect(idx.views.map((v) => v.id)).toEqual(
			tinyArtifact.views.map((v) => v.id),
		);
		expect(idx.viewById.get("kinds")).toBeDefined();
		expect(idx.measures.get("m1")?.type).toBe("scale");

		const kindsView = idx.viewById.get("kinds");
		expect(kindsView).toBeDefined();
		if (kindsView) {
			expect(viewModes(kindsView)).toEqual(["popcorns"]);
		}
		const mstView = idx.viewById.get("mst");
		expect(mstView).toBeDefined();
		if (mstView) {
			expect(viewModes(mstView)).toEqual(["popcorns", "conversations", "both"]);
		}
	});
});
