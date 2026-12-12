import { SaxesParser } from "saxes";

export class UnreadableFile extends Error {
	override name = "UnreadableFile";
}

export type XmlToken =
	| {
			type: "open";
			name: string;
			attrs: Record<string, string>;
			selfClosing: boolean;
	  }
	| { type: "close"; name: string }
	| { type: "text"; text: string };

/** Read Office XML in chunks, without retaining a second copy of the document as a tree. */
export function* tokens(xml: string): Generator<XmlToken> {
	if (!xml) return;
	const queue: XmlToken[] = [];
	const parser = new SaxesParser({ xmlns: false });
	parser.on("doctype", () => {
		throw new UnreadableFile("unexpected document type in Office XML");
	});
	parser.on("error", () => {
		throw new UnreadableFile("invalid Office XML");
	});
	parser.on("opentag", ({ name, attributes, isSelfClosing }) => {
		queue.push({
			attrs: attributes,
			name,
			selfClosing: isSelfClosing,
			type: "open",
		});
	});
	parser.on("closetag", ({ name, isSelfClosing }) => {
		if (!isSelfClosing) queue.push({ name, type: "close" });
	});
	const text = (value: string) => queue.push({ text: value, type: "text" });
	parser.on("text", text);
	parser.on("cdata", text);
	const chunkSize = 16_384;
	for (let i = 0; i < xml.length; i += chunkSize) {
		parser.write(xml.slice(i, i + chunkSize));
		yield* queue;
		queue.length = 0;
	}
	parser.close();
	yield* queue;
}

export interface ParagraphRules {
	/** The paragraph element: "w:p" in Word, "a:p" in slides. */
	paragraph: string;
	/** Elements whose text is kept: "w:t", "a:t". */
	text: readonly string[];
	/** Empty elements that stand for a tab or a line break. */
	tab?: readonly string[];
	breaks?: readonly string[];
	/** Elements whose whole content is skipped: deleted text, fields, fallbacks. */
	skip?: readonly string[];
}

/** The text of every paragraph, in document order, one per line; empty ones left out. */
export function paragraphs(xml: string, rules: ParagraphRules): string[] {
	const out: string[] = [];
	let current = "";
	let inText = 0;
	let skipping = 0;
	for (const t of tokens(xml)) {
		if (t.type === "open") {
			if (rules.skip?.includes(t.name)) {
				if (!t.selfClosing) skipping++;
				continue;
			}
			if (skipping) continue;
			if (rules.text.includes(t.name) && !t.selfClosing) inText++;
			else if (rules.tab?.includes(t.name)) current += "\t";
			else if (rules.breaks?.includes(t.name)) current += "\n";
		} else if (t.type === "close") {
			if (rules.skip?.includes(t.name)) {
				skipping = Math.max(0, skipping - 1);
				continue;
			}
			if (skipping) continue;
			if (rules.text.includes(t.name)) inText = Math.max(0, inText - 1);
			else if (t.name === rules.paragraph) {
				const line = current.replace(/[ \t ]+/g, " ").trim();
				if (line) out.push(line);
				current = "";
			}
		} else if (inText && !skipping) current += t.text;
	}
	const tail = current.trim();
	if (tail) out.push(tail);
	return out;
}
