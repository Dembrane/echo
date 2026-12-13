import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
	STAFF_NAV_ITEMS,
	type StaffNavId,
} from "@/features/staff/shell/navConfig";

/**
 * Solve for the class, not the instance:
 * Every route under `section: "objects"` in the staff console MUST render its
 * primary object table using our Notion-inspired `<StaffDataView>` component
 * (never bespoke Mantine `<Table>` markup).
 *
 * Adding a new Objects nav item in `navConfig.ts` without registering its
 * `<StaffDataView>` view here will fail this test immediately.
 */
const OBJECT_VIEW_FILES: Partial<Record<StaffNavId, string>> = {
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
 * Standalone Object files that contain a non-object summary/pivot `<Table>`
 * alongside their primary `<StaffDataView>` object table:
 * - `plans`: `AdminSettingsRoute.tsx` hosts other non-object configuration views (sliced separately below)
 * - `compliance`: 2D Org x Framework readiness pivot matrix
 * - `deals`: `DealSummaryView` stage-conversion summary breakdown (not an object list)
 */
const ALLOW_SECONDARY_HTML_TABLE = new Set<StaffNavId>([
	"plans",
	"compliance",
	"deals",
]);

const FRONTEND_ROOT = resolve(import.meta.dirname, "../../../..");

describe("Mandatory Objects table rule (StaffDataView)", () => {
	const objectNavItems = STAFF_NAV_ITEMS.filter(
		(item) => item.section === "objects",
	);

	it("registers every section='objects' nav item in OBJECT_VIEW_FILES", () => {
		expect(objectNavItems.length).toBeGreaterThanOrEqual(29);
		const missing = objectNavItems
			.filter((item) => !OBJECT_VIEW_FILES[item.id])
			.map((item) => item.id);
		expect(missing).toEqual([]);
	});

	for (const item of objectNavItems) {
		it(`objects/${item.id} renders its table via <StaffDataView>`, () => {
			const relPath = OBJECT_VIEW_FILES[item.id];
			expect(relPath).toBeTruthy();
			if (!relPath) return;

			const source = readFileSync(resolve(FRONTEND_ROOT, relPath), "utf8");

			if (item.id === "plans") {
				const start = source.indexOf("function PlansAndLimitsSection");
				expect(start).toBeGreaterThan(-1);
				const slice = source.slice(start, start + 14_000);
				expect(slice).toContain("<StaffDataView");
				expect(slice).not.toMatch(/<Table[\s.>]/);
				return;
			}

			expect(source).toContain("<StaffDataView");
			if (!ALLOW_SECONDARY_HTML_TABLE.has(item.id)) {
				expect(source).not.toMatch(/<Table[\s.>]/);
			}
		});
	}
});
