import { expect, test } from "bun:test";
import { Writable } from "node:stream";
import { createLogger } from "@dembrane/observability";
import {
  forwardsToSam,
  runForwardTickets,
  SUPPORT_INBOX_CODES,
  supportInboxMessage,
  type TicketContent,
  type TicketForwarder,
  type TicketRow,
  ticketPayload,
} from "../src";

const logger = createLogger(
  { service: "t", release: "r", env: "test", level: "error" },
  new Writable({ write: (_c, _e, cb) => cb() }),
);

const row = (id: string, extra: Partial<TicketRow> = {}): TicketRow => ({
  id,
  number: 42,
  source: "app",
  subject: "Export fails",
  body: "It spins forever",
  createdAt: "2026-11-24T10:00:00.000Z",
  workspaceId: null,
  orgId: null,
  requesterUserId: null,
  requesterEmail: null,
  assigneeEmail: null,
  pageUrl: null,
  projectId: null,
  chatId: null,
  note: null,
  ...extra,
});

function harness(rows: TicketRow[], statuses: (number | Error)[], content: TicketContent = "full") {
  const sent: Record<string, unknown>[] = [];
  const stamped: string[] = [];
  const forwarder: TicketForwarder = {
    async post(p) {
      sent.push(p);
      const s = statuses.shift() ?? 200;
      if (s instanceof Error) throw s;
      return { status: s, text: "" };
    },
  };
  const outbox = {
    unforwarded: async () => rows.filter((r) => !stamped.includes(r.id)),
    markForwarded: async (id: string) => {
      stamped.push(id);
    },
    adoptRequests: async () => 0,
  };
  return {
    sent,
    stamped,
    d: {
      outbox,
      forwarder,
      environment: "echo-next",
      dashboardUrl: "https://dashboard.echo-next.dembrane.com/",
      content,
      logger,
    },
  };
}

test("2xx stamps, a refusal is stamped too, 5xx stops the batch; the next run retries the rest", async () => {
  const { sent, stamped, d } = harness([row("1"), row("2"), row("3"), row("4")], [200, 422, 503]);
  expect(await runForwardTickets(d)).toBe(1);
  expect(sent.map((p) => p.id)).toEqual(["1", "2", "3"]);
  expect(stamped).toEqual(["1", "2"]);
  expect(await runForwardTickets(d)).toBe(2);
  expect(stamped).toEqual(["1", "2", "3", "4"]);
  expect(await runForwardTickets(d)).toBe(0);
  expect(sent).toHaveLength(5);
});

test("408 and 429 are a busy receiver: the batch stops and nothing is stamped", async () => {
  for (const status of [408, 429]) {
    const { sent, stamped, d } = harness([row("1"), row("2")], [status]);
    expect(await runForwardTickets(d)).toBe(0);
    expect(sent).toHaveLength(1);
    expect(stamped).toEqual([]);
  }
});

test("401, 403 and 404 are a bad token or moved route: nothing is stamped, an error names it, a fix sends the backlog", async () => {
  for (const status of [401, 403, 404]) {
    const { sent, stamped, d } = harness([row("1"), row("2")], [status]);
    const logged: { level: string; signal?: string; status?: number }[] = [];
    const logger = createLogger(
      { service: "t", release: "r", env: "test", level: "warn" },
      new Writable({
        write: (c, _e, cb) => {
          logged.push(JSON.parse(String(c)));
          cb();
        },
      }),
    );
    expect(await runForwardTickets({ ...d, logger })).toBe(0);
    expect(sent).toHaveLength(1);
    expect(stamped).toEqual([]);
    expect(logged.map((l) => [l.level, l.signal, l.status])).toEqual([
      ["error", "support.ticket_forward_misconfigured", status],
    ]);
    expect(await runForwardTickets(d)).toBe(2);
    expect(stamped).toEqual(["1", "2"]);
  }
});

test("a network failure stops the batch without stamping; forwarding off posts nothing", async () => {
  const { sent, stamped, d } = harness([row("1"), row("2")], [new Error("down")]);
  expect(await runForwardTickets(d)).toBe(0);
  expect(sent).toHaveLength(1);
  expect(stamped).toEqual([]);
  expect(await runForwardTickets({ ...d, forwarder: null })).toBe(0);
  expect(sent).toHaveLength(1);
});

