import { RE2JS } from "re2js";

const MAX_PATTERN_LENGTH = 200;
const MAX_LINE_SCAN = 2_000;

/** Keep the existing literal search behaviour for repeated groups containing a quantifier. */
function repeatedGroup(pattern: string): boolean {
  for (const [group] of pattern.matchAll(/\((?:[^()\\]|\\.)*\)\s*[+*{?]/g)) {
    if (/[+*}]/.test(group.slice(1, group.lastIndexOf(")")))) return true;
  }
  return false;
}

/** Both documentation tools compile once per query. Unsupported syntax is searched literally. */
export function safePattern(pattern: string) {
  function compile(source: string) {
    const re = RE2JS.compile(source, RE2JS.CASE_INSENSITIVE);
    return { source, test: (line: string) => re.test(line.slice(0, MAX_LINE_SCAN)) };
  }
  if (pattern.length <= MAX_PATTERN_LENGTH && !repeatedGroup(pattern)) {
    try {
      return compile(pattern);
    } catch {
      // Invalid expressions and features outside RE2's grammar take the literal path.
    }
  }
  return compile(RE2JS.quote(pattern.slice(0, MAX_PATTERN_LENGTH)));
}
