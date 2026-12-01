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
