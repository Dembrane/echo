import { expect, test } from "bun:test";
import {
  broadcastMailerFromSettings,
  buildBroadcastUnsubscribeHeaders,
  createUnsubscribeToken,
  hmacEmail,
  MailDeliveryError,
  type MailMessage,
  MemoryMailer,
  ScalewayMailer,
  SendGridMailer,
  StreamRouterMailer,
  sanitizeHeaders,
  UNSUBSCRIBE_TOKEN_SECONDS,
  verifyUnsubscribeToken,
} from "../src";

const base: MailMessage = { to: "a@x.nl", subject: "s", html: "<p>h</p>", text: "t" };
const SECRET = "unsubscribe-secret-0123456789abcdef";

function sendgrid(respond: () => Response = () => new Response(null, { status: 202 })) {
  const bodies: Record<string, unknown>[] = [];
  const mailer = new SendGridMailer({
    apiKey: "k",
    fromEmail: "updates@updates.dembrane.com",
    fromName: "dembrane",
    region: "eu",
    fetch: (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return respond();
    }) as unknown as typeof fetch,
  });
  return { mailer, bodies };
}

function scaleway(respond: () => Response = () => new Response("{}", { status: 200 })) {
  const bodies: Record<string, unknown>[] = [];
  const mailer = new ScalewayMailer({
    secretKey: "k",
    projectId: "p",
    fromEmail: "no-reply@mail.dembrane.com",
    fromName: "dembrane",
    region: "fr-par",
    fetch: (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return respond();
    }) as unknown as typeof fetch,
  });
  return { mailer, bodies };
}

test("sendgrid: open, click and subscription tracking are off in every request", async () => {
  const { mailer, bodies } = sendgrid();
  await mailer.send(base);
  await mailer.send({ ...base, stream: "broadcast", tags: ["email_marketing"] });
  for (const body of bodies)
    expect(body.tracking_settings).toEqual({
      click_tracking: { enable: false, enable_text: false },
      open_tracking: { enable: false },
      subscription_tracking: { enable: false },
    });
  expect(bodies).toHaveLength(2);
});

test("sendgrid: headers travel without line breaks, metadata as custom_args, the message id comes back", async () => {
  const { mailer, bodies } = sendgrid(
    () => new Response(null, { status: 202, headers: { "x-message-id": "sg-123" } }),
  );
  const result = await mailer.send({
    ...base,
    headers: {
      "List-Unsubscribe": "<https://api.example/u/t>\r\nBcc: attacker@evil.test",
      "X-Bad\r\nName": "v",
    },
    metadata: { send_id: "s-1", campaign_id: "c-1" },
  });
  expect(result).toEqual({ provider: "sendgrid", messageId: "sg-123" });
  expect(bodies[0]?.headers).toEqual({
    "List-Unsubscribe": "<https://api.example/u/t>Bcc: attacker@evil.test",
    "X-BadName": "v",
  });
  expect(bodies[0]?.personalizations).toEqual([
    { to: [{ email: "a@x.nl" }], custom_args: { send_id: "s-1", campaign_id: "c-1" } },
  ]);
});

test("a refusal says whether trying again can help", async () => {
  const refused = async (mailer: SendGridMailer | ScalewayMailer) =>
    mailer.send(base).then(
      () => null,
      (err: unknown) => err as MailDeliveryError,
    );
  const bad = await refused(sendgrid(() => new Response("bad key", { status: 401 })).mailer);
  expect(bad).toBeInstanceOf(MailDeliveryError);
  expect(bad?.detail).toEqual({ provider: "sendgrid", status: 401, retryable: false });
  const busy = await refused(
    sendgrid(() => new Response("slow down", { status: 429, headers: { "retry-after": "7" } }))
      .mailer,
  );
  expect(busy?.detail).toEqual({
    provider: "sendgrid",
    status: 429,
    retryable: true,
    retryAfterMs: 7000,
  });
  const down = await refused(scaleway(() => new Response("down", { status: 503 })).mailer);
  expect(down?.detail).toMatchObject({ provider: "scaleway", status: 503, retryable: true });
  expect(down?.message).toContain("scaleway mail 503");
});

test("scaleway refuses a broadcast before anything leaves", async () => {
  const { mailer, bodies } = scaleway();
  const err = await mailer.send({ ...base, stream: "broadcast" }).then(
    () => null,
    (e: unknown) => e as MailDeliveryError,
  );
  expect(err).toBeInstanceOf(MailDeliveryError);
  expect(err?.detail).toEqual({ provider: "scaleway", status: 400, retryable: false });
  expect(err?.message).toContain("does not permit broadcast");
  expect(bodies).toHaveLength(0);
});

