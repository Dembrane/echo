import { p } from "@dembrane/legacy-shape";
import type { BodyObject } from "./scope";

/**
 * What enters the audit trail and under which name. Every request that changes something is
 * recorded unless it is listed in EXCLUDED_ROUTES; a read is recorded only when it is listed
 * in AUDITED_READS. Routes are the API's route patterns, so no id or content is ever part of
 * a name.
 */

export const MUTATING_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * High-frequency plumbing: requests a browser or the portal repeats while someone records or
 * watches, which say nothing a person did. A conversation's start and finish are recorded.
 */
export const EXCLUDED_ROUTES: Readonly<Record<string, string>> = {
  "POST /api/participant/conversations/:conversation_id/get-upload-url": "audio chunk upload",
  "POST /api/participant/conversations/:conversation_id/confirm-upload": "audio chunk upload",
  "POST /api/participant/conversations/:conversation_id/check-s3": "audio chunk upload",
  "POST /api/participant/conversations/:conversation_id/ping": "recording heartbeat",
  "POST /api/participant/projects/:project_id/visitors/:visitor_id/ping": "presence ping",
  "POST /api/participant/:project_id/report/metric": "report view counter",
  "POST /api/v2/bff/popcorn/:popcorn_id/view/data/latency": "screen timing telemetry",
  "POST /api/agentic/runs/:run_id/stream": "event stream of a run already recorded",
  "DELETE /api/mcp": "stateless protocol housekeeping",
  "POST /api/v2/me/activity": "a sign-in's activity ping",
  "POST /api/v2/me/two-step/codes-seen": "closes a one-time reminder about recovery codes",
  "POST /api/v2/support/places": "names the open pages a new ticket may point at",
  "POST /api/v2/orgs/:org_id/sign-in/lookup": "asks Microsoft which tenant a domain is in",
  "POST /api/v2/orgs/:org_id/sign-in/setup/finish":
    "closes the setup page; sign-in itself does not change",
  "POST /api/v2/sign-in-setup/open": "reads what a setup link shows",
  "POST /api/v2/workspaces/:workspace_id/deletion/bulk/preview":
    "a count shown while bulk delete filters are chosen",
};

/**
 * The agent protocol endpoint: recorded when a tool ran (agent access says which) or the
 * caller was refused, not for the protocol's own handshake messages.
 */
export const AGENT_PROTOCOL_ROUTE = "POST /api/mcp";

