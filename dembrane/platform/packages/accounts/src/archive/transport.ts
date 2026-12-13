import { ArchiveError, MAX_PDF_BYTES, requireArchive } from "./model";

export type Request = (url: string, init: RequestInit) => Promise<Response>;
export type Credentials = Partial<Record<"notion" | "drive" | "attio", string>>;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const origins = {
  notion: "https://api.notion.com/v1/",
  attio: "https://api.attio.com/v2/",
  drive: "https://www.googleapis.com/drive/v3/",
} as const;

async function bounded(response: Response, max: number) {
  const size = Number(response.headers.get("content-length"));
  requireArchive(size <= max && response.body, "Missing or oversized response");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.length;
      requireArchive(total <= max, "Response exceeded the size limit");
      parts.push(part.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(parts, total);
}

// The only requests carrying a provider credential use a fixed API origin.
// No redirects, cookies or authenticated retries to an attachment's host.
export class Reader {
  constructor(
    private readonly tokens: Credentials,
    private readonly send: Request = (url, init) => fetch(url, init),
    private readonly pause = sleep,
  ) {}

  private async request(url: string, init: RequestInit, max: number, service: string) {
    for (let attempt = 0; attempt < 4; attempt++) {
      let response: Response;
      try {
        response = await this.send(url, {
          ...init,
          redirect: "error",
          credentials: "omit",
          signal: AbortSignal.timeout(45_000),
        });
      } catch {
        throw new ArchiveError(`${service} request failed. Check access and retry the read.`);
      }
      if (response.status === 200) return bounded(response, max);
      await response.body?.cancel();
      if (response.status !== 429 && response.status < 500)
        throw new ArchiveError(`${service} refused the read (HTTP ${response.status})`);
      const delay = Number(response.headers.get("retry-after"));
      if (delay > 60) break;
      await this.pause(Math.max(1000 * 2 ** attempt, Number.isFinite(delay) ? delay * 1000 : 0));
    }
    throw new ArchiveError(`${service} is unavailable. Retry later.`);
  }

  private api(service: keyof Credentials, path: string, body?: unknown, max = 16 * 1024 * 1024) {
    const token = this.tokens[service];
    requireArchive(token, `Missing read credential for ${service}`);
    return this.request(
      origins[service] + path,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(service === "notion" && { "Notion-Version": "2026-12-01" }),
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      max,
      service,
    );
  }

  async json(service: keyof Credentials, path: string, body?: unknown): Promise<unknown> {
    return JSON.parse((await this.api(service, path, body)).toString("utf8"));
  }

  drivePdf(id: string) {
    return this.api(
      "drive",
      `files/${id}?alt=media&supportsAllDrives=true`,
      undefined,
      MAX_PDF_BYTES,
    );
  }

  notionPdf(value: string) {
    const url = hosted(value);
    requireArchive(url, "Unsupported Notion file host");
    return this.request(url.href, { method: "GET" }, MAX_PDF_BYTES, "Notion attachment");
  }
}

export function hosted(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash)
    return null;
  if (
    url.hostname === "s3.us-west-2.amazonaws.com" &&
    (url.pathname.startsWith("/secure.notion-static.com/") ||
      url.pathname.startsWith("/prod-files-secure/"))
  )
    return url;
  if (
    ["prod-files-secure.s3.us-west-2.amazonaws.com", "file.notion.so", "files.notion.so"].includes(
      url.hostname,
    )
  )
    return url;
  return null;
}
