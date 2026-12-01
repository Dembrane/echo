import { translator } from "@dembrane/i18n";
import { ACTIONS, AGENT_TOOL_ACTIONS, AUDITED_READS, AUTH_ACTIONS, BODY_ACTIONS } from "./rules";

/**
 * The plain words for each action, in the reader's language. The words are the server
 * messages `audit.action.<name>`, so the screen, its filter and the exports say the same.
 */

/** Names written outside the rule tables: by the sign-in check, by jobs, and by agent tools. */
const OTHER_ACTIONS = [
  "auth.sign_in",
  "auth.sign_in_second_step_needed",
  "audit.purge",
  "deletion.destroy",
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
  ...Object.values(BODY_ACTIONS).map((rule) => rule.action),
  ...OTHER_ACTIONS,
]);

/** A request without a name of its own keeps its code. */
export function actionLabels(language: string | null): (action: string) => string {
  const say = translator(language);
  return (action) => (NAMED_ACTIONS.has(action) ? say(`audit.action.${action}`) : action);
}