export const ACTIONS: Readonly<Record<string, string>> = {
  "DELETE /api/conversations/:conversation_id": "conversation.delete",
  "PATCH /api/v2/bff/conversations/:conversation_id": "conversation.update",
  "POST /api/v2/bff/conversations/:conversation_id/move": "conversation.move",
  "POST /api/conversations/:conversation_id/retranscribe": "conversation.retranscribe",
  "POST /api/conversations/:conversation_id/summarize": "conversation.summarize",
  "POST /api/conversations/:conversation_id/generate-title": "conversation.generate_title",
  "POST /api/conversations/:conversation_id/get-reply": "conversation.reply_request",
  "POST /api/v2/bff/conversation-project-tags/replace": "conversation.tag_change",
  "POST /api/participant/projects/:project_id/conversations/initiate": "conversation.start",
  "POST /api/participant/conversations/:conversation_id/finish": "conversation.finish",
  "POST /api/participant/conversations/:conversation_id/upload-text": "conversation.text_submit",
  "DELETE /api/participant/projects/:project_id/conversations/:conversation_id/chunks/:chunk_id":
    "conversation.recording_part_delete",
  "POST /api/participant/report/subscribe": "report.subscribe",
  "POST /api/participant/:project_id/report/unsubscribe": "report.unsubscribe",

  "POST /api/v2/workspaces/:workspace_id/projects": "project.create",
  "PATCH /api/v2/bff/projects/:project_id": "project.update",
  "POST /api/v2/projects/:project_id/share-gate": "project.share_gate_confirm",
  "PATCH /api/v2/agent/projects/:id": "project.update",
  "DELETE /api/projects/:project_id": "project.delete",
  "POST /api/v2/projects/:project_id/audio/keep": "project.audio_keep",
  "DELETE /api/v2/projects/:project_id/audio/keep": "project.audio_keep_undo",
  "POST /api/v2/admin/projects/:project_id/audio/keep": "project.audio_keep",
  "DELETE /api/v2/admin/projects/:project_id/audio/keep": "project.audio_keep_undo",
  "PUT /api/v2/admin/orgs/:org_id/audio-exemption": "org.audio_exemption_set",
  "DELETE /api/v2/admin/orgs/:org_id/audio-exemption": "org.audio_exemption_remove",
  "POST /api/projects/:project_id/clone": "project.clone",
  "POST /api/v2/projects/:project_id/move": "project.move",
  "POST /api/v2/projects/bulk-move": "project.move",
  "PATCH /api/v2/projects/:project_id/visibility": "project.visibility_change",
  "POST /api/v2/projects/:project_id/members": "project.member_add",
  "DELETE /api/v2/projects/:project_id/members/:user_id": "project.member_remove",
  "POST /api/v2/projects/:project_id/recording": "project.recording_change",
  "POST /api/v2/bff/tags": "tag.create",
  "PATCH /api/v2/bff/tags/:tag_id": "tag.update",
  "DELETE /api/projects/:project_id/tags/:tag_id": "tag.delete",

  "POST /api/projects/:project_id/create-report": "report.create",
  "PATCH /api/projects/:project_id/reports/:report_id": "report.update",
  "DELETE /api/projects/:project_id/reports/:report_id": "report.delete",
  "POST /api/projects/:project_id/reports/:report_id/cancel-schedule": "report.schedule_cancel",

  "POST /api/projects/:project_id/webhooks": "webhook.create",
  "PATCH /api/projects/:project_id/webhooks/:webhook_id": "webhook.update",
  "DELETE /api/projects/:project_id/webhooks/:webhook_id": "webhook.delete",
  "POST /api/projects/:project_id/webhooks/:webhook_id/test": "webhook.test",

  "POST /api/v2/bff/chats": "chat.create",
  "POST /api/v2/bff/chat-messages": "chat.message_save",
  "POST /api/chats/:chat_id": "chat.message_send",
  "DELETE /api/chats/:chat_id": "chat.delete",
  "PATCH /api/v2/bff/chats/:chat_id": "chat.update",
  "POST /api/chats/:chat_id/add-context": "chat.context_add",
  "POST /api/chats/:chat_id/delete-context": "chat.context_remove",
  "POST /api/agentic/runs": "assistant.run_start",
  "POST /api/agentic/runs/:run_id/messages": "assistant.message_send",
  "POST /api/agentic/runs/:run_id/stop": "assistant.run_stop",

  "POST /api/v2/orgs": "org.create",
  "PATCH /api/v2/orgs/:org_id": "org.update",
  "POST /api/v2/orgs/:org_id/invites": "member.invite",
  "PATCH /api/v2/orgs/:org_id/members/:user_id": "member.role_change",
  "DELETE /api/v2/orgs/:org_id/members/:user_id": "member.remove",
  "POST /api/v2/orgs/:org_id/logo": "org.logo_change",
  "DELETE /api/v2/orgs/:org_id/logo": "org.logo_remove",
  "PATCH /api/v2/agent-access/organisations/:org": "agent_access.setting_change",
  "DELETE /api/v2/agent-access/organisations/:org/grants/:grant": "agent_access.grant_revoke",
  "DELETE /api/v2/agent-access/grants/:id": "agent_access.grant_revoke",
  "POST /api/v2/agent-access/authorize-requests/:id/approve": "agent_access.grant_approve",
  "POST /api/v2/agent-access/authorize-requests/:id/deny": "agent_access.grant_deny",
  "PUT /api/v2/orgs/:org_id/audit-retention": "audit.retention_change",
  "PUT /api/v2/admin/orgs/:org_id/audit-hold": "audit.hold_change",

  "POST /api/v2/orgs/:org_id/access-report/reviews": "access_report.review",
  "PUT /api/v2/orgs/:org_id/session-policy": "session_policy.update",

  "PUT /api/v2/orgs/:org_id/two-step": "two_step.change",
  "PUT /api/v2/orgs/:org_id/two-step/providers/:provider": "two_step.provider_confirm",
  "POST /api/v2/orgs/:org_id/members/:user_id/two-step/reset": "two_step.reset",
  "POST /api/v2/me/two-step/skip": "two_step.skip",

  "PUT /api/v2/orgs/:org_id/ai-providers": "ai_provider.change",
  "PUT /api/v2/admin/orgs/:org_id/ai-providers": "ai_provider.access_change",
  "PUT /api/v2/projects/:project_id/ai-provider": "project.ai_provider_change",

  "PUT /api/v2/orgs/:org_id/sign-in": "sso.connection_change",
  "DELETE /api/v2/orgs/:org_id/sign-in": "sso.connection_remove",
  "POST /api/v2/orgs/:org_id/sign-in/remove": "sso.connection_remove",
  "POST /api/v2/orgs/:org_id/sign-in/domains": "sso.domain_add",
  "POST /api/v2/orgs/:org_id/sign-in/domains/:domain_id/verify": "sso.domain_verify",
  "DELETE /api/v2/orgs/:org_id/sign-in/domains/:domain_id": "sso.domain_remove",
  "POST /api/v2/orgs/:org_id/sign-in/domains/:domain_id/remove": "sso.domain_remove",
  "PUT /api/v2/orgs/:org_id/sign-in/enforce": "sso.require",
  "POST /api/v2/admin/orgs/:org_id/sign-in/stop-requiring": "sso.require_stop",
  "PUT /api/v2/orgs/:org_id/sign-in/setup": "sso.domain_add",
  "DELETE /api/v2/orgs/:org_id/sign-in/setup": "sso.connection_remove",
  "POST /api/v2/orgs/:org_id/sign-in/setup/link": "sso.setup_link_make",
  "DELETE /api/v2/orgs/:org_id/sign-in/setup/link": "sso.setup_link_revoke",
  "POST /api/v2/sign-in-setup/save": "sso.setup_link_use",

  "PATCH /api/v2/orgs/:org_id/deletion/settings": "deletion.window_change",
  "PATCH /api/v2/workspaces/:workspace_id/deletion/settings": "deletion.log_setting_change",
  "POST /api/v2/workspaces/:workspace_id/deletion/restore": "deletion.restore",
  "POST /api/v2/workspaces/:workspace_id/deletion/restore-batch": "deletion.bulk_restore",
  "POST /api/v2/workspaces/:workspace_id/deletion/destroy": "deletion.destroy_now",
  "POST /api/v2/workspaces/:workspace_id/deletion/bulk": "conversation.bulk_delete",
  "POST /api/v2/orgs/:org_id/deletion/workspaces/:workspace_id/restore": "workspace.restore",
  "POST /api/v2/orgs/:org_id/deletion/workspaces/:workspace_id/destroy": "workspace.destroy_now",

  "POST /api/v2/orgs/:org_id/roles": "role.create",
  "PUT /api/v2/orgs/:org_id/roles/:role_id": "role.update",
  "DELETE /api/v2/orgs/:org_id/roles/:role_id": "role.delete",

  "POST /api/v2/workspaces": "workspace.create",
  "DELETE /api/v2/workspaces/:workspace_id": "workspace.delete",
  "PATCH /api/v2/workspaces/:workspace_id/settings": "workspace.settings_change",
  "PATCH /api/v2/workspaces/:workspace_id/tier": "workspace.tier_change",
  "PATCH /api/v2/workspaces/:workspace_id/data-ownership": "workspace.data_ownership_change",
  "POST /api/v2/workspaces/:workspaceId/invite": "member.invite",
  "PATCH /api/v2/workspaces/:workspace_id/members/:membership_id": "member.role_change",
  "DELETE /api/v2/workspaces/:workspace_id/members/:membership_id": "member.remove",
  "POST /api/v2/workspaces/:workspace_id/join": "member.join",
  "POST /api/v2/workspaces/:workspace_id/access-requests": "access_request.create",
  "POST /api/v2/workspaces/:workspace_id/access-requests/:req_id/approve": "access_request.approve",
  "POST /api/v2/workspaces/:workspace_id/access-requests/:req_id/reject": "access_request.reject",
  "POST /api/v2/me/invites/:id/accept": "invite.accept",
  "POST /api/v2/me/invites/accept-by-hash": "invite.accept",
  "POST /api/v2/me/invites/:id/decline": "invite.decline",
  "POST /api/v2/invites/:id/resend": "invite.resend",
  "DELETE /api/v2/invites/:id": "invite.revoke",

  "POST /api/v2/admin/workspaces/:workspace_id/join-support": "support.session_start",
  "DELETE /api/v2/admin/workspaces/:workspace_id/join-support": "support.session_end",
  "POST /api/v2/admin/workspaces/:workspace_id/support-access/request": "support.access_request",
  "DELETE /api/v2/admin/workspaces/:workspace_id/support-access/request": "support.access_withdraw",
  "POST /api/v2/workspaces/:workspace_id/support-access/requests/:request_id/approve":
    "support.access_approve",
  "POST /api/v2/workspaces/:workspace_id/support-access/requests/:request_id/deny":
    "support.access_deny",
  // Support tickets, the customer's and dembrane's side of one thread.
  "POST /api/v2/support/tickets": "support.ticket_open",
  "POST /api/v2/support/tickets/:id/messages": "support.ticket_reply",
  "POST /api/v2/support/tickets/:id/resolve": "support.ticket_resolve",
  "POST /api/v2/admin/support/tickets": "support.ticket_open",
  "POST /api/v2/admin/support/tickets/:id/messages": "support.ticket_reply",
  "POST /api/v2/admin/support/tickets/:id/resolve": "support.ticket_resolve",
  "PATCH /api/v2/admin/support/tickets/:id": "support.ticket_update",
  "POST /api/v2/admin/support/tickets/:id/place": "support.ticket_place",
  "POST /api/v2/admin/workspaces/:workspace_id/change-admin": "member.role_change",
  "POST /api/v2/admin/people/export": "person.data_export",
  "POST /api/v2/admin/people/erase": "person.erase",
  "POST /api/v2/admin/people/two-step/reset": "person.two_step_reset",

  "PATCH /api/user-settings/password": "auth.password_change",
  "POST /api/user-settings/tfa/generate": "auth.two_factor_setup",
  "POST /api/user-settings/tfa/enable": "auth.two_factor_enable",
  "POST /api/user-settings/tfa/disable": "auth.two_factor_disable",
  "PATCH /api/user-settings/name": "account.name_change",
  "DELETE /api/user-settings/account": "account.delete_request",
  "PATCH /api/v2/me": "account.update",
  "POST /api/v2/auth/register": "auth.sign_up",

  // Chats, the assistant and what it keeps.
  "POST /api/chats/:chat_id/initialize-mode": "chat.mode_set",
  "POST /api/chats/:chat_id/lock-conversations": "chat.conversations_lock",
  "POST /api/agentic/projects/:project_id/memory": "assistant.memory_save",
  "PATCH /api/agentic/memories/:memory_id": "assistant.memory_update",
  "DELETE /api/agentic/memories/:memory_id": "assistant.memory_delete",
  "DELETE /api/v2/bff/memory/:memory_id": "assistant.memory_delete",
  "POST /api/agentic/projects/:project_id/insight": "assistant.insight_save",
  "PATCH /api/agentic/insights/:insight_id": "assistant.insight_update",
  "POST /api/agentic/insights/:insight_id/dismiss": "assistant.insight_dismiss",
  "POST /api/agentic/insights/:insight_id/retract": "assistant.insight_retract",
  "POST /api/agentic/projects/:project_id/support-request": "support.help_request",
  "POST /api/agentic/projects/:project_id/tags": "project.tags_change",
  "PATCH /api/projects/:project_id/pin": "project.pin_change",
  "POST /api/v2/bff/projects/:project_id/goal": "project.goal_change",
  "POST /api/v2/projects/:project_id/portal-editor/try": "project.portal_preview",
  "POST /api/v2/workspaces/:workspace_id/project-setup/digest": "project.setup_digest",
  "POST /api/v2/workspaces/:workspace_id/project-setup/suggestions": "project.setup_suggest",
  "POST /api/v2/bff/tags/reorder": "tag.reorder",
  "POST /api/stateless/transcribe": "transcription.request",
  "PUT /api/v2/admin/projects/:project_id/webhooks/:webhook_id/target": "webhook.target_set",

  // Canvases, Popcorn and presentations.
  "POST /api/v2/bff/canvases": "canvas.create",
  "PATCH /api/v2/bff/canvases/:canvas_id": "canvas.update",
  "POST /api/agentic/projects/:project_id/canvases/:canvas_id/edit": "canvas.update",
  "POST /api/v2/bff/canvases/preview": "canvas.preview",
  "POST /api/v2/bff/canvases/:canvas_id/refresh": "canvas.refresh",
  "POST /api/agentic/projects/:project_id/canvases/:canvas_id/host-items": "canvas.item_add",
  "POST /api/agentic/projects/:project_id/canvases/:canvas_id/host-items/remove":
    "canvas.item_remove",
  "POST /api/v2/bff/canvases/:canvas_id/loop/:action": "canvas.live_change",
  "POST /api/agentic/projects/:project_id/canvases/:canvas_id/loop/:action": "canvas.live_change",
  "PATCH /api/v2/bff/canvases/:canvas_id/loop": "canvas.schedule_change",
  "POST /api/v2/bff/popcorn": "popcorn.create",
  "POST /api/v2/bff/popcorn/:popcorn_id/live": "popcorn.live_start",
  "POST /api/v2/bff/popcorn/:popcorn_id/live/stop": "popcorn.live_stop",
  "PATCH /api/v2/bff/popcorn/:popcorn_id/loop": "popcorn.live_extend",
  "POST /api/v2/bff/popcorn/:popcorn_id/loop/:action": "popcorn.live_change",
  "POST /api/v2/bff/popcorn/:popcorn_id/refresh": "popcorn.refresh",
  "POST /api/v2/bff/popcorn/:popcorn_id/rerun": "popcorn.rerun",
  "PATCH /api/v2/bff/popcorn/:popcorn_id/settings": "popcorn.settings_change",
  "POST /api/v2/admin/popcorn/demos": "popcorn.demo_create",
  "POST /api/v2/bff/present/projects/:project_id/default": "presentation.create",
  "POST /api/v2/bff/present/projects/:project_id/start": "presentation.start",
  "PATCH /api/v2/bff/present/:presentation_id/draft": "presentation.draft_change",
  "POST /api/v2/bff/present/:presentation_id/opening": "presentation.opening_change",
  "POST /api/v2/bff/present/:presentation_id/prepare/:block": "presentation.activity_prepare",
  "POST /api/v2/bff/present/:presentation_id/adopt": "presentation.results_adopt",
  "POST /api/v2/bff/present/:presentation_id/publish": "presentation.publish",
  "POST /api/v2/bff/present/:presentation_id/translate": "presentation.translate",

  // Analysis, maps, methodologies, templates and verification.
  "POST /api/v2/bff/analysis/projects/:project_id/runs": "analysis.run_start",
  "POST /api/v2/bff/analysis/runs/:run_id/cancel": "analysis.run_cancel",
  "POST /api/v2/bff/analysis/projects/:project_id/objects/:object_id/revisions":
    "analysis.item_update",
  "POST /api/v2/bff/analysis/projects/:project_id/objects/:object_id/membership":
    "analysis.item_membership_change",
  "POST /api/v2/bff/analysis/projects/:project_id/objects/:object_id/rollback":
    "analysis.item_rollback",
  "PUT /api/v2/bff/analysis/projects/:project_id/objects/:object_id/feedback":
    "analysis.feedback_save",
  "DELETE /api/v2/bff/analysis/projects/:project_id/objects/:object_id/feedback":
    "analysis.feedback_remove",
  "PUT /api/v2/bff/analysis/projects/:project_id/results/last-opened": "analysis.results_opened",
  "POST /api/v2/bff/map/projects/:project_id/generate": "map.generate",
  "POST /api/v2/bff/map/results/:result_id/groups": "map.groups_create",
  "POST /api/v2/bff/map/results/:result_id/title": "map.title_suggest",
  "POST /api/v2/bff/map/results/:result_id/fact-checks/:node_id": "map.fact_check_start",
  "DELETE /api/v2/bff/map/results/:result_id/fact-checks/:node_id": "map.fact_check_cancel",
  "POST /api/v2/bff/methodologies": "methodology.create",
  "POST /api/v2/bff/methodologies/:methodology_id/versions": "methodology.update",
  "POST /api/templates/prompt-templates": "template.create",
  "PATCH /api/templates/prompt-templates/:template_id": "template.update",
  "DELETE /api/templates/prompt-templates/:template_id": "template.delete",
  "PUT /api/templates/quick-access": "template.quick_access_change",
  "PATCH /api/templates/ai-suggestions": "template.suggestions_change",
  "POST /api/verify/topics/:project_id/custom": "verify.topic_create",
  "PATCH /api/verify/topics/:project_id/custom/:topic_key": "verify.topic_update",
  "DELETE /api/verify/topics/:project_id/custom/:topic_key": "verify.topic_delete",
  "POST /api/verify/generate": "verify.artifact_generate",
  "PUT /api/verify/artifact/:artifact_id": "verify.artifact_update",

  // A person's own account, inbox and feedback.
  "POST /api/user-settings/avatar": "account.picture_change",
  "DELETE /api/user-settings/avatar": "account.picture_remove",
  "POST /api/user-settings/whitelabel-logo": "account.brand_logo_change",
  "DELETE /api/user-settings/whitelabel-logo": "account.brand_logo_remove",
  "POST /api/v2/onboarding/answers": "onboarding.answers_save",
  "POST /api/v2/onboarding/complete": "onboarding.complete",
  "POST /api/v2/me/announcements/:id/read": "announcement.read",
  "POST /api/v2/me/announcements/:id/unread": "announcement.unread",
  "POST /api/v2/me/announcements/read-all": "announcement.read_all",
  "POST /api/v2/admin/announcements": "announcement.publish",
  "PATCH /api/v2/admin/announcements/:id": "announcement.expiry_change",
  "POST /api/v2/me/notifications/:id/read": "notification.read",
  "POST /api/v2/me/notifications/read-all": "notification.read_all",
  "POST /api/v2/feedback/reports": "feedback.report_send",
  "PUT /api/v2/feedback/responses": "feedback.rating_save",
  "DELETE /api/v2/feedback/responses/:target_type/:target_id": "feedback.rating_remove",

  // Agents connecting and what they send.
  "POST /api/mcp": "agent.request",
  "POST /api/mcp/authorize": "agent_access.authorize_request",
  "POST /api/mcp/register": "agent_access.app_register",
  "POST /api/mcp/token": "agent_access.token_issue",
  "POST /api/mcp/revoke": "agent_access.token_revoke",
  "POST /api/v2/agent/issues": "agent.report_issue",
  "POST /api/v2/agent/tool-requests": "agent.request_tool",

  // Workspace logo, handover and usage.
  "POST /api/v2/workspaces/:workspace_id/logo": "workspace.logo_change",
  "DELETE /api/v2/workspaces/:workspace_id/logo": "workspace.logo_remove",
  "POST /api/v2/workspaces/:workspace_id/handoff/initiate": "workspace.handoff_initiate",
  "POST /api/v2/workspaces/:workspace_id/handoff/accept": "workspace.handoff_accept",
  "POST /api/v2/workspaces/:workspace_id/handoff/cancel": "workspace.handoff_cancel",
  "POST /api/v2/admin/workspaces/:workspace_id/reset-usage": "workspace.usage_reset",
  "PATCH /api/v2/admin/orgs/:org_id/partner": "org.partner_change",

  // Billing, pricing and training.
  "POST /api/v2/billing-accounts/:account_id/cancel": "billing.subscription_cancel",
  "POST /api/v2/billing-accounts/:account_id/resume": "billing.subscription_resume",
  "POST /api/v2/billing-accounts/:account_id/checkout": "billing.checkout_start",
  "POST /api/v2/billing-accounts/:account_id/payment-method/checkout":
    "billing.payment_method_change",
  "POST /api/v2/billing-accounts/:account_id/retry-charge": "billing.charge_retry",
  "POST /api/v2/billing-accounts/:account_id/sync": "billing.payment_status_refresh",
  "PUT /api/v2/billing-accounts/:account_id/billing-details": "billing.details_change",
  "POST /api/v2/billing/mollie/webhook": "billing.provider_notice",
  "PATCH /api/v2/admin/billing-accounts/:account_id/discount": "billing.discount_change",
  "PATCH /api/v2/admin/workspaces/:workspace_id/discount": "billing.discount_change",
  "POST /api/v2/admin/billing-accounts/:account_id/grant-trial": "billing.trial_grant",
  "POST /api/v2/admin/billing-accounts/:account_id/issue-invoice": "billing.invoice_issue",
  "POST /api/v2/admin/billing-accounts/:account_id/mark-invoice-paid": "billing.invoice_mark_paid",
  "POST /api/v2/admin/billing-accounts/:account_id/issue-payment-link":
    "billing.payment_link_issue",
  "POST /api/v2/admin/billing-accounts/:account_id/set-managed": "billing.managed_set",
  "POST /api/v2/admin/billing-accounts/:account_id/set-saas": "billing.self_service_set",
  "POST /api/v2/admin/billing-accounts/:account_id/account-manager":
    "billing.account_manager_assign",
  "DELETE /api/v2/admin/billing-accounts/:account_id/account-manager":
    "billing.account_manager_remove",
  "PUT /api/v2/admin/billing-accounts/:account_id/ai-budget": "billing.ai_budget_set",
  "DELETE /api/v2/admin/billing-accounts/:account_id/ai-budget": "billing.ai_budget_remove",
  "PUT /api/v2/admin/free-limits/:key": "billing.free_limit_change",
  "POST /api/v2/pricing-configurations": "pricing.configuration_save",
  "POST /api/v2/pricing-configurations/site": "pricing.site_request",
  "POST /api/v2/training/orgs/:org_id/request": "training.request",
  "POST /api/v2/admin/trainings": "training.create",
  "PATCH /api/v2/admin/trainings/:training_id": "training.update",
  "POST /api/v2/admin/trainings/:training_id/complete": "training.complete",
  "PATCH /api/v2/admin/licenses/:license_id": "training.license_update",
  "POST /api/v2/admin/licenses/:license_id/revoke": "training.license_revoke",

  // The customer account: what the customer does.
  "PUT /api/v2/orgs/:orgId/account/billing": "customer.billing_change",
  "POST /api/v2/orgs/:orgId/account/peppol-lookup": "customer.peppol_lookup",
  "POST /api/v2/orgs/:orgId/account/booking": "customer.booking_record",
  "POST /api/v2/orgs/:orgId/account/tasks/:taskId/submit": "customer.task_submit",
  "POST /api/v2/orgs/:orgId/account/tasks/:taskId/who-signs": "customer.signer_answer",
  "POST /api/v2/orgs/:orgId/account/tickets": "customer.ticket_open",
  "POST /api/v2/orgs/:orgId/account/tickets/:ticketId/messages": "customer.ticket_reply",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/view": "customer.document_view",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/sign": "customer.document_sign",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/decline": "customer.document_decline",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/signer": "customer.signer_name",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/signer/remind": "customer.signer_remind",
  "POST /api/v2/orgs/:orgId/account/documents/:docId/invite/accept":
    "customer.signer_invite_accept",
  "POST /api/v2/orgs/:orgId/account/room/invite/accept": "customer.room_invite_accept",
  "POST /api/v2/orgs/:orgId/account/room/people": "customer.room_person_add",
  "POST /api/v2/orgs/:orgId/account/room/people/:personId/remove": "customer.room_person_remove",
  "POST /api/v2/orgs/:orgId/account/room/me/labels": "customer.room_roles_change",
  "POST /api/v2/orgs/:orgId/account/room/hints/:label/dismiss": "customer.hint_dismiss",
  "POST /api/v2/orgs/:orgId/account/tutorial-opened": "customer.tutorial_open",

  // The customer account: what staff do.
  "POST /api/v2/admin/accounts": "customer.create",
  "PATCH /api/v2/admin/accounts/:orgId": "customer.update",
  "POST /api/v2/admin/accounts/:orgId/enable": "customer.enable",
  "POST /api/v2/admin/accounts/:orgId/messages": "customer.message_send",
  "POST /api/v2/admin/accounts/:orgId/onboarding": "customer.onboarding_add",
  "POST /api/v2/admin/accounts/:orgId/tasks": "customer.task_create",
  "POST /api/v2/admin/accounts/:orgId/tasks/:taskId/review": "customer.task_review",
  "POST /api/v2/admin/accounts/:orgId/tickets": "customer.ticket_open_for",
  "POST /api/v2/admin/accounts/:orgId/tickets/:ticketId/messages": "customer.ticket_answer",
  "POST /api/v2/admin/accounts/:orgId/tickets/:ticketId/close": "customer.ticket_close",
  "POST /api/v2/admin/accounts/:orgId/offers": "customer.offer_add",
  "PUT /api/v2/admin/accounts/:orgId/offers/:docId": "customer.offer_update",
  "POST /api/v2/admin/accounts/:orgId/offers/:docId/annexes": "customer.offer_annex_add",
  "POST /api/v2/admin/accounts/:orgId/offers/:docId/annexes/:number/remove":
    "customer.offer_annex_remove",
  "PUT /api/v2/admin/accounts/offer-templates/:template/:language":
    "customer.offer_template_change",
  "POST /api/v2/admin/accounts/offer-templates/:template/:language/reset":
    "customer.offer_template_reset",
  "PUT /api/v2/admin/accounts/:orgId/invoices/:exactId": "customer.invoice_save",
  "POST /api/v2/admin/accounts/:orgId/documents": "customer.document_add",
  "PUT /api/v2/admin/accounts/:orgId/documents/:docId/fields": "customer.document_fields_set",
  "POST /api/v2/admin/accounts/:orgId/documents/:docId/send": "customer.document_send",
  "POST /api/v2/admin/accounts/:orgId/documents/:docId/countersign":
    "customer.document_countersign",
  "POST /api/v2/admin/accounts/:orgId/documents/:docId/void": "customer.document_void",
  "POST /api/v2/admin/accounts/:orgId/documents/:docId/accepted-outside":
    "customer.document_accept_outside",
  "POST /api/v2/admin/accounts/:orgId/documents/:docId/signer": "customer.signer_set",
  "POST /api/v2/admin/accounts/demos/check": "customer.demo_check",
  "POST /api/v2/admin/accounts/demos": "customer.demo_create",
  "POST /api/v2/admin/accounts/demos/:demoId/publish": "customer.demo_publish",
  "POST /api/v2/admin/accounts/demos/:demoId/unpublish": "customer.demo_unpublish",
  "POST /api/v2/admin/accounts/demos/:demoId/retry": "customer.demo_retry",
};

