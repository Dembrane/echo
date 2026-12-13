/// <reference types="vitest/config" />
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { lingui } from "@lingui/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type PluginOption, transformWithEsbuild } from "vite";
import { configDefaults } from "vitest/config";

// Babel plugin: inject __source into the props object of _jsx/_jsxs calls so
// Agentation can resolve element-to-source paths in production-mode builds.
//
// We can't put __source on the JSX itself: @babel/plugin-transform-react-jsx
// in automatic-runtime mode treats __source as reserved and strips it (or
// throws "Duplicate __source prop"). So we visit CallExpressions, which fire
// after the JSX transform replaces JSXElements with `_jsx(Foo, {…})` calls,
// and add `__source` directly onto the props object literal. Idempotent via a
// __injectedSource WeakSet so we don't re-process the same node twice.
// biome-ignore lint/suspicious/noExplicitAny: babel plugin types not worth importing here
const injectJsxSource = (babel: any) => {
	const { types: t } = babel;
	const JSX_CALLEES = new Set([
		"jsx",
		"jsxs",
		"jsxDEV",
		"_jsx",
		"_jsxs",
		"_jsxDEV",
	]);
	const seen = new WeakSet();
	return {
		name: "inject-jsx-source",
		visitor: {
			// biome-ignore lint/suspicious/noExplicitAny: see above
			CallExpression(p: any, state: any) {
				const node = p.node;
				if (seen.has(node)) return;
				const callee = node.callee;
				const name =
					callee.type === "Identifier"
						? callee.name
						: callee.type === "MemberExpression" &&
								callee.property.type === "Identifier"
							? callee.property.name
							: null;
				if (!name || !JSX_CALLEES.has(name)) return;
				const propsArg = node.arguments[1];
				if (!propsArg || propsArg.type !== "ObjectExpression") return;
				const loc = node.loc;
				if (!loc) return;
				const hasSource = propsArg.properties.some(
					// biome-ignore lint/suspicious/noExplicitAny: see above
					(prop: any) =>
						prop.type === "ObjectProperty" &&
						((prop.key.type === "Identifier" && prop.key.name === "__source") ||
							(prop.key.type === "StringLiteral" &&
								prop.key.value === "__source")),
				);
				if (hasSource) {
					seen.add(node);
					return;
				}
				const cwd = state.cwd || process.cwd();
				const filename = state.filename || "unknown";
				let rel = path.relative(cwd, filename);
				if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
					rel = filename;
				}
				rel = rel.split(path.sep).join("/");
				propsArg.properties.push(
					t.objectProperty(
						t.identifier("__source"),
						t.objectExpression([
							t.objectProperty(t.identifier("fileName"), t.stringLiteral(rel)),
							t.objectProperty(
								t.identifier("lineNumber"),
								t.numericLiteral(loc.start.line),
							),
							t.objectProperty(
								t.identifier("columnNumber"),
								t.numericLiteral(loc.start.column + 1),
							),
						]),
					),
				);
				seen.add(node);
			},
		},
	};
};

// Identifies the build; the client compares it against /version.json.
const resolveBuildId = (): string => {
	// VERCEL_GIT_COMMIT_SHA covers a Vercel-native build, whose container does
	// not expose .git, so the git fallback below would miss.
	const sha = process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA;
	if (sha) return sha.slice(0, 12);
	try {
		return execSync("git rev-parse --short=12 HEAD", {
			stdio: ["ignore", "pipe", "ignore"],
		})
			.toString()
			.trim();
	} catch {
		return `t${Date.now().toString(36)}`;
	}
};

// Emitted through rollup rather than public/ so it always matches the assets.
const emitVersionManifest = (buildId: string): PluginOption => ({
	apply: "build",
	generateBundle() {
		this.emitFile({
			fileName: "version.json",
			source: JSON.stringify({ buildId }),
			type: "asset",
		});
	},
	name: "dembrane-version-manifest",
});

