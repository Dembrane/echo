---
title: The data model
description: Where the dembrane schema lives, the spine from organisation to conversation chunk, the main groups of tables, and how to change a table.
audience: developer-internal
---

# The data model

The Drizzle schema in `dembrane/platform/packages/db/src/schema/` is the source of truth for every table. This page gives you the spine and the groups, so you know where to look. Read the schema file for columns.

## Where the schema lives

| File | Tables |
|---|---|
| `index.ts` | The product tables: organisations, workspaces, projects, conversations, chats, reports, trainings, feedback, and the rest. |
| `auth.ts` | Better Auth's tables. |
| `platform.ts` | Platform tables: worker heartbeats, rate limits, presence, model call metering. |
| `accounts.ts` | Customer accounts, deals, quotes/documents, shared client workspaces, sales data rooms, and compliance records. |
| `partners.ts` | Partner profiles, referrals, and commission ledger entries. |
| `support.ts` | Support tickets, messages, labels, and canned macros. |
| `staff.ts` | Staff profiles, policies, grants, keys, visits, audit events, triage, system access, organisation relationships and GTM activity. |
| `communications.ts` | Consent, subscriptions, suppressions, campaigns, flows and delivery records. |
| `automations.ts` | Automation definitions, runs and steps. |
| `views.ts` | Staff saved views, custom field definitions, and custom field values. |

Migrations are SQL files in `packages/db/migrations`. DBOS, the job engine, keeps its own tables in a separate schema named `dbos`.

## Changing a table

1. Change the table in the Drizzle schema.
2. Run `bun run db:generate` in `dembrane/platform`. It writes a new SQL migration.
3. Run `bun run db:migrate` to apply it locally.
4. Commit the schema change and the migration together.

CI fails when the schema and the migrations disagree. In every environment the `migrate` app runs before the new version takes traffic, and a failed migration stops the deploy. See [deployment and releases](./deployment-and-releases.md).

A migration whose name contains `_contract_` drops something. Outside the local, test and preview environments it runs only after an archive of the dropped tables is recorded.

## The spine

```
org
  workspace                (workspace.org_id)
    project                (project.workspace_id)
      conversation         (conversation.project_id)
        conversation_chunk (conversation_chunk.conversation_id)

billing_account            (workspace.billing_account_id)
```

| Table | What you need to know |
|---|---|
| `org` | The organisation. Carries `is_partner` and the agent access switch `agent_access_enabled`. |
| `workspace` | Belongs to an org. Carries `visibility`, the required `billing_account_id`, the data owner fields and `allow_support_access`. |
| `billing_account` | The billing unit: `tier`, `status`, `payment_mode`, seats, invoice details. A workspace's tier is the tier of its billing account. |
| `project` | Belongs to a workspace. Holds the portal settings, `language`, `visibility`, `is_conversation_allowed` and `anonymize_transcripts`. |
| `conversation` | One contribution. Flags: `is_finished`, `is_all_chunks_transcribed`, `is_anonymized`, and `is_over_cap`, which is retired and no longer set or read as a lock. Also `summary`, `title`, `duration` and `merged_audio_path`. |
| `conversation_chunk` | The unit of upload and transcription: `path`, `transcript`, `error`, `diarization`, `timestamp`, `source`. |

A chunk is pending while it has no transcript and no error. [The processing pipeline](./processing-pipeline.md) explains how the flags move.

## The groups