export interface BodyAction {
  readonly field: string;
  /** A yes or no the field has to say; without it, any value that is filled counts. */
  readonly is?: boolean;
  readonly action: string;
}

/**
 * Routes that do more than one thing under the same pattern: the body field that says
 * which, and the name the entry takes then. The first that applies wins.
 */
export const BODY_ACTIONS: Readonly<Record<string, readonly BodyAction[]>> = {
  "PUT /api/v2/orgs/:org_id/two-step": [
    { field: "required", is: false, action: "two_step.require_stop" },
  ],
  "PUT /api/v2/orgs/:org_id/two-step/providers/:provider": [
    { field: "confirmed", is: false, action: "two_step.provider_unconfirm" },
  ],
  "PATCH /api/v2/workspaces/:workspace_id/members/:membership_id": [
    { field: "custom_role_id", action: "role.assign" },
  ],
  "PUT /api/v2/orgs/:org_id/sign-in/enforce": [
    { field: "enforced", is: false, action: "sso.require_stop" },
    { field: "enforced", is: true, action: "sso.require" },
    { field: "owners_keep_password", action: "sso.owner_backup_change" },
  ],
};

/**
 * Routes that answer a request they could not do with a success status: whether this
 * answer says it was not done.
 */
export const FAILED_ANSWERS: Readonly<Record<string, (answer: unknown) => boolean>> = {
  "POST /api/v2/orgs/:org_id/sign-in/domains/:domain_id/verify": (answer) =>
    (answer as { check?: { result?: unknown } } | null)?.check?.result !== "verified",
};

