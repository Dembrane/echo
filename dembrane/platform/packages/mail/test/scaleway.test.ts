import { expect, test } from "bun:test";
import { mailerFromSettings, ScalewayMailer, SendGridMailer } from "../src";

const base = {
  sendgridRegion: "eu" as const,
  scalewayRegion: "fr-par",
  fromEmail: "do-not-reply@example.eu",
  fromName: "dembrane",
};

test("scaleway posts one message with the token header and project", async () => {
  const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  const mailer = new ScalewayMailer({
    secretKey: "secret",
    projectId: "p-1",
    fromEmail: "do-not-reply@example.eu",
    fromName: "dembrane",
    region: "fr-par",
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        headers: init.headers as Record<string, string>,
        body: JSON.parse(String(init.body)),
      });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({
    to: ["a@x.nl", "b@x.nl"],
    subject: "s",
    html: "<p>h</p>",
    text: "t",
    tags: ["x"],
    replyTo: { email: "r@x.nl", name: "Ra" },
  });
  expect(calls[0]?.url).toBe(
    "https://api.scaleway.com/transactional-email/v1alpha1/regions/fr-par/emails",
  );
  expect(calls[0]?.headers["x-auth-token"]).toBe("secret");
  expect(calls[0]?.body).toEqual({
    project_id: "p-1",
    from: { email: "do-not-reply@example.eu", name: "dembrane" },
    to: [{ email: "a@x.nl" }, { email: "b@x.nl" }],
    subject: "s",
    text: "t",
    html: "<p>h</p>",
    additional_headers: [{ key: "Reply-To", value: "Ra <r@x.nl>" }],
  });
});

test("attachments travel base64 with their name and type", async () => {
  let body: Record<string, unknown> = {};
  const mailer = new ScalewayMailer({
    secretKey: "k",
    projectId: "p",
    fromEmail: "f@x.nl",
    fromName: "f",
    region: "fr-par",
    fetch: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({
    to: "a@x.nl",
    subject: "s",
    html: "h",
    text: "t",
    attachments: [
      { filename: "signed.pdf", contentType: "application/pdf", content: new Uint8Array([1, 2]) },
    ],
  });
  expect(body.attachments).toEqual([
    { name: "signed.pdf", type: "application/pdf", content: "AQI=" },
  ]);
});

test("a rejected scaleway send throws so the job retries", async () => {
  const mailer = new ScalewayMailer({
    secretKey: "k",
    projectId: "p",
    fromEmail: "f@x.nl",
    fromName: "f",
    region: "fr-par",
    fetch: (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch,
  });
  await expect(mailer.send({ to: "a@x.nl", subject: "s", html: "h", text: "" })).rejects.toThrow(
    "scaleway mail 403",
  );
});

test("the provider setting picks the sender, and missing credentials pick none", () => {
  expect(mailerFromSettings({ ...base, provider: "sendgrid", sendgridApiKey: "k" })).toBeInstanceOf(
    SendGridMailer,
  );
  expect(
    mailerFromSettings({
      ...base,
      provider: "scaleway",
      sendgridApiKey: "k",
      scalewaySecretKey: "s",
      scalewayProjectId: "p",
    }),
  ).toBeInstanceOf(ScalewayMailer);
  expect(mailerFromSettings({ ...base, provider: "scaleway", sendgridApiKey: "k" })).toBeNull();
  expect(mailerFromSettings({ ...base, provider: "sendgrid" })).toBeNull();
});

// A line break in a value is the start of a new header: an address or a subject that carries
// one could add a Bcc, or a body of its own, to any email this transport sends.
test("scaleway: no header or envelope value keeps a line break or a control character", async () => {
  let body: Record<string, unknown> = {};
  const mailer = new ScalewayMailer({
    secretKey: "k",
    projectId: "p",
    fromEmail: "do-not-reply@example.eu\r\nBcc: thief@evil.test",
    fromName: "dembrane\nX-Injected: 1",
    region: "fr-par",
    fetch: (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  });
  await mailer.send({
    to: ["a@x.nl\r\nBcc: thief@evil.test", "<b@x.nl>"],
    subject: "Your invoice\r\nBcc: thief@evil.test\u0000\x07",
    html: "<p>h</p>",
    text: "t",
    replyTo: {
      email: "owner@dembrane.com\r\nBcc: thief@evil.test",
      name: 'Noor "N"\r\n<x@evil.test>\x7f',
    },
    headers: {
      "X-Ok": "fine",
      "X-Bad\r\nBcc": "thief@evil.test\r\nSubject: hijacked",
      "Reply-To": "thief@evil.test",
    },
  });
  // Nothing that reaches the provider holds a character below a space, DEL included.
  const control = (value: string) =>
    [...value].some((ch) => ch.charCodeAt(0) < 32 || ch === "\x7f");
  const strings: string[] = [];
  const collect = (value: unknown, key = "") => {
    // The text and HTML bodies are content, not headers: they keep their line breaks.
    if (typeof value === "string" && key !== "text" && key !== "html") strings.push(value);
    else if (value && typeof value === "object")
      for (const [k, v] of Object.entries(value)) collect(v, k);
  };
  collect(body);
  expect(strings.filter(control)).toEqual([]);
  expect(body.from).toEqual({
    email: "do-not-reply@example.euBcc: thief@evil.test",
    name: "dembrane X-Injected: 1",
  });
  expect(body.to).toEqual([{ email: "a@x.nlBcc: thief@evil.test" }, { email: "b@x.nl" }]);
  expect(body.subject).toBe("Your invoice Bcc: thief@evil.test");
  // The reply address is one header, and a Reply-To among the extra headers never replaces it.
  expect(body.additional_headers).toEqual([
    { key: "Reply-To", value: "Noor N x@evil.test <owner@dembrane.comBcc: thief@evil.test>" },
    { key: "X-Ok", value: "fine" },
    { key: "X-BadBcc", value: "thief@evil.testSubject: hijacked" },
  ]);
});
