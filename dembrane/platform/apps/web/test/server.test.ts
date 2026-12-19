import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { securityHeaders } from "../src/headers";
import { createHandler, previewRuntime } from "../src/server";

const dist = mkdtempSync(join(tmpdir(), "echo-web-"));
mkdirSync(join(dist, "assets"));
writeFileSync(join(dist, "index.html"), "<html>app</html>");
writeFileSync(join(dist, "assets", "app-abc.js"), "console.log(1)");
writeFileSync(join(dist, "version.json"), '{"v":1}');
// What the build's precompress step writes next to each text file.
writeFileSync(join(dist, "assets", "app-abc.js.br"), "br-bytes");
writeFileSync(join(dist, "assets", "app-abc.js.gz"), "gz-bytes");
writeFileSync(join(dist, "index.html.br"), "br-index");

let upstream: ReturnType<typeof Bun.serve>;
let openStreamAborted: Promise<void> = Promise.resolve();
beforeAll(() => {
  upstream = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const u = new URL(req.url);
      if (u.pathname === "/api/open-stream") {
        // A stream that never ends by itself, like the health and monitor streams.
        openStreamAborted = new Promise<void>((resolve) =>
          req.signal.addEventListener("abort", () => resolve()),
        );
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode("event: ping\n\n"));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (u.pathname === "/api/stream") {
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode("event: connected\n\n"));
              c.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (u.pathname === "/api/gzipped") {
        return new Response(Bun.gzipSync(JSON.stringify({ ok: true })), {
          headers: { "content-type": "application/json", "content-encoding": "gzip" },
        });
      }
      return Response.json({
        path: u.pathname + u.search,
        method: req.method,
        body: req.method === "POST" ? await req.text() : null,
        cookie: req.headers.get("cookie"),
        fwd: req.headers.get("x-forwarded-host"),
        clientIp: req.headers.get("x-dembrane-client-ip"),
        proxySecret: req.headers.get("x-dembrane-proxy-secret"),
      });
    },
  });
});
afterAll(() => upstream.stop());

const handler = (extra: Partial<Parameters<typeof createHandler>[0]> = {}) =>
  createHandler({
    ...extra,
    distDir: dist,
    release: "r1",
    runtime: { env: "testing", role: "dashboard", apiBase: "/api" },
    apiOrigin: `http://127.0.0.1:${upstream.port}`,
    headers: securityHeaders({
      own: ["https://dash.example"],
      storage: ["https://storage.googleapis.com"],
    }),
  });

test("client-side routes get index.html, uncached, with the security headers", async () => {
  const res = await handler()(new Request("https://dash.example/en-US/w/123/projects"));
  expect(await res.text()).toBe("<html>app</html>");
  expect(res.headers.get("cache-control")).toBe("no-cache");
  expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  expect(res.headers.get("content-security-policy")).toContain(
    "connect-src 'self' https://dash.example wss://dash.example",
  );
});

