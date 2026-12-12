#!/usr/bin/env node
// Checks the dembrane staff dashboard against its architectural invariants:
//
//   1. objects-use-staff-data-view       every Objects (or transitional Records) route
//                                        renders <StaffDataView> and avoids bespoke Mantine
//                                        <Table> markup for its primary list
//   2. atomic-one-field-per-column       StaffColumnDef render callbacks keep one atomic
//                                        field per column (no <Stack>, <br>, or stacked
//                                        dimmed subcaptions beneath a primary value)
//   3. workflows-embed-automations       every Workflows route embeds
//                                        <WorkflowAutomationsSection domain="..." />
//                                        with its matching workflow domain
//   4. schema-in-code-no-config-fields   navConfig.ts does not define section: "configuration"
//                                        or a /staff/fields route item
//   5. automations-processor-quarantine  platform/packages/staff/src/automations/**/*.ts
//                                        never references conversation, transcript, or
//                                        project_report_notification_participants
//   6. workflows-use-staff-data-view     every workflow file in src/features/staff/workflows/*.tsx,
//                                        CommunicationsPage.tsx, StaffPolicyMatrixTab.tsx,
//                                        InboxPanel.tsx, and MetricsView.tsx renders
//                                        <StaffDataView> and has zero bespoke Mantine
//                                        <Table> / <Table.Thead> / <Table.Tbody> markup
//   7. actions-column-min-width          every StaffColumnDef with id: "actions" across
//                                        src/features/staff/ sets an explicit numeric width or
//                                        minWidth >= 100 (>= 200 when rendering 2+ <Button>s)
//   8. staff-zero-bespoke-tables         every production .tsx file under src/features/staff/,
//                                        src/features/support/staff/, and src/routes/admin/
//                                        (excluding RecordTable.tsx) has zero bespoke <Table
//                                        markup
//
// Usage:
//   node scripts/check-staff-architecture.mjs           run all 9 rules (exit 0 pass / 1 fail)
//   node scripts/check-staff-architecture.mjs --json    machine-readable JSON output
//   node scripts/check-staff-architecture.mjs --rule id run only rules starting with id
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const frontendRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const repoRoot = path.resolve(frontendRoot, "..");
const NAV_CONFIG_REL = "src/features/staff/shell/navConfig.ts";
const AUTOMATIONS_BACKEND_DIR = path.resolve(
	frontendRoot,
	"../platform/packages/staff/src/automations",
);

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const ruleFilterIdx = args.indexOf("--rule");
const ruleFilter =
	ruleFilterIdx > -1 &&
	args[ruleFilterIdx + 1] &&
	!args[ruleFilterIdx + 1].startsWith("--")
		? args[ruleFilterIdx + 1]
		: "";

// ---------------------------------------------------------------------------
// Route -> component file registries
// ---------------------------------------------------------------------------

/**
 * Every `section: "objects"` (or transitional `"records"`) nav item in navConfig.ts
 * must map to its primary page component file here.
 */
const OBJECT_VIEW_FILES = {
	"audit-log": "src/features/staff/objects/AuditLogObjectPage.tsx",
	"automation-runs": "src/features/staff/automations/AutomationRunsPage.tsx",
	automations: "src/features/staff/automations/AutomationsPage.tsx",
	campaigns: "src/features/staff/objects/CampaignsObjectPage.tsx",
	"canned-replies": "src/features/staff/objects/CannedRepliesObjectPage.tsx",
	compliance: "src/features/staff/governance/ComplianceGovernancePanel.tsx",
	deals: "src/features/staff/sales-crm/DealsPanel.tsx",
	"email-consent": "src/features/staff/objects/ConsentObjectPage.tsx",
	"email-suppressions": "src/features/staff/objects/SuppressionsObjectPage.tsx",
	"in-app-banners": "src/features/staff/objects/InAppBannersObjectPage.tsx",
	invoices: "src/features/staff/billing/InvoicesLedgerView.tsx",
	organisations: "src/features/staff/sales-crm/OrganisationsDirectory.tsx",
	partners: "src/features/staff/partners/PartnersHubPanel.tsx",
	people: "src/features/staff/people/PeopleDirectory.tsx",
	plans: "src/routes/admin/AdminSettingsRoute.tsx",
	policies: "src/features/staff/objects/PoliciesObjectPage.tsx",
	"policy-grants": "src/features/staff/objects/PolicyGrantsObjectPage.tsx",
	quotes: "src/features/staff/sales-crm/QuotesPanel.tsx",
	resources: "src/features/staff/resources/ResourcesPage.tsx",
	"response-feedback": "src/components/feedback/AdminResponseFeedbackPanel.tsx",
	"shared-workspaces":
		"src/features/staff/shared-workspaces/SharedWorkspacesPanel.tsx",
	"staff-api-keys": "src/features/staff/objects/StaffApiKeysObjectPage.tsx",
	"staff-members": "src/features/staff/staff-members/StaffMembersPage.tsx",
	subscriptions: "src/features/staff/billing/SubscriptionsDataView.tsx",
	"support-sessions":
		"src/features/staff/objects/SupportSessionsObjectPage.tsx",
	"system-access":
		"src/features/staff/access-matrix/SystemAccessObjectPage.tsx",
	systems: "src/features/staff/access-matrix/SystemsObjectPage.tsx",
	tickets: "src/features/staff/objects/TicketsObjectPage.tsx",
	training: "src/features/staff/training/StaffTrainingWorkspace.tsx",
};

/**
 * Explicit allowlist for non-record 2D pivot/summary subtables that sit alongside
 * an Object page's primary `<StaffDataView>`:
 * - `compliance`: 2D Org x Framework readiness matrix in ComplianceGovernancePanel.tsx
 * - `deals`: `DealSummaryView` stage-conversion summary breakdown in DealsPanel.tsx
 *
 * Note: `plans` in `AdminSettingsRoute.tsx` is sliced specifically to
 * `function PlansAndLimitsSection`, which must NOT contain `<Table>` markup.
 */
const ALLOW_SECONDARY_HTML_TABLE = new Set(["compliance", "deals"]);

/**
 * Every `section: "workflows"` nav item in navConfig.ts must map to its workflow
 * component and the expected `WorkflowAutomationsSection` domain prop.
 */
const WORKFLOW_VIEW_FILES = {
	communications: {
		domain: "communications",
		file: "src/features/staff/communications/CommunicationsPage.tsx",
	},
	support: {
		domain: "support",
		file: "src/features/support/staff/InboxPanel.tsx",
	},
	"workflow-access": {
		domain: "access",
		file: "src/features/staff/workflows/AccessWorkflowView.tsx",
	},
	"workflow-accounting": {
		domain: "accounting",
		file: "src/features/staff/workflows/AccountingWorkflowView.tsx",
	},
	"workflow-analytics": {
		domain: "analytics",
		file: "src/features/staff/workflows/AnalyticsWorkflowView.tsx",
	},
	"workflow-gtm": {
		domain: "gtm",
		file: "src/features/staff/workflows/GtmWorkflowView.tsx",
	},
	"workflow-renewals": {
		domain: "renewals",
		file: "src/features/staff/workflows/RenewalsWorkflowView.tsx",
	},
	"workflow-sales": {
		domain: "sales",
		file: "src/features/staff/workflows/SalesWorkflowView.tsx",
	},
};