/** A deleted item as restoring and destroying name it. */
const DELETED_ITEM: BodyObject = {
  id: "id",
  type: { field: "type", of: ["conversation", "project"] },
};

/**
 * Routes whose body names the thing acted on, where the path only says where it is. The
 * entry names that thing.
 */
export const BODY_OBJECTS: Readonly<Record<string, BodyObject>> = {
  "POST /api/v2/workspaces/:workspace_id/deletion/restore": DELETED_ITEM,
  "POST /api/v2/workspaces/:workspace_id/deletion/destroy": DELETED_ITEM,
  "POST /api/v2/workspaces/:workspace_id/deletion/restore-batch": {
    id: "batch_id",
    type: "deletion_batch",
  },
};

/**
 * Routes that change a setting an organisation has one of: the entry names that setting
 * rather than the organisation.
 */
export const SETTING_OBJECTS: Readonly<Record<string, string>> = {
  "PUT /api/v2/orgs/:org_id/session-policy": "session_policy",
  "PUT /api/v2/orgs/:org_id/two-step": "two_step_policy",
  "PUT /api/v2/orgs/:org_id/two-step/providers/:provider": "two_step_policy",
  "PUT /api/v2/orgs/:org_id/sign-in": "sso_connection",
  "DELETE /api/v2/orgs/:org_id/sign-in": "sso_connection",
  "POST /api/v2/orgs/:org_id/sign-in/remove": "sso_connection",
  "PUT /api/v2/orgs/:org_id/sign-in/enforce": "sso_connection",
  "DELETE /api/v2/orgs/:org_id/sign-in/setup": "sso_connection",
  "POST /api/v2/orgs/:org_id/sign-in/setup/link": "sso_connection",
  "DELETE /api/v2/orgs/:org_id/sign-in/setup/link": "sso_connection",
  "POST /api/v2/admin/orgs/:org_id/sign-in/stop-requiring": "sso_connection",
};