// Phosphor ships every icon in six weights (a Map of path data per icon); the
// design system draws only "light", plus "fill" for a few filled icons. Keeping
// just those two halves the icon cost in the participant portal's first load
// (scripts/check-portal-bundle.mjs). IconBase also falls back to "light" when a
// dropped weight is asked for, so an icon can never render empty.
const PHOSPHOR_KEEP = new Set(["light", "fill"]);
const keepPhosphorWeights = (code: string): string => {
	const start = code.indexOf("new Map([");
	if (start === -1) return code;
	let i = start + "new Map([".length;
	const kept: string[] = [];
	// Walk the top-level [key, value] entries by bracket depth.
	while (i < code.length) {
		while (/[\s,]/.test(code[i])) i++;
		if (code[i] !== "[") break;
		let depth = 0;
		let j = i;
		let inString: string | null = null;
		for (; j < code.length; j++) {
			const ch = code[j];
			if (inString) {
				if (ch === "\\") j++;
				else if (ch === inString) inString = null;
				continue;
			}
			if (ch === '"' || ch === "'") inString = ch;
			else if (ch === "[" || ch === "(" || ch === "{") depth++;
			else if (ch === "]" || ch === ")" || ch === "}") {
				depth--;
				if (depth === 0) break;
			}
		}
		const entry = code.slice(i, j + 1);
		const key = entry.match(/^\[\s*"([a-z]+)"/)?.[1];
		if (key && PHOSPHOR_KEEP.has(key)) kept.push(entry);
		i = j + 1;
	}
	const end = code.indexOf("])", i);
	if (end === -1 || kept.length === 0) return code;
	return `${code.slice(0, start)}new Map([${kept.join(",")}${code.slice(end)}`;
};
const phosphorLightOnly = (): PluginOption => ({
	name: "dembrane-phosphor-light-only",
	transform(code, id) {
		if (/@phosphor-icons\/react\/dist\/defs\/[^/]+\.es\.js$/.test(id)) {
			return { code: keepPhosphorWeights(code), map: null };
		}
		if (/@phosphor-icons\/react\/dist\/lib\/IconBase\.es\.js$/.test(id)) {
			return {
				code: code
					.replace('weight: f = "regular"', 'weight: f = "light"')
					.replace(
						"m.get(o != null ? o : f)",
						'(m.get(o != null ? o : f) ?? m.get("light"))',
					),
				map: null,
			};
		}
		return null;
	},
});

// Firefox Enhanced Tracking Protection and EasyPrivacy block unbundled dev URLs
// containing "/analytics/" or "/events.ts", breaking lazy route imports in dev.
// Serve those three modules via neutral virtual IDs (/@id/__x00__dembrane-m/*).
const DEV_OPAQUE_ANALYTICS: Record<string, string> = {
	"\0dembrane-m/e": path.resolve(__dirname, "./src/lib/analytics/events.ts"),
	"\0dembrane-m/h": path.resolve(
		__dirname,
		"./src/lib/analytics/HostIdentitySync.tsx",
	),
	"\0dembrane-m/i": path.resolve(__dirname, "./src/lib/analytics/identity.ts"),
};
const DEV_REAL_TO_OPAQUE = new Map<string, string>(
	Object.entries(DEV_OPAQUE_ANALYTICS).map(([virtualId, realPath]) => [
		realPath,
		virtualId,
	]),
);
const devOpaqueAnalyticsPaths = (): PluginOption => ({
	apply: "serve",
	enforce: "pre",
	async load(id) {
		const cleanId = id.split("?")[0];
		const realPath = DEV_OPAQUE_ANALYTICS[cleanId];
		if (!realPath) return null;
		this.addWatchFile(realPath);
		const raw = fs.readFileSync(realPath, "utf8");
		return transformWithEsbuild(raw, realPath, {
			loader: realPath.endsWith(".tsx") ? "tsx" : "ts",
			sourcemap: true,
		});
	},
	name: "dembrane-dev-opaque-analytics",
	async resolveId(source, importer, options) {
		const cleanSource = source.split("?")[0];
		if (cleanSource in DEV_OPAQUE_ANALYTICS) return cleanSource;
		const cleanImporter = importer?.split("?")[0];
		const realImporter =
			cleanImporter && cleanImporter in DEV_OPAQUE_ANALYTICS
				? DEV_OPAQUE_ANALYTICS[cleanImporter]
				: importer;
		if (
			!source.includes("analytics") &&
			!(cleanImporter && cleanImporter in DEV_OPAQUE_ANALYTICS)
		) {
			return null;
		}
		const resolved = await this.resolve(source, realImporter, {
			...options,
			skipSelf: true,
		});
		if (!resolved) return null;
		const cleanResolved = resolved.id.split("?")[0];
		return DEV_REAL_TO_OPAQUE.get(cleanResolved) ?? resolved;
	},
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
	const isDev = mode === "development";
	const isTest = mode === "test";
	const buildId = resolveBuildId();
	const devApiProxyTarget =
		process.env.VITE_DEV_API_PROXY || "http://localhost:8080/";
	// On by default in every build so no per-deploy env var is needed: whether
	// the agentation overlay actually renders is decided at runtime by
	// ENABLE_AGENTATION in src/config.ts (off in production). The cost of
	// always shipping the JSX __source metadata is a slightly larger bundle;
	// VITE_ENABLE_AGENTATION=0 is the escape hatch to build without it.
	// Skipped under Vitest (mode === "test"): the overlay never mounts in unit
	// tests, and skipping Babel JSX + __source injection avoids running Babel's
	// React preset on every TSX file.
	const enableAgentation =
		!isTest && (isDev || process.env.VITE_ENABLE_AGENTATION !== "0");

	// biome-ignore lint/suspicious/noExplicitAny: babel plugin entries are heterogeneous
	const babelPlugins: any[] = ["macros", ["babel-plugin-react-compiler"]];
	// biome-ignore lint/suspicious/noExplicitAny: see above
	const babelPresets: any[] = [];

	if (enableAgentation) {
		// Take the JSX transform into Babel (instead of letting esbuild do it),
		// then inject __source into the resulting _jsx() props object. This is the
		// only path that survives esbuild's automatic-mode reserved-prop check
		// AND keeps __source on memoizedProps where Agentation can read it.
		babelPlugins.push([injectJsxSource]);
		babelPresets.push([
			"@babel/preset-react",
			{ development: false, runtime: "automatic" },
		]);
	}

	return {
		build: {
			rollupOptions: {
				output: {
					// Mantine has no manual chunk: one would hold every component the
					// dashboard uses, and the portal's first load would fetch them all.
					manualChunks: {
						vendor: ["react", "react-dom", "react-router"],
					},
				},
			},
		},
		define: {
			__APP_BUILD_ID__: JSON.stringify(buildId),
		},
		plugins: [
			devOpaqueAnalyticsPaths(),
			react({
				babel: {
					plugins: babelPlugins,
					presets: babelPresets,
				},
			}),
			lingui(),
			emitVersionManifest(buildId),
			phosphorLightOnly(),
		],
		resolve: {
			alias: {
				"@": path.resolve(__dirname, "./src"),
			},
		},
		test: {
			// e2e/ holds Playwright specs; they run against a live app, not in vitest.
			exclude: [...configDefaults.exclude, "e2e/**"],
			pool: "threads",
			// A loaded machine (several sessions, a browser) makes a first render that loads a
			// heavy module outlast the 5 s default; the cut-off test's late render then lands in
			// the next test and doubles its elements. Give tests and waits room under load.
			testTimeout: 20_000,
			setupFiles: ["./src/setupTests.ts"],
			// These barrels resolve thousands of modules, and every isolated test file
			// imports them again; prebundling them cuts the suite's CPU by about a third.
			// React stays external to the bundle, so their hooks share the tests' React.
			deps: {
				optimizer: {
					client: {
						enabled: true,
						include: ["@phosphor-icons/react", "date-fns"],
					},
				},
			},
		},
		server: {
			proxy: {
				"/api": {
					changeOrigin: true,
					rewrite: (path) => {
						console.log("Proxying request to", path);
						return path;
					},
					target: devApiProxyTarget,
				},
			},
		},
	};
});