// ---------------------------------------------------------------------------
// AST & filesystem helpers
// ---------------------------------------------------------------------------

const sourceFileCache = new Map();

function readSourceFile(absPath) {
	if (sourceFileCache.has(absPath)) return sourceFileCache.get(absPath);
	if (!existsSync(absPath)) return null;
	const text = readFileSync(absPath, "utf8");
	const kind = absPath.endsWith(".tsx")
		? ts.ScriptKind.TSX
		: absPath.endsWith(".jsx")
			? ts.ScriptKind.JSX
			: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(
		absPath,
		text,
		ts.ScriptTarget.Latest,
		true,
		kind,
	);
	sourceFileCache.set(absPath, sf);
	return sf;
}

function lineOf(sf, node) {
	return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function unwrapExpr(node) {
	let cur = node;
	while (
		cur &&
		(ts.isParenthesizedExpression(cur) ||
			ts.isAsExpression(cur) ||
			ts.isSatisfiesExpression(cur) ||
			ts.isTypeAssertionExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function staticStringValue(node) {
	const expr = unwrapExpr(node);
	if (!expr) return null;
	if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
		return expr.text;
	}
	return null;
}

function propKeyName(nameNode) {
	if (!nameNode) return null;
	if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode)) {
		return nameNode.text;
	}
	return null;
}

function jsxTagName(tag) {
	if (ts.isIdentifier(tag)) return tag.text;
	if (ts.isPropertyAccessExpression(tag)) {
		return `${jsxTagName(tag.expression)}.${tag.name.text}`;
	}
	return tag.getText();
}

function getJsxAttr(opening, attrName) {
	for (const prop of opening.attributes.properties) {
		if (ts.isJsxAttribute(prop) && prop.name.text === attrName) return prop;
	}
	return null;
}

function getJsxAttrString(opening, attrName) {
	const attr = getJsxAttr(opening, attrName);
	if (!attr || !attr.initializer) return null;
	if (ts.isStringLiteral(attr.initializer)) return attr.initializer.text;
	if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
		return staticStringValue(attr.initializer.expression);
	}
	return null;
}

