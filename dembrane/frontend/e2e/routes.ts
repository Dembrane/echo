import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Every page the app can route to, read with the TypeScript AST from the files
// that create the routers (src/Router.tsx for the portal, src/DashboardRouter.tsx
// for the dashboard), so a route added there shows up here without anyone listing
// it. The portal's routes live in src/portal/routes.tsx, which is read alongside
// them for the route lists Router.tsx imports. A page is
// a route with an element and no children (or an index route); layouts are
// walked through. Both sides of conditional route lists count.
// The leading "/:language?" (dashboard) and "/:language?/:projectId" (portal)
// are dropped from the path; the portal keeps ":projectId" in front.

export type Router = "dashboard" | "portal";
export type RouterPath = {
	router: Router;
	/** e.g. "/w/:workspaceId/projects/:projectId/home" or "/:projectId/start" */
	path: string;
	/** The page component, the innermost JSX tag of the element. */
	element: string;
	/** The element is a <Navigate>: the route only sends you elsewhere. */
	redirect: boolean;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const ROUTER_FILES = [
	path.resolve(here, "../src/Router.tsx"),
	path.resolve(here, "../src/DashboardRouter.tsx"),
];
const PORTAL_ROUTES_FILE = path.resolve(here, "../src/portal/routes.tsx");

const parse = (file: string) =>
	ts.createSourceFile(
		file,
		readFileSync(file, "utf8"),
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TSX,
	);

export function routerPaths(
	files = ROUTER_FILES,
	routeFiles = [PORTAL_ROUTES_FILE],
): RouterPath[] {
	const routerSources = files.map(parse);
	const consts = new Map<string, ts.Expression>();
	const routers: [Router, ts.Expression][] = [];
	// Top-level consts from the route files first, so the router files' own win.
	for (const source of [...routeFiles.map(parse), ...routerSources]) {
		for (const st of source.statements) {
			if (!ts.isVariableStatement(st)) continue;
			for (const d of st.declarationList.declarations) {
				if (!ts.isIdentifier(d.name) || !d.initializer) continue;
				consts.set(d.name.text, d.initializer);
				const init = d.initializer;
				if (
					routerSources.includes(source) &&
					ts.isCallExpression(init) &&
					init.expression.getText() === "createBrowserRouter"
				)
					routers.push([
						d.name.text === "participantRouter" ? "portal" : "dashboard",
						init.arguments[0],
					]);
			}
		}
	}

	const unwrap = (expr: ts.Expression): ts.Expression => {
		let e = expr;
		while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e))
			e = e.expression;
		if (ts.isIdentifier(e) && consts.has(e.text))
			return unwrap(consts.get(e.text) as ts.Expression);
		return e;
	};
	// The innermost tag: <Protected><BaseLayout /></Protected> is BaseLayout.
	const tagOf = (e: ts.Expression | undefined): string => {
		if (!e) return "";
		const x = unwrap(e);
		if (ts.isConditionalExpression(x)) return tagOf(x.whenTrue);
		if (ts.isJsxSelfClosingElement(x)) return x.tagName.getText();
		if (ts.isJsxElement(x)) {
			const kids = x.children.filter(
				(c) => ts.isJsxElement(c) || ts.isJsxSelfClosingElement(c),
			);
			return kids.length === 1
				? tagOf(kids[0] as ts.Expression)
				: x.openingElement.tagName.getText();
		}
		return "";
	};
	const join = (a: string, b: string) =>
		`/${[a, b].join("/").split("/").filter(Boolean).join("/")}`;
	const prop = (o: ts.ObjectLiteralExpression, name: string) => {
		const p = o.properties.find(
			(p) => ts.isPropertyAssignment(p) && p.name.getText() === name,
		);
		return p && ts.isPropertyAssignment(p) ? p.initializer : undefined;
	};

	const out: RouterPath[] = [];
	// A child with no element of its own shows its parent's page (SupportRoute draws the
	// list and the open ticket itself), so it counts as that page at its own path.
	const walk = (
		list: ts.Expression,
		prefix: string,
		router: Router,
		inherited = "",
	) => {
		const arr = unwrap(list);
		// A public embed has a separate router from the recording portal.
		// Discover both alternatives, including conditional feature spreads.
		if (ts.isConditionalExpression(arr)) {
			walk(arr.whenTrue, prefix, router, inherited);
			walk(arr.whenFalse, prefix, router, inherited);
			return;
		}
		if (!ts.isArrayLiteralExpression(arr)) return;
		for (const el of arr.elements) {
			if (ts.isSpreadElement(el)) {
				walk(el.expression, prefix, router, inherited);
				continue;
			}
			const o = unwrap(el);
			if (!ts.isObjectLiteralExpression(o)) continue;
			const p = prop(o, "path");
			const here =
				p && ts.isStringLiteral(p) ? join(prefix, p.text) : join(prefix, "");
			const own = tagOf(prop(o, "element"));
			const children = prop(o, "children");
			if (children) {
				walk(children, here, router, own || inherited);
				continue;
			}
			const element = own || inherited;
			if (!element) continue;
			out.push({
				element,
				path: here,
				redirect: element === "Navigate",
				router,
			});
		}
	};
	for (const [router, list] of routers) walk(list, "", router);

	// Drop the language segment the whole tree hangs under.
	for (const r of out)
		r.path = r.path.replace(/^\/:language\??(?=\/|$)/, "") || "/";
	return out;
}
