import { expect, test } from "bun:test";
import { Access, MemoryAccessStore } from "@dembrane/access";
import { BadRequestError, RateLimitedError } from "@dembrane/core";
import type { AgentContext, OpenTicket } from "../src/context";
import { callTool } from "../src/mcp";
import { reportIssue, type ToolDeps } from "../src/tools";

const NOW = new Date("2026-11-24T09:00:00.000Z");
const PROJECT = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const WS = "7a1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const CONVERSATION = "8b1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const ctx = {
  clientName: "Claude",
  clientId: "client-1",
  grantId: "grant-1",
  appUserId: "app-1",
  directusUserId: "dir-1",
  who: { appUserId: "app-1", directusUserId: "dir-1" },
  charge: async () => {},
  requireOrg: async () => "org-1",
} as unknown as AgentContext;

/** The person holds `role` in the project's workspace, under the real access rules. */
function fakes(role = "member") {
  const store = new MemoryAccessStore();
  store.workspaces.set(WS, {
    id: WS,
    orgId: "org-1",
    visibility: "open_to_organisation",
    deleted: false,
    stickyRemoved: [],
    inheritOrgMembers: false,
    tier: "innovator",
  });
  store.projects.set(PROJECT, {
    id: PROJECT,
    workspaceId: WS,
    visibility: "workspace",
    deleted: false,
    legacyOwnerDirectusUserId: null,
  });
  store.memberships.push({
    workspaceId: WS,
    appUserId: "app-1",
    role,
    customPolicies: null,
    source: "direct",
  });
  const opened: Parameters<OpenTicket>[0][] = [];
  const d = {
    access: new Access(store),
    store: { workspaceOrg: async () => "org-1" },
    now: () => NOW,
    dashboardUrl: "https://dashboard.example/",
    openTicket: async (t: Parameters<OpenTicket>[0]) => {
      opened.push(t);
      const scope = t.workspaceId ? "workspace" : "unplaced";
      return { id: "ticket-1", number: 31, scope, status: "waiting_on_dembrane" };
    },
  } as unknown as ToolDeps;
  return { d, opened };
}

test("a report on a project is a problem ticket on its workspace, followed on Support", async () => {
  const { d, opened } = fakes();
  const message = `The transcript stops halfway\n${"x".repeat(4100)}`;
  const out = await reportIssue(d, ctx, message, PROJECT, null);
  expect(out).toEqual({
    id: "ticket-1",
    number: 31,
    status: "waiting_on_dembrane",
    url: "https://dashboard.example/support/ticket-1",
    note: "Your workspace admins can see this ticket too.",
  });
  expect(opened).toHaveLength(1);
  const [t] = opened;
  expect(t).toMatchObject({
    source: "mcp",
    requesterUserId: "dir-1",
    workspaceId: WS,
    title: `Claude report: ${message}`,
    suggestedCategory: "problem",
    context: {
      client_name: "Claude",
      client_id: "client-1",
      grant_id: "grant-1",
      project_id: PROJECT,
      conversation_id: null,
    },
    now: NOW.toISOString(),
  });
  expect(Array.from(t?.body ?? "")).toHaveLength(4000);
  expect(t?.body.startsWith("The transcript stops halfway\n")).toBe(true);
});

test("a report without a project is unplaced and says nothing about admins", async () => {
  const { d, opened } = fakes();
  const out = await reportIssue(d, ctx, "  Search returns nothing  ", null, null);
  expect(out).toEqual({
    id: "ticket-1",
    number: 31,
    status: "waiting_on_dembrane",
    url: "https://dashboard.example/support/ticket-1",
  });
  expect(opened[0]).toMatchObject({
    workspaceId: null,
    title: "Claude report: Search returns nothing",
    body: "Search returns nothing",
    context: { project_id: null, conversation_id: null },
  });
});

test("an observer may report on a project they read, but the ticket stays out of the workspace", async () => {
  const { d, opened } = fakes("observer");
  const out = await reportIssue(d, ctx, "The summary is empty", PROJECT, null);
  expect(out).toEqual({
    id: "ticket-1",
    number: 31,
    status: "waiting_on_dembrane",
    url: "https://dashboard.example/support/ticket-1",
  });
  expect(opened[0]).toMatchObject({ workspaceId: null, context: { project_id: PROJECT } });
});

test("a report on a conversation keeps its id in context for staff, out of the customer's body", async () => {
  const { d, opened } = fakes();
  const conversation = { id: CONVERSATION, project_id: PROJECT, deleted_at: null };
  const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [conversation] }) }) }),
  };
  await reportIssue(
    { ...d, db } as unknown as ToolDeps,
    ctx,
    "Transcript is empty",
    null,
    CONVERSATION,
  );
  expect(opened[0]).toMatchObject({
    workspaceId: WS,
    body: "Transcript is empty",
    context: { project_id: PROJECT, conversation_id: CONVERSATION },
  });
});

test("a report over the hourly ticket limit reads as a 429 tool error", async () => {
  const { d } = fakes();
  const limited = {
    ...d,
    logger: { error: () => {} },
    openTicket: async () => {
      throw new RateLimitedError("rate_limit.exceeded");
    },
  } as unknown as ToolDeps;
  const audited: string[] = [];
  const context = async () =>
    ({
      ...ctx,
      record: async (_n: string, _p: unknown, _r: unknown, s: string) => audited.push(s),
    }) as unknown as AgentContext;
  const out = await callTool(limited, context, "dembrane_report_issue", { message: "Stuck again" });
  expect(out.isError).toBe(true);
  expect(JSON.stringify(out.content)).toContain("Error executing tool dembrane_report_issue: 429");
  expect(audited).toEqual(["limited"]);
});

test("a blank report is refused and opens nothing", async () => {
  const { d, opened } = fakes();
  await expect(reportIssue(d, ctx, "   ", null, null)).rejects.toBeInstanceOf(BadRequestError);
  expect(opened).toEqual([]);
});

test("a retried report answers with the ticket the first call opened", async () => {
  const { d } = fakes();
  // As the real port: a call naming a messageId it saw for this person and text meets that ticket.
  const seen = new Map<string, string>();
  let opened = 0;
  let clock = NOW.getTime();
  const port = {
    ...d,
    now: () => new Date(clock),
    openTicket: async (t: Parameters<OpenTicket>[0] & { messageId?: string }) => {
      const key = t.messageId && JSON.stringify([t.requesterUserId, t.messageId, t.body]);
      const id = (key && seen.get(key)) || `ticket-${++opened}`;
      if (key) seen.set(key, id);
      return { id, number: 1, scope: "unplaced", status: "waiting_on_dembrane" };
    },
  } as unknown as ToolDeps;
  const report = async (message = "Upload hangs") =>
    (await reportIssue(port, ctx, message, null, null)).id;
  const first = await report();
  clock += 60_000;
  expect(await report()).toBe(first);
  expect(await report("Export hangs")).not.toBe(first);
  clock += 24 * 3_600_000;
  expect(await report()).not.toBe(first);
});