/** Sign-in and account routes of the sign-in library, by the path under /api/auth. */
export const AUTH_ACTIONS: Readonly<Record<string, string>> = {
  "/sign-in/email": "auth.sign_in",
  "/sign-in/email-otp": "auth.sign_in",
  "/sign-in/social": "auth.sign_in_start",
  "/org-sign-in/callback": "auth.sso_sign_in",
  "/sign-up/email": "auth.sign_up",
  "/sign-out": "auth.sign_out",
  "/email-otp/send-verification-otp": "auth.sign_in_code_request",
  "/request-password-reset": "auth.password_reset_request",
  "/forget-password": "auth.password_reset_request",
  "/reset-password": "auth.password_reset",
  "/change-password": "auth.password_change",
  "/change-email": "auth.email_change",
  "/verify-email": "auth.email_verify",
  "/two-factor/enable": "auth.two_factor_enable",
  "/two-factor/disable": "auth.two_factor_disable",
  "/two-factor/verify-totp": "auth.two_factor_check",
  "/two-factor/verify-otp": "auth.two_factor_check",
  "/two-factor/verify-backup-code": "auth.two_factor_check",
  "/revoke-session": "auth.session_revoke",
  "/revoke-sessions": "auth.session_revoke",
  "/revoke-other-sessions": "auth.session_revoke",
  "/other-sessions/replace": "auth.session_replace",
  "/delete-user": "account.delete",
  "/email-otp/change-email": "auth.email_change",
  "/email-otp/check-verification-otp": "auth.sign_in_code_check",
  "/email-otp/request-email-change": "auth.email_change_request",
  "/email-otp/request-password-reset": "auth.password_reset_request",
  "/email-otp/reset-password": "auth.password_reset",
  "/email-otp/verify-email": "auth.email_verify",
  "/forget-password/email-otp": "auth.password_reset_request",
  "/get-access-token": "auth.provider_token_read",
  "/get-session": "auth.session_check",
  "/link-social": "auth.provider_link",
  "/other-sessions/replace-device": "auth.session_replace",
  "/refresh-token": "auth.provider_token_refresh",
  "/send-verification-email": "auth.verification_email_request",
  "/two-factor/generate-backup-codes": "auth.backup_codes_create",
  "/two-factor/get-totp-uri": "auth.two_factor_setup",
  "/two-factor/send-otp": "auth.two_factor_code_request",
  "/unlink-account": "auth.provider_unlink",
  "/update-session": "auth.session_update",
  "/update-user": "account.update",
  "/verify-password": "auth.password_check",
};

/** Sign-in routes that are not recorded, by the path under /api/auth. */
export const AUTH_EXCLUDED: Readonly<Record<string, string>> = {
  "/org-sign-in/discover": "asks only how an address's domain signs in",
  "/org-sign-in/start": "sends the browser to Microsoft; the callback records what came of it",
};

type Query = Readonly<Record<string, string>>;

export interface ReadRule {
  readonly action: string;
  /**
   * Screens ask for the same content again while it stays open. Repeats by the same person
   * from the same address within READ_REPEAT_MS are one entry.
   */
  readonly repeats?: boolean;
  /** Recorded only when someone is signed in: without an account it is a participant's own. */
  readonly signedInOnly?: boolean;
  /** Whether this request returns the content, judged by its query. */
  readonly when?: (query: Query) => boolean;
  /**
   * A read that can also carry what was said. It is a transcript view when the query asks
   * for that text, or when this field of the answer holds some.
   */
  readonly transcript?: { readonly asked: (query: Query) => boolean; readonly field?: string };
}

export const READ_REPEAT_MS = 10 * 60_000;

const flagField = p.bool();
/** The routes' own reading of a yes or no, so no accepted spelling is missed. */
const flag = (v: unknown) =>
  v === undefined || v === null ? undefined : flagField.parse(v, [], []);
const asks = (v: string | undefined) => flag(v) === true;

/** The name a body gives its entry; null when none of the route's rules applies. */
export function bodyAction(body: unknown, rules: readonly BodyAction[]): string | null {
  const sent = (body ?? {}) as Record<string, unknown>;
  const applies = ({ field, is }: BodyAction) => {
    const v = sent[field];
    if (is !== undefined) return flag(v) === is;
    return typeof v === "boolean" || (typeof v === "string" && v !== "");
  };
  return rules.find(applies)?.action ?? null;
}

/** A `fields` list as the conversation routes split it. */
const names = (v: string | undefined) => (v ?? "").split(",").map((f) => f.trim());

/** Chunk fields that hold what was said. A chunk read naming no fields returns it too. */
const CHUNK_TEXT = new Set(["*", "transcript", "raw_transcript", "segments", "diarization"]);
const CONVERSATION_TEXT = new Set(["*", "merged_transcript"]);
/** What makes a conversation list a read of what was said. */
const LISTED = new Set([...CONVERSATION_TEXT, "summary"]);

/**
 * Reads that answer with what participants said or anything made from it, and exports.
 * A new read belongs here or in UNRECORDED_READS.
 */
