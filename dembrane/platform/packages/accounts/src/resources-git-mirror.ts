import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

/**
 * Mirrors published public resources into a dembrane-site checkout as Markdown files with
 * real git commits, so the site's legal pages keep their own version history. Every git
 * call is an argument list, never a shell string.
 */

const LOCAL_DEFAULT_DIR = "/Users/jorim/Dev/dembrane-site-resources-ssot";
const LOCAL_PREVIEW_URL = "http://localhost:4322";
const REPO = "Dembrane/dembrane-site";

export interface GitMirrorInfo {
  readonly enabled: boolean;
  /** Always null: where the checkout sits on the server is not for an API response. */
  readonly repo_dir: null;
  readonly branch: string | null;
  readonly preview_base_url: string | null;
  /** Why the checkout could not be read, so "no history" is never shown for "git failed". */
  readonly error: string | null;
}

/** Told when git fails on a read, with what was being read: the caller logs it. */
export type OnGitError = (err: unknown, reading: string) => void;

export interface MirrorInput {
  readonly echoResourceId: string;
  readonly slug: string;
  readonly locale: string;
  readonly resourceType: string;
  readonly title: string;
  readonly version: string;
  /** YYYY-MM-DD; the site requires a date, so today is written when absent. */
  readonly effectiveDate: string | null;
  readonly summary: string;
  readonly audiences: readonly string[];
  readonly releaseNotes: string;
  readonly contractSignable: boolean;
  readonly publishToTrustPage: boolean;
  readonly bodyMarkdown: string;
  readonly publishedByEmail?: string | null;
  /** Written to public/resources/echo-manifest.json in the same commit when given. */
  readonly manifest?: unknown;
  readonly now?: Date;
}

export interface MirrorResult {
  readonly mirrored: boolean;
  readonly commitSha: string | null;
  readonly commitMessage: string | null;
  readonly repo: string;
  readonly branch: string | null;
  readonly path: string | null;
  /** Why nothing was committed, when that is a refusal rather than "not configured". */
  readonly error: string | null;
}

/** The mirror checkout, or null when none is configured. Read on every call. */
export function resolveMirrorDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.RESOURCE_GIT_MIRROR_DIR?.trim();
  if (configured === "off") return null;
  if (configured) return existsSync(join(configured, ".git")) ? configured : null;
  // The local default never applies in production or under the test runner.
  const appEnv = env.APP_ENV ?? "";
  if (appEnv === "prod" || appEnv === "production" || appEnv === "test") return null;
  if (env.NODE_ENV === "test") return null;
  return existsSync(join(LOCAL_DEFAULT_DIR, ".git")) ? LOCAL_DEFAULT_DIR : null;
}

/**
 * Runs git and answers what it printed. Output goes to files, not pipes: a long-running
 * `bun --watch` holds more open files than macOS lets a new process be handed (a pipe
 * numbered past OPEN_MAX, 10240, makes posix_spawn fail with EBADF), and every piped git
 * call then failed, which read as a checkout with no branch and no history.
 */
