/** An in-browser download cannot enforce an export permission. Sensitive tables
 * omit that shortcut, including when a workflow embeds the table. The audit log
 * and access matrix each have their own guarded server download. */
const restricted = new Set([
	"access_matrix",
	"audit",
	"audit_event",
	"staff_policy",
	"staff_policy_grant",
	"staff_principal",
	"staff_api_key",
	"staff_member",
	"company_system_access",
	"support_session",
	"support_inbox",
	"ticket",
	"person_tickets",
	"person",
	"person_feedback",
	"campaign_sends",
	"audience_sample",
	"flow_enrollments",
	"flow_dry_run_candidates",
	"email_consent",
	"email_consent_event",
	"email_suppression",
	"gtm_network_node",
	"gtm_cluster",
	"gtm_relation",
]);

export function canDownloadRows(objectKey: string) {
	return !restricted.has(objectKey);
}