export const AUDITED_READS: Readonly<Record<string, ReadRule>> = {
  "GET /api/v2/bff/conversations/:conversation_id/chunks": {
    action: "transcript.view",
    repeats: true,
    when: (q) => !q.fields || names(q.fields).some((f) => CHUNK_TEXT.has(f)),
  },
  "GET /api/v2/bff/conversations/:conversation_id/final-transcript": {
    action: "transcript.view",
    repeats: true,
  },
  // Always answers with the whole conversation, its summary included.
  "GET /api/v2/bff/conversations/:conversation_id": {
    action: "conversation.summary_view",
    repeats: true,
    transcript: { asked: (q) => asks(q.include_chunks), field: "merged_transcript" },
  },
  // Names no fields, or their summary: the answer carries summaries.
  "GET /api/v2/bff/conversations": {
    action: "conversation.summary_view",
    repeats: true,
    when: (q) => !q.fields || asks(q.include_chunks) || names(q.fields).some((f) => LISTED.has(f)),
    transcript: {
      asked: (q) => asks(q.include_chunks) || names(q.fields).some((f) => CONVERSATION_TEXT.has(f)),
    },
  },
  // Participants' names or conversations' titles, without what was said in them.
  "GET /api/v2/bff/conversations/live": { action: "conversation.list_view", repeats: true },
  "GET /api/v2/projects/:project_id/conversation-usage": {
    action: "conversation.list_view",
    repeats: true,
  },
  // The portal's own view of a conversation, which answers with what was said.
  "GET /api/participant/projects/:project_id/conversations/:conversation_id/chunks": {
    action: "transcript.view",
    repeats: true,
    signedInOnly: true,
  },
  "GET /api/chats/:chat_id/context": { action: "chat.view", repeats: true },
  "GET /api/v2/bff/chat-messages": { action: "chat.view", repeats: true },
  "GET /api/agentic/chats/:chat_id/messages": { action: "chat.view", repeats: true },
  "GET /api/agentic/runs/:run_id/events": { action: "chat.view", repeats: true },
  "GET /api/home/search": { action: "transcript.search", repeats: true },
  "GET /api/agentic/projects/:project_id/conversations": {
    action: "conversation.summary_view",
    repeats: true,
    transcript: { asked: (q) => Boolean(q.transcript_query) },
  },
  "GET /api/agentic/projects/:project_id/focused-conversations": {
    action: "conversation.summary_view",
    repeats: true,
  },
  // The live monitor carries the latest words of each recording.
  "GET /api/agentic/projects/:project_id/monitor": { action: "transcript.view", repeats: true },
  "GET /api/v2/bff/conversations/monitor": { action: "transcript.view", repeats: true },
  "GET /api/v2/bff/conversations/monitor/stream": { action: "transcript.view", repeats: true },
  "GET /api/agentic/runs/:run_id": { action: "chat.view", repeats: true },
  "GET /api/agentic/chats/:project_chat_id/latest-run": { action: "chat.view", repeats: true },
  "GET /api/chats/:chat_id/suggestions": { action: "chat.view", repeats: true },
  "GET /api/agentic/projects/:project_id/insights": { action: "assistant.view", repeats: true },
  "GET /api/agentic/projects/:project_id/memory": { action: "assistant.view", repeats: true },
  "GET /api/v2/bff/memory/project/:project_id": { action: "assistant.view", repeats: true },
  "GET /api/v2/bff/memory/workspace/:workspace_id": { action: "assistant.view", repeats: true },
  "GET /api/v2/bff/canvases/:canvas_id": { action: "canvas.view", repeats: true },
  "GET /api/v2/bff/canvases/:canvas_id/generations": { action: "canvas.view", repeats: true },
  "GET /api/agentic/projects/:project_id/canvases/:canvas_id": {
    action: "canvas.view",
    repeats: true,
  },
  "GET /api/agentic/projects/:project_id/canvases/:canvas_id/history": {
    action: "canvas.view",
    repeats: true,
  },
  "GET /api/v2/bff/popcorn/:popcorn_id/view/data/bundle.json": {
    action: "popcorn.view",
    repeats: true,
  },
  "GET /api/v2/popcorn/public/:token/data/bundle.json": { action: "popcorn.view", repeats: true },
  "GET /api/v2/popcorn/public/:token/audience": { action: "popcorn.view", repeats: true },
  "GET /api/v2/popcorn/public/:token/map": { action: "popcorn.view", repeats: true },
  "GET /api/v2/bff/present/:presentation_id/audience": {
    action: "presentation.view",
    repeats: true,
  },
  "GET /api/v2/bff/present/:presentation_id/map": { action: "presentation.view", repeats: true },
  "GET /api/v2/bff/present/:presentation_id/draft/audience": {
    action: "presentation.view",
    repeats: true,
  },
  "GET /api/v2/bff/present/:presentation_id/draft/map": {
    action: "presentation.view",
    repeats: true,
  },
  "GET /api/v2/bff/present/:presentation_id/deck/data/bundle.json": {
    action: "presentation.view",
    repeats: true,
  },
  "GET /api/v2/bff/present/:presentation_id/draft/deck/data/bundle.json": {
    action: "presentation.view",
    repeats: true,
  },
  "GET /api/v2/bff/map/projects/:project_id": { action: "map.view", repeats: true },
  "GET /api/v2/bff/map/projects/:project_id/graph": { action: "map.view", repeats: true },
  "GET /api/v2/bff/map/results/:result_id/groups": { action: "map.view", repeats: true },
  "GET /api/v2/bff/map/results/:result_id/fact-checks": { action: "map.view", repeats: true },
  "GET /api/v2/bff/analysis/runs/:run_id": { action: "analysis.view", repeats: true },
  "GET /api/v2/bff/analysis/projects/:project_id/runs": { action: "analysis.view", repeats: true },
  "GET /api/v2/bff/analysis/projects/:project_id/objects": {
    action: "analysis.view",
    repeats: true,
  },
  "GET /api/v2/bff/analysis/projects/:project_id/objects/:object_id/revisions": {
    action: "analysis.view",
    repeats: true,
  },
  "GET /api/v2/bff/analysis/snapshots/:snapshot_id/revisions/:revision_id/lineage": {
    action: "analysis.view",
    repeats: true,
  },
  "GET /api/verify/artifacts/:conversation_id": { action: "verify.view", repeats: true },
  "GET /api/verify/artifact/:artifact_id": { action: "verify.view", repeats: true },
  "GET /api/v2/support/tickets": { action: "support.ticket_view", repeats: true },
  "GET /api/v2/admin/support/tickets": { action: "support.ticket_view", repeats: true },
  "GET /api/v2/support/tickets/:id": { action: "support.ticket_view", repeats: true },
  "GET /api/v2/support/tickets/:id/messages/:messageId/attachments/:index": {
    action: "support.ticket_view",
    repeats: true,
  },
  "GET /api/v2/admin/support/tickets/:id": { action: "support.ticket_view", repeats: true },
  "GET /api/v2/admin/support/tickets/:id/messages/:messageId/attachments/:index": {
    action: "support.ticket_view",
    repeats: true,
  },
  "GET /api/conversations/:conversation_id/transcript": { action: "transcript.download" },
  "GET /api/projects/:project_id/transcripts": { action: "transcript.export" },
  "GET /api/conversations/:conversation_id/content": { action: "audio.download", repeats: true },
  "GET /api/conversations/:conversation_id/chunks/:chunk_id/content": {
    action: "audio.download",
    repeats: true,
  },
  "GET /api/conversations/:conversation_id/emails": { action: "participant.email_export" },
  "GET /api/projects/:project_id/reports/:report_id/detail": {
    action: "report.view",
    repeats: true,
  },
  "GET /api/agentic/projects/:project_id/reports/:report_id": {
    action: "report.view",
    repeats: true,
  },
  "GET /api/participant/:project_id/report/:report_id/detail": {
    action: "report.view",
    repeats: true,
  },
  "GET /api/user-settings/audit-logs/export": { action: "audit.export" },
  "GET /api/v2/workspaces/:workspace_id/deletion/log.csv": { action: "deletion.log_export" },
  "GET /api/v2/orgs/:org_id/deletion/log.csv": { action: "deletion.log_export" },
  "GET /api/v2/workspaces/:workspace_id/deletion/batches/:batch_id/statement.pdf": {
    action: "deletion.statement_download",
  },
  "GET /api/v2/orgs/:org_id/deletion/batches/:batch_id/statement.pdf": {
    action: "deletion.statement_download",
  },
  "GET /api/v2/orgs/:org_id/access-report/people.csv": { action: "access_report.export" },
  "GET /api/v2/orgs/:org_id/access-report/permissions.csv": { action: "access_report.export" },
  "GET /api/v2/orgs/:org_id/access-report/invitations.csv": { action: "access_report.export" },
  "GET /api/v2/orgs/:org_id/access-report/agents.csv": { action: "access_report.export" },
  "GET /api/v2/orgs/:org_id/access-report/webhooks.csv": { action: "access_report.export" },
  "GET /api/v2/billing-accounts/:account_id/invoices/:invoice_id/pdf": {
    action: "invoice.download",
  },
  "GET /api/v2/orgs/:orgId/account/documents/:docId/file": { action: "document.download" },
  "GET /api/v2/orgs/:orgId/account/documents/:docId/signed.pdf": { action: "document.download" },
  "GET /api/v2/admin/accounts/:orgId/documents/:docId/file": { action: "document.download" },
  "GET /api/v2/admin/accounts/:orgId/documents/:docId/signed.pdf": { action: "document.download" },
  "GET /api/v2/admin/accounts/:orgId/documents/:docId/evidence": { action: "document.download" },
  "GET /api/v2/feedback/attachments/:report_id/:filename": {
    action: "feedback.attachment_download",
  },
};

/**
 * Reads that answer with nothing anyone said: names, settings, counts and the like, by why.
 * Agent and sign-in routes are recorded from what they do, not listed.
 */
