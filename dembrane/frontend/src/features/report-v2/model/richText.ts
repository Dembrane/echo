import type { ReportIndex, Selection } from "../types";

export const RICH_TEXT_REF_RE = /\[\[([a-z0-9.]{1,12})\|([^\]\n]{1,80})\]\]/g;

export type RichTextRef = Exclude<Selection, { type: "none" }>;

export type RichTextSegment =
	| { type: "text"; text: string }
	| { type: "ref"; ref: RichTextRef; code: string; label: string };

export type RefLookup = Pick<ReportIndex, "byCode" | "themes" | "typeOf">;

export function resolveRichTextRef(
	code: string,
	index: RefLookup,
): RichTextRef | null {
	if (index.themes.has(code)) {
		return { id: code, type: "theme" };
	}
	const nodeId = index.byCode.get(code);
	if (!nodeId) return null;
	const nodeType = index.typeOf.get(nodeId);
	if (nodeType === "popcorn" || nodeType === "conversation") {
		return { id: nodeId, type: nodeType };
	}
	return null;
}

function appendText(segments: RichTextSegment[], text: string): void {
	if (!text) return;
	const last = segments[segments.length - 1];
	if (last && last.type === "text") {
		last.text += text;
	} else {
		segments.push({ text, type: "text" });
	}
}

export function parseRichTextParagraph(
	paragraph: string,
	index: RefLookup,
): RichTextSegment[] {
	const segments: RichTextSegment[] = [];
	const re = new RegExp(RICH_TEXT_REF_RE.source, "g");
	let cursor = 0;

	for (
		let match = re.exec(paragraph);
		match !== null;
		match = re.exec(paragraph)
	) {
		if (match.index > cursor) {
			appendText(segments, paragraph.slice(cursor, match.index));
		}
		const code = match[1] ?? "";
		const label = match[2] ?? "";
		const ref = resolveRichTextRef(code, index);
		if (ref) {
			segments.push({ code, label, ref, type: "ref" });
		} else {
			appendText(segments, label);
		}
		cursor = match.index + match[0].length;
	}

	if (cursor < paragraph.length) {
		appendText(segments, paragraph.slice(cursor));
	}
	return segments;
}

/**
 * Splits prose into paragraphs on blank lines and parses `[[ref|Label]]` tokens.
 * An unknown ref degrades to its plain label text.
 */
export function parseRichText(
	text: string,
	index: RefLookup,
): RichTextSegment[][] {
	const trimmed = text.trim();
	if (!trimmed) return [];
	return trimmed
		.split(/\r?\n\s*\r?\n/)
		.map((part) => part.trim())
		.filter((part) => part.length > 0)
		.map((part) => parseRichTextParagraph(part, index));
}
