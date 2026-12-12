import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  getGitHistoryForSlug,
  getGitMirrorInfo,
  isCalendarDate,
  type MirrorInput,
  messageOf,
  mirrorPublicResourceToGit,
  siteBodyMarkdown,
  siteMarkdown,
} from "../src/resources-git-mirror";

const input = (slug: string, version: string): MirrorInput => ({
  echoResourceId: "0a000000-0000-4000-8000-000000000001",
  slug,
  locale: "en",
  resourceType: "assessment",
  title: `Title ${slug}`,
  version,
  effectiveDate: "2026-10-01",
  summary: "Summary",
  audiences: ["privacy_ai"],
  releaseNotes: "Notes",
  contractSignable: false,
  publishToTrustPage: false,
  bodyMarkdown: `# ${slug}\n\nText of v${version}.`,
});

describe("the git mirror reads its checkout", () => {
  let dir: string;
  let env: NodeJS.ProcessEnv;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "git-mirror-test-"));
    execFileSync("git", ["init", "-q", "-b", "feat/resources-ssot-mirror", dir]);
    for (const [key, value] of [
      ["user.email", "test@example.test"],
      ["user.name", "Mirror Test"],
    ])
      execFileSync("git", ["-C", dir, "config", key as string, value as string]);
    execFileSync("git", ["-C", dir, "commit", "-q", "--allow-empty", "-m", "init"]);
    env = { RESOURCE_GIT_MIRROR_DIR: dir };
    expect(mirrorPublicResourceToGit(input("dpia-template", "1.0"), env).mirrored).toBe(true);
    expect(mirrorPublicResourceToGit(input("dpia-template", "1.1"), env).mirrored).toBe(true);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("the branch and a resource's commits come back", () => {
    expect(getGitMirrorInfo(env)).toMatchObject({
      enabled: true,
      // Where the checkout sits on the server is never answered.
      repo_dir: null,
      branch: "feat/resources-ssot-mirror",
      error: null,
    });
    expect(getGitHistoryForSlug("dpia-template", undefined, env).map((c) => c.subject)).toEqual([
      "resources(dpia-template): publish v1.1 (en)",
      "resources(dpia-template): publish v1.0 (en)",
    ]);
    expect(getGitHistoryForSlug("never-published", undefined, env)).toEqual([]);
  });

  // The API under `bun --watch` holds more than 10,240 open files, and macOS then refuses to
  // start a process that is handed a pipe (posix_spawn: EBADF). Every git read failed and
  // was answered as "no branch, no commits".
  test("with more files open than macOS hands to a new process, git is still read and written", () => {
    const held: number[] = [];
    try {
      try {
        for (let i = 0; i < 11_000; i++) held.push(openSync("/dev/null", "r"));
      } catch {
        // A lower limit on open files (CI): what could be opened is held.
      }
      const failures: string[] = [];
      const info = getGitMirrorInfo(env, (_err, reading) => failures.push(reading));
      expect(info).toMatchObject({ branch: "feat/resources-ssot-mirror", error: null });
      expect(
        getGitHistoryForSlug("dpia-template", undefined, env, (_err, reading) =>
          failures.push(reading),
        ),
      ).toHaveLength(2);
      const published = mirrorPublicResourceToGit(input("pentest-summary", "1.0"), env);
      expect(published).toMatchObject({ mirrored: true, error: null });
      expect(published.commitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(failures).toEqual([]);
    } finally {
      for (const fd of held) closeSync(fd);
    }
  });

  test("a checkout git cannot read says why, instead of looking like no history", () => {
    const broken = mkdtempSync(join(tmpdir(), "git-mirror-broken-"));
    try {
      // Passes the "is a checkout configured" check, but is no repository.
      mkdirSync(join(broken, ".git"));
      const failures: string[] = [];
      const onError = (err: unknown, reading: string) =>
        failures.push(`${reading}: ${(err as Error).message}`);
      const brokenEnv = { RESOURCE_GIT_MIRROR_DIR: broken };
      const info = getGitMirrorInfo(brokenEnv, onError);
      expect(info).toMatchObject({ enabled: true, branch: null, repo_dir: null });
      expect(info.error).toContain("git rev-parse exited");
      // The reason is said without the folder it happened in.
      expect(JSON.stringify(info)).not.toContain(broken);
      expect(JSON.stringify(info)).not.toContain("git-mirror-broken-");
      expect(getGitHistoryForSlug("dpia-template", undefined, brokenEnv, onError)).toEqual([]);
      expect(failures.map((f) => f.split(":")[0])).toEqual(["branch", "history"]);
      expect(failures[1]).toContain("not a git repository");
    } finally {
      rmSync(broken, { recursive: true, force: true });
    }
  });
});

// A "<" the site could still read as a tag: any that is not the start of a web autolink.
const RAW_TAG = /<(?!https?:\/\/|mailto:)/i;

