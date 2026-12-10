#!/usr/bin/env bun
/**
 * Deterministic weight-balanced test shard runner for `dembrane/platform`.
 *
 * Usage:
 *   bun ../../.github/scripts/test-server-shard.ts <shard> <total> [--base <ref> [--head <ref>]]
 *   bun ../../.github/scripts/test-server-shard.ts --dry-run <total> [--base <ref> [--head <ref>]]
 *
 * Uses Longest Processing Time (LPT) bin packing over all Bun test files under
 * `dembrane/platform` (or only the affected packages + workspace-wide invariant
 * tests when `--base` or `--files` is given) so heavy integration files are spread
 * evenly across CI runners and every selected test file runs on exactly one shard.
 */
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { computeAffectedForWorkspace } from "../../dembrane/platform/scripts/affected-packages.ts";

const TEST_FILE = /\.(?:test|spec)\.[jt]sx?$/;
const SKIP_DIRS = new Set(["node_modules", ".git", ".cache", "dist", "build"]);

// Measured approximate weights (seconds) for the slowest files so they land on
// distinct shards. Unlisted files fall back to package/kind heuristics below.
const FILE_WEIGHTS: Record<string, number> = {
  "packages/accounts/test/demo-build.integration.test.ts": 70,
  "packages/conversations/test/pipeline.formats.test.ts": 69,
  "packages/accounts/test/offer-draft.integration.test.ts": 69,
  "packages/conversations/test/pipeline.integration.test.ts": 62,
  "packages/db/test/migrate.test.ts": 49,
  "packages/conversations/test/final-transcript.integration.test.ts": 38,
  "packages/conversations/test/pipeline.stranded.test.ts": 32,
  "packages/accounts/test/offer-presign.integration.test.ts": 30,
  "packages/conversations/test/free-audio-live.integration.test.ts": 27,
  "packages/popcorn/test/tick.memory.integration.test.ts": 10,
};

function weightFor(relPath: string): number {
  const exact = FILE_WEIGHTS[relPath];
  if (exact !== undefined) return exact;
  if (relPath.startsWith("packages/accounts/test/") && relPath.includes(".integration.")) return 12;
  if (relPath.startsWith("packages/conversations/test/")) return 10;
  if (relPath.startsWith("packages/queue/test/")) return 8;
  if (relPath.startsWith("packages/popcorn/test/") && relPath.includes(".integration.")) return 8;
  if (relPath.includes(".integration.")) return 5;
  return 1;
}

function discoverTests(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        walk(join(dir, entry.name));
      } else if (entry.isFile() && TEST_FILE.test(entry.name)) {
        found.push(relative(root, join(dir, entry.name)).replaceAll("\\", "/"));
      }
    }
  };
  walk(root);
  return found.sort();
}

function partition(files: readonly string[], total: number): { files: string[]; weight: number }[] {
  const buckets = Array.from({ length: total }, () => ({ files: [] as string[], weight: 0 }));
  const weighted = files
    .map((file) => ({ file, weight: weightFor(file) }))
    .sort((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  for (const item of weighted) {
    let best = buckets[0]!;
    for (let i = 1; i < buckets.length; i++) {
      if (buckets[i]!.weight < best.weight) best = buckets[i]!;
    }
    best.files.push(`./${item.file}`);
    best.weight += item.weight;
  }
  return buckets;
}

interface ShardCli {
  dryRun: boolean;
  shard: number;
  total: number;
  base?: string;
  head?: string;
  files?: string[];
}

function parseArgs(argv: readonly string[]): ShardCli {
  let dryRun = false;
  let base: string | undefined;
  let head: string | undefined;
  let files: string[] | undefined;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--base") {
      base = argv[++i];
      if (!base) throw new Error("--base requires a git ref");
    } else if (arg === "--head") {
      head = argv[++i];
      if (!head) throw new Error("--head requires a git ref");
    } else if (arg === "--files") {
      files = [];
      while (i + 1 < argv.length && !argv[i + 1]!.startsWith("--")) {
        files.push(argv[++i]!);
      }
    } else {
      positional.push(arg);
    }
  }

  if (dryRun) {
    const total = Number(positional[0] ?? 4);
    if (!Number.isInteger(total) || total < 1) {
      throw new Error("Usage: test-server-shard.ts --dry-run <total> [--base <ref> [--head <ref>]]");
    }
    return { dryRun: true, shard: 0, total, base, head, files };
  }

  const shard = Number(positional[0]);
  const total = Number(positional[1]);
  if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) {
    throw new Error("Usage: test-server-shard.ts <shard:1..N> <total:N> [--base <ref> [--head <ref>]]");
  }
  return { dryRun: false, shard, total, base, head, files };
}

let cli: ShardCli;
try {
  cli = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}

const root = process.cwd();
const repoRoot = resolve(root, "../..");
const allFiles = discoverTests(root);

let selectedFiles = allFiles;
let scopeLabel = "ALL";
if (cli.base !== undefined || cli.files !== undefined) {
  const affected = await computeAffectedForWorkspace(root, repoRoot, {
    base: cli.base ?? "origin/main",
    head: cli.head,
    files: cli.files,
  });
  if (affected.all) {
    scopeLabel = `ALL (${affected.reason})`;
  } else if (affected.dirs.length === 0 && affected.extraFiles.length === 0) {
    selectedFiles = [];
    scopeLabel = "0 affected packages";
  } else {
    const extraSet = new Set(affected.extraFiles);
    selectedFiles = allFiles.filter(
      (f) => extraSet.has(f) || affected.dirs.some((d) => f.startsWith(`${d}/`)),
    );
    scopeLabel = `${affected.dirs.length} affected package(s) + ${affected.extraFiles.length} invariant test(s)`;
  }
}

const buckets = partition(selectedFiles, cli.total);

if (cli.dryRun) {
  const sumFiles = buckets.reduce((n, b) => n + b.files.length, 0);
  console.log(
    `Selected ${selectedFiles.length}/${allFiles.length} test files [${scopeLabel}] (assigned ${sumFiles}) across ${cli.total} shards:`,
  );
  buckets.forEach((b, i) => {
    console.log(`  shard ${i + 1}/${cli.total}: ${b.files.length} files, est weight ${b.weight}`);
  });
  process.exit(0);
}

const mine = buckets[cli.shard - 1]!;
const totalWeight = buckets.reduce((n, b) => n + b.weight, 0);
console.log(
  `[shard ${cli.shard}/${cli.total}] running ${mine.files.length}/${selectedFiles.length} test files [${scopeLabel}] (weight ${mine.weight}/${totalWeight})`,
);

if (mine.files.length === 0) process.exit(0);

const proc = Bun.spawn(["bun", "test", "--parallel", ...mine.files], {
  cwd: root,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await proc.exited);
