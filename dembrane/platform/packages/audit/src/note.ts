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
