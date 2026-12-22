import type { ReactNode } from "react";
import classes from "./support.module.css";

// An http(s) address, up to whitespace, a quote or an angle bracket.
const ADDRESS = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const OPENER: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

const count = (s: string, c: string) => s.split(c).length - 1;

/** The address without the punctuation of the sentence around it; balanced brackets stay. */
function trimEnd(url: string): string {
	let end = url.length;
	while (end > 0) {
		const c = url[end - 1] ?? "";
		const open = OPENER[c];
		const head = url.slice(0, end);
		if (".,;:!?".includes(c) || (open && count(head, c) > count(head, open)))
			end--;
		else break;
	}
	return url.slice(0, end);
}

const isWebAddress = (s: string) => {
	try {
		const u = new URL(s);
		return (u.protocol === "http:" || u.protocol === "https:") && !!u.hostname;
	} catch {
		return false;
	}
};

/** Plain text with its http(s) addresses as links that open in a new tab; never HTML. */
export function Linkified({ text }: { text: string }) {
	const out: ReactNode[] = [];
	let at = 0;
	for (const m of text.matchAll(ADDRESS)) {
		const href = trimEnd(m[0]);
		if (!isWebAddress(href)) continue;
		out.push(
			text.slice(at, m.index),
			<a
				data-testid="linkified-link"
				key={m.index}
				href={href}
				target="_blank"
				rel="noopener noreferrer"
				className={classes.link}
			>
				{href}
			</a>,
		);
		at = m.index + href.length;
	}
	out.push(text.slice(at));
	return <>{out}</>;
}