describe("what the mirror gives the site to render", () => {
  test("raw HTML is made text, whatever tag it is", () => {
    const out = siteBodyMarkdown(
      [
        "# Title <img src=x onerror=alert(1)>",
        "",
        "<script>alert(1)</script> and <svg/onload=alert(1)> and <!-- note -->",
        "<iframe src=//evil.example></iframe><style>*{display:none}</style>",
        "> <details open ontoggle=alert(1)>",
        '- <a href="javascript:alert(1)">x</a>',
      ].join("\n"),
    );
    expect(out).not.toMatch(RAW_TAG);
    expect(out).toContain("&lt;script>alert(1)&lt;/script>");
    expect(out).toContain("# Title &lt;img src=x onerror=alert(1)>");
    // The author's own escape is written the same way, and nothing else changes.
    expect(siteBodyMarkdown("a \\< b and *c* > d")).toBe("a &lt; b and *c* > d");
  });

  test("code that is certain to be shown as code keeps its angle brackets", () => {
    const doc = [
      "Use the `<details>` element, or `a < b` in a rule.",
      "",
      "```html",
      '<iframe src="https://portal.dembrane.com/x" width="100%"></iframe>',
      "```",
      "",
      "~~~~",
      "<script>shown, never run</script>",
      "~~~",
      "~~~~",
    ].join("\n");
    expect(siteBodyMarkdown(doc)).toBe(doc);
  });

  test("where a parser could read the line another way, the bracket is escaped", () => {
    const uncertain = [
      // A code span that does not close on its line, or opened on an earlier one.
      "`a\n<script>alert(1)</script>",
      "foo ` bar\n` <u>x</u> `",
      "``a` <u>x</u>",
      // An escaped backtick opens nothing.
      "\\`<u>x</u>\\`",
      // A table row is cut into cells before its code spans are read.
      "`<u>x</u> | y`\n---|---",
      // The address or title of a link takes the backtick for itself.
      "[x](/a`b) <u>x</u> `c",
      // A web address is read first, even between backticks.
      "=b`<i onx=1>]https://ok.example/\\`",
      '`<a href="https://ok.example/a">`',
      // An indented fence may still be open where the next one seems to open.
      " ```\ncode\n```\n<u>after</u>\n```",
      "- item\n  ```\n<u>x</u>\n```\n<u>y</u>",
      "    ```\n<u>x</u>\n    ```",
      // A character some parsers end a line at.
      "`a\u2028<script>alert(1)</script>`",
    ];
    for (const doc of uncertain)
      expect([doc, siteBodyMarkdown(doc)]).not.toEqual([doc, expect.stringMatching(RAW_TAG)]);
  });

  test("a body cannot open a second frontmatter block", () => {
    // The site would skip what stands between the fences, and with it the "```" that
    // makes the tag below a line of code.
    const out = siteBodyMarkdown("---\n```\n---\n<u>live</u>\n```");
    expect(out.split("\n")[0]).toBe("***");
    expect(siteBodyMarkdown("\n\n+++\n```\n+++\n<u>live</u>").split("\n")[2]).toBe("\\+++");
    expect(siteBodyMarkdown("---yaml\na: 1\n---").split("\n")[0]).toBe("\\---yaml");
    // A rule further down is left alone.
    expect(siteBodyMarkdown("Text\n\n---\n\nMore")).toBe("Text\n\n---\n\nMore");
  });

  test("a link leads to a web address, a mail address or a path, and nowhere else", () => {
    const refused = [
      "[x](javascript:alert(1))",
      "[x](JaVaScRiPt:alert(1))",
      "[x](javascript&colon;alert(1))",
      "[x](&#106;avascript:alert(1))",
      "[x](java&#9;script:alert(1))",
      "[x](javascript\\:alert(1))",
      "[x](<javascript:alert(1)>)",
      "[x](\tjavascript:alert(1))",
      "![x](javascript:alert(1))",
      "[x](data:text/html,x)",
      "[x](vbscript:x)",
      // An address on the next line is not looked for: the link is undone.
      "[x](",
    ];
    for (const link of refused) expect(siteBodyMarkdown(link)).toContain("]\\(");
    expect(siteBodyMarkdown("[x][r]\n\n[r]: javascript:alert(1)")).toBe(
      "[x][r]\n\n[r]\\: javascript:alert(1)",
    );
    expect(siteBodyMarkdown("<javascript:alert(1)>")).toBe("&lt;javascript:alert(1)>");
    const kept = [
      "[a](https://dembrane.com/legal?x=1&y=2)",
      "[a](mailto:hello@dembrane.com)",
      "[a](/legal/dpa)",
      "[a](#section)",
      "[a](terms)",
      "[a](./annex.md)",
      "[a](<https://dembrane.com/a>)",
      "<https://dembrane.com> and <mailto:hello@dembrane.com>",
      '[r]: https://dembrane.com/x "Title"',
      "As agreed in [Annex 1]: the list below applies.",
    ];
    for (const link of kept) expect(siteBodyMarkdown(link)).toBe(link);
  });

  test("the frontmatter is quoted, and holds nothing YAML would refuse", () => {
    const text = siteMarkdown(
      {
        ...input("dpia-template", "1.0"),
        title: 'A title with \u007f and a "quote"',
        releaseNotes: "line one\n---\nevil: true",
        bodyMarkdown: "<script>alert(1)</script>\n\nText.",
      },
      new Date("2026-10-01T00:00:00Z"),
    );
    expect(text).toContain("effectiveDate: '2026-10-01'");
    expect(text).toContain('title: "A title with \\u007f and a \\"quote\\""');
    // A line break in a value stays inside its quotes: no line of it starts a key.
    expect(text).toContain('releaseNotes: "line one\\n---\\nevil: true"');
    expect(text.split("\n").filter((line) => line === "---")).toHaveLength(2);
    expect(text).toContain("&lt;script>alert(1)&lt;/script>");
    expect(text).not.toContain("<script");
  });

  test("a day is a real day, and an error never names the server's folders", () => {
    for (const day of ["2026-10-01", "2028-02-29", "1999-12-31"])
      expect([day, isCalendarDate(day)]).toEqual([day, true]);
    for (const day of [
      "2026-99-99",
      "2026-02-31",
      "2027-02-29",
      "2026-13-01",
      "2026-00-10",
      "26-10-01",
      "2026-10-1",
      "2026-10-01T00:00:00Z",
      "",
    ])
      expect([day, isCalendarDate(day)]).toEqual([day, false]);
    const error = messageOf(
      new Error(
        "git commit exited 128: fatal: cannot change to '/srv/app/site': No such file, open '/srv/app/site/src/content/legal/en/x.md' (see /var/log/git.log)",
      ),
      "/srv/app/site",
    );
    expect(error).toContain("git commit exited 128");
    expect(error).not.toContain("/srv");
    expect(error).not.toContain("/var");
    // What is not a path on the server stays: a branch, a web address, a file in the checkout.
    expect(
      messageOf(new Error("refs/heads/main at https://github.com/x/y in src/content/a.md")),
    ).toBe("refs/heads/main at https://github.com/x/y in src/content/a.md");
  });
});