export const UNRECORDED_READS: Readonly<Record<string, readonly string[]>> = {
  "service health, public configuration and agent sign-in discovery": [
    "GET /.well-known/oauth-authorization-server/api/mcp",
    "GET /.well-known/oauth-protected-resource/api/mcp",
    "GET /api/conversations/health/stream",
    "GET /api/health",
    "GET /config.json",
    "GET /health",
    "GET /ready",
    "GET /ready/worker",
  ],
  "names and settings of workspaces, projects and their tools": [
    "GET /api/agentic/projects/:project_id/canvases",
    "GET /api/agentic/projects/:project_id/chats",
    "GET /api/agentic/projects/:project_id/chats/:chat_id/canvas-activity",
    "GET /api/agentic/projects/:project_id/dismissed-insights",
    "GET /api/agentic/projects/:project_id/goal",
    "GET /api/agentic/projects/:project_id/methodologies",
    "GET /api/agentic/projects/:project_id/reports",
    "GET /api/agentic/projects/:project_id/settings",
    "GET /api/projects/:project_id/reports",
    "GET /api/projects/:project_id/reports/latest",
    "GET /api/projects/:project_id/webhooks",
    "GET /api/projects/:project_id/webhooks/copyable",
    "GET /api/templates/prompt-templates",
    "GET /api/v2/bff/canvases",
    "GET /api/v2/bff/chats",
    "GET /api/v2/bff/chats/:chat_id",
    "GET /api/v2/bff/conversation-project-tags",
    "GET /api/v2/bff/methodologies",
    "GET /api/v2/bff/methodologies/:methodology_id",
    "GET /api/v2/bff/popcorn",
    "GET /api/v2/bff/popcorn/:popcorn_id",
    "GET /api/v2/bff/popcorn/:popcorn_id/versions",
    "GET /api/v2/bff/present/:presentation_id/draft",
    "GET /api/v2/bff/present/projects/:project_id",
    "GET /api/v2/bff/projects",
    "GET /api/v2/bff/projects/:project_id/goal",
    "GET /api/v2/bff/tags",
    "GET /api/v2/orgs",
    "GET /api/v2/orgs/:org_id",
    "GET /api/v2/orgs/:org_id/ai-providers",
    "GET /api/v2/orgs/:org_id/discoverable-workspaces",
    "GET /api/v2/orgs/:org_id/projects",
    "GET /api/v2/orgs/:org_id/workspaces",
    "GET /api/v2/project-templates",
    "GET /api/v2/projects/:project_id",
    "GET /api/v2/projects/:project_id/ai-provider",
    "GET /api/v2/projects/:project_id/bff",
    "GET /api/v2/projects/:project_id/recording",
    "GET /api/v2/workspaces",
    "GET /api/v2/workspaces/:workspace_id/projects",
    "GET /api/v2/workspaces/:workspace_id/settings",
  ],
  "pictures, and page shells that fetch their data from another route": [
    "GET /api/assets/:file_id",
    "GET /api/v2/bff/popcorn/:popcorn_id/view/",
    "GET /api/v2/bff/popcorn/:popcorn_id/view/flow/",
    "GET /api/v2/bff/popcorn/:popcorn_id/view/illustrations/:file",
    "GET /api/v2/bff/popcorn/:popcorn_id/view/logo.png",
    "GET /api/v2/bff/present/:presentation_id/deck/",
    "GET /api/v2/bff/present/:presentation_id/deck/illustrations/:file",
    "GET /api/v2/bff/present/:presentation_id/deck/logo.png",
    "GET /api/v2/bff/present/:presentation_id/draft/deck/",
    "GET /api/v2/bff/present/:presentation_id/draft/deck/illustrations/:file",
    "GET /api/v2/bff/present/:presentation_id/draft/deck/logo.png",
    "GET /api/v2/popcorn/public/:token",
    "GET /api/v2/popcorn/public/:token/",
    "GET /api/v2/popcorn/public/:token/illustrations/:file",
    "GET /api/v2/popcorn/public/:token/logo.png",
  ],
  "counts and progress": [
    "GET /api/conversations/:conversation_id/counts",
    "GET /api/conversations/:conversation_id/token-count",
    "GET /api/participant/:project_id/report/views",
    "GET /api/projects/:project_id/participants/count",
    "GET /api/projects/:project_id/reports/:report_id/needs-update",
    "GET /api/projects/:project_id/reports/:report_id/progress",
    "GET /api/projects/:project_id/reports/:report_id/views",
    "GET /api/stats/",
    "GET /api/v2/bff/analysis/projects/:project_id/results/last-opened",
    "GET /api/v2/bff/analysis/recipes",
    "GET /api/v2/bff/conversations/:conversation_id/chunk-count",
    "GET /api/v2/bff/conversations/count",
    "GET /api/v2/bff/conversations/remaining-count",
    "GET /api/v2/bff/present/:presentation_id/updates",
    "GET /api/v2/bff/reports/:report_id/timeline",
    "GET /api/v2/me/notifications/unread-count",
    "GET /api/v2/orgs/:org_id/usage",
    "GET /api/v2/workspaces/:workspaceId/seat-estimate",
    "GET /api/v2/workspaces/:workspace_id/free-allowance",
    "GET /api/v2/workspaces/:workspace_id/usage",
  ],
  "a participant's own conversation and published report links, in the portal": [
    "GET /api/participant/:project_id/report/latest",
    "GET /api/participant/projects/:project_id",
    "GET /api/participant/projects/:project_id/conversations/:conversation_id",
    "GET /api/participant/projects/:project_id/conversations/:conversation_id/replies",
    "GET /api/participant/report/unsubscribe/eligibility",
    "GET /api/verify/topics/:project_id",
  ],
  "people, roles, invitations, sign-in rules and agent connections": [
    "GET /api/templates/quick-access",
    "GET /api/v2/agent-access/authorize-requests/:id",
    "GET /api/v2/agent-access/grants",
    "GET /api/v2/agent-access/organisations",
    "GET /api/v2/agent-access/organisations/:org/grants",
    "GET /api/v2/agent-access/servers",
    "GET /api/v2/auth/invite-status",
    "GET /api/v2/orgs/:org_id/access-report",
    "GET /api/v2/orgs/:org_id/members",
    "GET /api/v2/orgs/:org_id/pending-invites",
    "GET /api/v2/orgs/:org_id/roles",
    "GET /api/v2/orgs/:org_id/session-policy",
    "GET /api/v2/orgs/:org_id/sign-in",
    "GET /api/v2/orgs/:org_id/sign-in/impact",
    "GET /api/v2/orgs/:org_id/two-step",
    "GET /api/v2/projects/:project_id/invites",
    "GET /api/v2/projects/:project_id/members",
    "GET /api/v2/workspaces/:workspace_id/access-requests",
    "GET /api/v2/workspaces/:workspace_id/support-access/requests",
  ],
  "the audit trail and the records of deletion": [
    "GET /api/user-settings/audit-logs",
    "GET /api/user-settings/audit-logs/options",
    "GET /api/v2/agent-access/audit",
    "GET /api/v2/orgs/:org_id/audit-retention",
    "GET /api/v2/orgs/:org_id/audit-retention/preview",
    "GET /api/v2/orgs/:org_id/deletion/log",
    "GET /api/v2/orgs/:org_id/deletion/settings",
    "GET /api/v2/orgs/:org_id/deletion/settings/preview",
    "GET /api/v2/orgs/:org_id/deletion/workspaces",
    "GET /api/v2/projects/:project_id/audio",
    "GET /api/v2/projects/:project_id/deletion-notices",
    "GET /api/v2/workspaces/:workspace_id/deletion/bulk/options",
    "GET /api/v2/workspaces/:workspace_id/deletion/log",
    "GET /api/v2/workspaces/:workspace_id/deletion/recently-deleted",
    "GET /api/v2/workspaces/:workspace_id/deletion/settings",
  ],
  "what the assistant remembers about the reader, which nobody else can read": [
    "GET /api/v2/bff/memory/user",
  ],
  "the person's own account and inbox": [
    "GET /api/user-settings/me",
    "GET /api/v2/me",
    "GET /api/v2/me/announcements",
    "GET /api/v2/me/invites",
    "GET /api/v2/me/invites/by-hash",
    "GET /api/v2/me/notifications",
    "GET /api/v2/me/session",
    "GET /api/v2/me/two-step",
  ],
  "billing, offers, signing and training": [
    "GET /api/v2/account/signing-requests",
    "GET /api/v2/account/tasks-summary",
    "GET /api/v2/billing-accounts/:account_id/billing-details",
    "GET /api/v2/billing-accounts/:account_id/estimate",
    "GET /api/v2/billing-accounts/:account_id/invoices",
    "GET /api/v2/billing-accounts/:account_id/overview",
    "GET /api/v2/orgs/:orgId/account",
    "GET /api/v2/orgs/:orgId/account/billing",
    "GET /api/v2/orgs/:orgId/account/documents/:docId",
    "GET /api/v2/orgs/:orgId/account/documents/:docId/invite",
    "GET /api/v2/orgs/:orgId/account/documents/:docId/legal/:kind",
    "GET /api/v2/orgs/:orgId/account/room",
    "GET /api/v2/orgs/:orgId/account/room/invite",
    "GET /api/v2/orgs/:org_id/billing",
    "GET /api/v2/orgs/:org_id/referral-ledger",
    "GET /api/v2/training/catalog",
    "GET /api/v2/training/licenses/me",
    "GET /api/v2/training/orgs/:org_id/roster",
    "GET /api/v2/workspaces/:workspace_id/tier/preview-downgrade",
    "GET /api/v2/workspaces/tier-capacities",
  ],
  "dembrane staff screens about accounts and operations": [
    "GET /api/v2/admin/accounts",
    "GET /api/v2/admin/accounts/:orgId",
    "GET /api/v2/admin/accounts/:orgId/documents/:docId",
    "GET /api/v2/admin/accounts/:orgId/documents/:docId/fields",
    "GET /api/v2/admin/accounts/:orgId/room",
    "GET /api/v2/admin/accounts/offer-templates",
    "GET /api/v2/admin/ai-costs",
    "GET /api/v2/admin/at-risk",
    "GET /api/v2/admin/billing-rollup",
    "GET /api/v2/admin/external-led-orgs",
    "GET /api/v2/admin/free-limits",
    "GET /api/v2/admin/orgs/:org_id/ai-providers",
    "GET /api/v2/admin/orgs/:org_id/workspaces",
    "GET /api/v2/admin/payments",
    "GET /api/v2/admin/pricing-configurations",
    "GET /api/v2/admin/referral-ledger",
    "GET /api/v2/admin/support/metrics",
    "GET /api/v2/admin/support/people",
    "GET /api/v2/admin/support/people/:userId/workspaces",
    "GET /api/v2/admin/support/staff",
    "GET /api/v2/admin/trainings",
    "GET /api/v2/admin/trainings/:training_id/licenses",
    "GET /api/v2/admin/trainings/orgs/:org_id/roster",
    "GET /api/v2/admin/workspaces/:workspace_id/join-support",
    "GET /api/v2/admin/workspaces/:workspace_id/members",
    "GET /api/v2/admin/workspaces/:workspace_id/support-access/request",
  ],
  "invented sample and demo content": [
    "GET /api/v2/admin/accounts/demos",
    "GET /api/v2/admin/accounts/demos/:demoId",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language/",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language/data/bundle.json",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language/events",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language/illustrations/:file",
    "GET /api/v2/admin/accounts/demos/:demoId/deck/:language/logo.png",
    "GET /api/v2/bff/popcorn/sample/view/",
    "GET /api/v2/bff/popcorn/sample/view/data/bundle.json",
    "GET /api/v2/bff/popcorn/sample/view/illustrations/:file",
    "GET /api/v2/bff/popcorn/sample/view/logo.png",
  ],
  "live-update signals that carry ids only": [
    "GET /api/v2/bff/canvases/:canvas_id/events",
    "GET /api/v2/bff/map/projects/:project_id/events",
    "GET /api/v2/bff/popcorn/:popcorn_id/events",
    "GET /api/v2/bff/popcorn/:popcorn_id/view/events",
    "GET /api/v2/bff/present/:presentation_id/deck/events",
    "GET /api/v2/bff/present/:presentation_id/draft/deck/events",
    "GET /api/v2/popcorn/public/:token/events",
    "GET /api/v2/workspaces/:workspace_id/support-access/events",
  ],
  "ticket subjects and dembrane's own feedback": [
    "GET /api/v2/feedback/responses",
    "GET /api/v2/feedback/responses/admin",
    "GET /api/v2/support/subjects",
    "GET /api/v2/support/summary",
  ],
};

