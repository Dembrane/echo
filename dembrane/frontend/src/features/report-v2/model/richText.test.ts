import { describe, expect, it } from "vitest";
import { tinyArtifact } from "../contract/tiny.gen";
import { buildIndex } from "./index";
import { parseRichText } from "./richText";

describe("parseRichText", () => {
	const index = buildIndex(tinyArtifact);

	it("parses popcorn, conversation, and theme references", () => {
		const paragraphs = parseRichText(
			"Start with [[01.1|late shift]], see [[01|the night bus]], and explore [[t1|Getting around]].",
			index,
		);
		expect(paragraphs).toHaveLength(1);
		const refs = paragraphs[0]?.filter((seg) => seg.type === "ref") ?? [];
		expect(refs).toEqual([
			{
				code: "01.1",
				label: "late shift",
				ref: { id: "tiny-pop-101", type: "popcorn" },
				type: "ref",
			},
			{
				code: "01",
				label: "the night bus",
				ref: { id: "tiny-conv-01", type: "conversation" },
				type: "ref",
			},
			{
				code: "t1",
				label: "Getting around",
				ref: { id: "t1", type: "theme" },
				type: "ref",
			},
		]);
	});

	it("turns an unknown reference into plain text", () => {
		const paragraphs = parseRichText(
			"See [[99.9|a missing card]] and [[t9|no such theme]] here.",
			index,
		);
		expect(paragraphs).toEqual([
			[
				{
					text: "See a missing card and no such theme here.",
					type: "text",
				},
			],
		]);
	});

	it("splits paragraphs on blank lines", () => {
		const input = [
			"First paragraph.",
			"",
			"Second paragraph.",
			"",
			"Third paragraph.",
		].join("\n");
		const paragraphs = parseRichText(input, index);
		expect(paragraphs).toHaveLength(3);
		expect(paragraphs.map((p) => p[0])).toEqual([
			{ text: "First paragraph.", type: "text" },
			{ text: "Second paragraph.", type: "text" },
			{ text: "Third paragraph.", type: "text" },
		]);
	});
});