| Area | Tables |
|---|---|
| Membership | `org_membership`, `org_invite`, `workspace_membership`, `workspace_invite`, `access_request`, `project_membership` |
| Conversations | `conversation_reply`, `conversation_artifact`, `conversation_link`, `project_tag`, `conversation_project_tag`, `processing_status` |
| Chat, feedback and the assistant | `project_chat`, `project_chat_message`, `project_chat_conversation`, `project_chat_message_conversation`, `project_agentic_run`, `project_agentic_run_event`, `agent_memory`, `prompt_template`, `model_response_feedback` |
| Reports | `project_report`, `project_report_metric`, `project_report_notification_participants` |
| Analysis, maps and canvases | `analysis_run`, `analysis_step`, `analysis_snapshot`, `analysis_object` and their siblings, `map_result`, `map_group`, `map_fact_check`, `map_embedding`, `canvas_generation`, `canvas_config_revision` |
| Webhooks | `project_webhook` |
| Agent access | `agent_client`, `agent_grant`, `agent_token`, `agent_audit_event` |
| Billing | `billing_account`, `recording_overage`, `referral_ledger` |
| Customer accounts, deals and rooms | `account_deal`, `account_document`, `account_task`, `account_shared_workspace`, `account_room_item`, `account_room_view_event`, `account_compliance_record`, `legal_text`, `legal_text_source` |
| Partners | `partner_profile`, `partner_referral`, `partner_commission_entry` |
| Notifications | `notification`, `announcement` and its translations |
| Verification, goals and training | `verification_topic`, `methodology`, `methodology_version`, `project_goal_revision`, `training`, `training_offering`, `training_session`, `training_attendance`, `training_license` |
| Support and staff | `support_ticket`, `support_ticket_message`, `support_label`, `support_ticket_label`, `support_macro`, `support_access_request`, `support_access_event`, `staff_triage_state`, `staff_proposal`, and `staff_audit_event` with one row per use of a staff permission |
| Staff permissions and credentials | `staff_member_profile`, `staff_policy`, `staff_policy_grant`, `staff_api_key`, `staff_key_grant`, `staff_shared_workspace_visit`, `staff_demo_workspace_access` |
| Company systems | `company_system`, `company_system_access`, `staff_access_review_cycle` |
| GTM | `org_relation`, `gtm_acquisition_cost`, `gtm_domain`, `gtm_activity_daily`, `gtm_contact_daily`, `gtm_pair_daily`, `gtm_seen` |
| Communications | `email_consent_wording`, `email_consent_event`, `email_subscription`, `email_suppression`, `email_campaign`, `email_flow`, `email_flow_enrollment`, `email_send` |
| Automations | `automation_definition`, `automation_run`, `automation_step_run` |
| Staff views and custom fields | `staff_saved_view`, `staff_field_def`, `staff_field_value` |
| Timers | `scheduled_task`: one-shot timers that a schedule claims |
| Platform | `dbos_executor_heartbeat`, `platform_rate_limit`, `platform_presence`, `model_call` |

Details worth knowing:

- `workspace_membership` carries `role`, `source`, `custom_policies` and `expires_at`. `org_membership` carries `role` and `custom_policies`.
- `project_membership` is per-project sharing. It has no role column.
- `project_chat.chat_mode` is `overview`, `deep_dive` or `agentic`.
- `processing_status` gets one row per finished or failed pipeline step. The dashboard's processing timeline reads it.
- `project_webhook` is soft deleted with `deleted_at`.
- `map_embedding` holds the one pgvector column. The baseline migration creates the `vector` extension, so the database login that migrates needs the right to do that.
- `model_call` gets one row per model call attempt: names and numbers only, never a prompt or an answer.
- Migration `0074_expand_staff_dashboard_foundation.sql` introduces the staff dashboard tables. It links documents to deals, adds support deadlines and feedback review fields, and preserves training licences when an organisation is deleted. Later migrations add policy grants, scoped access and GTM activity.

## Staff workflows and records

A workflow groups the tables needed for a job. Sales and Renewals both open Deals. Each deal has one `account_deal.id`, and both entry points use the object key `deal`. A saved view stores filters, columns and layout against that key. The `workflow` URL parameter selects sidebar shortcuts. The server checks table permissions on every request.

The eight workflows are Sales, GTM, Renewals, Accounting, Analytics, Access, Communications and Support. The client defines 29 table routes and the shortcuts for each workflow in `dembrane/frontend/src/features/staff/shell/workflowTables.ts`. Check the corresponding permissions in `dembrane/platform/packages/staff/src/table-permissions.ts`. Automations record the work a process performs, with a run and a result for each step.

### Relationships with their own records

