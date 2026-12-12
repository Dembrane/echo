import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { Glob } from "bun";
import {
  ALWAYS_RUN_TESTS,
  computeAffectedForWorkspace,
  forwardClosure,
  readPreloadPackages,
  readRelativeCrossPackageEdges,
  resolveAffected,
  reverseClosure,
} from "./affected-packages";
import { type Layer, type Pkg, readWorkspace } from "./package-map";

const makePkg = (
  name: string,
  layer: Layer,
  opts: {
    imports?: string[];
    testImports?: string[];
    declared?: string[];
  } = {},
): Pkg => ({
  name,
  dir: `${layer === "app" ? "apps" : "packages"}/${name}`,
  layer,
  description: `${name} package.`,
  declared: new Set(opts.declared ?? opts.imports ?? []),
  allow: {},
  imports: new Set(opts.imports ?? []),
  testImports: new Set(opts.testImports ?? []),
});

const sampleWorkspace: Pkg[] = [
  makePkg("core", "capability"),
  makePkg("db", "capability", { imports: ["core"] }),
  makePkg("llm", "capability", { imports: ["core"] }),
  makePkg("reports", "namespace", { imports: ["db"] }),
  makePkg("billing", "namespace", { imports: ["db"], testImports: ["reports"] }),
  makePkg("unrelated", "namespace", { imports: ["core"] }),
  makePkg("declared-only", "namespace", { declared: ["reports"] }),
  makePkg("api", "app", { imports: ["reports", "billing"] }),
  makePkg("worker", "app", { imports: ["reports"] }),
  makePkg("web", "app"),
  makePkg("account", "namespace", { imports: ["db"] }),
];

describe("reverseClosure", () => {
  test("follows imports, testImports, declared deps, and extraEdges transitively", () => {
    const extra = new Map([["web", new Set(["declared-only"])]]);
    const affected = reverseClosure(sampleWorkspace, new Set(["reports"]), extra);
    expect([...affected].sort()).toEqual([
      "api",
      "billing",
      "declared-only",
      "reports",
      "web",
      "worker",
    ]);
  });

  test("excludes unrelated packages", () => {
    const affected = reverseClosure(sampleWorkspace, new Set(["billing"]));
    expect([...affected].sort()).toEqual(["api", "billing"]);
  });
});

describe("forwardClosure", () => {
  test("collects transitive forward dependencies", () => {
    const deps = forwardClosure(sampleWorkspace, new Set(["api"]));
    expect([...deps].sort()).toEqual(["api", "billing", "core", "db", "reports"]);
  });
});

