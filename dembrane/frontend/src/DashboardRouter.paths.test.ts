// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RouteObject } from "react-router";
import { expect, it } from "vitest";
import { mainRouter } from "./DashboardRouter";

// The support trail names pages from the server's copy of these paths (came-from.ts).
const SNAPSHOT = resolve(
	process.cwd(),
	"../platform/packages/support/src/dashboard-paths.json",
);

const leaves = (routes: readonly RouteObject[], base = ""): string[] =>
	routes.flatMap((r) => {
		const path =
			r.path === undefined
				? base
				: r.path.startsWith("/")
					? r.path
					: `${base}/${r.path}`;
		return r.children ? leaves(r.children, path) : [path];
	});

it("the server's dashboard path snapshot matches the router", () => {
	const paths = [
		...new Set(
			leaves(mainRouter.routes).map(
				(p) => p.replace(/\/+/g, "/").replace(/^\/:language\?/, "") || "/",
			),
		),
	].sort();
	const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
	// A route changed: update dashboard-paths.json, then name the page in came-from.ts SCREENS.
	expect(paths).toEqual(snapshot);
});
