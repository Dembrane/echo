import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AudioError, type AudioErrorKind, noMergeableChunks } from "./errors";
import {
  analysePauses,
  concatFiles,
  convertFile,
  cutFile,
  decodeSeconds,
  durationOf,
  type Pauses,
  type ProbeResult,
  probeFile,
  probePlain,
  probeUrl,
} from "./ffmpeg";
import type { AudioFormat } from "./formats";

/** An object to read: a presigned GET URL and the format its name carries. */
export interface MediaSource {
  readonly url: string;
  readonly format: AudioFormat;
  /** The stored name, for error messages (merge reports failures per chunk). */
  readonly name?: string | undefined;
}

/** An object to write: a presigned PUT URL signed for this content type. */
export interface MediaTarget {
  readonly url: string;
  readonly contentType: string;
}

export interface MergeResult {
  /** Seconds, or -1 when the merged file could not be probed (as before). */
  readonly duration: number;
  readonly skipped: readonly { readonly name: string; readonly error: string }[];
}

/** Lets a caller that gives up stop the job (the request, the download, ffmpeg). */
export interface Cancel {
  readonly signal?: AbortSignal | undefined;
}

/**
 * The ffmpeg work the pipeline hands over. Inputs and outputs are presigned URLs, so the
 * media service holds no bucket credentials and works against any S3 provider.
 */
export interface Media {
  probe(source: MediaSource, opts?: Cancel): Promise<ProbeResult>;
  /** ffprobe straight on a URL, without a format hint (duration of an upload). */
  probeUrl(url: string, opts?: Cancel): Promise<ProbeResult>;
  convert(
    req: {
      source: MediaSource;
      target: MediaTarget;
      outputFormat: "mp3" | "ogg";
    },
    opts?: Cancel,
  ): Promise<{ bytes: number; seconds?: number | null }>;
  /** The decoded length of the first audio stream, for a file whose header cannot be trusted. */
  decodedSeconds(source: MediaSource, opts?: Cancel): Promise<{ seconds: number }>;
  /** Cuts the source into pieces of the given start and length, each to its own target. */
  split(
    req: {
      source: MediaSource;
      pieces: readonly { start: number; duration: number; target: MediaTarget }[];
    },
    opts?: Cancel,
  ): Promise<void>;
  /** The pauses in a file, for cutting a long recording where nobody speaks. */
  silences(
    req: {
      source: MediaSource;
      method?: "fixed" | "adaptive" | undefined;
      noiseDb?: number | undefined;
      alpha?: number | undefined;
      minSeconds?: number | undefined;
    },
    opts?: Cancel,
  ): Promise<{ duration: number } & Pauses>;
  /**
   * Merges sources in order into one file: each is probed, converted when it is not
   * already in the output format, and skipped when it fails; all failing is an error.
   */
  merge(
    req: {
      sources: readonly MediaSource[];
      target: MediaTarget;
      outputFormat: "mp3" | "ogg";
    },
    opts?: Cancel,
  ): Promise<MergeResult>;
}

/** A loop, not a regex: a regex over a configured URL is flagged as slow on many slashes. */
function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end--;
  return url.slice(0, end);
}

/** The bucket has no such object. Retried like any failed download, except inside a merge. */
class InputGone extends AudioError {
  constructor() {
    super("transient", "download failed: 404");
  }
}

async function download(url: string, path: string, signal?: AbortSignal): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, signal ? { signal } : {});
  } catch (err) {
    throw new AudioError("transient", `download failed: ${(err as Error).message}`);
  }
  if (res.status === 404) throw new InputGone();
  if (!res.ok) throw new AudioError("transient", `download failed: ${res.status}`);
  try {
    await Bun.write(path, res);
  } catch (err) {
    throw new AudioError("transient", `download failed: ${(err as Error).message}`);
  }
  if (Bun.file(path).size === 0) throw new AudioError("value", "Input file is empty");
}

async function upload(target: MediaTarget, path: string, signal?: AbortSignal): Promise<number> {
  const file = Bun.file(path);
  let res: Response;
  try {
    res = await fetch(target.url, {
      method: "PUT",
      headers: { "content-type": target.contentType },
      body: file,
      ...(signal && { signal }),
    });
  } catch (err) {
    throw new AudioError("transient", `upload failed: ${(err as Error).message}`);
  }
  if (!res.ok)
    throw new AudioError("transient", `upload failed: ${res.status} ${await res.text()}`);
  return file.size;
}

async function inTemp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "echo-media-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Runs ffmpeg in this process: the media service itself, and local development. */
export class LocalMedia implements Media {
  probe(source: MediaSource, opts?: Cancel) {
    return inTemp(async (dir) => {
      const p = join(dir, `input.${source.format}`);
      await download(source.url, p, opts?.signal);
      return probeFile(p, source.format, opts?.signal);
    });
  }