function findNamedFunction(sf, name) {
	let found = null;
	const visit = (node) => {
		if (found) return;
		if (ts.isFunctionDeclaration(node) && node.name?.text === name) {
			found = node;
			return;
		}
		if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.name.text === name &&
			node.initializer
		) {
			found = node.initializer;
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

function walkDirTs(dir) {
	if (!existsSync(dir)) return [];
	const out = [];
	const stack = [dir];
	while (stack.length > 0) {
		const cur = stack.pop();
		for (const entry of readdirSync(cur, { withFileTypes: true })) {
			const full = path.join(cur, entry.name);
			if (entry.isDirectory()) {
				stack.push(full);
			} else if (
				entry.isFile() &&
				entry.name.endsWith(".ts") &&
				!entry.name.endsWith(".d.ts")
			) {
				out.push(full);
			}
		}
	}
	return out.sort();
}

function toDisplayPath(absPath) {
	const relFrontend = path.relative(frontendRoot, absPath);
	if (!relFrontend.startsWith("..")) {
		return relFrontend.split(path.sep).join("/");
	}
	return path.relative(repoRoot, absPath).split(path.sep).join("/");
}

/**
 * Parse `STAFF_NAV_ITEMS` from `src/features/staff/shell/navConfig.ts`.
 * Returns `{ items, missing, sf }` without crashing if the file is absent.
 */
function parseNavConfig() {
	const abs = path.join(frontendRoot, NAV_CONFIG_REL);
	const sf = readSourceFile(abs);
	if (!sf) return { items: [], missing: true, sf: null };

	const items = [];
	const visit = (node) => {
		if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.name.text === "STAFF_NAV_ITEMS" &&
			node.initializer
		) {
			const arr = unwrapExpr(node.initializer);
			if (arr && ts.isArrayLiteralExpression(arr)) {
				for (const el of arr.elements) {
					const obj = unwrapExpr(el);
					if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
					const item = {
						id: null,
						line: lineOf(sf, obj),
						section: null,
						sectionLine: null,
						to: null,
						toLine: null,
					};
					for (const prop of obj.properties) {
						if (!ts.isPropertyAssignment(prop)) continue;
						const key = propKeyName(prop.name);
						if (key === "id") item.id = staticStringValue(prop.initializer);
						else if (
							key === "requiredPolicies" &&
							ts.isArrayLiteralExpression(prop.initializer)
						) {
							item.policies = prop.initializer.elements.map(staticStringValue);
						} else if (key === "section") {
							item.section = staticStringValue(prop.initializer);
							item.sectionLine = lineOf(sf, prop);
						} else if (key === "to") {
							item.to = staticStringValue(prop.initializer);
							item.toLine = lineOf(sf, prop);
						}
					}
					if (item.id || item.section || item.to) items.push(item);
				}
			}
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return { items, missing: false, sf };
}

/** Resolve the AST subtree to inspect for an object route (slicing PlansAndLimitsSection for `plans`). */
function getObjectScope(itemId, sf) {
	if (itemId === "plans") {
		const fn = findNamedFunction(sf, "PlansAndLimitsSection");
		return { missingSection: !fn, root: fn };
	}
	return { missingSection: false, root: sf };
}

// ---------------------------------------------------------------------------
// Rule 1: objects-use-staff-data-view
// ---------------------------------------------------------------------------

function runObjectsUseStaffDataView(nav) {
	const rule = "objects-use-staff-data-view";
	const violations = [];

	if (nav.missing) {
		violations.push({
			file: NAV_CONFIG_REL,
			line: 1,
			message: `Missing navConfig file (${NAV_CONFIG_REL}).`,
			rule,
		});
		return { checked: 0, passed: 0, rule, violations };
	}

	const objectItems = nav.items.filter(
		(item) => item.section === "objects" || item.section === "records",
	);

	let passed = 0;
	for (const item of objectItems) {
		const itemViolationsBefore = violations.length;
		const relPath = item.id ? OBJECT_VIEW_FILES[item.id] : null;
		if (!relPath) {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.line,
				message: `Object route "${item.id ?? "(unknown)"}" (${item.to ?? "no path"}) is not mapped in OBJECT_VIEW_FILES.`,
				rule,
			});
			continue;
		}

		const absPath = path.join(frontendRoot, relPath);
		const sf = readSourceFile(absPath);
		if (!sf) {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.line,
				message: `Object route "${item.id}" points to missing component file ${relPath}.`,
				rule,
			});
			continue;
		}

		const scope = getObjectScope(item.id, sf);
		if (scope.missingSection || !scope.root) {
			violations.push({
				file: relPath,
				line: 1,
				message: `Object route "${item.id}" expected function PlansAndLimitsSection in ${relPath}.`,
				rule,
			});
			continue;
		}

		let hasStaffDataView = false;
		const bespokeTables = [];
		const visit = (node) => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				const name = jsxTagName(node.tagName);
				if (name === "StaffDataView") {
					hasStaffDataView = true;
				} else if (name === "Table" || name.startsWith("Table.")) {
					bespokeTables.push({ line: lineOf(sf, node), name });
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(scope.root);

		if (!hasStaffDataView) {
			violations.push({
				file: relPath,
				line: scope.root === sf ? 1 : lineOf(sf, scope.root),
				message: `Object route "${item.id}" must render <StaffDataView> for its primary record list.`,
				rule,
			});
		}

		if (!ALLOW_SECONDARY_HTML_TABLE.has(item.id) && bespokeTables.length > 0) {
			const seenLines = new Set();
			for (const hit of bespokeTables) {
				// Report once per <Table> / <Table.Thead> / <Table.Tbody> block start.
				if (
					hit.name !== "Table" &&
					hit.name !== "Table.Thead" &&
					hit.name !== "Table.Tbody"
				) {
					continue;
				}
				if (seenLines.has(hit.line)) continue;
				seenLines.add(hit.line);
				violations.push({
					file: relPath,
					line: hit.line,
					message: `Object route "${item.id}" renders bespoke Mantine <${hit.name}> instead of <StaffDataView>.`,
					rule,
				});
			}
			if (seenLines.size === 0) {
				const first = bespokeTables[0];
				violations.push({
					file: relPath,
					line: first.line,
					message: `Object route "${item.id}" renders bespoke Mantine <${first.name}> instead of <StaffDataView>.`,
					rule,
				});
			}
		}

		if (violations.length === itemViolationsBefore) passed += 1;
	}

	return { checked: objectItems.length, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 2: atomic-one-field-per-column
// ---------------------------------------------------------------------------

const OVERLAY_TAGS = new Set([
	"Drawer",
	"HoverCard.Dropdown",
	"Menu.Dropdown",
	"Modal",
	"Popover.Dropdown",
]);

const HORIZONTAL_TAGS = new Set(["Group"]);

const PRIMARY_CONTENT_TAGS = new Set([
	"Anchor",
	"Badge",
	"Code",
	"Group",
	"I18nLink",
	"Link",
	"SelectPill",
	"Text",
	"a",
	"b",
	"span",
	"strong",
]);

function mentionsStaffColumnDef(typeNode) {
	if (!typeNode) return false;
	let found = false;
	const visit = (node) => {
		if (found) return;
		if (ts.isIdentifier(node) && node.text === "StaffColumnDef") {
			found = true;
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(typeNode);
	return found;
}

function collectColumnObjectsFromArray(arrNode, out) {
	if (!arrNode || !ts.isArrayLiteralExpression(arrNode)) return;
	for (const el of arrNode.elements) {
		const obj = unwrapExpr(el);
		if (obj && ts.isObjectLiteralExpression(obj)) {
			out.push(obj);
		}
	}
}

function collectReturnedArrays(fnNode, out) {
	const body = fnNode.body;
	if (!body) return;
	const expr = unwrapExpr(body);
	if (ts.isArrayLiteralExpression(expr)) {
		collectColumnObjectsFromArray(expr, out);
		return;
	}
	if (ts.isBlock(body)) {
		const visit = (node) => {
			if (
				ts.isArrowFunction(node) ||
				ts.isFunctionExpression(node) ||
				ts.isFunctionDeclaration(node)
			) {
				return;
			}
			if (ts.isReturnStatement(node) && node.expression) {
				const ret = unwrapExpr(node.expression);
				if (ts.isArrayLiteralExpression(ret)) {
					collectColumnObjectsFromArray(ret, out);
				}
			}
			ts.forEachChild(node, visit);
		};
		for (const stmt of body.statements) visit(stmt);
	}
}

function findStaffColumnObjects(scopeRoot) {
	const byPos = new Map();
	const addCols = (cols) => {
		for (const col of cols) {
			byPos.set(col.pos, col);
		}
	};

	const visit = (node) => {
		// 1. useMemo<StaffColumnDef<...>[]>(() => [ ... ], deps)
		if (
			ts.isCallExpression(node) &&
			node.typeArguments?.some(mentionsStaffColumnDef)
		) {
			const firstArg = node.arguments[0] ? unwrapExpr(node.arguments[0]) : null;
			if (
				firstArg &&
				(ts.isArrowFunction(firstArg) || ts.isFunctionExpression(firstArg))
			) {
				const cols = [];
				collectReturnedArrays(firstArg, cols);
				addCols(cols);
			}
		}

		// 2. const columns: StaffColumnDef<...>[] = [ ... ]
		if (
			ts.isVariableDeclaration(node) &&
			mentionsStaffColumnDef(node.type) &&
			node.initializer
		) {
			const init = unwrapExpr(node.initializer);
			if (ts.isArrayLiteralExpression(init)) {
				const cols = [];
				collectColumnObjectsFromArray(init, cols);
				addCols(cols);
			}
		}

		// 3. function makeColumns(): StaffColumnDef<...>[] { return [ ... ]; }
		if (
			(ts.isFunctionDeclaration(node) ||
				ts.isArrowFunction(node) ||
				ts.isFunctionExpression(node)) &&
			mentionsStaffColumnDef(node.type)
		) {
			const cols = [];
			collectReturnedArrays(node, cols);
			addCols(cols);
		}

		// 4. { ... } as StaffColumnDef<...> / satisfies StaffColumnDef<...>
		if (
			(ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) &&
			mentionsStaffColumnDef(node.type)
		) {
			const inner = unwrapExpr(node.expression);
			if (ts.isArrayLiteralExpression(inner)) {
				const cols = [];
				collectColumnObjectsFromArray(inner, cols);
				addCols(cols);
			} else if (ts.isObjectLiteralExpression(inner)) {
				addCols([inner]);
			}
		}

		ts.forEachChild(node, visit);
	};
	visit(scopeRoot);
	return [...byPos.values()];
}

function getColumnRenderCallback(colObj) {
	let colId = null;
	let renderFn = null;
	for (const prop of colObj.properties) {
		if (ts.isPropertyAssignment(prop)) {
			const key = propKeyName(prop.name);
			if (key === "id") colId = staticStringValue(prop.initializer);
			else if (key === "render") {
				const init = unwrapExpr(prop.initializer);
				if (
					init &&
					(ts.isArrowFunction(init) || ts.isFunctionExpression(init))
				) {
					renderFn = init;
				}
			}
		} else if (ts.isMethodDeclaration(prop)) {
			if (propKeyName(prop.name) === "render") {
				renderFn = prop;
			}
		}
	}
	return { colId, renderFn };
}

function isDimmedTextElement(jsxNode) {
	const opening = ts.isJsxElement(jsxNode)
		? jsxNode.openingElement
		: ts.isJsxSelfClosingElement(jsxNode)
			? jsxNode
			: null;
	if (!opening) return false;
	if (jsxTagName(opening.tagName) !== "Text") return false;
	const cVal = getJsxAttrString(opening, "c");
	if (cVal === "dimmed") return true;
	const colorVal = getJsxAttrString(opening, "color");
	if (colorVal === "dimmed") return true;
	// Also detect ternary expressions like c={cond ? "red" : "dimmed"} inside a subcaption.
	const cAttr = getJsxAttr(opening, "c");
	if (cAttr?.initializer && ts.isJsxExpression(cAttr.initializer)) {
		const exprText = cAttr.initializer.expression?.getText() ?? "";
		if (/["']dimmed["']/.test(exprText)) return true;
	}
	return false;
}

function hasColumnFlexDirection(opening) {
	const dirVal = getJsxAttrString(opening, "direction");
	if (dirVal === "column" || dirVal === "column-reverse") return true;
	const styleAttr = getJsxAttr(opening, "style");
	if (
		styleAttr?.initializer &&
		ts.isJsxExpression(styleAttr.initializer) &&
		styleAttr.initializer.expression
	) {
		const expr = unwrapExpr(styleAttr.initializer.expression);
		if (ts.isObjectLiteralExpression(expr)) {
			for (const prop of expr.properties) {
				if (
					ts.isPropertyAssignment(prop) &&
					propKeyName(prop.name) === "flexDirection"
				) {
					const val = staticStringValue(prop.initializer);
					if (val === "column" || val === "column-reverse") return true;
				}
			}
		}
	}
	return false;
}

/**
 * Extract direct visual JSX element children of a container (flattening `cond && <El>`
 * and parenthesised expressions, while keeping mutually exclusive ternary branches
 * separate so empty-state fallbacks do not look like stacked siblings).
 */
function extractDirectVisualChildren(children) {
	const out = [];
	const collectExpr = (raw) => {
		const expr = unwrapExpr(raw);
		if (!expr) return;
		if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr)) {
			out.push(expr);
		} else if (ts.isJsxFragment(expr)) {
			for (const nested of extractDirectVisualChildren(expr.children)) {
				out.push(nested);
			}
		} else if (
			ts.isBinaryExpression(expr) &&
			(expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
				expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
		) {
			collectExpr(expr.right);
		}
	};

	for (const child of children) {
		if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
			out.push(child);
		} else if (ts.isJsxFragment(child)) {
			for (const nested of extractDirectVisualChildren(child.children)) {
				out.push(nested);
			}
		} else if (ts.isJsxExpression(child) && child.expression) {
			collectExpr(child.expression);
		}
	}
	return out;
}

function getElementTagName(jsxNode) {
	if (ts.isJsxElement(jsxNode))
		return jsxTagName(jsxNode.openingElement.tagName);
	if (ts.isJsxSelfClosingElement(jsxNode)) return jsxTagName(jsxNode.tagName);
	return null;
}

function scanColumnRenderCallback(sf, relPath, colId, renderFn, violations) {
	const rule = "atomic-one-field-per-column";
	const colLabel = colId ? `column "${colId}"` : "column";
	const reportedLines = new Set();

	const addViolation = (node, message) => {
		const line = lineOf(sf, node);
		if (reportedLines.has(line)) return;
		reportedLines.add(line);
		violations.push({
			file: relPath,
			line,
			message: `${colLabel}: ${message}`,
			rule,
		});
	};

	const visit = (node) => {
		// Skip modal/drawer/dropdown overlay bodies so popup contents are not
		// mistaken for multi-line table cell values, while still scanning Tooltip
		// and Popover.Target children (which are the cell itself).
		if (ts.isJsxElement(node)) {
			const name = jsxTagName(node.openingElement.tagName);
			if (OVERLAY_TAGS.has(name)) {
				return;
			}
			if (name === "Stack") {
				addViolation(
					node.openingElement,
					"uses <Stack> inside StaffColumnDef render; split stacked values into separate atomic columns.",
				);
				return;
			}
			if (name === "br") {
				addViolation(
					node.openingElement,
					"uses <br> inside StaffColumnDef render; keep one single-line value per column.",
				);
				return;
			}

			const isHorizontal =
				HORIZONTAL_TAGS.has(name) &&
				!hasColumnFlexDirection(node.openingElement);
			const isVerticalContainer =
				!isHorizontal &&
				(name === "Box" ||
					name === "div" ||
					name === "Paper" ||
					hasColumnFlexDirection(node.openingElement));

			if (isVerticalContainer) {
				checkStackedChildren(node.children);
			}
		} else if (ts.isJsxSelfClosingElement(node)) {
			const name = jsxTagName(node.tagName);
			if (name === "Stack") {
				addViolation(
					node,
					"uses <Stack> inside StaffColumnDef render; split stacked values into separate atomic columns.",
				);
				return;
			}
			if (name === "br") {
				addViolation(
					node,
					"uses <br> inside StaffColumnDef render; keep one single-line value per column.",
				);
				return;
			}
		} else if (ts.isJsxFragment(node)) {
			checkStackedChildren(node.children);
		}

		ts.forEachChild(node, visit);
	};

	const checkStackedChildren = (children) => {
		const visual = extractDirectVisualChildren(children);
		if (visual.length < 2) return;

		const dimmedTexts = visual.filter(isDimmedTextElement);
		if (dimmedTexts.length > 0) {
			const hasPrimarySibling = visual.some((el) => {
				if (dimmedTexts.includes(el)) return false;
				const tag = getElementTagName(el);
				return tag !== null && PRIMARY_CONTENT_TAGS.has(tag);
			});
			if (hasPrimarySibling) {
				addViolation(
					dimmedTexts[0],
					'renders a dimmed subcaption (<Text c="dimmed">) stacked with a primary value in one column.',
				);
				return;
			}
		}

		const textNodes = visual.filter((el) => getElementTagName(el) === "Text");
		if (textNodes.length >= 2) {
			addViolation(
				textNodes[1],
				"stacks multiple <Text> lines inside one StaffColumnDef render callback; split into separate columns.",
			);
		}
	};

	visit(renderFn.body ?? renderFn);
}

function runAtomicOneFieldPerColumn(nav) {
	const rule = "atomic-one-field-per-column";
	const violations = [];

	if (nav.missing) {
		return { checked: 0, passed: 0, rule, violations };
	}

	const objectItems = nav.items.filter(
		(item) => item.section === "objects" || item.section === "records",
	);

	let columnsChecked = 0;
	let columnsPassed = 0;

	for (const item of objectItems) {
		const relPath = item.id ? OBJECT_VIEW_FILES[item.id] : null;
		if (!relPath) continue;
		const absPath = path.join(frontendRoot, relPath);
		const sf = readSourceFile(absPath);
		if (!sf) continue;

		const scope = getObjectScope(item.id, sf);
		if (scope.missingSection || !scope.root) continue;

		const colObjects = findStaffColumnObjects(scope.root);
		for (const colObj of colObjects) {
			const { colId, renderFn } = getColumnRenderCallback(colObj);
			if (!renderFn) continue;
			columnsChecked += 1;
			const before = violations.length;
			scanColumnRenderCallback(sf, relPath, colId, renderFn, violations);
			if (violations.length === before) columnsPassed += 1;
		}
	}

	return { checked: columnsChecked, passed: columnsPassed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 3: workflows-embed-automations
// ---------------------------------------------------------------------------

function runWorkflowsEmbedAutomations(nav) {
	const rule = "workflows-embed-automations";
	const violations = [];

	if (nav.missing) {
		violations.push({
			file: NAV_CONFIG_REL,
			line: 1,
			message: `Missing navConfig file (${NAV_CONFIG_REL}).`,
			rule,
		});
		return { checked: 0, passed: 0, rule, violations };
	}

	const workflowItems = nav.items.filter(
		(item) => item.section === "workflows",
	);

	let passed = 0;
	for (const item of workflowItems) {
		const before = violations.length;
		const spec = item.id ? WORKFLOW_VIEW_FILES[item.id] : null;
		if (!spec) {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.line,
				message: `Workflow route "${item.id ?? "(unknown)"}" (${item.to ?? "no path"}) is not mapped in WORKFLOW_VIEW_FILES.`,
				rule,
			});
			continue;
		}

		const absPath = path.join(frontendRoot, spec.file);
		const sf = readSourceFile(absPath);
		if (!sf) {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.line,
				message: `Workflow route "${item.id}" points to missing component file ${spec.file}.`,
				rule,
			});
			continue;
		}

		const matches = [];
		const visit = (node) => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				if (jsxTagName(node.tagName) === "WorkflowAutomationsSection") {
					matches.push({
						domain: getJsxAttrString(node, "domain"),
						line: lineOf(sf, node),
					});
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);

		if (matches.length === 0) {
			violations.push({
				file: spec.file,
				line: 1,
				message: `Workflow "${item.id}" must render <WorkflowAutomationsSection domain="${spec.domain}" />.`,
				rule,
			});
		} else {
			const hasMatchingDomain = matches.some((m) => m.domain === spec.domain);
			if (!hasMatchingDomain) {
				const first = matches[0];
				violations.push({
					file: spec.file,
					line: first.line,
					message: `Workflow "${item.id}" renders <WorkflowAutomationsSection domain=${first.domain ? `"${first.domain}"` : "(missing/dynamic)"}>; expected domain="${spec.domain}".`,
					rule,
				});
			}
		}

		if (violations.length === before) passed += 1;
	}

	return { checked: workflowItems.length, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 4: schema-in-code-no-config-fields
// ---------------------------------------------------------------------------

function runSchemaInCodeNoConfigFields(nav) {
	const rule = "schema-in-code-no-config-fields";
	const violations = [];

	if (nav.missing || !nav.sf) {
		violations.push({
			file: NAV_CONFIG_REL,
			line: 1,
			message: `Missing navConfig file (${NAV_CONFIG_REL}).`,
			rule,
		});
		return { checked: 0, passed: 0, rule, violations };
	}

	// Check every nav item in STAFF_NAV_ITEMS.
	for (const item of nav.items) {
		if (item.section === "configuration") {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.sectionLine ?? item.line,
				message: `STAFF_NAV_ITEMS entry "${item.id ?? "(unknown)"}" uses forbidden section: "configuration" (schema lives in code).`,
				rule,
			});
		}
		if (
			item.to === "/staff/fields" ||
			item.to?.startsWith("/staff/fields/") ||
			item.id === "fields"
		) {
			violations.push({
				file: NAV_CONFIG_REL,
				line: item.toLine ?? item.line,
				message:
					"STAFF_NAV_ITEMS contains forbidden /staff/fields route item (schema lives in code, not a UI fields configurator).",
				rule,
			});
		}
	}

	// Also ensure StaffNavSectionId / SECTION_ORDER do not re-introduce "configuration".
	const visit = (node) => {
		if (
			ts.isTypeAliasDeclaration(node) &&
			node.name.text === "StaffNavSectionId"
		) {
			const checkType = (tNode) => {
				if (ts.isStringLiteral(tNode) && tNode.text === "configuration") {
					violations.push({
						file: NAV_CONFIG_REL,
						line: lineOf(nav.sf, tNode),
						message:
							'StaffNavSectionId must not include "configuration" (schema lives in code).',
						rule,
					});
				}
				ts.forEachChild(tNode, checkType);
			};
			checkType(node.type);
		}
		if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.name.text === "SECTION_ORDER" &&
			node.initializer
		) {
			const checkOrder = (oNode) => {
				if (ts.isStringLiteral(oNode) && oNode.text === "configuration") {
					violations.push({
						file: NAV_CONFIG_REL,
						line: lineOf(nav.sf, oNode),
						message:
							'SECTION_ORDER must not include "configuration" (schema lives in code).',
						rule,
					});
				}
				ts.forEachChild(oNode, checkOrder);
			};
			checkOrder(node.initializer);
		}
		ts.forEachChild(node, visit);
	};
	visit(nav.sf);

	const checked = nav.items.length;
	const passed =
		violations.length === 0
			? checked
			: Math.max(0, checked - violations.length);
	return { checked, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 5: automations-processor-quarantine
// ---------------------------------------------------------------------------

const QUARANTINE_PATTERNS = [
	{
		label: "project_report_notification_participants",
		regex:
			/(?:project_report_notification_participants|projectReportNotificationParticipants)/i,
	},
	{
		label: "conversation",
		regex: /\b[a-z0-9_]*conversations?[a-z0-9_]*\b/i,
	},
	{
		label: "transcript",
		regex: /\b[a-z0-9_]*transcripts?[a-z0-9_]*\b/i,
	},
];

function matchQuarantineTerm(text) {
	for (const { label, regex } of QUARANTINE_PATTERNS) {
		const m = text.match(regex);
		if (m) return { label, token: m[0] };
	}
	return null;
}

function runAutomationsProcessorQuarantine() {
	const rule = "automations-processor-quarantine";
	const violations = [];

	if (
		!existsSync(AUTOMATIONS_BACKEND_DIR) ||
		!statSync(AUTOMATIONS_BACKEND_DIR).isDirectory()
	) {
		return {
			checked: 0,
			note: "directory not present yet",
			passed: 0,
			rule,
			violations,
		};
	}

	const files = walkDirTs(AUTOMATIONS_BACKEND_DIR);
	let passed = 0;

	for (const absPath of files) {
		const sf = readSourceFile(absPath);
		if (!sf) continue;
		const displayPath = toDisplayPath(absPath);
		const before = violations.length;
		const seen = new Set();

		const reportHit = (node, kind, hit) => {
			const line = lineOf(sf, node);
			const key = `${line}:${hit.label}`;
			if (seen.has(key)) return;
			seen.add(key);
			violations.push({
				file: displayPath,
				line,
				message: `Processor-data quarantine breach (${kind}): references "${hit.token}" (forbidden: ${hit.label}).`,
				rule,
			});
		};

		const visit = (node) => {
			if (
				(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
				node.moduleSpecifier &&
				ts.isStringLiteral(node.moduleSpecifier)
			) {
				const hit = matchQuarantineTerm(node.moduleSpecifier.text);
				if (hit) reportHit(node.moduleSpecifier, "import", hit);
			} else if (ts.isIdentifier(node)) {
				const hit = matchQuarantineTerm(node.text);
				if (hit) reportHit(node, "identifier", hit);
			} else if (
				ts.isStringLiteral(node) ||
				ts.isNoSubstitutionTemplateLiteral(node) ||
				ts.isTemplateHead(node) ||
				ts.isTemplateMiddle(node) ||
				ts.isTemplateTail(node)
			) {
				const hit = matchQuarantineTerm(node.text);
				if (hit) reportHit(node, "table/literal", hit);
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);

		if (violations.length === before) passed += 1;
	}

	return { checked: files.length, passed, rule, violations };
}

function staticNumericValue(node) {
	const expr = unwrapExpr(node);
	if (!expr) return null;
	if (ts.isNumericLiteral(expr)) {
		const n = Number(expr.text);
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function walkDirStaffSource(dir) {
	if (!existsSync(dir)) return [];
	const out = [];
	const stack = [dir];
	while (stack.length > 0) {
		const cur = stack.pop();
		for (const entry of readdirSync(cur, { withFileTypes: true })) {
			const full = path.join(cur, entry.name);
			if (entry.isDirectory()) {
				stack.push(full);
			} else if (
				entry.isFile() &&
				(entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) &&
				!entry.name.endsWith(".d.ts") &&
				!entry.name.endsWith(".test.tsx") &&
				!entry.name.endsWith(".test.ts") &&
				!entry.name.endsWith(".spec.tsx") &&
				!entry.name.endsWith(".spec.ts")
			) {
				out.push(full);
			}
		}
	}
	return out.sort();
}

function resolveImportToFile(fromAbsPath, specifier) {
	let base = null;
	if (specifier.startsWith("@/")) {
		base = path.join(frontendRoot, "src", specifier.slice(2));
	} else if (specifier.startsWith(".")) {
		base = path.resolve(path.dirname(fromAbsPath), specifier);
	} else {
		return null;
	}
	const candidates = [
		base,
		`${base}.tsx`,
		`${base}.ts`,
		path.join(base, "index.tsx"),
		path.join(base, "index.ts"),
	];
	for (const candidate of candidates) {
		if (existsSync(candidate) && statSync(candidate).isFile()) {
			return candidate;
		}
	}
	return null;
}

function fileDirectlyRendersStaffDataView(sf) {
	let found = false;
	const visit = (node) => {
		if (found) return;
		if (
			(ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
			jsxTagName(node.tagName) === "StaffDataView"
		) {
			found = true;
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

function exportedSymbolRendersStaffDataView(absPath, symbolName, visited) {
	const key = `${absPath}#${symbolName}`;
	if (visited.has(key)) return false;
	visited.add(key);

	const sf = readSourceFile(absPath);
	if (!sf) return false;
	if (fileDirectlyRendersStaffDataView(sf)) return true;

	// Follow barrel re-exports (`export { Foo } from "./Foo"` or `export * from "./Foo"`).
	for (const stmt of sf.statements) {
		if (
			ts.isExportDeclaration(stmt) &&
			stmt.moduleSpecifier &&
			ts.isStringLiteral(stmt.moduleSpecifier)
		) {
			const spec = stmt.moduleSpecifier.text;
			const resolved = resolveImportToFile(absPath, spec);
			if (!resolved) continue;
			if (!stmt.exportClause) {
				if (exportedSymbolRendersStaffDataView(resolved, symbolName, visited)) {
					return true;
				}
			} else if (ts.isNamedExports(stmt.exportClause)) {
				for (const el of stmt.exportClause.elements) {
					const exported = el.name.text;
					const orig = el.propertyName ? el.propertyName.text : exported;
					if (
						exported === symbolName &&
						exportedSymbolRendersStaffDataView(resolved, orig, visited)
					) {
						return true;
					}
				}
			}
		}
	}
	return false;
}

function workflowRendersOrDelegatesStaffDataView(sf, absPath, allowDelegation) {
	if (fileDirectlyRendersStaffDataView(sf)) return true;
	if (!allowDelegation) return false;

	const importedSymbols = new Map();
	for (const stmt of sf.statements) {
		if (
			ts.isImportDeclaration(stmt) &&
			stmt.importClause &&
			stmt.moduleSpecifier &&
			ts.isStringLiteral(stmt.moduleSpecifier)
		) {
			const resolved = resolveImportToFile(absPath, stmt.moduleSpecifier.text);
			if (!resolved) continue;
			const named = stmt.importClause.namedBindings;
			if (named && ts.isNamedImports(named)) {
				for (const el of named.elements) {
					importedSymbols.set(el.name.text, {
						absPath: resolved,
						origName: el.propertyName ? el.propertyName.text : el.name.text,
					});
				}
			}
		}
	}

	let delegated = false;
	const visited = new Set();
	const visit = (node) => {
		if (delegated) return;
		if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
			const tag = jsxTagName(node.tagName);
			const target = importedSymbols.get(tag);
			if (
				target &&
				exportedSymbolRendersStaffDataView(
					target.absPath,
					target.origName,
					visited,
				)
			) {
				delegated = true;
				return;
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return delegated;
}

// ---------------------------------------------------------------------------
// Rule 6: workflows-use-staff-data-view
// ---------------------------------------------------------------------------

const EXTRA_WORKFLOW_DATA_VIEW_FILES = [
	"src/features/staff/communications/CommunicationsPage.tsx",
	"src/features/staff/access-matrix/StaffPolicyMatrixTab.tsx",
	"src/features/support/staff/InboxPanel.tsx",
	"src/features/support/staff/MetricsView.tsx",
];

function runWorkflowsUseStaffDataView() {
	const rule = "workflows-use-staff-data-view";
	const violations = [];

	const workflowsDir = path.join(frontendRoot, "src/features/staff/workflows");
	const workflowRelFiles = existsSync(workflowsDir)
		? readdirSync(workflowsDir, { withFileTypes: true })
				.filter(
					(e) =>
						e.isFile() &&
						e.name.endsWith(".tsx") &&
						!e.name.endsWith(".test.tsx") &&
						!e.name.endsWith(".spec.tsx"),
				)
				.map((e) => `src/features/staff/workflows/${e.name}`)
				.sort()
		: [];

	const targets = [
		...workflowRelFiles.map((relPath) => ({
			allowDelegation: true,
			relPath,
		})),
		...EXTRA_WORKFLOW_DATA_VIEW_FILES.map((relPath) => ({
			allowDelegation: false,
			relPath,
		})),
	];

	let passed = 0;
	for (const { allowDelegation, relPath } of targets) {
		const absPath = path.join(frontendRoot, relPath);
		const sf = readSourceFile(absPath);
		if (!sf) {
			violations.push({
				file: relPath,
				line: 1,
				message: `Missing workflow file ${relPath}.`,
				rule,
			});
			continue;
		}

		const before = violations.length;
		const bespokeTables = [];
		const visit = (node) => {
			if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
				const name = jsxTagName(node.tagName);
				if (name === "Table" || name.startsWith("Table.")) {
					bespokeTables.push({ line: lineOf(sf, node), name });
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);

		const hasStaffDataView = workflowRendersOrDelegatesStaffDataView(
			sf,
			absPath,
			allowDelegation,
		);
		if (!hasStaffDataView) {
			violations.push({
				file: relPath,
				line: 1,
				message: `${relPath} does not render <StaffDataView> (workflows must use <StaffDataView> instead of bespoke tables).`,
				rule,
			});
		}

		if (bespokeTables.length > 0) {
			const seenLines = new Set();
			for (const hit of bespokeTables) {
				if (
					hit.name !== "Table" &&
					hit.name !== "Table.Thead" &&
					hit.name !== "Table.Tbody"
				) {
					continue;
				}
				if (seenLines.has(hit.line)) continue;
				seenLines.add(hit.line);
				violations.push({
					file: relPath,
					line: hit.line,
					message: `Workflow file renders bespoke Mantine <${hit.name}> instead of <StaffDataView>.`,
					rule,
				});
			}
			if (seenLines.size === 0) {
				const first = bespokeTables[0];
				violations.push({
					file: relPath,
					line: first.line,
					message: `Workflow file renders bespoke Mantine <${first.name}> instead of <StaffDataView>.`,
					rule,
				});
			}
		}

		if (violations.length === before) passed += 1;
	}

	return { checked: targets.length, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 7: actions-column-min-width
// ---------------------------------------------------------------------------

function maxButtonsInExpr(node) {
	if (!node) return 0;
	if (ts.isParenthesizedExpression(node)) {
		return maxButtonsInExpr(node.expression);
	}
	if (ts.isJsxExpression(node)) {
		return maxButtonsInExpr(node.expression);
	}
	if (ts.isConditionalExpression(node)) {
		return Math.max(
			maxButtonsInExpr(node.whenTrue),
			maxButtonsInExpr(node.whenFalse),
		);
	}
	if (
		ts.isBinaryExpression(node) &&
		node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
	) {
		return maxButtonsInExpr(node.right);
	}
	if (
		ts.isBinaryExpression(node) &&
		(node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
			node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
	) {
		return Math.max(maxButtonsInExpr(node.left), maxButtonsInExpr(node.right));
	}
	if (ts.isJsxElement(node)) {
		const tag = jsxTagName(node.openingElement.tagName);
		if (OVERLAY_TAGS.has(tag)) return 0;
		const self = tag === "Button" ? 1 : 0;
		let childSum = 0;
		for (const child of node.children) {
			childSum += maxButtonsInExpr(child);
		}
		return self + childSum;
	}
	if (ts.isJsxSelfClosingElement(node)) {
		const tag = jsxTagName(node.tagName);
		if (OVERLAY_TAGS.has(tag)) return 0;
		return tag === "Button" ? 1 : 0;
	}
	if (ts.isJsxFragment(node)) {
		let childSum = 0;
		for (const child of node.children) {
			childSum += maxButtonsInExpr(child);
		}
		return childSum;
	}
	let sum = 0;
	ts.forEachChild(node, (child) => {
		sum += maxButtonsInExpr(child);
	});
	return sum;
}

function countButtonsInRender(renderFn) {
	if (!renderFn) return 0;
	const body = renderFn.body ?? renderFn;
	if (!ts.isBlock(body)) {
		return maxButtonsInExpr(body);
	}
	let maxCount = 0;
	const visit = (node) => {
		if (
			node !== body &&
			(ts.isArrowFunction(node) ||
				ts.isFunctionExpression(node) ||
				ts.isFunctionDeclaration(node))
		) {
			return;
		}
		if (ts.isReturnStatement(node) && node.expression) {
			maxCount = Math.max(maxCount, maxButtonsInExpr(node.expression));
			return;
		}
		ts.forEachChild(node, visit);
	};
	visit(body);
	return maxCount;
}

function runActionsColumnMinWidth() {
	const rule = "actions-column-min-width";
	const violations = [];
	const staffDir = path.join(frontendRoot, "src/features/staff");
	const files = walkDirStaffSource(staffDir);

	let checked = 0;
	let passed = 0;

	for (const absPath of files) {
		const sf = readSourceFile(absPath);
		if (!sf) continue;
		const relPath = toDisplayPath(absPath);
		const colObjects = findStaffColumnObjects(sf);

		for (const colObj of colObjects) {
			const { colId, renderFn } = getColumnRenderCallback(colObj);
			if (colId !== "actions") continue;

			checked += 1;
			const before = violations.length;
			let width = null;
			let minWidth = null;
			let widthNode = colObj;
			let minWidthNode = colObj;

			for (const prop of colObj.properties) {
				if (!ts.isPropertyAssignment(prop)) continue;
				const key = propKeyName(prop.name);
				if (key === "width") {
					width = staticNumericValue(prop.initializer);
					widthNode = prop;
				} else if (key === "minWidth") {
					minWidth = staticNumericValue(prop.initializer);
					minWidthNode = prop;
				}
			}

			const buttonCount = countButtonsInRender(renderFn);
			const requiredMin = buttonCount >= 2 ? 200 : 100;
			const buttonNote =
				buttonCount >= 2
					? ` (${buttonCount} <Button> elements require >= 200px)`
					: "";

			if (width === null && minWidth === null) {
				violations.push({
					file: relPath,
					line: lineOf(sf, colObj),
					message: `StaffColumnDef id="actions" omits an explicit numeric width or minWidth (minimum ${requiredMin}px${buttonNote}).`,
					rule,
				});
			} else {
				if (width !== null && width < requiredMin) {
					violations.push({
						file: relPath,
						line: lineOf(sf, widthNode),
						message: `StaffColumnDef id="actions" width ${width}px is below minimum ${requiredMin}px${buttonNote}.`,
						rule,
					});
				}
				if (minWidth !== null && minWidth < requiredMin) {
					violations.push({
						file: relPath,
						line: lineOf(sf, minWidthNode),
						message: `StaffColumnDef id="actions" minWidth ${minWidth}px is below minimum ${requiredMin}px${buttonNote}.`,
						rule,
					});
				}
			}

			if (violations.length === before) passed += 1;
		}
	}

	return { checked, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Rule 8: staff-zero-bespoke-tables
// ---------------------------------------------------------------------------

const ZERO_BESPOKE_TABLE_DIRS = [
	"src/features/staff",
	"src/features/support/staff",
	"src/routes/admin",
];

const ZERO_BESPOKE_TABLE_EXCLUDED = new Set([
	"src/features/staff/views/RecordTable.tsx",
]);

const BESPOKE_TABLE_TAG_RE = /<Table(?:\s|\.|>|\n)/g;

function runStaffZeroBespokeTables() {
	const rule = "staff-zero-bespoke-tables";
	const violations = [];

	const files = [];
	for (const relDir of ZERO_BESPOKE_TABLE_DIRS) {
		const absDir = path.join(frontendRoot, relDir);
		for (const absPath of walkDirStaffSource(absDir)) {
			if (!absPath.endsWith(".tsx")) continue;
			const relPath = path.relative(frontendRoot, absPath).replace(/\\/g, "/");
			if (ZERO_BESPOKE_TABLE_EXCLUDED.has(relPath)) continue;
			files.push({ absPath, relPath });
		}
	}

	let passed = 0;
	for (const { absPath, relPath } of files) {
		const content = readFileSync(absPath, "utf8");
		const seenLines = new Set();
		const before = violations.length;
		BESPOKE_TABLE_TAG_RE.lastIndex = 0;
		for (const match of content.matchAll(BESPOKE_TABLE_TAG_RE)) {
			const idx = match.index ?? 0;
			const line = content.slice(0, idx).split("\n").length;
			if (seenLines.has(line)) continue;
			seenLines.add(line);
			violations.push({
				file: relPath,
				line,
				message:
					"Production staff/admin file contains bespoke Mantine <Table> markup instead of <StaffDataView>.",
				rule,
			});
		}
		if (violations.length === before) passed += 1;
	}

	return { checked: files.length, passed, rule, violations };
}

// ---------------------------------------------------------------------------
// Runner & output
// ---------------------------------------------------------------------------

// Compare the sidebar to the actual storage rules without loading server code.
function readStringArrays(file, constant) {
	const sf = readSourceFile(path.resolve(frontendRoot, file));
	const result = new Map();
	if (!sf) return result;
	for (const statement of sf.statements) {
		if (!ts.isVariableStatement(statement)) continue;
		for (const decl of statement.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name) || decl.name.text !== constant) continue;
			const obj = unwrapExpr(decl.initializer);
			if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
			for (const prop of obj.properties) {
				if (
					!ts.isPropertyAssignment(prop) ||
					!ts.isArrayLiteralExpression(prop.initializer)
				)
					continue;
				result.set(
					propKeyName(prop.name),
					prop.initializer.elements.map(staticStringValue),
				);
			}
		}
	}
	return result;
}

function checkTablePolicies(nav) {
	const rule = "staff-table-policies";
	const violations = [];
	const keys = readStringArrays(
		"src/features/staff/shell/workflowTables.ts",
		"STAFF_TABLE_KEYS",
	);
	const file = "../platform/packages/staff/src/table-permissions.ts";
	const byKey = readStringArrays(file, "tablePolicies");
	const seen = new Set();
	const tables = nav.items.filter((item) => item.section === "objects");
	let passed = 0;
	for (const table of tables) {
		const records = keys.get(table.id) ?? [];
		// The privacy and audit tabs on Compliance have separate API routes.
		const expected =
			table.id === "compliance" ? ["staff:accounts"] : table.policies;
		const before = violations.length;
		if (!records.length || !expected?.length)
			violations.push({
				file: NAV_CONFIG_REL,
				line: table.line,
				message: `Missing table keys or permissions for ${table.id}.`,
				rule,
			});
		for (const key of records) {
			const allowed = byKey.get(key);
			if (
				seen.has(key) ||
				!allowed?.length ||
				allowed.slice().sort().join() !== expected?.slice().sort().join()
			) {
				violations.push({
					file: NAV_CONFIG_REL,
					line: table.line,
					message: `Check the mapping and server permissions for ${table.id} (${key}).`,
					rule,
				});
			}
			seen.add(key);
		}
		if (before === violations.length) passed++;
	}
	for (const key of byKey.keys())
		if (!seen.has(key))
			violations.push({
				file,
				line: 1,
				message: `Unmapped table key ${key}.`,
				rule,
			});
	return { checked: tables.length, passed, rule, violations };
}

const started = Date.now();
const nav = parseNavConfig();

const ALL_RULES = [
	{
		id: "staff-table-policies",
		run: () => checkTablePolicies(nav),
		unit: "table permission mappings",
	},
	{
		id: "objects-use-staff-data-view",
		run: () => runObjectsUseStaffDataView(nav),
		unit: "object routes",
	},
	{
		id: "atomic-one-field-per-column",
		run: () => runAtomicOneFieldPerColumn(nav),
		unit: "column renderers",
	},
	{
		id: "workflows-embed-automations",
		run: () => runWorkflowsEmbedAutomations(nav),
		unit: "workflow routes",
	},
	{
		id: "schema-in-code-no-config-fields",
		run: () => runSchemaInCodeNoConfigFields(nav),
		unit: "nav items",
	},
	{
		id: "automations-processor-quarantine",
		run: () => runAutomationsProcessorQuarantine(),
		unit: "automation files",
	},
	{
		id: "workflows-use-staff-data-view",
		run: () => runWorkflowsUseStaffDataView(),
		unit: "workflow views",
	},
	{
		id: "actions-column-min-width",
		run: () => runActionsColumnMinWidth(),
		unit: "actions columns",
	},
	{
		id: "staff-zero-bespoke-tables",
		run: () => runStaffZeroBespokeTables(),
		unit: "production tsx files",
	},
];

const selectedRules = ruleFilter
	? ALL_RULES.filter((r) => r.id.startsWith(ruleFilter))
	: ALL_RULES;

const results = selectedRules.map((entry) => {
	const res = entry.run();
	res.violations.sort(
		(a, b) => a.file.localeCompare(b.file) || a.line - b.line,
	);
	return { ...res, unit: entry.unit };
});

const allViolations = results.flatMap((r) => r.violations);
const failedRules = results.filter((r) => r.violations.length > 0).length;
const passedRules = results.length - failedRules;
const durationMs = Date.now() - started;

if (flag("--json")) {
	console.log(
		JSON.stringify(
			{
				durationMs,
				ok: allViolations.length === 0,
				rules: results.map((r) => ({
					checked: r.checked,
					note: r.note ?? null,
					ok: r.violations.length === 0,
					passed: r.passed,
					rule: r.rule,
					unit: r.unit,
					violations: r.violations.length,
				})),
				summary: {
					failedRules,
					passedRules,
					totalRules: results.length,
					totalViolations: allViolations.length,
				},
				violations: allViolations,
			},
			null,
			2,
		),
	);
	process.exit(allViolations.length > 0 ? 1 : 0);
}

console.log(
	`Staff architecture check (${results.length} rule${results.length === 1 ? "" : "s"}, ${durationMs}ms)`,
);

for (const res of results) {
	const ok = res.violations.length === 0;
	const status = ok ? "PASS" : "FAIL";
	const detail = res.note
		? `${res.checked} ${res.unit} (${res.note})`
		: `${res.passed}/${res.checked} ${res.unit} passed`;
	const suffix = ok
		? detail
		: `${res.violations.length} violation${res.violations.length === 1 ? "" : "s"} (${detail})`;
	console.log(`  ${status}  ${res.rule.padEnd(34)} ${suffix}`);
	for (const v of res.violations) {
		console.log(`        ${v.file}:${v.line}  ${v.message}`);
	}
}

console.log("");
if (allViolations.length === 0) {
	console.log(
		`All ${results.length} staff architecture rule${results.length === 1 ? "" : "s"} passed.`,
	);
	process.exit(0);
}

console.error(
	`${allViolations.length} violation${allViolations.length === 1 ? "" : "s"} across ${failedRules} of ${results.length} rule${results.length === 1 ? "" : "s"}.`,
);
process.exit(1);
