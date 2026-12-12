/** Quote literal text inserted outside a character class in a RegExp constructor. */
export function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Trim a fixed set of trailing delimiters in one pass. */
export function trimTrailing(value: string, chars: string): string {
	let end = value.length;
	while (end && chars.includes(value[end - 1])) end--;
	return value.slice(0, end);
}

export const withoutTrailingSlashes = (url: string) => trimTrailing(url, "/");

export function asciiSlug(text: string, separator: "-" | "_"): string {
	return (
		text
			.toLowerCase()
			.match(/[a-z0-9]+/g)
			?.join(separator) ?? ""
	);
}