function git(dir: string, args: readonly string[]): string {
  const scratch = mkdtempSync(join(tmpdir(), "resource-mirror-"));
  const read = (name: string) => {
    const path = join(scratch, name);
    return existsSync(path) ? readFileSync(path, "utf8").trim() : "";
  };
  try {
    const run = Bun.spawnSync(["git", "-C", dir, ...args], {
      stdin: "ignore",
      stdout: Bun.file(join(scratch, "out")),
      stderr: Bun.file(join(scratch, "err")),
    });
    if (run.exitCode !== 0)
      throw new Error(`git ${args[0]} exited ${run.exitCode}: ${read("err").slice(0, 400)}`);
    return read("out");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * An error as an API response may show it: git and the file system name the checkout and
 * the files in it by their full path, and where the server keeps them is nobody's to read.
 * The caller's log still gets the error as it was.
 */
export function messageOf(err: unknown, dir?: string | null): string {
  const raw = err instanceof Error ? err.message : String(err);
  const named = dir ? raw.split(dir).join("<mirror>") : raw;
  return named.replace(/(?<![\w.:/<-])\/[^\s'":,;)]+/g, "<path>").slice(0, 500);
}

function currentBranch(dir: string, onError?: OnGitError): string | null {
  try {
    return git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch (err) {
    onError?.(err, "branch");
    return null;
  }
}

export function getGitMirrorInfo(
  env: NodeJS.ProcessEnv = process.env,
  onError?: OnGitError,
): GitMirrorInfo {
  const dir = resolveMirrorDir(env);
  const preview = env.RESOURCE_GIT_PREVIEW_URL?.trim() || (dir ? LOCAL_PREVIEW_URL : null);
  let error: string | null = null;
  const branch = dir
    ? currentBranch(dir, (err, reading) => {
        error = messageOf(err, dir);
        onError?.(err, reading);
      })
    : null;
  return { enabled: dir !== null, repo_dir: null, branch, preview_base_url: preview, error };
}

const LEGAL_TYPE_BY_SLUG: Readonly<Record<string, string>> = {
  terms: "GT&C",
  privacy: "Privacy Statement",
  dpa: "DPA",
  sla: "SLA",
  cookies: "Cookie Policy",
  participants: "Data Policy",
  "release-notes": "Release Notes",
};
const SITE_TYPE: Readonly<Record<string, string>> = {
  checklist: "Checklist",
  assessment: "Assessment",
  security: "Security",
  template: "Template",
  commercial: "Commercial",
};

/** The dembrane-site frontmatter `type` for an echo resource type and slug. */
export function siteTypeOf(resourceType: string, slug: string): string {
  if (resourceType === "legal") return LEGAL_TYPE_BY_SLUG[slug] ?? "Data Policy";
  return SITE_TYPE[resourceType] ?? "Data Policy";
}

/** "3.0.1" -> "3-0-1", as the site names its archive files. */
export const versionDashes = (v: string): string => v.replace(/\./g, "-");

/** What a mirrored file may be named after: the site's own rules for a slug and a version. */
export const MIRROR_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MIRROR_VERSION = /^\d+(?:\.\d+)*$/;
const MIRROR_LOCALE = /^[a-z]{2}$/;

/** True for a real day written YYYY-MM-DD: "2026-02-31" and "2026-99-99" are not. */
export function isCalendarDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // Date.UTC rolls an impossible day over to the next month, and reads a year under 100
  // as 19xx: either way the day that comes back is not the one that went in.
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value;
}

/** Numeric dotted-version comparison: negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** A frontmatter field read from a site Markdown file (quoted or bare). */
export function frontmatterField(text: string, key: string): string | null {
  const end = text.indexOf("\n---", 3);
  if (!text.startsWith("---") || end < 0) return null;
  const head = text.slice(3, end);
  const prefix = `${key}:`;
  const line = head.split(/\r?\n/).find((s) => s.startsWith(prefix));
  const raw = line?.slice(prefix.length).trim();
  if (!raw) return null;
  if (raw.startsWith('"')) {
    try {
      return String(JSON.parse(raw));
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/''/g, "'");
  return raw;
}

/**
 * A value as a quoted YAML string or list. JSON is valid YAML, but YAML refuses a few
 * characters JSON leaves as they are (DEL, the C1 controls, a byte order mark), and one of
 * those in a title would stop the site's build. They are written as escapes.
 */
const yaml = (value: unknown): string =>
  JSON.stringify(value).replace(
    /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/** Rewrites one frontmatter line, leaving the rest of the file byte for byte. */
function setFrontmatterField(text: string, key: string, value: string): string {
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text;
  const head = text.slice(0, end);
  const rest = text.slice(end);
  const line = `${key}: ${yaml(value)}`;
  const lines = head.split("\n");
  const index = lines.findIndex((s) => s.startsWith(`${key}:`));
  if (index < 0) lines.push(line);
  else lines[index] = lines[index]?.endsWith("\r") ? `${line}\r` : line;
  return lines.join("\n") + rest;
}

// ── the body, as the site may render it ──────────────────────────────

const BLANK = /^[ \t]*$/;
const PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
/** `<https://dembrane.com>` and `<mailto:hello@dembrane.com>`: a link, and never a tag. */
const AUTOLINK = /<(?:https?:\/\/[^\s<>]*|mailto:[^\s<>]+)>/iy;
/**
 * Where a link may lead: a web or mail address written out, or a place on the site itself.
 * A path is only its plain start, up to the first "/", "?" or "#": with no colon, entity or
 * backslash before that, nothing a browser does to the address can turn it into a script.
 */
const DESTINATION =
  /[ \t]*(?:\)|https?:\/\/|mailto:|[/#?.]|<(?:https?:\/\/[^\s<>]*|mailto:[^\s<>]+)>|[a-z0-9_~%-][a-z0-9._~%-]*(?:[/?#)\s]|$))/iy;
/**
 * What a line may not hold if its code spans are to be left as written: anything that can
 * take a backtick for itself before a code span opens or closes with it. An escape, the edge
 * of a table cell, a link or a footnote, an entity, and a bare web or mail address: the
 * site's parser reads such an address first, even between backticks, and takes the closing
 * one with it.
 */
const TAKES_BACKTICKS = /[\\|[\]@&]|:\/\/|www\./i;
const INDENTED_FENCE = /^ {1,3}(?:`{3,}|~{3,})/;
/** Characters a parser may or may not end a line at; written as a line end, none can differ. */
const LINE_ENDS = /\r\n?|[\u0085\u2028\u2029]/g;
/** The first line of a second frontmatter block, which the site's parser would hide. */
const FRONTMATTER_FENCE = /^(?:---|\+\+\+)/;

interface Fence {
  readonly char: string;
  readonly size: number;
}

/** A fence that opens in the first column, as the site's parser reads one. */
function fenceOpening(line: string): Fence | null {
  const run = /^(?:`{3,}|~{3,})/.exec(line)?.[0];
  if (!run) return null;
  // A backtick fence has no backtick after its run; a line that has one is a code span.
  if (run[0] === "`" && line.includes("`", run.length)) return null;
  return { char: run[0] as string, size: run.length };
}

function fenceClosing(line: string, fence: Fence): boolean {
  let at = 0;
  while (at < 3 && line[at] === " ") at++;
  let size = 0;
  while (line[at + size] === fence.char) size++;
  return size >= fence.size && BLANK.test(line.slice(at + size));
}

/** Where the next run of exactly `size` backticks starts at or after `from`; -1 when none does. */
function closingBackticks(line: string, from: number, size: number): number {
  for (let at = line.indexOf("`", from); at >= 0; at = line.indexOf("`", at)) {
    let run = 1;
    while (line[at + run] === "`") run++;
    if (run === size) return at;
    at += run;
  }
  return -1;
}

/**
 * The line without the code spans that open and close on it, and whether a backtick run
 * found no partner here: that one may pair with a run on a later line.
 */
function aroundCodeSpans(line: string): { around: string; open: boolean } {
  let around = "";
  let open = false;
  let from = 0;
  for (let at = line.indexOf("`"); at >= 0; at = line.indexOf("`", at)) {
    let size = 1;
    while (line[at + size] === "`") size++;
    const close = closingBackticks(line, at + size, size);
    if (close < 0) {
      open = true;
      at += size;
    } else {
      around += `${line.slice(from, at)} `;
      at = close + size;
      from = at;
    }
  }
  return { around: around + line.slice(from), open };
}

/**
 * A line with every "<" made text and every link checked. A web autolink stays. A link or a
 * link definition whose address is anything but a web address, a mail address or a path
 * keeps its words and loses its meaning: the backslash put in is not shown.
 */
function plainLine(line: string): string {
  let text = "";
  for (let at = 0; at < line.length; ) {
    const ch = line[at] as string;
    const next = line[at + 1];
    if (ch === "\\" && next === "<") {
      // The author's own escape, written the way every other "<" here is.
      text += "&lt;";
      at += 2;
    } else if (ch === "\\" && next !== undefined && PUNCTUATION.includes(next)) {
      text += ch + next;
      at += 2;
    } else if (ch === "<") {
      AUTOLINK.lastIndex = at;
      const link = AUTOLINK.exec(line)?.[0];
      text += link ?? "&lt;";
      at += link ? link.length : 1;
    } else if (ch === "]" && (next === "(" || next === ":")) {
      DESTINATION.lastIndex = at + 2;
      text += DESTINATION.test(line) ? ch + next : `${ch}\\${next}`;
      at += 2;
    } else {
      text += ch;
      at++;
    }
  }
  return text;
}

/**
 * The Markdown the site is given: the same words, with nothing in them the site could turn
 * into a tag or a script. The site renders Markdown with raw HTML passed through and link
 * addresses as written, so both are settled here, before the file is committed.
 *
 * Every "<" becomes "&lt;" unless it is certain to be shown as code, and certain is the
 * rule. Two places are: a fenced block that opens in the first column, and a code span
 * that opens and closes on one line of plain words, in a paragraph whose earlier lines
 * were plain too. Anywhere the site's parser could read a line another way (a fence inside
 * a list or after an indented one, a code span across lines, a line with a link, an escape,
 * an entity, a web or mail address or a table cell on it) the "<" is escaped, and the worst
 * that follows is an "&lt;" shown in a code sample. A link keeps working when it leads to
 * http, https, mailto or a path.
 *
 * Checked against the parsers the site can run (satteri 0.9 and micromark 4 with GFM) with
 * generated documents: they do not agree with each other on what closes a code span, which
 * is why so little is taken for granted here.
 */
export function siteBodyMarkdown(markdown: string): string {
  const out: string[] = [];
  let fence: Fence | null = null;
  // False once a fence was indented: it can still be open where a later one seems to open.
  let fences = true;
  // True while every line since the last blank one was plain around its code spans.
  let plain = true;
  const lines = markdown
    .replace(/^\ufeff/, "")
    .replaceAll("\0", "\ufffd")
    .replaceAll("\v", "\n")
    .replaceAll("\f", "\n")
    .replace(LINE_ENDS, "\n")
    .split("\n");
  // A body that opens with "---" or "+++" would be read as frontmatter, and what stands in
  // it skipped: a fence opened there would be open here and nowhere else. The rule stays a
  // rule ("***" draws the same line), anything else is made text.
  const first = lines.findIndex((line) => !BLANK.test(line));
  const opening = lines[first] ?? "";
  if (FRONTMATTER_FENCE.test(opening))
    lines[first] = /^-+[ \t]*$/.test(opening) ? "***" : `\\${opening}`;
  for (const line of lines) {
    if (fence) {
      out.push(line);
      if (fenceClosing(line, fence)) fence = null;
      continue;
    }
    if (BLANK.test(line)) {
      out.push(line);
      plain = true;
      continue;
    }
    if (fences) {
      fence = fenceOpening(line);
      if (fence) {
        out.push(line);
        plain = true;
        continue;
      }
      if (INDENTED_FENCE.test(line)) fences = false;
    }
    const { around, open } = aroundCodeSpans(line);
    const calm = !TAKES_BACKTICKS.test(line) && !around.includes("<");
    out.push(plain && calm ? line : plainLine(line));
    plain = plain && calm && !open;
  }
  return out.join("\n");
}

/**
 * A file echo mirrored (bodyFormat: markdown) with its body made safe for the site again. An
 * archive is a copy of what was current, and what was current may have been written before
 * bodies were sanitised; a body that already is comes out as it went in. The site's own
 * documents are HTML by design and are not echo's to rewrite: they are left as they are.
 */
function withSiteBody(text: string): string {
  if (frontmatterField(text, "bodyFormat") !== "markdown") return text;
  const fence = text.indexOf("\n---", 3);
  const body = fence < 0 ? -1 : text.indexOf("\n", fence + 1);
  return body < 0 ? text : text.slice(0, body + 1) + siteBodyMarkdown(text.slice(body + 1));
}

/** JSON scalars and arrays are valid YAML, so every value is written as JSON. */
export function siteMarkdown(i: MirrorInput, now: Date): string {
  const date = i.effectiveDate ?? now.toISOString().slice(0, 10);
  const lines = [
    "---",
    `title: ${yaml(i.title)}`,
    `slug: ${yaml(i.slug)}`,
    `type: ${yaml(siteTypeOf(i.resourceType, i.slug))}`,
    `status: "Current"`,
    `version: ${yaml(i.version)}`,
    // Quoted like every other value. Single quotes: the site's own reader of this field
    // takes those off, and a checked date holds nothing a quote would need escaping for.
    `effectiveDate: '${date}'`,
    `summary: ${yaml(i.summary)}`,
    `audiences: ${yaml(i.audiences)}`,
    `releaseNotes: ${yaml(i.releaseNotes)}`,
    `echoResourceId: ${yaml(i.echoResourceId)}`,
    `contractSignable: ${i.contractSignable}`,
    `publishToTrustPage: ${i.publishToTrustPage}`,
    `bodyFormat: "markdown"`,
    ...(i.locale === "nl" ? ["translateLocked: true"] : []),
    "---",
  ];
  return `${lines.join("\n")}\n${siteBodyMarkdown(i.bodyMarkdown).trimEnd()}\n`;
}

/**
 * Writes `src/content/legal/<locale>/<slug>.md` and commits it. A previous Current version
 * is first archived to `<slug>-v<old>.md` with `status: Superseded`, never overwritten.
 * Refuses (mirrored: false, error set) to replace a newer or same version, or a version the
 * site already archived: the site's history is append-only. Without a mirror checkout it
 * answers mirrored: false with no error, so publishing never fails on the mirror.
 */
export function mirrorPublicResourceToGit(
  i: MirrorInput,
  env: NodeJS.ProcessEnv = process.env,
): MirrorResult {
  const dir = resolveMirrorDir(env);
  const base = { repo: REPO, commitSha: null, commitMessage: null };
  if (!dir) return { ...base, mirrored: false, branch: null, path: null, error: null };
  const branch = currentBranch(dir);
  // What names the files is checked before any path is made from it: a slug, a locale or a
  // version with a "/" or ".." in it would write outside src/content/legal.
  const named =
    MIRROR_SLUG.test(i.slug) && MIRROR_LOCALE.test(i.locale) && MIRROR_VERSION.test(i.version);
  const rel = named ? `src/content/legal/${i.locale}/${i.slug}.md` : null;
  const refuse = (error: string): MirrorResult => ({
    ...base,
    mirrored: false,
    branch,
    path: rel,
    error,
  });
  if (!rel) return refuse("the slug, the language or the version is not one the site can file");
  if (i.effectiveDate !== null && !isCalendarDate(i.effectiveDate))
    return refuse("the effective date is not a real day (YYYY-MM-DD)");
  try {
    const abs = insideMirror(dir, rel);
    const archiveOf = (v: string) =>
      `src/content/legal/${i.locale}/${i.slug}-v${versionDashes(v)}.md`;
    if (existsSync(insideMirror(dir, archiveOf(i.version))))
      return refuse(`v${i.version} is already archived on the site; versions are immutable`);
    const paths: string[] = [rel];
    if (existsSync(abs)) {
      const existing = readFileSync(abs, "utf8");
      const oldVersion = frontmatterField(existing, "version");
      const oldStatus = frontmatterField(existing, "status");
      if (oldVersion && oldStatus === "Current") {
        // Read from a file in the checkout, which anyone with a branch can have written.
        if (!MIRROR_VERSION.test(oldVersion))
          return refuse("the version on the site is not a dotted number; not archived");
        const cmp = compareVersions(i.version, oldVersion);
        if (cmp === 0) {
          const ownedBy = frontmatterField(existing, "echoResourceId");
          if (ownedBy === i.echoResourceId) {
            // Already mirrored: answer the commit that wrote it, so re-running is a no-op.
            const sha = git(dir, ["log", "-n", "1", "--format=%H", "--", rel]) || null;
            return { ...refuse("already mirrored"), commitSha: sha };
          }
          return refuse(`the site already has v${oldVersion} from another source`);
        }
        if (cmp < 0) return refuse(`the site has a newer v${oldVersion}; not downgraded`);
        const archived = archiveOf(oldVersion);
        const archivedAbs = insideMirror(dir, archived);
        if (!existsSync(archivedAbs)) {
          let text = setFrontmatterField(existing, "status", "Superseded");
          text = setFrontmatterField(text, "slug", `${i.slug}-v${versionDashes(oldVersion)}`);
          writeFileSync(archivedAbs, withSiteBody(text));
          paths.push(archived);
        }
      }
    }
    const now = i.now ?? new Date();
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, siteMarkdown(i, now));
    if (i.manifest !== undefined) {
      const manifestRel = "public/resources/echo-manifest.json";
      const manifestAbs = insideMirror(dir, manifestRel);
      mkdirSync(dirname(manifestAbs), { recursive: true });
      writeFileSync(manifestAbs, `${JSON.stringify(i.manifest, null, 2)}\n`);
      paths.push(manifestRel);
    }
    const subject = `resources(${i.slug}): publish v${i.version} (${i.locale})`;
    const bodyLines = [
      i.releaseNotes.trim() || "No release notes.",
      "",
      `Published from echo (resource ${i.echoResourceId})${
        i.publishedByEmail ? ` by ${i.publishedByEmail}` : ""
      }.`,
    ];
    git(dir, ["add", "--", ...paths]);
    // --only: commit these paths alone, whatever else someone has staged in the checkout.
    git(dir, ["commit", "--only", "-m", subject, "-m", bodyLines.join("\n"), "--", ...paths]);
    const sha = git(dir, ["rev-parse", "HEAD"]);
    return {
      ...base,
      mirrored: true,
      commitSha: sha,
      commitMessage: subject,
      branch,
      path: rel,
      error: null,
    };
  } catch (err) {
    return refuse(messageOf(err, dir));
  }
}

/**
 * The absolute path of a file in the checkout, or a refusal when it would land outside:
 * through "..", or through a link someone committed where a file or a folder is expected.
 */
function insideMirror(dir: string, rel: string): string {
  const root = realpathSync(dir);
  const abs = resolve(root, rel);
  const leaves = () => new Error(`${rel} leaves the mirror checkout`);
  if (abs !== root && !abs.startsWith(root + sep)) throw leaves();
  // A link in place of the file itself, dangling ones included: written to, it is followed.
  if (lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) throw leaves();
  // The nearest folder that exists is where the file is made: it must be in the checkout
  // once every link on the way is followed.
  let folder = dirname(abs);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  const real = realpathSync(folder);
  if (real !== root && !real.startsWith(root + sep)) throw leaves();
  return abs;
}

export interface GitHistoryEntry {
  readonly sha: string;
  readonly short_sha: string;
  readonly date: string;
  readonly author: string;
  readonly subject: string;
  readonly files: string[];
}

/**
 * The last 25 commits touching a slug's file or its archives, newest first. Empty when git
 * fails, after telling `onError`, so the caller can say why instead of "no commits".
 */
export function getGitHistoryForSlug(
  slug: string,
  locale?: string,
  env: NodeJS.ProcessEnv = process.env,
  onError?: OnGitError,
): GitHistoryEntry[] {
  const dir = resolveMirrorDir(env);
  if (!dir || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return [];
  const loc = locale && /^[a-z]{2}$/.test(locale) ? locale : "*";
  const specs = [`src/content/legal/${loc}/${slug}.md`, `src/content/legal/${loc}/${slug}-v*.md`];
  let out: string;
  try {
    out = git(dir, [
      "log",
      "-n",
      "25",
      "--format=%x1e%H%x1f%h%x1f%aI%x1f%an%x1f%s",
      "--name-only",
      "--",
      ...specs,
    ]);
  } catch (err) {
    onError?.(err, "history");
    return [];
  }
  return out
    .split("\x1e")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [head = "", ...files] = chunk.split("\n");
      const [sha = "", short = "", date = "", author = "", subject = ""] = head.split("\x1f");
      return {
        sha,
        short_sha: short,
        date,
        author,
        subject,
        files: files.map((f) => f.trim()).filter(Boolean),
      };
    });
}
