/** A loop, not a regex: a regex over a configured URL is flagged as slow on many slashes. */
export function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

/** The link itself when it is a plain http(s) address, else null. */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value || /[<>|\s]/.test(value)) return null;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.host) return null;
  return value;
}
