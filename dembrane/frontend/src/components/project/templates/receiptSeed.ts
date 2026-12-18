import {
	CONTEXT_BUDGET,
	cutToBudget,
} from "@/components/project/digest/limits";
import type { SharedReceiptView } from "@/lib/api";

/** The receipt's approved title, else its markdown's "# " line, else null. */
export function receiptTitle(view: SharedReceiptView): string | null {
	for (const item of view.items)
		if (item.block === "title" && item.text.trim()) return item.text.trim();
	const first = view.markdown.trimStart();
	if (!first.startsWith("# ")) return null;
	const end = first.indexOf("\n");
	return first.slice(2, end < 0 ? undefined : end).trim() || null;
}

/** One line in a project context: the label and the receipt link. */
export const receiptLinkLine = (label: string, link: string) =>
	`${label}: ${link}`;

/**
 * The context a new project starts with when it comes from a receipt: the receipt's
 * markdown without its "# " title line, cut to fit, then a blank line and the link line.
 * The whole stays within CONTEXT_BUDGET, so the link is never cut off.
 */
export function seedContext(
	markdown: string,
	link: string,
	label: string,
): string {
	const line = receiptLinkLine(label, link);
	let body = markdown.trim();
	if (body.startsWith("# ")) {
		const end = body.indexOf("\n");
		body = end < 0 ? "" : body.slice(end + 1).trim();
	}
	const cut = cutToBudget(body, CONTEXT_BUDGET - line.length - 2);
	return cut ? `${cut}\n\n${line}` : line;
}