test("scaleway: transactional headers travel beside the reply-to, and the message id comes back", async () => {
  const { mailer, bodies } = scaleway(
    () => new Response(JSON.stringify({ emails: [{ id: "scw-9" }] }), { status: 200 }),
  );
  const result = await mailer.send({
    ...base,
    replyTo: { email: "r@x.nl" },
    headers: { "Auto-Submitted": "auto-generated", "Reply-To": "other@x.nl" },
  });
  expect(result).toEqual({ provider: "scaleway", messageId: "scw-9" });
  expect(bodies[0]?.additional_headers).toEqual([
    { key: "Reply-To", value: "r@x.nl" },
    { key: "Auto-Submitted", value: "auto-generated" },
  ]);
});

test("the router sends a broadcast only with one-click unsubscribe headers and its own sender", async () => {
  const transactional = new MemoryMailer();
  const broadcast = new MemoryMailer();
  const headers = buildBroadcastUnsubscribeHeaders("https://api.example/", "tok.sig");
  expect(headers).toEqual({
    "List-Unsubscribe": "<https://api.example/api/v2/public/email/unsubscribe/tok.sig>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    Precedence: "bulk",
    "Auto-Submitted": "auto-generated",
  });

  const router = new StreamRouterMailer({ transactional, broadcast });
  await router.send(base);
  expect(transactional.sent).toHaveLength(1);
  await expect(router.send({ ...base, stream: "broadcast" })).rejects.toThrow("RFC 8058");
  await expect(
    router.send({ ...base, stream: "broadcast", headers: { "List-Unsubscribe": "<x>" } }),
  ).rejects.toThrow("RFC 8058");
  expect(await router.send({ ...base, stream: "broadcast", headers })).toEqual({
    provider: "memory",
    messageId: "mem-1",
  });
  expect(broadcast.sent).toHaveLength(1);
  expect(transactional.sent).toHaveLength(1);

  // No broadcast sender: refused, unless this is local development.
  const closed = new StreamRouterMailer({ transactional });
  const err = await closed.send({ ...base, stream: "broadcast", headers }).then(
    () => null,
    (e: unknown) => e as MailDeliveryError,
  );
  expect(err?.detail).toEqual({ provider: "stream-router", status: 503, retryable: false });
  const dev = new StreamRouterMailer({ transactional, allowDevFallback: true });
  await dev.send({ ...base, stream: "broadcast", headers });
  expect(transactional.sent).toHaveLength(2);
});

test("the broadcast sender is its own: its address and key, never the transactional sender", async () => {
  // Transactional email on Scaleway from one domain; announcements from a subdomain.
  const settings = {
    provider: "scaleway" as const,
    scalewaySecretKey: "scw",
    scalewayProjectId: "p",
    scalewayRegion: "fr-par",
    sendgridRegion: "eu" as const,
    fromEmail: "no-reply@dembrane.com",
    fromName: "dembrane",
  };
  const address = "updates@updates.dembrane.com";
  const sent: { url: string; key: string; from: unknown }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      key: (init.headers as Record<string, string>).authorization ?? "",
      from: JSON.parse(String(init.body)).from,
    });
    return new Response(null, { status: 202 });
  }) as unknown as typeof fetch;
  const sender = (o: object) => broadcastMailerFromSettings({ ...settings, ...o }, fetcher);

  // Not set up, or half set up: no sender.
  expect(sender({})).toBeNull();
  expect(sender({ broadcastProvider: "sendgrid", broadcastSendgridApiKey: "b" })).toBeNull();
  expect(sender({ broadcastProvider: "sendgrid", broadcastFromEmail: address })).toBeNull();
  expect(
    sender({
      broadcastProvider: "none",
      broadcastFromEmail: address,
      broadcastSendgridApiKey: "b",
    }),
  ).toBeNull();

  // With its own key: that key and that address, on SendGrid's EU host.
  const headers = buildBroadcastUnsubscribeHeaders("https://api.example", "tok.sig");
  const broadcast = { ...base, stream: "broadcast" as const, headers };
  const own = sender({
    broadcastProvider: "sendgrid",
    broadcastFromEmail: address,
    broadcastSendgridApiKey: "broadcast-key",
    sendgridApiKey: "transactional-key",
  });
  expect(own).toBeInstanceOf(SendGridMailer);
  await own?.send(broadcast);
  expect(sent).toEqual([
    {
      url: "https://api.eu.sendgrid.com/v3/mail/send",
      key: "Bearer broadcast-key",
      from: { email: address, name: "dembrane" },
    },
  ]);

  // Without one, the transactional key is borrowed only for an address on another domain
  // or subdomain than EMAIL_FROM.
  const borrowed = { broadcastProvider: "sendgrid", sendgridApiKey: "transactional-key" };
  await sender({ ...borrowed, broadcastFromEmail: address })?.send(broadcast);
  expect(sent[1]).toMatchObject({ key: "Bearer transactional-key", from: { email: address } });
  expect(sender({ ...borrowed, broadcastFromEmail: "updates@dembrane.com" })).toBeNull();
  // The same domain however it is written.
  expect(
    sender({ ...borrowed, fromEmail: "no-reply@Example.EU", broadcastFromEmail: "u@example.eu" }),
  ).toBeNull();

  // Routed: a broadcast leaves on its sender, everything else on the transactional one.
  const transactional = new MemoryMailer();
  const router = new StreamRouterMailer({ transactional, broadcast: own });
  await router.send(broadcast);
  await router.send(base);
  expect(sent).toHaveLength(3);
  expect(sent[2]?.from).toEqual({ email: address, name: "dembrane" });
  expect(transactional.sent).toEqual([base]);
  // Without a broadcast sender a deployment refuses the broadcast; nothing leaves at all.
  const closed = new StreamRouterMailer({ transactional, broadcast: sender({}) });
  await expect(closed.send(broadcast)).rejects.toThrow("broadcast mail stream is not configured");
  expect(sent).toHaveLength(3);
  expect(transactional.sent).toHaveLength(1);
});