test("a private document link saved on an older ticket stays out of the outbox", () => {
  const payload = ticketPayload(
    row("t1", { pageUrl: "https://dashboard.example/nl-NL/r/secret" }),
    "production",
    "https://dashboard.example",
    "full",
  );
  expect(payload).not.toHaveProperty("page_context");
  expect(JSON.stringify(payload)).not.toContain("secret");
});

test("full payload: subject, sender, opening message, read link and page, as sam's dashboard handler reads it", () => {
  const placed = row("t1", {
    workspaceId: "w1",
    orgId: "o1",
    requesterUserId: "d1",
    requesterEmail: "host@example.org",
    pageUrl: "https://dashboard.dembrane.com/en-US/w/w1/projects",
  });
  expect(ticketPayload(placed, "production", "https://dashboard.dembrane.com/", "full")).toEqual({
    id: "t1",
    number: 42,
    environment: "production",
    message:
      "Ticket #42: Export fails\nFrom: host@example.org\n\nIt spins forever\n\nRead it here: https://dashboard.dembrane.com/en-US/admin/support/t1",
    source: "dashboard",
    created_at: "2026-11-24T10:00:00.000Z",
    workspace_id: "w1",
    org_id: "o1",
    directus_user_id: "d1",
    read_link: "https://dashboard.dembrane.com/en-US/admin/support/t1",
    subject: "Export fails",
    email: "host@example.org",
    page_context: "https://dashboard.dembrane.com/en-US/w/w1/projects",
  });
  const unplaced = row("t2");
  expect(ticketPayload(unplaced, "production", "https://dashboard.dembrane.com", "full")).toEqual({
    id: "t2",
    number: 42,
    environment: "production",
    message:
      "Ticket #42: Export fails\n\nIt spins forever\n\nRead it here: https://dashboard.dembrane.com/en-US/admin/support/t2",
    source: "dashboard",
    created_at: "2026-11-24T10:00:00.000Z",
    read_link: "https://dashboard.dembrane.com/en-US/admin/support/t2",
    subject: "Export fails",
  });
});

test("only a full public request may include the assignee address", () => {
  const t = row("t5", { number: 7, assigneeEmail: "anne@dembrane.com" });
  const full = ticketPayload(t, "production", "https://d.test", "full");
  expect(full).toMatchObject({
    number: 7,
    subject: "Export fails",
    assignee_email: "anne@dembrane.com",
  });
  const pointer = ticketPayload(t, "production", "https://d.test", "pointer");
  expect(pointer).toMatchObject({ number: 7 });
  expect(pointer.assignee_email).toBeUndefined();
  expect(pointer.subject).toBeUndefined();
  expect(ticketPayload(row("t6"), "production", "https://d.test", "full").assignee_email).toBe(
    undefined,
  );
});

test("forwardsToSam: every customer and staff source but scope account", () => {
  for (const source of ["app", "feedback", "assistant", "mcp", "staff"] as const)
    expect(forwardsToSam({ source, scope: "workspace" })).toBe(true);
  expect(forwardsToSam({ source: "staff", scope: "internal" })).toBe(true);
  expect(forwardsToSam({ source: "staff", scope: "account" })).toBe(false);
  expect(forwardsToSam({ source: "accounts", scope: "account" })).toBe(false);
});

test("each source goes to sam under the name its inbox code is chosen by", () => {
  const sourceOf = (source: TicketRow["source"]) =>
    ticketPayload(row("t", { source }), "production", "https://d.test", "pointer").source;
  expect(sourceOf("app")).toBe("dashboard");
  expect(sourceOf("feedback")).toBe("dashboard");
  expect(sourceOf("assistant")).toBe("assistant");
  expect(sourceOf("mcp")).toBe("agent_mcp");
  expect(sourceOf("staff")).toBe("staff");
  expect(sourceOf("accounts")).toBeUndefined();
});

