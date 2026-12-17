import { join, normalize } from "node:path";
import { CLIENT_IP_HEADER, PROXY_SECRET_HEADER, resolveClientIp } from "@dembrane/http/client-ip";

// Shared with IS_REPORT_EMBED in the portal. Never relax framing for a dashboard,
// a recording, or a link that can select another report via query parameters.
const REPORT_EMBED_PATH =
  /^\/[a-z]{2}-[A-Z]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/report\/embed\/[1-9]\d{0,14}$/i;

export interface WebOptions {
  readonly distDir: string;
  readonly headers: Record<string, string>;
  /** Written into /runtime-config.js, read by the frontend before any module loads. */
  readonly runtime: Record<string, unknown>;
  /** Forward /api here; unset serves the frontend only. */
  readonly apiOrigin?: string | undefined;
  /** Our own proxies in front of this server, skipped when reading the caller's address. */
  readonly trustedProxies?: readonly string[] | undefined;
  /** Shared with the API, which then takes the caller's address from this server. */
  readonly proxySecret?: string | undefined;
  readonly release: string;
  /** False removes the Tally script from the page. Defaults to true. */
  readonly analytics?: boolean | undefined;
}

/** index.html without the Tally embed script, for deployments that switch analytics off. */
export function withoutTally(html: string): string {
  // Line by line, not a regex: the page is ours and puts the embed on a line of its own.
  return html
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return !(
        t.startsWith("<script") &&
        t.endsWith("</script>") &&
        t.includes('src="https://tally.so/')
      );
    })
    .join("\n");
}

/**
 * A PR preview names its pull request, so the frontend can show which PR it is and link to
 * it. Every other environment adds nothing, so staging and prod render exactly as before.
 */
export function previewRuntime(
  env: string,
  web: { readonly previewPr?: number | undefined; readonly previewRepo: string },
): { previewPr?: number; previewRepo?: string } {
  if (env !== "preview" || !web.previewPr) return {};
  return { previewPr: web.previewPr, previewRepo: web.previewRepo };
}

const PARTICIPANT_PATH =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

/** A portal link, /:language?/:projectId/..., the only kind of page the portal serves. */
export function isParticipantPath(path: string): boolean {
  return PARTICIPANT_PATH.test(path);
}

const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
  "proxy-authorization",
  "proxy-authenticate",
];

/**
 * Serves the built frontend. Unknown paths get index.html so client-side routes load on
 * refresh. /api is forwarded to the API on the same origin, so sign-in cookies stay
 * first-party on any host and the browser never makes a cross-origin call.
 */
