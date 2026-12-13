import { expect, it } from "vitest";
import { canDownloadRows } from "./exportPolicy";

it("does not offer client downloads of contact, ticket, network or access records", () => {
	for (const key of [
		"person",
		"ticket",
		"support_inbox",
		"person_tickets",
		"campaign_sends",
		"email_consent",
		"audit",
		"audit_event",
		"access_matrix",
		"staff_policy_grant",
		"gtm_network_node",
		"gtm_cluster",
		"gtm_relation",
	])
		expect(canDownloadRows(key)).toBe(false);
	expect(canDownloadRows("invoice")).toBe(true);
});
