import { translator } from "@dembrane/i18n";
import {
  ACTIONS,
  AGENT_DETAILED_ACTIONS,
  AGENT_TOOL_ACTIONS,
  AUDITED_READS,
  AUTH_ACTIONS,
  BODY_ACTIONS,
} from "./rules";

/**
 * The plain words for each action and each kind of object, in the reader's language. The
 * words are the server messages `audit.action.<name>` and `audit.object.<type>`, so the
 * screen, its filter and the exports say the same.
 */

/** Names written outside the rule tables: by the sign-in check, by jobs, and by agent tools. */
const OTHER_ACTIONS = [
  "auth.sign_in",
  "auth.sign_in_second_step_needed",
  "auth.session_timeout",
  "audit.purge",
  "deletion.destroy",
  "sso.test",
  "support.access_offer",
  "support.ticket_note",
  "agent.whoami",
  "agent.find_projects",
  "agent.get_project",
  "agent.list_project_webhooks",
  "agent.list_conversations",
  "agent.report_issue",
  "agent.request_tool",
  "agent.read_doc",
  "agent.search_docs",
  "agent.list_tools",
];

export const NAMED_ACTIONS: ReadonlySet<string> = new Set([
  ...Object.values(ACTIONS),
  ...Object.values(AUTH_ACTIONS),
  ...Object.values(AUDITED_READS).map((rule) => rule.action),
  ...Object.values(AGENT_TOOL_ACTIONS),
  ...Object.values(AGENT_DETAILED_ACTIONS),
  ...Object.values(BODY_ACTIONS).flatMap((rules) => rules.map((rule) => rule.action)),
  ...OTHER_ACTIONS,
]);

export const NAMED_OBJECTS: ReadonlySet<string> = new Set([
  "org",
  "workspace",
  "project",
  "conversation",
  "chunk",
  "chat",
  "report",
  "tag",
  "webhook",
  "membership",
  "role",
  "deletion_batch",
  "session_policy",
  "two_step_policy",
  "sso_connection",
  "email_domain",
  "user",
  "person",
  "visitor",
  "invite",
  "access_request",
  "grant",
  "authorize_request",
  "assistant_run",
  "agentic_run",
  "analysis_run",
  "object",
  "map_result",
  "node",
  "insight",
  "memory",
  "artifact",
  "canvas",
  "popcorn",
  "presentation",
  "prompt_template",
  "methodology",
  "announcement",
  "notification",
  "feedback_report",
  "target",
  "billing_account",
  "invoice",
  "document",
  "task",
  "ticket",
  "demo",
  "training",
  "license",
  "item",
]);

/** An object of a kind without words of its own is called an item, never by its code. */
export function objectLabels(language: string | null): (type: string | null) => string | null {
  const say = translator(language);
  return (type) =>
    type === null ? null : say(`audit.object.${NAMED_OBJECTS.has(type) ? type : "item"}`);
}

/** A request without a name of its own keeps its code. */
export function actionLabels(language: string | null): (action: string) => string {
  const say = translator(language);
  return (action) => (NAMED_ACTIONS.has(action) ? say(`audit.action.${action}`) : action);
}
