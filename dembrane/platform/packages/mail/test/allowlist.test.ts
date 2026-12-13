import { expect, test } from "bun:test";
import {
  broadcastMailerFromSettings,
  type MailMessage,
  MemoryMailer,
  mailerFromSettings,
  withRecipientAllowlist,
} from "../src";

const msg = (to: MailMessage["to"]): MailMessage => ({ to, subject: "s", html: "h", text: "t" });
const logs: { obj: Record<string, unknown>; msg: string }[] = [];
const log = { info: (obj: Record<string, unknown>, m: string) => logs.push({ obj, msg: m }) };

function setup(entries: string[] | undefined) {
  logs.length = 0;
  const inner = new MemoryMailer();
  return { inner, mailer: withRecipientAllowlist(inner, entries, log) };
}

test("unset or empty allowlist leaves the mailer unchanged", async () => {
  const inner = new MemoryMailer();
  expect(withRecipientAllowlist(inner, undefined)).toBe(inner);
  expect(withRecipientAllowlist(inner, [])).toBe(inner);
  expect(withRecipientAllowlist(inner, [" "])).toBe(inner);
});

test("a domain entry matches its addresses, case-insensitively", async () => {
  const { inner, mailer } = setup(["Dembrane.com"]);
  await mailer.send(msg("Sam@DEMBRANE.com"));
  expect(inner.sent).toHaveLength(1);
  expect(logs).toHaveLength(0);
});

test("an address entry matches only that address", async () => {
  const { inner, mailer } = setup(["qa@example.com"]);
  await mailer.send(msg(["QA@example.com", "other@example.com"]));
  expect(inner.sent[0]?.to).toEqual(["QA@example.com"]);
});

test("the @domain form works", async () => {
  const { inner, mailer } = setup(["@dembrane.com"]);
  await mailer.send(msg(["a@dembrane.com", "b@elsewhere.org"]));
  expect(inner.sent[0]?.to).toEqual(["a@dembrane.com"]);
});

test("a subdomain does not match the domain", async () => {
  const { inner, mailer } = setup(["dembrane.com"]);
  await mailer.send(msg("a@mail.dembrane.com"));
  expect(inner.sent).toHaveLength(0);
});

test("a lookalike domain does not match", async () => {
  const { inner, mailer } = setup(["dembrane.com"]);
  await mailer.send(msg("a@notdembrane.com"));
  expect(inner.sent).toHaveLength(0);
});

test("dropped recipients are logged once, masked", async () => {
  const { inner, mailer } = setup(["dembrane.com"]);
  await mailer.send(msg(["a@dembrane.com", "jane.doe@outside.org", "bob@other.net"]));
  expect(inner.sent[0]?.to).toEqual(["a@dembrane.com"]);
  expect(logs).toHaveLength(1);
  expect(logs[0]?.obj.dropped).toEqual(["j***@outside.org", "b***@other.net"]);
  expect(JSON.stringify(logs)).not.toContain("jane.doe");
});

test("all dropped: the provider is not called and the send succeeds", async () => {
  const { inner, mailer } = setup(["dembrane.com"]);
  await expect(
    mailer.send({ ...msg(["x@outside.org"]), subject: "Private request" }),
  ).resolves.toEqual({
    provider: "allowlist",
    messageId: null,
    suppressed: "recipientNotAllowed",
  });
  expect(JSON.stringify(logs)).not.toContain("Private request");
  expect(inner.sent).toHaveLength(0);
  expect(logs).toHaveLength(1);
  expect(logs[0]?.msg).toContain("nothing sent");
});

test("an allowlisted suffix cannot admit multiple addresses in a single recipient", async () => {
  const { inner, mailer } = setup(["dembrane.com"]);
  const result = await mailer.send(
    msg(["x@outside.org,qa@dembrane.com", "other@example.org;callback@dembrane.com"]),
  );
  expect(result.suppressed).toBe("recipientNotAllowed");
  expect(inner.sent).toHaveLength(0);
  expect(JSON.stringify(logs)).not.toContain("outside.org");
});

test("mailerFromSettings wraps the real sender, and leaves it bare when unset", async () => {
  const calls: unknown[] = [];
  const fetcher = (async (_u: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 202, headers: { "x-message-id": "accepted-1" } });
  }) as unknown as typeof fetch;
  const base = {
    provider: "sendgrid" as const,
    sendgridApiKey: "k",
    sendgridRegion: "eu" as const,
    scalewayRegion: "fr-par",
    fromEmail: "f@dembrane.com",
    fromName: "dembrane",
  };
  const guarded = mailerFromSettings({ ...base, allowedRecipients: ["dembrane.com"] }, fetcher);
  await guarded?.send(msg("out@side.org"));
  expect(calls).toHaveLength(0);
  expect(await guarded?.send(msg("in@dembrane.com"))).toEqual({
    provider: "sendgrid",
    messageId: "accepted-1",
  });
  expect(calls).toHaveLength(1);
  await mailerFromSettings(base, fetcher)?.send(msg("out@side.org"));
  expect(calls).toHaveLength(2);
  const broadcast = broadcastMailerFromSettings(
    {
      ...base,
      broadcastProvider: "sendgrid",
      broadcastFromEmail: "updates@mail.dembrane.com",
      allowedRecipients: ["qa@dembrane.com"],
    },
    fetcher,
  );
  expect((await broadcast?.send(msg("out@side.org")))?.suppressed).toBe("recipientNotAllowed");
  expect(calls).toHaveLength(2);
  expect(await broadcast?.send(msg(["qa@dembrane.com", "foreign@outside.test"]))).toEqual({
    provider: "sendgrid",
    messageId: "accepted-1",
  });
  expect(calls).toHaveLength(3);
  expect(JSON.stringify(calls[2])).toContain("qa@dembrane.com");
  expect(JSON.stringify(calls[2])).not.toContain("foreign@outside.test");
});