test("each forwarded source has its own sam inbox code, the ticket id as message id, the payload as json", () => {
  expect(SUPPORT_INBOX_CODES).toEqual({
    dashboard: "echo_support_manual_escalated_v1",
    assistant: "echo_support_chat_escalated_v1",
    agent_mcp: "echo_support_mcp_issue_reported_v1",
    staff: "echo_support_manual_escalated_v1",
  });
  const codeOf = (source: TicketRow["source"]) => {
    const payload = ticketPayload(row("t", { source }), "production", "https://d.test", "full");
    const m = supportInboxMessage(payload);
    expect(m?.json).toBe(payload);
    expect(m?.id).toBe("t");
    return m?.code;
  };
  expect(codeOf("app")).toBe("echo_support_manual_escalated_v1");
  expect(codeOf("feedback")).toBe("echo_support_manual_escalated_v1");
  expect(codeOf("assistant")).toBe("echo_support_chat_escalated_v1");
  expect(codeOf("mcp")).toBe("echo_support_mcp_issue_reported_v1");
  expect(codeOf("staff")).toBe("echo_support_manual_escalated_v1");
  expect(supportInboxMessage({ id: "x", source: "agentic_chat" })).toBeNull();
  expect(supportInboxMessage({ id: "x" })).toBeNull();
});

test("an assistant ticket carries its project and chat in every mode, its note in full mode only", () => {
  const note = "note-distinctive-6620: on the Report page";
  const t = row("t4", { source: "assistant", projectId: "p1", chatId: "c1", note });
  const full = ticketPayload(t, "production", "https://d.test", "full");
  expect(full).toMatchObject({ project_id: "p1", chat_id: "c1", page_context: note });
  const pointer = ticketPayload(t, "production", "https://d.test", "pointer");
  expect(pointer.project_id).toBeUndefined();
  expect(pointer.chat_id).toBeUndefined();
  expect(JSON.stringify(pointer)).not.toContain("note-distinctive-6620");
  expect(pointer.page_context).toBeUndefined();
});

test("staff intake only forwards routing details, even when full public requests are enabled", () => {
  const t = row("staffcase", {
    source: "staff",
    subject: "secret subject",
    body: "secret case",
    assigneeEmail: "secret@example.test",
    requesterEmail: "secret@client.test",
    requesterUserId: "secret-id",
    projectId: "secret-project",
    orgId: "secret-org",
    chatId: "secret-chat",
    workspaceId: "secret-ws",
    pageUrl: "https://secret.test",
  });
  const payload = ticketPayload(t, "production", "https://dash.test", "full");
  expect(payload).toEqual(ticketPayload(t, "production", "https://dash.test", "pointer"));
  expect(payload.read_link).toBe("https://dash.test/en-US/admin/support/staffcase");
  expect(JSON.stringify(payload)).not.toContain("secret");
});

test("pointer mode only sends ticket routing details and a read link", async () => {
  const subject = "subject-distinctive-5521";
  const body = "my-distinctive-customer-sentence-7731";
  const email = "distinctive-host-9012@example.org";
  const pageUrl = "https://dashboard.echo-next.dembrane.com/page-distinctive-3307";
  const { sent, stamped, d } = harness(
    [
      row("t9", {
        subject,
        body,
        requesterEmail: email,
        pageUrl,
        requesterUserId: "d1",
        workspaceId: "w1",
        orgId: "o1",
        note: "note-distinctive-8841",
      }),
    ],
    [],
    "pointer",
  );
  expect(await runForwardTickets(d)).toBe(1);
  expect(stamped).toEqual(["t9"]);
  const [payload] = sent;
  const json = JSON.stringify(payload);
  for (const secret of [subject, body, email, pageUrl, "note-distinctive-8841"])
    expect(json).not.toContain(secret);
  expect(json).not.toContain("page_context");
  expect(payload).toEqual({
    id: "t9",
    number: 42,
    environment: "echo-next",
    message:
      "Support ticket #42 in echo-next. Its text stays in that environment; read it here: https://dashboard.echo-next.dembrane.com/en-US/admin/support/t9",
    source: "dashboard",
    created_at: "2026-11-24T10:00:00.000Z",
    read_link: "https://dashboard.echo-next.dembrane.com/en-US/admin/support/t9",
  });
});