describe("resolveAffected", () => {
  test("selects only reverse transitive closure for a leaf package change", () => {
    const res = resolveAffected(
      ["dembrane/platform/packages/billing/src/invoice.ts"],
      sampleWorkspace,
    );
    expect(res).toEqual({
      all: false,
      packages: ["api", "billing"],
      dirs: ["apps/api", "packages/billing"],
      extraFiles: [
        "packages/core/test/assets.test.ts",
        "packages/core/test/project-context.test.ts",
      ],
    });
  });

  test("includes packages that only import the changed package in tests", () => {
    const res = resolveAffected(
      ["dembrane/platform/packages/reports/src/render.ts"],
      sampleWorkspace,
    );
    expect(res).toEqual({
      all: false,
      packages: ["api", "billing", "declared-only", "reports", "worker"],
      dirs: [
        "apps/api",
        "apps/worker",
        "packages/billing",
        "packages/declared-only",
        "packages/reports",
      ],
      extraFiles: [
        "packages/core/test/assets.test.ts",
        "packages/core/test/project-context.test.ts",
      ],
    });
  });

  test("always includes both workspace-wide invariant tests when neither api nor core is in dirs", () => {
    const res = resolveAffected(
      ["dembrane/platform/packages/unrelated/src/index.ts"],
      sampleWorkspace,
    );
    expect(res).toEqual({
      all: false,
      packages: ["unrelated"],
      dirs: ["packages/unrelated"],
      extraFiles: [...ALWAYS_RUN_TESTS].sort(),
    });
  });

  test.each([
    "dembrane/platform/package.json",
    "dembrane/platform/bun.lock",
    "dembrane/platform/bunfig.toml",
    "dembrane/platform/tsconfig.json",
    "dembrane/platform/tsconfig.base.json",
    "dembrane/platform/biome.json",
    "dembrane/platform/PACKAGES.md",
    "dembrane/platform/scripts/test-preload.ts",
    "dembrane/platform/legacy/parity/normalize.ts",
    ".github/workflows/platform.yml",
    ".github/scripts/build-images.sh",
    "dembrane/infra/prod.tfvars.json",
    "dembrane/platform/packages/removed-pkg/src/index.ts",
    ".tool-versions",
  ])("conservatively falls back to ALL when %s changes", (file) => {
    const res = resolveAffected([file], sampleWorkspace);
    expect(res.all).toBe(true);
  });

  test("falls back to ALL when a test-preloaded package changes", () => {
    const preloadPackages = forwardClosure(sampleWorkspace, new Set(["llm"]));
    expect(
      resolveAffected(["dembrane/platform/packages/llm/src/index.ts"], sampleWorkspace, {
        preloadPackages,
      }),
    ).toEqual({ all: true, reason: "test-preloaded package changed: llm" });
    expect(
      resolveAffected(["dembrane/platform/packages/core/src/index.ts"], sampleWorkspace, {
        preloadPackages,
      }),
    ).toEqual({ all: true, reason: "test-preloaded package changed: core" });
  });

  test("maps explicit frontend triggers without falling back to ALL", () => {
    expect(resolveAffected(["dembrane/frontend/index.html"], sampleWorkspace)).toEqual({
      all: false,
      packages: ["web"],
      dirs: ["apps/web"],
      extraFiles: [...ALWAYS_RUN_TESTS].sort(),
    });
    expect(resolveAffected(["dembrane/frontend/src/lib/emailRule.ts"], sampleWorkspace)).toEqual({
      all: false,
      packages: ["account"],
      dirs: ["packages/account"],
      extraFiles: [...ALWAYS_RUN_TESTS].sort(),
    });
  });

  test("ignores unrelated frontend and docs files in mixed PRs", () => {
    const res = resolveAffected(
      [
        "dembrane/frontend/src/components/Button.tsx",
        "docs/users/guide.md",
        "README.md",
        "dembrane/platform/packages/billing/src/foo.ts",
      ],
      sampleWorkspace,
    );
    expect(res).toEqual({
      all: false,
      packages: ["api", "billing"],
      dirs: ["apps/api", "packages/billing"],
      extraFiles: [
        "packages/core/test/assets.test.ts",
        "packages/core/test/project-context.test.ts",
      ],
    });
  });

  test("returns empty dirs when no platform-affecting files changed", () => {
    const res = resolveAffected(
      ["docs/users/guide.md", "dembrane/frontend/src/App.tsx"],
      sampleWorkspace,
    );
    expect(res).toEqual({ all: false, packages: [], dirs: [], extraFiles: [] });
  });
});

