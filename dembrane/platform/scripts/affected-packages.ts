#!/usr/bin/env bun
/**
 * Resolves the minimal provably-sound set of workspace packages whose tests can be
 * affected by a set of changed files.
 *
 *   bun scripts/affected-packages.ts [--base <ref>] [--head <ref>]
 *   bun scripts/affected-packages.ts --run [--base <ref>] [--head <ref>] [-- <bun test args>]
 *   bun scripts/affected-packages.ts --files <repo-relative-path>...
 *   bun scripts/affected-packages.ts --json [...]
 *
 * Soundness model:
 * - Builds the reverse dependency graph across `imports`, `testImports`, `declared`
 *   workspace dependencies from `package-map.ts`, plus any relative cross-package
 *   references (`../packages/<dir>` or `../apps/<dir>`).
 * - Computes the reverse transitive closure from every directly changed package.
 * - Conservatively falls back to `ALL` whenever any global/shared/root/config/lockfile/
 *   script/legacy/infra/workflow file changes, when a package directory cannot be mapped
 *   (e.g. deleted or renamed), when a package preloaded via `bunfig.toml` (or any of its
 *   forward dependencies) changes, or when `git diff` cannot be computed.
 */
import { dirname, relative, resolve } from "node:path";
import { Glob } from "bun";
import { type Pkg, readWorkspace } from "./package-map";

/**
 * Workspace-wide invariant tests that inspect files across every package (assets/templates,
 * API error responses, and every prompt reading the project context through one budget).
 * Always run whenever any platform package is affected, unless their owning package
 * directory is already in `dirs`. The live guard test fails when a test climbs to
 * `packages/`, `apps/` or the platform root without being listed here.
 */
export const ALWAYS_RUN_TESTS: readonly string[] = [
  "apps/api/test/app.test.ts",
  "packages/core/test/assets.test.ts",
  "packages/core/test/project-context.test.ts",
];

export type AffectedResult =
  | { readonly all: true; readonly reason: string }
  | {
      readonly all: false;
      readonly packages: readonly string[];
      readonly dirs: readonly string[];
      readonly extraFiles: readonly string[];
    };

