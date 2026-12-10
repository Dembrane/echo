#!/usr/bin/env bun
/**
 * Deterministic weight-balanced test shard runner for `dembrane/platform`.
 *
 * Usage:
 *   bun ../../.github/scripts/test-server-shard.ts <shard> <total>
 *   bun ../../.github/scripts/test-server-shard.ts --dry-run <total>
 *
 * Uses Longest Processing Time (LPT) bin packing over all Bun test files under
 * `dembrane/platform` so heavy integration files are spread evenly across CI
 * runners and every test file runs on exactly one shard.
 */
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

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

const args = process.argv.slice(2);
const root = process.cwd();
const allFiles = discoverTests(root);

if (args[0] === "--dry-run") {
  const total = Number(args[1] ?? 4);
  if (!Number.isInteger(total) || total < 1) {
    console.error("Usage: test-server-shard.ts --dry-run <total>");
    process.exit(2);
  }
  const buckets = partition(allFiles, total);
  const sumFiles = buckets.reduce((n, b) => n + b.files.length, 0);
  console.log(`Discovered ${allFiles.length} test files (assigned ${sumFiles}) across ${total} shards:`);
  buckets.forEach((b, i) => {
    console.log(`  shard ${i + 1}/${total}: ${b.files.length} files, est weight ${b.weight}`);
  });
  process.exit(0);
}

const shard = Number(args[0]);
const total = Number(args[1]);
if (!Number.isInteger(shard) || !Number.isInteger(total) || shard < 1 || shard > total) {
  console.error("Usage: test-server-shard.ts <shard:1..N> <total:N>");
  process.exit(2);
}

const buckets = partition(allFiles, total);
const mine = buckets[shard - 1]!;
const totalWeight = buckets.reduce((n, b) => n + b.weight, 0);
console.log(
  `[shard ${shard}/${total}] running ${mine.files.length}/${allFiles.length} test files (weight ${mine.weight}/${totalWeight})`,
);

if (mine.files.length === 0) process.exit(0);

const proc = Bun.spawn(["bun", "test", "--parallel", ...mine.files], {
  cwd: root,
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await proc.exited);