/** Agent tools, by the name the tool log uses. Others are `agent.<tool>`. */
export const AGENT_TOOL_ACTIONS: Readonly<Record<string, string>> = {
  dembrane_read_transcript: "transcript.view",
  dembrane_grep_conversation: "transcript.search",
  dembrane_search_transcripts: "transcript.search",
  dembrane_get_conversation: "conversation.summary_view",
  dembrane_update_project: "project.update",
};

/** Tools that carry what was said only when asked for the detailed form. */
export const AGENT_DETAILED_ACTIONS: Readonly<Record<string, string>> = {
  dembrane_list_conversations: "conversation.summary_view",
};

/** Agent tool actions recorded even when the request itself only reads. */
export const AGENT_READ_ACTIONS: ReadonlySet<string> = new Set([
  "transcript.view",
  "transcript.search",
  "conversation.summary_view",
]);

/**
 * What dembrane's staff do that touches nothing of an organisation's. It is kept, but in no
 * organisation's trail: an entry about something they can never open only raises a question.
 */
export const STAFF_ONLY_ACTIONS: ReadonlySet<string> = new Set(["support.ticket_note"]);

/**
 * Changes to a person's own settings and inbox. No organisation is concerned, so each is
 * one entry that only the person sees. Sign-in, password and two-step changes are not
 * here: the person's organisations need those.
 */
export const PERSONAL_ROUTES: ReadonlySet<string> = new Set([
  "PATCH /api/v2/me",
  "POST /api/v2/onboarding/answers",
  "POST /api/v2/onboarding/complete",
  "PATCH /api/user-settings/name",
  "POST /api/user-settings/avatar",
  "DELETE /api/user-settings/avatar",
  "POST /api/user-settings/whitelabel-logo",
  "DELETE /api/user-settings/whitelabel-logo",
  "PUT /api/templates/quick-access",
  "PATCH /api/templates/ai-suggestions",
  "POST /api/v2/me/notifications/read-all",
  "POST /api/v2/me/notifications/:id/read",
  "POST /api/v2/me/announcements/read-all",
  "POST /api/v2/me/announcements/:id/read",
  "POST /api/v2/me/announcements/:id/unread",
]);

/** Successful creations whose new object's id is read from the response. */
export const CREATES: Readonly<Record<string, string>> = {
  "POST /api/v2/support/tickets": "ticket",
  "POST /api/v2/admin/support/tickets": "ticket",
  "POST /api/participant/projects/:project_id/conversations/initiate": "conversation",
  "POST /api/v2/workspaces/:workspace_id/projects": "project",
  "POST /api/projects/:project_id/clone": "project",
  "POST /api/v2/workspaces": "workspace",
  "POST /api/v2/orgs": "org",
  "POST /api/v2/orgs/:org_id/roles": "role",
  "POST /api/v2/orgs/:org_id/sign-in/domains": "email_domain",
  "PUT /api/v2/orgs/:org_id/sign-in/setup": "email_domain",
  "POST /api/v2/bff/chats": "chat",
  "POST /api/v2/bff/tags": "tag",
  "POST /api/projects/:project_id/webhooks": "webhook",
  "POST /api/projects/:project_id/create-report": "report",
  "POST /api/agentic/runs": "assistant_run",
};

/**
 * Routes whose path does not say which organisation they act in: the body fields (the query
 * fields, for reads) that do. Only these routes are read, and only these fields, so a field
 * added to any other request cannot move its entry to another organisation's trail.
 */
export const ROUTE_REFS: Readonly<Record<string, readonly string[]>> = {
  "POST /api/v2/me/two-step/skip": ["org_id"],
  "POST /api/v2/support/tickets": ["workspace_id"],
  "POST /api/v2/admin/support/tickets": ["workspace_id"],
  "POST /api/v2/admin/support/tickets/:id/place": ["workspace_id"],
  "POST /api/v2/bff/chats": ["project_id"],
  "POST /api/v2/bff/chat-messages": ["project_chat_id"],
  "POST /api/v2/bff/tags": ["project_id"],
  "POST /api/v2/bff/tags/reorder": ["project_id"],
  "POST /api/v2/bff/conversation-project-tags/replace": ["conversation_id"],
  "POST /api/v2/bff/canvases": ["project_id"],
  "POST /api/v2/bff/canvases/preview": ["project_id"],
  "POST /api/v2/bff/popcorn": ["project_id"],
  "POST /api/v2/bff/methodologies": ["workspace_id"],
  "POST /api/v2/workspaces": ["org_id"],
  "POST /api/agentic/runs": ["project_id"],
  "POST /api/verify/generate": ["conversation_id"],
  "POST /api/participant/report/subscribe": ["project_id"],
  "POST /api/templates/prompt-templates": ["workspace_id"],
  "POST /api/v2/pricing-configurations": ["workspace_id", "org_id"],
  // Moves also concern where the thing is going.
  "POST /api/v2/projects/:project_id/move": ["target_workspace_id"],
  "POST /api/v2/projects/bulk-move": ["project_ids", "target_workspace_id"],
  "POST /api/v2/bff/conversations/:conversation_id/move": ["target_project_id"],
  "GET /api/v2/bff/conversations": ["project_id"],
  "GET /api/v2/bff/conversations/monitor": ["project_id"],
  "GET /api/v2/bff/conversations/monitor/stream": ["project_id"],
  "GET /api/v2/bff/chat-messages": ["chat_id"],
  "GET /api/user-settings/audit-logs/export": ["org_id"],
};

/** Requests from the room and the portal, recorded as a participant when nobody is signed in. */
export const isParticipantRoute = (pattern: string) =>
  pattern.startsWith("/api/participant/") ||
  pattern.startsWith("/api/verify/") ||
  pattern.startsWith("/api/v2/popcorn/public/") ||
  pattern === "/api/conversations/:conversation_id/get-reply";

export const isAgentRoute = (pattern: string) =>
  pattern === "/api/mcp" || pattern.startsWith("/api/mcp/") || pattern.startsWith("/api/v2/agent/");

/** Calls from other systems, not from a person. */
export const SYSTEM_ROUTES: ReadonlySet<string> = new Set([
  "/api/v2/billing/mollie/webhook",
  "/api/v2/pricing-configurations/site",
]);

export type AuditResult = "ok" | "denied" | "failed";

export function resultOf(status: number): AuditResult {
  if (status < 400) return "ok";
  return status === 401 || status === 403 || status === 429 ? "denied" : "failed";
}

export function actionOf(method: string, pattern: string): string {
  return ACTIONS[`${method} ${pattern}`] ?? `${method} ${pattern}`;
}