describe("live workspace integration", () => {
  const platformRoot = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
  const repoRoot = new URL("../../..", import.meta.url).pathname.replace(/\/$/, "");

  test("detects bunfig.toml preloaded packages (llm and observability)", async () => {
    const pkgs = await readWorkspace(platformRoot);
    const preloaded = await readPreloadPackages(platformRoot, pkgs);
    expect(preloaded.has("llm")).toBe(true);
    expect(preloaded.has("observability")).toBe(true);
  });

  test("detects both ../../../packages/<pkg> and sibling ../../<pkg> cross-package imports", async () => {
    const pkgs = await readWorkspace(platformRoot);
    const extra = await readRelativeCrossPackageEdges(platformRoot, pkgs);
    expect(extra.get("api")?.has("metering")).toBe(true);
    expect(extra.get("present")?.has("popcorn")).toBe(true);
    expect(extra.get("popcorn")?.has("analysis")).toBe(true);
    expect(extra.get("accounts")?.has("account")).toBe(true);
    expect(extra.get("accounts")?.has("i18n")).toBe(true);
  });

  test("guard: every cross-package or platform-escaping relative path is tracked by affected-packages", async () => {
    const pkgs = await readWorkspace(platformRoot);
    const byDir = new Map(pkgs.map((p) => [p.dir, p.name]));
    const [preloadPackages, extraEdges] = await Promise.all([
      readPreloadPackages(platformRoot, pkgs),
      readRelativeCrossPackageEdges(platformRoot, pkgs),
    ]);

    const REL_LITERAL_RE = /["'`](\.\.\/[^"'`\s]+)["'`]/g;
    const PKG_DIR_RE = /^(apps|packages)\/([^/]+)\//;
    const TEST_FILE_RE = /\.(?:test|spec)\.[jt]sx?$/;
    const untracked: string[] = [];

    for (const p of pkgs) {
      const pkgAbs = resolve(platformRoot, p.dir);
      for await (const f of new Glob("**/*.{ts,tsx}").scan(pkgAbs)) {
        if (f.includes("node_modules/") || f.startsWith("dist/")) continue;
        const fileAbs = resolve(pkgAbs, f);
        const fileDir = dirname(fileAbs);
        const code = await Bun.file(fileAbs).text();
        for (const m of code.matchAll(REL_LITERAL_RE)) {
          const lit = m[1];
          if (!lit) continue;
          const targetAbs = resolve(fileDir, lit);
          const relToPkg = relative(pkgAbs, targetAbs).replaceAll("\\", "/");
          if (!relToPkg.startsWith("..")) continue;

          const relToPlatform = relative(platformRoot, targetAbs).replaceAll("\\", "/");
          // A test that climbs to a directory holding many packages (or the platform root itself)
          // reads every package: only listing it in ALWAYS_RUN_TESTS keeps selection sound.
          if (
            TEST_FILE_RE.test(f) &&
            (relToPlatform === "" || /^(apps|packages)\/?$/.test(relToPlatform))
          ) {
            const fileRel = `${p.dir}/${f}`;
            if (!ALWAYS_RUN_TESTS.includes(fileRel)) {
              untracked.push(
                `${fileRel} -> ${lit} (climbs to ${relToPlatform || "the platform root"}, not in ALWAYS_RUN_TESTS)`,
              );
            }
            continue;
          }
          const pkgMatch = relToPlatform.match(PKG_DIR_RE);
          if (pkgMatch) {
            const targetPkg = byDir.get(`${pkgMatch[1]}/${pkgMatch[2]}`);
            if (targetPkg && targetPkg !== p.name && !extraEdges.get(p.name)?.has(targetPkg)) {
              untracked.push(`${p.dir}/${f} -> ${lit} (missing edge ${p.name} -> ${targetPkg})`);
            }
            continue;
          }

          // Leaves dembrane/platform/: verify changing the target path triggers ALL or this package.
          if (relToPlatform.startsWith("..")) {
            const repoRel = relative(repoRoot, targetAbs).replaceAll("\\", "/");
            if (repoRel.startsWith("..")) continue;
            // For template literals like `../../../../infra/${env}.tfvars.json`, test the concrete directory prefix.
            const probePath = repoRel.includes("${")
              ? `${repoRel.slice(0, repoRel.indexOf("${"))}probe`
              : repoRel;
            const probeExists =
              existsSync(targetAbs) ||
              (repoRel.includes("${") && existsSync(dirname(resolve(repoRoot, probePath))));
            if (!probeExists) continue;
            const res = resolveAffected([probePath], pkgs, { preloadPackages, extraEdges });
            if (!res.all && !res.packages.includes(p.name)) {
              untracked.push(
                `${p.dir}/${f} -> ${lit} (outside platform at ${repoRel}, not in EXTERNAL_TRIGGERS or ALL)`,
              );
            }
          }
        }
      }
    }

    expect(untracked).toEqual([]);
  });

  test("narrows leaf package changes and falls back on preloaded package or invalid git ref", async () => {
    const leaf = await computeAffectedForWorkspace(platformRoot, repoRoot, {
      base: "origin/main",
      files: ["dembrane/platform/packages/reports/src/index.ts"],
    });
    expect(leaf).toEqual({
      all: false,
      packages: ["api", "reports", "worker"],
      dirs: ["apps/api", "apps/worker", "packages/reports"],
      extraFiles: [
        "packages/core/test/assets.test.ts",
        "packages/core/test/project-context.test.ts",
      ],
    });

    const preloaded = await computeAffectedForWorkspace(platformRoot, repoRoot, {
      base: "origin/main",
      files: ["dembrane/platform/packages/llm/src/index.ts"],
    });
    expect(preloaded.all).toBe(true);

    const badRef = await computeAffectedForWorkspace(platformRoot, repoRoot, {
      base: "refs/heads/does-not-exist-999999",
      head: "HEAD",
    });
    expect(badRef.all).toBe(true);
  });
});
