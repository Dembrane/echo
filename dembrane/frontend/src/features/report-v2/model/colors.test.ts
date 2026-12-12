import { describe, expect, it } from "vitest";
import {
	RECEIPT_KINDS,
	type ReportV2Artifact,
	THEME_COLOR_TOKENS,
} from "../contract/contract.gen";
import { tinyArtifact } from "../contract/tiny.gen";
import {
	categoryColorToken,
	kindColorToken,
	resolveNodeColorSpec,
} from "./colors";
import { buildIndex } from "./index";

describe("model/colors", () => {
	it("maps every ReceiptKind to THEME_COLOR_TOKENS[index % 7]", () => {
		RECEIPT_KINDS.forEach((kind, idx) => {
			expect(kindColorToken(kind)).toBe(THEME_COLOR_TOKENS[idx % 7]);
		});
	});

	it("resolves category:<id> to the bucket index token and neutral when unassigned", () => {
		const clone: ReportV2Artifact = structuredClone(tinyArtifact);
		clone.measures.push({
			assignments: {
				"tiny-conv-01": "b1",
				"tiny-conv-02": null,
				"tiny-conv-03": "b3",
				"tiny-pop-101": "b1",
				"tiny-pop-102": "b2",
				"tiny-pop-103": "b3",
				"tiny-pop-201": null,
				"tiny-pop-202": "b2",
				"tiny-pop-203": null,
				"tiny-pop-301": "b1",
				"tiny-pop-302": "b3",
			},
			buckets: [
				{ description: "One", id: "b1", label: "First" },
				{ description: "Two", id: "b2", label: "Second" },
				{ description: "Three", id: "b3", label: "Third" },
			],
			id: "m2",
			title: "Topic",
			type: "categories",
		});
		const index = buildIndex(clone);

		expect(categoryColorToken(index, "m2", "tiny-pop-101")).toBe(
			THEME_COLOR_TOKENS[0],
		);
		expect(categoryColorToken(index, "m2", "tiny-pop-102")).toBe(
			THEME_COLOR_TOKENS[1],
		);
		expect(categoryColorToken(index, "m2", "tiny-pop-103")).toBe(
			THEME_COLOR_TOKENS[2],
		);
		expect(categoryColorToken(index, "m2", "tiny-pop-201")).toBe("neutral");
		expect(categoryColorToken(index, "m2", "tiny-conv-02")).toBe("neutral");
		expect(categoryColorToken(index, "m9", "tiny-pop-101")).toBe("neutral");

		expect(resolveNodeColorSpec(index, "tiny-pop-102", "category:m2")).toEqual({
			kind: "token",
			token: THEME_COLOR_TOKENS[1],
		});
		expect(resolveNodeColorSpec(index, "tiny-pop-201", "category:m2")).toEqual({
			kind: "token",
			token: "neutral",
		});
	});

	it("resolves theme, conversation, kind, and none colorBy modes", () => {
		const index = buildIndex(tinyArtifact);
		const p101 = tinyArtifact.popcorns[0];
		const c1 = tinyArtifact.conversations[0];

		expect(resolveNodeColorSpec(index, p101.id, "none")).toEqual({
			kind: "surface",
		});
		expect(resolveNodeColorSpec(index, c1.id, "none")).toEqual({
			kind: "surface",
		});
		expect(resolveNodeColorSpec(index, p101.id, "kind")).toEqual({
			kind: "token",
			token: kindColorToken(p101.kind),
		});
		expect(resolveNodeColorSpec(index, c1.id, "kind")).toEqual({
			kind: "token",
			token: "neutral",
		});
		expect(resolveNodeColorSpec(index, p101.id, "theme")).toEqual({
			kind: "token",
			token: index.themes.get(p101.themeId ?? "")?.colorToken,
		});
		expect(resolveNodeColorSpec(index, p101.id, "conversation").kind).toBe(
			"blend",
		);
	});
});
