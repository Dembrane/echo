import type { StaffPolicy } from "@dembrane/access";

// Saved filters and custom fields can contain the same personal information
// as the table. A new table has no remote storage until its policy is explicit.
const tablePolicies = {
  organisation: ["staff:accounts"],
  person: ["staff:accounts"],
  deal: ["staff:accounts"],
  quote: ["staff:accounts"],
  shared_workspace: ["staff:accounts"],
  resource: ["staff:accounts"],
  compliance: ["staff:accounts"],
  partner: ["staff:partners"],
  commission: ["staff:partners"],
  subscription: ["staff:billing"],
  invoice: ["staff:billing"],
  plan: ["staff:set_tier"],
  training: ["staff:training"],
  training_session: ["staff:training"],
  practitioner: ["staff:training"],
  training_offering: ["staff:training"],
  email_consent: ["staff:announcements"],
  email_suppression: ["staff:announcements"],
  campaign: ["staff:announcements"],
  in_app_banner: ["staff:announcements"],
  ticket: ["staff:support"],
  support_macro: ["staff:support"],
  support_session: ["staff:audit"],
  staff_member: ["staff:accounts", "staff:grant", "staff:audit", "staff:support"],
  staff_api_key: ["staff:grant", "staff:audit"],
  staff_policy: ["staff:grant", "staff:audit"],
  staff_policy_grant: ["staff:grant", "staff:audit"],
  company_system: ["staff:grant", "staff:audit"],
  company_system_access: ["staff:grant", "staff:audit"],
  audit_event: ["staff:audit"],
  automation: ["staff:automations", "staff:automations_run", "staff:audit"],
  automation_run: ["staff:automations", "staff:automations_run", "staff:audit"],
  feedback: ["staff:feedback"],
} satisfies Record<string, StaffPolicy[]>;

const rules: ReadonlyMap<string, readonly StaffPolicy[]> = new Map(Object.entries(tablePolicies));

export function tablePermission(
  held: ReadonlySet<StaffPolicy>,
  objectKey: string,
): StaffPolicy | undefined {
  return rules.get(objectKey)?.find((policy) => held.has(policy));
}