export function createHandler(opts: WebOptions) {
  const indexPath = join(opts.distDir, "index.html");
  const runtimeJs = `window.__ECHO_RUNTIME__ = ${JSON.stringify(opts.runtime)};\n`;

  const withHeaders = (res: Response, extra: Record<string, string> = {}) => {
    for (const [k, v] of Object.entries({ ...opts.headers, ...extra })) res.headers.set(k, v);
    return res;
  };

  return async function handle(req: Request, peer?: string | null): Promise<Response> {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);

    if (path === "/health") return Response.json({ status: "ok", release: opts.release });
    if (path === "/runtime-config.js") {
      return withHeaders(
        new Response(runtimeJs, { headers: { "content-type": "text/javascript; charset=utf-8" } }),
        {
          "Cache-Control": "no-store",
        },
      );
    }
    if (opts.apiOrigin && (path === "/api" || path.startsWith("/api/")))
      return proxy(req, url, opts.apiOrigin, peer ?? null, opts);

    const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
    if (safe !== "/" && !safe.includes("\0")) {
      const filePath = join(opts.distDir, safe);
      const file = Bun.file(filePath);
      if (await file.exists()) {
        const immutable = safe.startsWith("/assets/");
        return withHeaders(await serveFile(req, filePath, file.type), {
          "Cache-Control": immutable
            ? "public, max-age=31536000, immutable"
            : safe === "/version.json"
              ? "no-store"
              : "public, max-age=300",
        });
      }
      if (safe.startsWith("/assets/"))
        return withHeaders(new Response("Not found", { status: 404 }));
    }
    // The portal only serves participant links; anything else is a dashboard URL.
    if (opts.runtime.role === "portal" && !isParticipantPath(url.pathname)) {
      const target = new URL(String(opts.runtime.dashboardUrl));
      // Setting only the path keeps the host fixed, so "//evil.com" can't redirect off-site.
      target.pathname = url.pathname.replace(/^\/+/, "/");
      target.search = url.search;
      return withHeaders(new Response(null, { status: 302, headers: { Location: target.href } }));
    }
    const participant = opts.runtime.role === "portal";
    const embed = participant && REPORT_EMBED_PATH.test(url.pathname);
    // Both the public receipt and the dashboard's /start/receipt handoff carry an
    // access key. Never load the form widget on those links, even from a compressed copy.
    const receipt = /\/receipt\/*$/i.test(path) && url.searchParams.has("k");
    const response = withHeaders(
      opts.analytics === false || embed || receipt
        ? new Response(withoutTally(await Bun.file(indexPath).text()), {
            headers: { "content-type": "text/html; charset=utf-8" },
          })
        : await serveFile(req, indexPath, "text/html; charset=utf-8"),
      { "Cache-Control": receipt ? "no-store" : "no-cache" },
    );
    // The portal can enter the map through client-side navigation. Set the policy
    // on its initial HTML too, so same-origin requests never repeat a receipt URL.
    if (receipt || embed) response.headers.set("Referrer-Policy", "no-referrer");
    else if (participant) response.headers.set("Referrer-Policy", "strict-origin");
    if (embed) {
      // Only a published map can render here. Keep our normal resource policy and
      // disable capture even if the embedding site explicitly grants permission.
      const headers = response.headers;
      const policy = headers.get("Content-Security-Policy");
      if (policy) {
        headers.set(
          "Content-Security-Policy",
          policy.replace(/(^|; )frame-ancestors [^;]+/, "$1frame-ancestors 'self' https:"),
        );
        headers.delete("X-Frame-Options");
      }
      headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    }
    return response;
  };
}

// Best first. The build writes these copies next to each text file (precompress.ts).
const ENCODINGS = [
  ["br", ".br"],
  ["gzip", ".gz"],
] as const;

/** Whether Accept-Encoding lists the encoding without refusing it by q=0. */
function accepts(header: string | null, encoding: string): boolean {
  if (!header) return false;
  return header.split(",").some((part) => {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (name?.trim() !== encoding) return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    return !q || Number(q.slice(2)) > 0;
  });
}

/**
 * Sends the build's compressed copy of a file when the browser takes it, else the file as
 * built. A Range request asks for byte offsets of the file as built, so it never gets a copy.
 */
async function serveFile(req: Request, path: string, type: string): Promise<Response> {
  const headers = { "content-type": type, vary: "Accept-Encoding" };
  if (!req.headers.has("range")) {
    const accept = req.headers.get("accept-encoding");
    for (const [encoding, ext] of ENCODINGS) {
      if (!accepts(accept, encoding)) continue;
      const copy = Bun.file(path + ext);
      if (await copy.exists())
        return new Response(copy, { headers: { ...headers, "content-encoding": encoding } });
    }
  }
  return new Response(Bun.file(path), { headers });
}

async function proxy(
  req: Request,
  url: URL,
  origin: string,
  peer: string | null,
  opts: Pick<WebOptions, "trustedProxies" | "proxySecret">,
): Promise<Response> {
  const target = new URL(url.pathname + url.search, origin);
  const headers = new Headers(req.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  // The API sees this server as its caller. It learns the browser's address from these two
  // headers, which are only ever ours: whatever arrived under the same names is dropped.
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(PROXY_SECRET_HEADER);
  if (opts.proxySecret) {
    headers.set(CLIENT_IP_HEADER, resolveClientIp(req.headers, peer, opts));
    headers.set(PROXY_SECRET_HEADER, opts.proxySecret);
  }
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
  headers.delete("host");
  // The browser's signal cancels the upstream request when the browser goes away. Without it
  // a closed tab left its event stream open on the API until Cloud Run's request timeout, and
  // enough of those filled every API slot, so the portal's pings got 429s.
  const upstream = await fetch(target, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? null : req.body,
    redirect: "manual",
    signal: req.signal,
  });
  const out = new Headers(upstream.headers);
  for (const h of HOP_BY_HOP) out.delete(h);
  out.delete("content-encoding");
  out.delete("content-length");
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: out,
  });
}