| Record | What it connects | What the row means |
|---|---|---|
| `staff_policy_grant` | `app_user` and `staff_policy` | A read or write grant, with its reason, dates and revocation history. A person can hold multiple policies. |
| `staff_key_grant` | A hashed key or CLI session and an original grant | The credential can use that scope only while the original grant is effective. Reissuing the policy to the person cannot revive an old key. |
| `company_system_access` | A person and `company_system` | A record of access in another system. The app user link is optional. This inventory grants no access in echo. |
| `staff_shared_workspace_visit` | A staff grant and a shared client workspace | Time-limited access for a visit. |
| `staff_demo_workspace_access` | A demo, its maker's generated membership and a staff grant | Access for the demo maker ends with the original grant. |
| `project_conversation_link` | A target project and an internal sales recording | A read-only reference. The source keeps ownership of the recording. |
| `org_relation` | A source and target organisation | A recorded relationship with a kind, provenance and confidence. |

### Contacts and momentum

An external contact can appear in `account_room_person` before signing up. The People table combines these contacts with registered users. A matching email address alone does not grant access to a workspace.

GTM records daily counts by UTC date and signal kind. The private domain register maps reviewed domains to organisations or named prospects. Pending and ignored domains stay off the map. A prospect can have a name on the map without a customer account.

| Table | What one row counts |
|---|---|
| `gtm_activity_daily` | Activity for one domain. The map combines domains matched to the same organisation. |
| `gtm_contact_daily` | Activity for one pseudonymous contact within a domain. |
| `gtm_pair_daily` | Activity shared by two domains, stored in a fixed order. This can reveal a new connection without asserting a business relationship. |

A meeting booked on Monday for Wednesday counts once on Monday and once on Wednesday if it has not been cancelled. The second count records the scheduled start. It does not prove attendance. A retry token in `gtm_seen` lasts 14 days and has no link to participants. Migration `0088` aggregates the old events. The contract migration `0089` retires `gtm_touch` after the archive check.

## Identity in the data

A registered user can have three linked rows.

| Row | Role |
|---|---|
| `auth_user` | Sign-in. The other Better Auth tables are `auth_session`, `auth_account`, `auth_verification` and `auth_two_factor`. |
| `directus_users` | The same id as `auth_user`. Kept because several tables still carry foreign keys to it. |
| `app_user` | The application user. Memberships point at this one. Onboarding creates it. |

- A user who never finished onboarding has no `app_user` row but is still signed in.
- A staff dashboard session requires an active `Administrator`, an app user, at least one effective grant and a verified second factor. A profile alone grants nothing. Idle staff sessions lock after ten minutes and expire after 24 hours.
- Workspace and project access follow the membership rules in `packages/access`. See [roles and policies in code](./roles-and-policies.md).

## What is left from the previous stack

- The `directus_*` tables are still in the schema. The Directus service is gone.
- The first migration, `0000_baseline`, is the schema the previous stack had. A database the old stack created is adopted: the baseline is recorded as applied and not run again.
- Migration `0012_contract_dead_features.sql` drops the tables no code reads any more: `view`, `aspect`, `aspect_segment`, `insight`, `project_analysis_run`, `conversation_segment`, `conversation_segment_conversation_chunk`, every `lightrag_*` table, and `workspace_request`.
- Migration `0060_expand_support_ticket.sql` renames `account_ticket` and `account_ticket_message` to `support_ticket` and `support_ticket_message`, and leaves updatable views under the old names for the previous release. A contract migration in the next release drops the views.
- `support_request`, where the previous release kept reports from Give feedback, the assistant and the MCP report tool, is not imported. Support tickets start fresh. The table stays until its old requests are resolved, then it is archived and dropped. See [releasing support ticketing](./support-ticketing-release.md).

## Related

- [Architecture](./architecture.md)
- [The processing pipeline](./processing-pipeline.md)
- [Roles and policies in code](./roles-and-policies.md)
- [Chat and the assistant](./chat-and-agent.md)
- [Deployment and releases](./deployment-and-releases.md)
- [Webhooks](../developer-external/webhooks.md)