export interface ResolveOptions {
  /** Workspace packages preloaded by bunfig.toml (and their forward deps). */
  readonly preloadPackages?: ReadonlySet<string>;
  /** Extra dependency edges (pkg -> deps) not captured by @dembrane/* imports or package.json. */
  readonly extraEdges?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Repo-relative files outside dembrane/platform that specific platform tests read directly. */
  readonly externalTriggers?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Files outside `dembrane/platform/` that platform tests read directly from disk.
 * Kept explicit so mixed frontend+platform PRs still run those tests without falling back to ALL.
 */
export const EXTERNAL_TRIGGERS: Readonly<Record<string, readonly string[]>> = {
  "dembrane/frontend/index.html": ["web"],
  "dembrane/frontend/src/lib/emailRule.ts": ["account"],
};

const PLATFORM_PREFIX = "dembrane/platform/";
const PKG_DIR_RE = /^(apps|packages)\/([^/]+)\//;
const IGNORED_EXTERNAL_PREFIXES = [
  "dembrane/frontend/",
  "dembrane-go/",
  "docs/",
  "brand/",
  "skills/",
];
const IGNORED_ROOT_FILE_RE = /^[^/]+\.md$/;
const SCOPE_IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']@dembrane\/([a-z0-9-]+)(?:\/[^"']*)?["']/g;
const RELATIVE_PKG_RE = /\.\.\/(?:packages|apps)\/([a-z0-9-]+)(?:\/|["'`])/g;
const RELATIVE_LITERAL_RE = /["'`](\.\.\/[^"'`\s]+)["'`]/g;
const PRELOAD_ARRAY_RE = /^\s*preload\s*=\s*\[([^\]]*)\]/m;
const QUOTED_STRING_RE = /["']([^"']+)["']/g;

function normalizePath(p: string): string {
  return p.replace(/^\.?\//, "");
}

/** Forward transitive closure of workspace dependencies (source imports + declared deps). */
export function forwardClosure(pkgs: readonly Pkg[], seeds: ReadonlySet<string>): Set<string> {
  const byName = new Map(pkgs.map((p) => [p.name, p]));
  const seen = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || seen.has(cur)) continue;
    seen.add(cur);
    const pkg = byName.get(cur);
    if (!pkg) continue;
    for (const dep of pkg.imports) {
      if (!seen.has(dep)) queue.push(dep);
    }
    for (const dep of pkg.declared) {
      if (!seen.has(dep)) queue.push(dep);
    }
  }
  return seen;
}

/**
 * Reverse transitive closure across source imports, test imports, declared workspace
 * dependencies, and any extra relative cross-package edges.
 */
export function reverseClosure(
  pkgs: readonly Pkg[],
  seeds: ReadonlySet<string>,
  extraEdges?: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const rev = new Map<string, Set<string>>();
  for (const p of pkgs) rev.set(p.name, new Set());

  const addEdge = (from: string, to: string) => {
    if (from === to) return;
    rev.get(to)?.add(from);
  };

  for (const p of pkgs) {
    for (const dep of p.imports) addEdge(p.name, dep);
    for (const dep of p.testImports) addEdge(p.name, dep);
    for (const dep of p.declared) addEdge(p.name, dep);
    for (const dep of extraEdges?.get(p.name) ?? []) addEdge(p.name, dep);
  }

  const affected = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || affected.has(cur)) continue;
    affected.add(cur);
    for (const dependent of rev.get(cur) ?? []) {
      if (!affected.has(dependent)) queue.push(dependent);
    }
  }
  return affected;
}

/**
 * Reads `bunfig.toml`'s `[test] preload` files and returns the forward transitive closure
 * of any workspace packages they import. Changes to these packages affect every test file.
 */
export async function readPreloadPackages(
  platformRoot: string,
  pkgs: readonly Pkg[],
): Promise<Set<string>> {
  const bunfigFile = Bun.file(`${platformRoot}/bunfig.toml`);
  if (!(await bunfigFile.exists())) return new Set();

  const bunfig = await bunfigFile.text();
  const match = bunfig.match(PRELOAD_ARRAY_RE);
  if (!match?.[1]) return new Set();

  const byDirName = new Map(pkgs.map((p) => [p.dir.split("/")[1] ?? p.name, p.name]));
  const direct = new Set<string>();

  for (const m of match[1].matchAll(QUOTED_STRING_RE)) {
    const relPath = normalizePath(m[1] ?? "");
    if (!relPath) continue;
    const preloadFile = Bun.file(`${platformRoot}/${relPath}`);
    if (!(await preloadFile.exists())) {
      throw new Error(`bunfig.toml preload file not found: ${relPath}`);
    }
    const code = await preloadFile.text();
    for (const sm of code.matchAll(SCOPE_IMPORT_RE)) {
      if (sm[1]) direct.add(sm[1]);
    }
    for (const rm of code.matchAll(RELATIVE_PKG_RE)) {
      const target = rm[1] ? byDirName.get(rm[1]) : undefined;
      if (target) direct.add(target);
    }
  }

  return forwardClosure(pkgs, direct);
}

/**
 * Finds relative cross-package references (both `../../../packages/<pkg>/...` and sibling
 * `../../<pkg>/...` paths) by resolving each `../` literal against the referencing file.
 */
export async function readRelativeCrossPackageEdges(
  platformRoot: string,
  pkgs: readonly Pkg[],
): Promise<Map<string, Set<string>>> {
  const byDir = new Map(pkgs.map((p) => [p.dir, p.name]));
  const edges = new Map<string, Set<string>>();

  await Promise.all(
    pkgs.map(async (p) => {
      const found = new Set<string>();
      const pkgAbs = resolve(platformRoot, p.dir);
      for await (const f of new Glob("**/*.{ts,tsx}").scan(pkgAbs)) {
        if (f.includes("node_modules/") || f.startsWith("dist/")) continue;
        const fileAbs = resolve(pkgAbs, f);
        const fileDir = dirname(fileAbs);
        const code = await Bun.file(fileAbs).text();
        for (const rm of code.matchAll(RELATIVE_LITERAL_RE)) {
          const lit = rm[1];
          if (!lit) continue;
          const targetAbs = resolve(fileDir, lit);
          const relToPlatform = relative(platformRoot, targetAbs).replaceAll("\\", "/");
          const match = relToPlatform.match(PKG_DIR_RE);
          if (!match) continue;
          const target = byDir.get(`${match[1]}/${match[2]}`);
          if (target && target !== p.name) found.add(target);
        }
      }
      if (found.size > 0) edges.set(p.name, found);
    }),
  );

  return edges;
}

/**
 * Maps repo-relative changed file paths to the provably affected workspace packages,
 * or `{ all: true, reason }` when a conservative fallback is required.
 */
export function resolveAffected(
  changedFiles: readonly string[],
  pkgs: readonly Pkg[],
  options: ResolveOptions = {},
): AffectedResult {
  const byDir = new Map(pkgs.map((p) => [p.dir, p]));
  const byName = new Map(pkgs.map((p) => [p.name, p]));
  const externalTriggers = options.externalTriggers ?? EXTERNAL_TRIGGERS;
  const preloadPackages = options.preloadPackages ?? new Set<string>();

  const directPackages = new Set<string>();

  for (const raw of changedFiles) {
    const f = normalizePath(raw.trim());
    if (!f) continue;

    if (f.startsWith(".github/") || f.startsWith("dembrane/infra/")) {
      return { all: true, reason: `global workflow or infra file changed: ${f}` };
    }

    const triggered = externalTriggers[f];
    if (triggered) {
      for (const name of triggered) {
        if (!byName.has(name)) {
          return { all: true, reason: `external trigger maps to unknown package: ${name}` };
        }
        directPackages.add(name);
      }
      continue;
    }

    if (
      IGNORED_EXTERNAL_PREFIXES.some((prefix) => f.startsWith(prefix)) ||
      IGNORED_ROOT_FILE_RE.test(f)
    ) {
      continue;
    }

    if (!f.startsWith(PLATFORM_PREFIX)) {
      return { all: true, reason: `unmapped repository file changed: ${f}` };
    }

    const rel = f.slice(PLATFORM_PREFIX.length);
    const match = rel.match(PKG_DIR_RE);
    if (!match) {
      return { all: true, reason: `root or shared platform file changed: ${f}` };
    }

    const dir = `${match[1]}/${match[2]}`;
    const pkg = byDir.get(dir);
    if (!pkg) {
      return { all: true, reason: `unmapped or removed package directory: ${dir}` };
    }

    if (preloadPackages.has(pkg.name)) {
      return { all: true, reason: `test-preloaded package changed: ${pkg.name}` };
    }

    directPackages.add(pkg.name);
  }

  if (directPackages.size === 0) {
    return { all: false, packages: [], dirs: [], extraFiles: [] };
  }

  const affected = reverseClosure(pkgs, directPackages, options.extraEdges);
  const packages = [...affected].sort();
  const dirs = packages
    .map((name) => byName.get(name)?.dir)
    .filter((d): d is string => Boolean(d))
    .sort();
  const extraFiles = ALWAYS_RUN_TESTS.filter(
    (testFile) => !dirs.some((dir) => testFile.startsWith(`${dir}/`)),
  ).sort();

  return { all: false, packages, dirs, extraFiles };
}

function runGit(repoRoot: string, args: readonly string[]): { ok: boolean; stdout: string } {
  const proc = Bun.spawnSync(["git", "-C", repoRoot, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    ok: proc.exitCode === 0,
    stdout: new TextDecoder().decode(proc.stdout),
  };
}

export function gitChangedFiles(
  repoRoot: string,
  base: string,
  head?: string,
): { ok: true; files: string[] } | { ok: false; reason: string } {
  const diffArgs = head
    ? ["diff", "--no-renames", "--name-only", base, head]
    : ["diff", "--no-renames", "--name-only", base];
  const diff = runGit(repoRoot, diffArgs);
  if (!diff.ok) {
    return { ok: false, reason: `git diff failed against ${base}${head ? `..${head}` : ""}` };
  }

  const files = diff.stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  // Include untracked files in local working-tree mode so newly added files are tested.
  if (!head) {
    const untracked = runGit(repoRoot, ["ls-files", "--others", "--exclude-standard"]);
    if (!untracked.ok) {
      return { ok: false, reason: "git ls-files failed for untracked files" };
    }
    for (const line of untracked.stdout.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) files.push(trimmed);
    }
  }

  return { ok: true, files };
}

interface CliArgs {
  base: string;
  head?: string;
  files?: string[];
  json: boolean;
  run: boolean;
  extraTestArgs: string[];
}

function parseCliArgs(argv: readonly string[]): CliArgs {
  const out: CliArgs = { base: "origin/main", json: false, run: false, extraTestArgs: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      out.extraTestArgs = argv.slice(i + 1);
      break;
    }
    if (arg === "--base") {
      const next = argv[++i];
      if (!next) throw new Error("--base requires a git ref");
      out.base = next;
    } else if (arg === "--head") {
      const next = argv[++i];
      if (!next) throw new Error("--head requires a git ref");
      out.head = next;
    } else if (arg === "--files") {
      out.files = [];
      while (i + 1 < argv.length && !argv[i + 1]?.startsWith("--")) {
        const next = argv[++i];
        if (next) out.files.push(next);
      }
    } else if (arg === "--json") {
      out.json = true;
    } else if (arg === "--run") {
      out.run = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return out;
}

export async function computeAffectedForWorkspace(
  platformRoot: string,
  repoRoot: string,
  opts: { base: string; head?: string | undefined; files?: readonly string[] | undefined },
): Promise<AffectedResult> {
  let files: readonly string[];
  if (opts.files !== undefined) {
    files = opts.files;
  } else {
    const git = gitChangedFiles(repoRoot, opts.base, opts.head);
    if (!git.ok) return { all: true, reason: git.reason };
    files = git.files;
  }

  let pkgs: Pkg[];
  let preloadPackages: Set<string>;
  let extraEdges: Map<string, Set<string>>;
  try {
    pkgs = await readWorkspace(platformRoot);
    [preloadPackages, extraEdges] = await Promise.all([
      readPreloadPackages(platformRoot, pkgs),
      readRelativeCrossPackageEdges(platformRoot, pkgs),
    ]);
  } catch (err) {
    return {
      all: true,
      reason: `workspace graph could not be read: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return resolveAffected(files, pkgs, { preloadPackages, extraEdges });
}

if (import.meta.main) {
  const platformRoot = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
  const repoRoot = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");
  const cli = parseCliArgs(process.argv.slice(2));
  const result = await computeAffectedForWorkspace(platformRoot, repoRoot, {
    base: cli.base,
    head: cli.head,
    files: cli.files,
  });

  if (cli.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(0);
  }

  if (!cli.run) {
    if (result.all) {
      process.stderr.write(`affected-packages: ALL (${result.reason})\n`);
      process.stdout.write("ALL\n");
    } else {
      for (const dir of result.dirs) process.stdout.write(`${dir}\n`);
      for (const file of result.extraFiles) process.stdout.write(`${file}\n`);
    }
    process.exit(0);
  }

  if (result.all) {
    process.stderr.write(`affected-packages: running ALL tests (${result.reason})\n`);
    const proc = Bun.spawnSync(["bun", "test", "--parallel", ...cli.extraTestArgs], {
      cwd: platformRoot,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    process.exit(proc.exitCode ?? 1);
  }

  if (result.dirs.length === 0 && result.extraFiles.length === 0) {
    process.stderr.write("affected-packages: no affected platform packages; skipping tests\n");
    process.exit(0);
  }

  const targets = [...result.dirs, ...result.extraFiles];
  process.stderr.write(
    `affected-packages: running ${result.dirs.length} package(s) + ${result.extraFiles.length} invariant test(s): ${targets.join(" ")}\n`,
  );
  const proc = Bun.spawnSync(["bun", "test", "--parallel", ...cli.extraTestArgs, ...targets], {
    cwd: platformRoot,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(proc.exitCode ?? 1);
}
