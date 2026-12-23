import { AsyncLocalStorage } from "node:async_hooks";

/**
 * One agent tool call within a request. An agent signs in with a grant, not a session, so
 * only agent access knows who acted and on what; it says so here and the API's audit
 * middleware writes the entry.
 */
export interface AgentCall {
  /** Sign-in account id of the person the agent acts for. */
  readonly accountId: string;
  readonly tool: string;
  readonly projectId?: string | undefined;
  readonly conversationId?: string | undefined;
  readonly orgId?: string | undefined;
  /** Asked for the detailed form of the answer. */
  readonly detailed?: boolean | undefined;
  /** The tool log's status: ok, denied, limited or error. */
  readonly status: string;
}

const calls = new AsyncLocalStorage<AgentCall[]>();

/** Runs a request and collects the agent calls noted while it runs. */
export async function collectAgentCalls(run: () => Promise<void>): Promise<AgentCall[]> {
  const noted: AgentCall[] = [];
  await calls.run(noted, run);
  return noted;
}

/** Outside a request (tests, jobs) there is nothing to note it on. */
export function noteAgentCall(call: AgentCall): void {
  calls.getStore()?.push(call);
}

/**
 * A Microsoft sign-in or connection test within a request. Only the sign-in plugin knows
 * which organisation it was for; it says so here and the API's audit middleware writes the
 * entry.
 */
export interface OrgSignInNote {
  readonly type: "signed_in" | "sign_in_failed" | "test_passed" | "test_failed";
  readonly orgId: string;
  /** Sign-in account id; absent where nobody is known. */
  readonly userId?: string | undefined;
}

const signIns = new AsyncLocalStorage<OrgSignInNote[]>();

/** Runs a request and collects the organisation sign-ins noted while it runs. */
export async function collectOrgSignIns(run: () => Promise<void>): Promise<OrgSignInNote[]> {
  const noted: OrgSignInNote[] = [];
  await signIns.run(noted, run);
  return noted;
}

/** Outside a request there is nothing to note it on. */
export function noteOrgSignIn(note: OrgSignInNote): void {
  signIns.getStore()?.push(note);
}

/**
 * What a request did to an organisation's setup link that its route does not say: a use of
 * the link, which carries no organisation in its address, or a link ended by another change.
 */
export interface SetupLinkNote {
  readonly orgId: string;
  readonly action: "sso.setup_link_use" | "sso.setup_link_revoke";
}

const setupLinks = new AsyncLocalStorage<SetupLinkNote[]>();

/** Runs a request and collects what it did to setup links. */
export async function collectSetupLinks<T>(
  run: () => Promise<T>,
): Promise<{ links: SetupLinkNote[]; value: T }> {
  const links: SetupLinkNote[] = [];
  const value = await setupLinks.run(links, run);
  return { links, value };
}

/** Outside a request there is nothing to note it on. */
export function noteSetupLink(note: SetupLinkNote): void {
  setupLinks.getStore()?.push(note);
}

/** The names a request can give itself. */
export type NotedAction =
  | "sso.owner_backup_change"
  | "sso.connection_change"
  | "support.access_offer"
  | "support.ticket_note"
  | "support.ticket_reply"
  | "support.ticket_resolve";

const names = new AsyncLocalStorage<{ action?: string }>();

/** Runs a request and returns the name its change gave itself, if it gave one. */
export async function collectAction<T>(
  run: () => Promise<T>,
): Promise<{ action: string | undefined; value: T }> {
  const noted: { action?: string } = {};
  const value = await names.run(noted, run);
  return { action: noted.action, value };
}

/**
 * Names what a request did where its route and body cannot say: what it changed depends on
 * how things stood. Outside a request there is nothing to note it on.
 */
export function noteAction(action: NotedAction): void {
  const noted = names.getStore();
  if (noted) noted.action = action;
}

const projects = new AsyncLocalStorage<string[]>();

/** Runs a request and collects the projects it says it changed something in. */
export async function collectProjects<T>(
  run: () => Promise<T>,
): Promise<{ projectIds: string[]; value: T }> {
  const projectIds: string[] = [];
  const value = await projects.run(projectIds, run);
  return { projectIds, value };
}

/**
 * Says which projects a request worked on, where its address names only the workspace or
 * organisation. The entry then carries them. Outside a request there is nothing to note it
 * on.
 */
export function noteProjects(ids: readonly string[]): void {
  projects.getStore()?.push(...ids);
}

/** One setting a request changed: what it was and what it is. */
export interface SettingChange {
  readonly field: string;
  readonly from: SettingValue;
  readonly to: SettingValue;
}

/** What a setting can hold. Null is "none", as before a role existed or with a limit off. */
export type SettingValue = string | number | boolean | null | readonly string[];

const changes = new AsyncLocalStorage<SettingChange[]>();

/** Runs a request and collects the settings it says it changed. */
export async function collectChanges<T>(
  run: () => Promise<T>,
): Promise<{ changed: SettingChange[]; value: T }> {
  const changed: SettingChange[] = [];
  const value = await changes.run(changed, run);
  return { changed, value };
}

/**
 * Says a setting's old and new value, for the entry of the request that changes it; a value
 * that stays is not a change. For settings only, never a person's name or anything anyone
 * said: entries outlive what they are about. Outside a request there is nothing to note it
 * on.
 */
export function noteChange(field: string, from: SettingValue, to: SettingValue): void {
  if (JSON.stringify(from) !== JSON.stringify(to)) changes.getStore()?.push({ field, from, to });
}