test("hashed assets are cached for a year; a missing asset is a 404, not the app", async () => {
  const ok = await handler()(new Request("https://dash.example/assets/app-abc.js"));
  expect(ok.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  const missing = await handler()(new Request("https://dash.example/assets/gone.js"));
  expect(missing.status).toBe(404);
});

const get = (path: string, headers: Record<string, string> = {}) =>
  handler()(new Request(`https://dash.example${path}`, { headers }));

test("assets go out as brotli when the browser takes it, else gzip, else as built", async () => {
  const br = await get("/assets/app-abc.js", { "accept-encoding": "gzip, deflate, br" });
  expect(br.headers.get("content-encoding")).toBe("br");
  expect(await br.text()).toBe("br-bytes");
  expect(br.headers.get("content-type")).toContain("javascript");
  expect(br.headers.get("vary")).toBe("Accept-Encoding");
  expect(br.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

  const gz = await get("/assets/app-abc.js", { "accept-encoding": "gzip" });
  expect(gz.headers.get("content-encoding")).toBe("gzip");
  expect(await gz.text()).toBe("gz-bytes");

  const plain = await get("/assets/app-abc.js");
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(await plain.text()).toBe("console.log(1)");
  expect(plain.headers.get("vary")).toBe("Accept-Encoding");
});

test("an encoding the browser refuses with q=0 is not sent", async () => {
  const res = await get("/assets/app-abc.js", { "accept-encoding": "br;q=0, gzip;q=0.5" });
  expect(res.headers.get("content-encoding")).toBe("gzip");
});

test("index.html is sent compressed on client-side routes too", async () => {
  const res = await get("/en-US/w/123/projects", { "accept-encoding": "br" });
  expect(res.headers.get("content-encoding")).toBe("br");
  expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-cache");
});

test("a Range request gets the file as built, never a compressed copy", async () => {
  const res = await get("/assets/app-abc.js", { "accept-encoding": "br", range: "bytes=0-3" });
  expect(res.headers.get("content-encoding")).toBeNull();
});

test("a file without a compressed copy goes out as built", async () => {
  const res = await get("/version.json", { "accept-encoding": "br, gzip" });
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(await res.text()).toBe('{"v":1}');
});

test("path traversal cannot leave the dist directory", async () => {
  const res = await handler()(new Request("https://dash.example/../../etc/passwd"));
  expect(await res.text()).toBe("<html>app</html>");
});

test("runtime config is served uncached as a script", async () => {
  const res = await handler()(new Request("https://dash.example/runtime-config.js"));
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.text()).toBe(
    'window.__ECHO_RUNTIME__ = {"env":"testing","role":"dashboard","apiBase":"/api"};\n',
  );
});

test("/api is forwarded with method, query, body and cookies, on the same origin", async () => {
  const res = await handler()(
    new Request("https://dash.example/api/v2/me?x=1", {
      method: "POST",
      body: "hi",
      headers: { cookie: "dembrane.session_token=abc" },
    }),
  );
  expect(await res.json()).toEqual({
    path: "/api/v2/me?x=1",
    method: "POST",
    body: "hi",
    cookie: "dembrane.session_token=abc",
    fwd: "dash.example",
    clientIp: null,
    proxySecret: null,
  });
});

test("the API is told the caller's address, resolved here, with the shared secret", async () => {
  const secret = "p".repeat(40);
  const res = await handler({ proxySecret: secret, trustedProxies: ["203.0.113.1"] })(
    new Request("https://dash.example/api/v2/me", {
      headers: {
        "x-forwarded-for": "192.0.2.99, 198.51.100.7, 203.0.113.1",
        "x-dembrane-client-ip": "192.0.2.99",
        "x-dembrane-proxy-secret": "from-the-caller",
      },
    }),
  );
  expect(await res.json()).toMatchObject({ clientIp: "198.51.100.7", proxySecret: secret });
});

test("without a shared secret neither header is forwarded", async () => {
  const res = await handler()(
    new Request("https://dash.example/api/v2/me", {
      headers: { "x-dembrane-client-ip": "192.0.2.99", "x-dembrane-proxy-secret": "x" },
    }),
  );
  expect(await res.json()).toMatchObject({ clientIp: null, proxySecret: null });
});

test("event streams pass through the proxy", async () => {
  const res = await handler()(new Request("https://dash.example/api/stream"));
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(await res.text()).toBe("event: connected\n\n");
});

test("a compressed API response is passed on once, not encoded twice", async () => {
  const res = await get("/api/gzipped", { "accept-encoding": "gzip" });
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(await res.json()).toEqual({ ok: true });
});

test("a browser that goes away cancels the upstream stream", async () => {
  const browser = new AbortController();
  const res = await handler()(
    new Request("https://dash.example/api/open-stream", { signal: browser.signal }),
  );
  const reader = res.body?.getReader();
  await reader?.read();
  browser.abort();
  const cancelled = await Promise.race([
    openStreamAborted.then(() => true),
    Bun.sleep(2000).then(() => false),
  ]);
  expect(cancelled).toBe(true);
});

test("only a PR preview names its pull request in the runtime config", () => {
  const web = { previewPr: 1234, previewRepo: "Dembrane/echo" };
  expect(previewRuntime("preview", web)).toEqual({ previewPr: 1234, previewRepo: "Dembrane/echo" });
  expect(previewRuntime("preview", { previewRepo: "Dembrane/echo" })).toEqual({});
  // staging and prod never carry one, even if the variable leaked into their deploy.
  expect(previewRuntime("staging", web)).toEqual({});
  expect(previewRuntime("prod", web)).toEqual({});
});

const PID = "01a1aaff-233f-71c7-a330-34d273960099";
const portal = createHandler({
  distDir: dist,
  release: "r1",
  runtime: {
    env: "testing",
    role: "portal",
    apiBase: "/api",
    dashboardUrl: "https://dash.example",
  },
  headers: securityHeaders({ own: ["https://dash.example"], storage: [] }),
});

test("receipt links and handoffs keep the key out of referrers and the widget", async () => {
  const withWidget = mkdtempSync(join(tmpdir(), "echo-receipt-"));
  const html = '<head>\n<script src="https://tally.so/widgets/embed.js"></script>\n</head>';
  writeFileSync(join(withWidget, "index.html"), html);
  writeFileSync(join(withWidget, "index.html.br"), "br-with-widget");
  try {
    for (const [role, path] of [
      ["portal", `/nl-NL/${PID}/receipt?k=r1.example&view=map`],
      ["portal", `/${PID}/receipt/?k=r1.example`],
      ["dashboard", `/en-US/start/receipt?p=${PID}&k=r1.example`],
    ] as const) {
      const serve = createHandler({
        distDir: withWidget,
        release: "r1",
        runtime: { role },
        headers: securityHeaders({ own: [], storage: [] }),
      });
      const response = await serve(
        new Request(`https://example.test${path}`, {
          headers: { "accept-encoding": "br" },
        }),
      );
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(await response.text()).toBe("<head>\n</head>");
    }
  } finally {
    rmSync(withWidget, { recursive: true, force: true });
  }
});

test("navigating from recording to the map sends only the origin as a referrer", async () => {
  for (const path of [`/${PID}/start`, `/nl-NL/${PID}/conversation/${PID}/finish`]) {
    const response = await portal(new Request(`https://portal.example${path}`));
    expect(response.headers.get("referrer-policy")).toBe("strict-origin");
  }
  expect((await get("/projects")).headers.get("referrer-policy")).toBe(
    "strict-origin-when-cross-origin",
  );
});

test("only the portal's exact public report embed allows an HTTPS frame", async () => {
  const page = `/nl-NL/${PID}/report/embed/42`;
  const embedded = await portal(new Request(`https://portal.example${page}?view=themes`));
  expect(embedded.status).toBe(200);
  expect(embedded.headers.get("x-frame-options")).toBeNull();
  expect(embedded.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'self' https:;",
  );
  expect(embedded.headers.get("content-security-policy")).toContain("base-uri 'self'");
  expect(embedded.headers.get("permissions-policy")).toContain("microphone=()");
  expect(embedded.headers.get("referrer-policy")).toBe("no-referrer");
  for (const path of [
    `/nl-NL/${PID}/report`,
    `/nl-NL/${PID}/start?next=${page}`,
    `/nl-NL/${PID}/conversation/${PID}/finish`,
    `${page}/start`,
    `${page}/`,
    `${page}xyz`,
    page.replace("42", "0"),
    page.replace("/embed/", "/%65mbed/"),
  ]) {
    const ordinary = await portal(new Request(`https://portal.example${path}`));
    expect(ordinary.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(ordinary.headers.get("content-security-policy")).not.toContain(
      "frame-ancestors 'self' https:;",
    );
  }
  expect((await get(page)).headers.get("x-frame-options")).toBe("SAMEORIGIN");
});
const location = async (path: string) => {
  const res = await portal(new Request(`https://portal.example${path}`));
  return { status: res.status, location: res.headers.get("location") };
};

test("the portal sends anything that isn't a participant link to the dashboard, query kept", async () => {
  expect(await location("/")).toEqual({ status: 302, location: "https://dash.example/" });
  expect(await location("/?ref=email")).toEqual({
    status: 302,
    location: "https://dash.example/?ref=email",
  });
  for (const path of ["/o/123/account", "/login", "/nl-NL", "/home", `/projects/${PID}/overview`])
    expect(await location(path)).toEqual({ status: 302, location: `https://dash.example${path}` });
});

test("the portal never redirects off the dashboard host", async () => {
  expect((await location("//evil.example/x")).location).toBe("https://dash.example/evil.example/x");
  expect((await location("/\\evil.example")).location).toBe("https://dash.example/evil.example");
});

test("the portal serves participant links, its files and its API", async () => {
  for (const path of [`/${PID}`, `/nl-NL/${PID}/start`, `/en-US/${PID}/conversation/${PID}/text`]) {
    const res = await portal(new Request(`https://portal.example${path}`));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<html>app</html>");
  }
  expect((await portal(new Request("https://portal.example/version.json"))).status).toBe(200);
  expect((await portal(new Request("https://portal.example/health"))).status).toBe(200);
});

test("the dashboard serves every path itself", async () => {
  expect((await handler()(new Request("https://dash.example/"))).status).toBe(200);
  expect((await handler()(new Request("https://dash.example/login"))).status).toBe(200);
});