test("an unsubscribe token round-trips, and nothing forged, foreign or expired passes", () => {
  const now = new Date("2026-12-09T10:00:00.000Z");
  const token = createUnsubscribeToken(SECRET, {
    email: " Anna@Gemeente.NL ",
    topic: "product_updates",
    sendId: "send-1",
    now,
  });
  const iat = Math.floor(now.getTime() / 1000);
  expect(verifyUnsubscribeToken(SECRET, token, now)).toEqual({
    v: 1,
    e: "anna@gemeente.nl",
    t: "product_updates",
    s: "send-1",
    iat,
    exp: iat + UNSUBSCRIBE_TOKEN_SECONDS,
  });
  expect(verifyUnsubscribeToken("another-secret-0123456789abcdefgh", token, now)).toBeNull();

  const [body = "", signature = ""] = token.split(".");
  const forged = Buffer.from(
    JSON.stringify({ v: 1, e: "victim@gemeente.nl", t: "*", iat, exp: iat + 10 }),
  ).toString("base64url");
  expect(verifyUnsubscribeToken(SECRET, `${forged}.${signature}`, now)).toBeNull();
  expect(verifyUnsubscribeToken(SECRET, `${body}.${signature.slice(0, -2)}xx`, now)).toBeNull();
  expect(verifyUnsubscribeToken(SECRET, body, now)).toBeNull();
  expect(verifyUnsubscribeToken(SECRET, "", now)).toBeNull();
  expect(verifyUnsubscribeToken(SECRET, `${token}.extra`, now)).toBeNull();

  const yearLater = new Date(now.getTime() + (UNSUBSCRIBE_TOKEN_SECONDS + 1) * 1000);
  expect(verifyUnsubscribeToken(SECRET, token, yearLater)).toBeNull();
  const almost = new Date(now.getTime() + (UNSUBSCRIBE_TOKEN_SECONDS - 60) * 1000);
  expect(verifyUnsubscribeToken(SECRET, token, almost)?.e).toBe("anna@gemeente.nl");
});

test("the email hash is keyed, and the same for an address however it is written", () => {
  const key = "k".repeat(32);
  expect(hmacEmail(key, " Anna@Gemeente.NL ")).toBe(hmacEmail(key, "anna@gemeente.nl"));
  expect(hmacEmail(key, "anna@gemeente.nl")).toMatch(/^[0-9a-f]{64}$/);
  expect(hmacEmail(key, "anna@gemeente.nl")).not.toBe(
    hmacEmail("j".repeat(32), "anna@gemeente.nl"),
  );
});

test("header sanitising drops what is empty and keeps what is plain", () => {
  const headers = sanitizeHeaders(JSON.parse('{"__proto__:":"plain","constructor":"data"}'));
  expect(Object.getPrototypeOf(headers as object)).toBeNull();
  expect(headers).toEqual(JSON.parse('{"__proto__":"plain","constructor":"data"}'));
  expect(sanitizeHeaders(undefined)).toBeUndefined();
  expect(sanitizeHeaders({ "\r\n": "x" })).toBeUndefined();
  expect(sanitizeHeaders({ Precedence: "bulk" })).toEqual({ Precedence: "bulk" });
});

test("the memory mailer numbers what it records", async () => {
  const mailer = new MemoryMailer();
  expect(await mailer.send(base)).toEqual({ provider: "memory", messageId: "mem-1" });
  expect(await mailer.send(base)).toEqual({ provider: "memory", messageId: "mem-2" });
});