describe("the mirror refuses what would write outside its folder or break the site", () => {
  let dir: string;
  let outside: string;
  let env: NodeJS.ProcessEnv;
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  const commits = () => Number(git("rev-list", "--count", "HEAD"));

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "git-mirror-guard-"));
    outside = mkdtempSync(join(tmpdir(), "git-mirror-outside-"));
    execFileSync("git", ["init", "-q", "-b", "main", dir]);
    git("config", "user.email", "test@example.test");
    git("config", "user.name", "Mirror Test");
    git("commit", "-q", "--allow-empty", "-m", "init");
    env = { RESOURCE_GIT_MIRROR_DIR: dir };
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  test("a day that does not exist is refused before anything is written or committed", () => {
    const before = commits();
    for (const effectiveDate of ["2026-99-99", "2026-02-31"]) {
      const result = mirrorPublicResourceToGit({ ...input("bad-date", "1.0"), effectiveDate }, env);
      expect(result).toMatchObject({ mirrored: false, commitSha: null });
      expect(result.error).toContain("not a real day");
    }
    expect(commits()).toBe(before);
    expect(existsSync(join(dir, "src/content/legal/en/bad-date.md"))).toBe(false);
    // The same version with a real day is then mirrored: nothing was left behind to refuse it.
    expect(mirrorPublicResourceToGit(input("bad-date", "1.0"), env).mirrored).toBe(true);
  });

  test("a slug, a language or a version that is not a file name writes nothing", () => {
    const before = commits();
    const attempts: Partial<MirrorInput>[] = [
      { slug: "../../../escape" },
      { slug: "a/b" },
      { slug: "Upper" },
      { locale: "../en" },
      { locale: "english" },
      { version: "1/../../../../escape" },
      { version: "1.0-beta" },
      { version: "" },
    ];
    for (const over of attempts) {
      const result = mirrorPublicResourceToGit({ ...input("named", "1.0"), ...over }, env);
      expect([over, result.mirrored, result.path]).toEqual([over, false, null]);
      expect(result.error).toContain("not one the site can file");
    }
    expect(commits()).toBe(before);
    expect(existsSync(join(dirname(dir), "escape.md"))).toBe(false);
  });

  test("a version read from the checkout is checked before it names the archive", () => {
    // Someone with a branch wrote this file: its version would name a file outside the folder.
    const rel = "src/content/legal/en/poisoned.md";
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(
      join(dir, rel),
      '---\ntitle: "x"\nslug: "poisoned"\nstatus: "Current"\nversion: "1/../../../../../escape"\n---\nText\n',
    );
    git("add", "--", rel);
    git("commit", "-q", "-m", "poison");
    const before = commits();
    const result = mirrorPublicResourceToGit(input("poisoned", "2.0"), env);
    expect(result.mirrored).toBe(false);
    expect(result.error).toContain("not a dotted number");
    expect(commits()).toBe(before);
    expect(readFileSync(join(dir, rel), "utf8")).toContain('slug: "poisoned"');
  });

  test("a link committed where a file or a folder is expected is not followed", () => {
    const target = join(outside, "target.md");
    writeFileSync(target, "untouched\n");
    mkdirSync(join(dir, "src/content/legal/en"), { recursive: true });
    symlinkSync(target, join(dir, "src/content/legal/en/linked.md"));
    // A link that leads nowhere yet: written to, it would make the file it names.
    symlinkSync(join(outside, "made.md"), join(dir, "src/content/legal/en/dangling.md"));
    symlinkSync(outside, join(dir, "src/content/legal/nl"));
    const before = commits();
    for (const [slug, locale] of [
      ["linked", "en"],
      ["dangling", "en"],
      ["in-linked-folder", "nl"],
    ] as const) {
      const result = mirrorPublicResourceToGit({ ...input(slug, "1.0"), locale }, env);
      expect([slug, result.mirrored]).toEqual([slug, false]);
      expect(result.error).toContain("leaves the mirror checkout");
      // The refusal names the file in the checkout, never where the checkout or the link is.
      expect(result.error).not.toContain(dir);
      expect(result.error).not.toContain(outside);
    }
    expect(commits()).toBe(before);
    expect(readFileSync(target, "utf8")).toBe("untouched\n");
    expect(existsSync(join(outside, "made.md"))).toBe(false);
    expect(existsSync(join(outside, "in-linked-folder.md"))).toBe(false);
  });

  test("an archive of a file mirrored before bodies were sanitised is made safe too", () => {
    const write = (rel: string, text: string) => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
      git("add", "--", rel);
      git("commit", "-q", "-m", `seed ${rel}`);
    };
    const id = input("old-mirror", "1.0").echoResourceId;
    // As echo wrote one before: the body as it was typed, a script in it.
    write(
      "src/content/legal/en/old-mirror.md",
      `---\ntitle: "Old"\nslug: "old-mirror"\nstatus: "Current"\nversion: "1.0"\nechoResourceId: "${id}"\nbodyFormat: "markdown"\n---\n# Old\n\n<script>alert(1)</script>\n`,
    );
    // The site's own document: HTML by design, and not echo's to rewrite.
    write(
      "src/content/legal/en/hand-written.md",
      `---\ntitle: 'Hand'\nslug: 'hand-written'\nstatus: 'Current'\nversion: '1.0'\n---\n<p class="lead">Kept <a href="/legal">as written</a>.</p>\n`,
    );
    expect(mirrorPublicResourceToGit(input("old-mirror", "1.1"), env).mirrored).toBe(true);
    expect(mirrorPublicResourceToGit(input("hand-written", "1.1"), env).mirrored).toBe(true);
    const archived = readFileSync(join(dir, "src/content/legal/en/old-mirror-v1-0.md"), "utf8");
    expect(archived).toContain('status: "Superseded"');
    expect(archived).toContain("&lt;script>alert(1)&lt;/script>");
    expect(archived).not.toContain("<script");
    expect(readFileSync(join(dir, "src/content/legal/en/hand-written-v1-0.md"), "utf8")).toContain(
      '<p class="lead">Kept <a href="/legal">as written</a>.</p>',
    );
    // Sanitising what is sanitised already changes nothing.
    const once = siteBodyMarkdown("a \\< `b` [x](javascript:1) <u>\n\n```\n<c>\n```\n---");
    expect(siteBodyMarkdown(once)).toBe(once);
  });

  test("what is committed is the sanitised body", () => {
    const result = mirrorPublicResourceToGit(
      {
        ...input("embed-guide", "1.0"),
        bodyMarkdown:
          "# Embed\n\n<script>alert(1)</script>\n\n[click](javascript:alert(1))\n\n```html\n<iframe></iframe>\n```",
      },
      env,
    );
    expect(result.mirrored).toBe(true);
    const file = readFileSync(join(dir, "src/content/legal/en/embed-guide.md"), "utf8");
    expect(file).toContain("&lt;script>alert(1)&lt;/script>");
    expect(file).toContain("[click]\\(javascript:alert(1))");
    expect(file).toContain("```html\n<iframe></iframe>\n```");
    expect(file).not.toContain("<script");
  });
});
