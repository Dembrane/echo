import { expect, test } from "bun:test";
import { MemoryMailer, SendGridMailer } from "../src";

test("sendgrid: text before html, EU host, categories from tags", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const mailer = new SendGridMailer({
    apiKey: "k",
    fromEmail: "no-reply@dembrane.com",
    fromName: "dembrane",
    region: "eu",
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({ to: "a@b.co", subject: "s", html: "<p>h</p>", text: "h", tags: ["invite"] });
  expect(calls[0]?.url).toBe("https://api.eu.sendgrid.com/v3/mail/send");
  const body = JSON.parse(String(calls[0]?.init.body));
  expect(body.content.map((c: { type: string }) => c.type)).toEqual(["text/plain", "text/html"]);
  expect(body.categories).toEqual(["invite"]);
});

test("sendgrid: an attachment goes as base64 with its name and type", async () => {
  const calls: RequestInit[] = [];
  const mailer = new SendGridMailer({
    apiKey: "k",
    fromEmail: "f@d.com",
    fromName: "d",
    region: "eu",
    fetch: (async (_url: string, init: RequestInit) => {
      calls.push(init);
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({
    to: "a@b.co",
    subject: "s",
    html: "h",
    text: "h",
    attachments: [
      { filename: "signed.pdf", contentType: "application/pdf", content: new Uint8Array([37, 80]) },
    ],
  });
  const body = JSON.parse(String(calls[0]?.body));
  expect(body.attachments).toEqual([
    { content: "JVA=", filename: "signed.pdf", type: "application/pdf", disposition: "attachment" },
  ]);
});

test("sendgrid: a refused send throws so the job retries", async () => {
  const mailer = new SendGridMailer({
    apiKey: "k",
    fromEmail: "f@d.com",
    fromName: "d",
    region: "global",
    fetch: (async () => new Response("bad", { status: 401 })) as unknown as typeof fetch,
  });
  await expect(mailer.send({ to: "a@b.co", subject: "s", html: "h", text: "h" })).rejects.toThrow(
    "sendgrid 401",
  );
});

test("sendgrid: no header or envelope value keeps a line break or a control character", async () => {
  const calls: RequestInit[] = [];
  const mailer = new SendGridMailer({
    apiKey: "k",
    fromEmail: "no-reply@dembrane.com\nBcc: thief@evil.test",
    fromName: "dembrane\r\nX-Injected: 1",
    region: "eu",
    fetch: (async (_url: string, init: RequestInit) => {
      calls.push(init);
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({
    to: "a@b.co\r\nBcc: thief@evil.test",
    subject: "Hello\r\nBcc: thief@evil.test\x00",
    html: "<p>h</p>",
    text: "line one\nline two",
    replyTo: { email: "<owner@dembrane.com>\nCc: x@evil.test", name: "Noor\r\n<x@evil.test>" },
    headers: { "List-Unsubscribe\r\nBcc": "<https://api.test/u>\r\nBcc: thief@evil.test" },
  });
  const body = JSON.parse(String(calls[0]?.body));
  expect(body.from).toEqual({
    email: "no-reply@dembrane.comBcc: thief@evil.test",
    name: "dembrane X-Injected: 1",
  });
  expect(body.personalizations[0].to).toEqual([{ email: "a@b.coBcc: thief@evil.test" }]);
  expect(body.reply_to).toEqual({
    email: "owner@dembrane.comCc: x@evil.test",
    name: "Noor x@evil.test",
  });
  expect(body.subject).toBe("Hello Bcc: thief@evil.test");
  expect(body.headers).toEqual({
    "List-UnsubscribeBcc": "<https://api.test/u>Bcc: thief@evil.test",
  });
  // The text itself is content and keeps its line break.
  expect(body.content[0]).toEqual({ type: "text/plain", value: "line one\nline two" });
});

test("memory mailer records what was sent", async () => {
  const m = new MemoryMailer();
  await m.send({ to: "a@b.co", subject: "s", html: "h", text: "t" });
  expect(m.sent).toHaveLength(1);
});
