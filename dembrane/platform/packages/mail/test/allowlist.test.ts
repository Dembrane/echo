import { expect, test } from "bun:test";
import { type MailMessage, MemoryMailer, mailerFromSettings, withRecipientAllowlist } from "../src";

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
  await expect(mailer.send(msg(["x@outside.org"]))).resolves.toEqual({ sent: false });
  expect(inner.sent).toHaveLength(0);
  expect(logs).toHaveLength(1);
  expect(logs[0]?.msg).toContain("nothing sent");
});

test("mailerFromSettings wraps the real sender, and leaves it bare when unset", async () => {
  const calls: unknown[] = [];
  const fetcher = (async (_u: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 202 });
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
  await guarded?.send(msg("in@dembrane.com"));
  expect(calls).toHaveLength(1);
  await mailerFromSettings(base, fetcher)?.send(msg("out@side.org"));
  expect(calls).toHaveLength(2);
});