  probeUrl(url: string, opts?: Cancel) {
    return probeUrl(url, undefined, opts?.signal);
  }

  convert(
    req: { source: MediaSource; target: MediaTarget; outputFormat: "mp3" | "ogg" },
    opts?: Cancel,
  ) {
    return inTemp(async (dir) => {
      const input = join(dir, `input.${req.source.format}`);
      const output = join(dir, `output.${req.outputFormat}`);
      await download(req.source.url, input, opts?.signal);
      await convertFile(input, req.source.format, output, req.outputFormat, opts?.signal);
      let seconds: number | null;
      try {
        seconds = durationOf(await probePlain(output, opts?.signal));
      } catch {
        seconds = null;
      }
      return { bytes: await upload(req.target, output, opts?.signal), seconds };
    });
  }

  decodedSeconds(source: MediaSource, opts?: Cancel) {
    return inTemp(async (dir) => {
      const p = join(dir, `input.${source.format}`);
      await download(source.url, p, opts?.signal);
      return { seconds: await decodeSeconds(p, source.format, opts?.signal) };
    });
  }

  split(
    req: {
      source: MediaSource;
      pieces: readonly { start: number; duration: number; target: MediaTarget }[];
    },
    opts?: Cancel,
  ) {
    return inTemp(async (dir) => {
      const source = join(dir, `source.${req.source.format}`);
      await download(req.source.url, source, opts?.signal);
      for (const [i, piece] of req.pieces.entries()) {
        const out = join(dir, `split_${i}.${req.source.format}`);
        await cutFile(source, out, req.source.format, piece.start, piece.duration, opts?.signal);
        await upload(piece.target, out, opts?.signal);
      }
    });
  }

  silences(
    req: {
      source: MediaSource;
      method?: "fixed" | "adaptive" | undefined;
      noiseDb?: number | undefined;
      alpha?: number | undefined;
      minSeconds?: number | undefined;
    },
    opts?: Cancel,
  ) {
    return inTemp(async (dir) => {
      const p = join(dir, `input.${req.source.format}`);
      await download(req.source.url, p, opts?.signal);
      const duration = durationOf(await probeFile(p, req.source.format, opts?.signal)) ?? 0;
      const found = await analysePauses(
        p,
        {
          ...(req.method && { method: req.method }),
          ...(req.noiseDb !== undefined && { noiseDb: req.noiseDb }),
          ...(req.alpha !== undefined && { alpha: req.alpha }),
          ...(req.minSeconds !== undefined && { minSeconds: req.minSeconds }),
        },
        opts?.signal,
      );
      // JSON cannot carry Infinity, and a pause left open runs to the end of the file.
      return {
        duration,
        ...found,
        silences: found.silences.map((x) => ({ start: x.start, end: Math.min(x.end, duration) })),
      };
    });
  }

  merge(
    req: {
      sources: readonly MediaSource[];
      target: MediaTarget;
      outputFormat: "mp3" | "ogg";
    },
    opts?: Cancel,
  ) {
    return inTemp(async (dir): Promise<MergeResult> => {
      const signal = opts?.signal;
      const ready: string[] = [];
      const skipped: { name: string; error: string }[] = [];
      let transient = false;
      let gone = false;
      for (const [i, s] of req.sources.entries()) {
        const name = s.name ?? s.url;
        try {
          const input = join(dir, `in_${i}.${s.format}`);
          await download(s.url, input, signal);
          const probe = await probeFile(input, s.format, signal);
          const formatName = String(probe.format?.format_name ?? "").toLowerCase();
          if (formatName.includes(req.outputFormat)) ready.push(input);
          else {
            const converted = join(dir, `chunk_${i}.${req.outputFormat}`);
            await convertFile(input, s.format, converted, req.outputFormat, signal);
            ready.push(converted);
          }
        } catch (err) {
          // The caller went away: stop, do not skip this chunk and carry on to the next.
          if (signal?.aborted) throw err;
          skipped.push({ name, error: (err as Error).message });
          // Bad bytes surface as probe or convert errors, and a file that is not there stays
          // that way; anything else is transport (storage, network) and a retry can succeed.
          if (err instanceof InputGone) gone = true;
          else if (!(err instanceof AudioError && err.terminal)) transient = true;
        }
      }
      // Without a chunk a retry could read, the merged file would stand as the recording.
      if (transient || (gone && !ready.length))
        throw new AudioError(
          "transient",
          `Could not read every chunk: ${skipped.map((s) => s.error).join("; ")}`,
        );
      if (!ready.length) {
        throw noMergeableChunks(
          skipped.map((s) => s.name),
          skipped.map((s) => s.error),
        );
      }
      const list = join(dir, "concat_list.txt");
      await Bun.write(list, ready.map((p) => `file '${p}'\n`).join(""));
      const merged = join(dir, `merged.${req.outputFormat}`);
      await concatFiles(list, merged, req.outputFormat, signal);
      let duration = -1;
      try {
        duration = durationOf(await probePlain(merged, signal)) ?? -1;
      } catch {
        duration = -1;
      }
      await upload(req.target, merged, signal);
      return { duration, skipped };
    });
  }
}

/**
 * The worker's client for apps/media. Each call is one request the media service
 * handles alone on its instance; in Cloud Run the request carries an identity token
 * for the service's audience, so only the worker's service account can call it.
 */
export class HttpMedia implements Media {
  constructor(
    private readonly baseUrl: string,
    private readonly opts: {
      readonly timeoutMs: number;
      /** An ID token for the media service's URL; absent locally and with MEDIA_AUTH=none. */
      readonly idToken?: () => Promise<string>;
    },
  ) {}

  probe(source: MediaSource, opts?: Cancel) {
    return this.call<ProbeResult>("probe", { source }, opts?.signal);
  }
  probeUrl(url: string, opts?: Cancel) {
    return this.call<ProbeResult>("probe-url", { url }, opts?.signal);
  }
  convert(
    req: { source: MediaSource; target: MediaTarget; outputFormat: "mp3" | "ogg" },
    opts?: Cancel,
  ) {
    return this.call<{ bytes: number; seconds?: number | null }>("convert", req, opts?.signal);
  }
  decodedSeconds(source: MediaSource, opts?: Cancel) {
    return this.call<{ seconds: number }>("decoded-seconds", { source }, opts?.signal);
  }
  async split(
    req: {
      source: MediaSource;
      pieces: readonly { start: number; duration: number; target: MediaTarget }[];
    },
    opts?: Cancel,
  ) {
    await this.call("split", req, opts?.signal);
  }
  silences(
    req: {
      source: MediaSource;
      method?: "fixed" | "adaptive" | undefined;
      noiseDb?: number | undefined;
      alpha?: number | undefined;
      minSeconds?: number | undefined;
    },
    opts?: Cancel,
  ) {
    return this.call<{ duration: number } & Pauses>("silences", req, opts?.signal);
  }
  merge(
    req: {
      sources: readonly MediaSource[];
      target: MediaTarget;
      outputFormat: "mp3" | "ogg";
    },
    opts?: Cancel,
  ) {
    return this.call<MergeResult>("merge", req, opts?.signal);
  }

  private async call<T>(op: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.opts.idToken) headers.authorization = `Bearer ${await this.opts.idToken()}`;
    let res: Response;
    try {
      res = await fetch(`${withoutTrailingSlashes(this.baseUrl)}/${op}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        // MEDIA_TIMEOUT_SECONDS stays the outer cap; a caller's signal can end it sooner.
        signal: signal
          ? AbortSignal.any([AbortSignal.timeout(this.opts.timeoutMs), signal])
          : AbortSignal.timeout(this.opts.timeoutMs),
      });
    } catch (err) {
      throw new AudioError("transient", `media ${op} unreachable: ${(err as Error).message}`);
    }
    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      throw new AudioError("transient", `media ${op} aborted: ${(err as Error).message}`);
    }
    if (res.ok) return (text ? JSON.parse(text) : null) as T;
    let payload: { kind?: AudioErrorKind; message?: string } = {};
    try {
      payload = JSON.parse(text);
    } catch {}
    throw new AudioError(
      payload.kind ?? "transient",
      payload.message ?? `media ${op}: ${res.status}`,
    );
  }
}

/**
 * How callers prove themselves to the media service (MEDIA_AUTH). google_id_token is Cloud
 * Run's metadata-server token, so only the caller's service account gets in; none sends no
 * Authorization header, for a media service reachable only inside its cluster.
 */
export type MediaAuth = "google_id_token" | "none";

/** The HttpMedia auth options for a mode; spread into its options. */
export function mediaAuth(
  auth: MediaAuth,
  audience: string,
): { readonly idToken?: () => Promise<string> } {
  return auth === "google_id_token" ? { idToken: metadataIdToken(audience) } : {};
}

/** A Cloud Run identity token from the metadata server, cached until shortly before it expires. */
export function metadataIdToken(audience: string): () => Promise<string> {
  let cached: { token: string; until: number } | null = null;
  return async () => {
    if (cached && cached.until > Date.now()) return cached.token;
    const res = await fetch(
      `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(audience)}`,
      { headers: { "Metadata-Flavor": "Google" } },
    );
    if (!res.ok) throw new AudioError("transient", `identity token: ${res.status}`);
    const token = await res.text();
    // Tokens live an hour; refresh with ten minutes to spare.
    cached = { token, until: Date.now() + 50 * 60_000 };
    return token;
  };
}
