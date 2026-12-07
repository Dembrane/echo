import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AudioError,
  type AudioFormat,
  LocalMedia,
  type Media,
  type MediaSource,
  measureSeconds,
} from "../src";
import { convertFile, decodeSeconds, durationOf, probePlain } from "../src/ffmpeg";

setDefaultTimeout(120_000);

const has = Bun.which("ffmpeg") && Bun.which("ffprobe");

async function ffmpeg(args: string[], stdoutTo?: string) {
  const p = Bun.spawn(["ffmpeg", "-loglevel", "error", "-y", ...args], {
    stdout: stdoutTo ? Bun.file(stdoutTo) : "ignore",
    stderr: "pipe",
  });
  const code = await p.exited;
  if (code !== 0)
    throw new Error(`ffmpeg ${args.join(" ")}: ${await new Response(p.stderr).text()}`);
}

const sine = (s: number) => ["-f", "lavfi", "-i", `sine=frequency=440:duration=${s}`];
const video = (s: number) => ["-f", "lavfi", "-i", `testsrc=duration=${s}:size=160x120:rate=10`];

(has ? describe : describe.skip)("measureSeconds", () => {
  const dir = mkdtempSync(join(tmpdir(), "measure-"));
  const media = new LocalMedia();
  let server: ReturnType<typeof Bun.serve>;
  const at = (name: string) => join(dir, name);
  const src = (name: string, format: AudioFormat): MediaSource => ({
    url: `http://127.0.0.1:${server.port}/${name}`,
    format,
  });
  const measure = (name: string, format: AudioFormat) =>
    measureSeconds(media, src(name, format), Bun.file(at(name)).size);

  // Every upload format people send, each 20 s long.
  const formats: [string, AudioFormat, string[]][] = [
    ["cbr.mp3", "mp3", [...sine(20), "-c:a", "libmp3lame", "-b:a", "64k"]],
    ["vbr.mp3", "mp3", [...sine(20), "-c:a", "libmp3lame", "-q:a", "4"]],
    ["aac.m4a", "m4a", [...sine(20), "-c:a", "aac", "-b:a", "96k"]],
    ["pcm.wav", "wav", [...sine(20), "-c:a", "pcm_s16le"]],
    ["opus.webm", "webm", [...sine(20), "-c:a", "libopus"]],
    ["opus.ogg", "ogg", [...sine(20), "-c:a", "libopus"]],
    ["voice.opus", "opus", [...sine(20), "-c:a", "libopus", "-f", "ogg"]],
    ["vorbis.ogg", "ogg", [...sine(20), "-c:a", "libvorbis"]],
    ["lossless.flac", "flac", [...sine(20), "-c:a", "flac"]],
    [
      "video.mp4",
      "mp4",
      [...video(20), ...sine(20), "-c:v", "libx264", "-c:a", "aac", "-shortest"],
    ],
    [
      "quicktime.mp4",
      "mp4",
      [...video(20), ...sine(20), "-c:v", "libx264", "-c:a", "aac", "-shortest", "-f", "mov"],
    ],
    ["memo.m4a", "m4a", [...sine(20), "-ac", "1", "-ar", "48000", "-c:a", "aac", "-b:a", "64k"]],
    ["alac.m4a", "m4a", [...sine(20), "-c:a", "alac"]],
    // Apple Voice Memos (.qta): AAC in a QuickTime container. The dashboard renames it to .m4a.
    ["voice-memo.m4a", "m4a", [...sine(20), "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-f", "mov"]],
  ];

  // A local ffmpeg can lack an encoder that CI's static build has (Homebrew's ffmpeg 8 has
  // no libvorbis). A format it cannot make is left out locally and still measured in CI.
  const encoders = has
    ? Bun.spawnSync(["ffmpeg", "-hide_banner", "-encoders"]).stdout.toString()
    : "";
  const makeable = formats.filter(([, , args]) => {
    const i = args.indexOf("-c:a");
    return i < 0 || encoders.includes(` ${args[i + 1]} `);
  });

  beforeAll(async () => {
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const name = new URL(req.url).pathname.slice(1);
        if (req.method === "PUT") {
          await Bun.write(at(name), await req.arrayBuffer());
          return new Response(null, { status: 200 });
        }
        const f = Bun.file(at(name));
        return (await f.exists()) ? new Response(f) : new Response("missing", { status: 404 });
      },
    });
    await Promise.all(makeable.map(([name, , args]) => ffmpeg([...args, at(name)])));
    // As MediaRecorder writes it: streamed, so the header carries no Duration.
    await ffmpeg([...sine(20), "-c:a", "libopus", "-f", "webm", "pipe:1"], at("streamed.webm"));
    // A WAV whose RIFF and data sizes claim hours.
    await ffmpeg([...sine(20), "-c:a", "pcm_s16le", at("long-header.wav")]);
    const wav = readFileSync(at("long-header.wav"));
    wav.writeUInt32LE(0x7ffffff0, 4);
    wav.writeUInt32LE(0x7ffffff0, wav.indexOf("data") + 4);
    writeFileSync(at("long-header.wav"), wav);
    // A WebM whose Duration element claims ten hours.
    const webm = readFileSync(at("opus.webm"));
    const d = webm.indexOf(Buffer.from([0x44, 0x89, 0x88]));
    webm.writeDoubleBE(36_000_000, d + 3);
    writeFileSync(at("ten-hours.webm"), webm);
    // A 10 s MP3 whose Xing header covers the whole file, then 30 s more frames.
    await ffmpeg([...sine(10), "-c:a", "libmp3lame", "-b:a", "64k", at("head.mp3")]);
    await ffmpeg([
      ...sine(30),
      "-c:a",
      "libmp3lame",
      "-b:a",
      "64k",
      "-write_xing",
      "0",
      "-id3v2_version",
      "0",
      at("tail.mp3"),
    ]);
    const joined = Buffer.concat([readFileSync(at("head.mp3")), readFileSync(at("tail.mp3"))]);
    let x = joined.indexOf("Xing");
    if (x < 0) x = joined.indexOf("Info");
    joined.writeUInt32BE(joined.length, x + 8 + (joined.readUInt32BE(x + 4) & 1 ? 4 : 0));
    writeFileSync(at("concat.mp3"), joined);
    await ffmpeg([...sine(70), "-c:a", "libmp3lame", "-b:a", "64k", at("seventy.mp3")]);
    // A 60 s WebM whose Duration element claims 10 s.
    await ffmpeg([...sine(60), "-c:a", "libopus", at("sixty.webm")]);
    const short = readFileSync(at("sixty.webm"));
    short.writeDoubleBE(10_000, short.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3);
    writeFileSync(at("short-header.webm"), short);
    // A 60 s VBR MP3 whose Xing frame count is a quarter of the real one.
    await ffmpeg([...sine(60), "-c:a", "libmp3lame", "-q:a", "4", at("vbr-sixty.mp3")]);
    const vbr = readFileSync(at("vbr-sixty.mp3"));
    const v = vbr.indexOf("Xing");
    vbr.writeUInt32BE(Math.floor(vbr.readUInt32BE(v + 8) / 4), v + 8);
    writeFileSync(at("short-xing.mp3"), vbr);
    writeFileSync(at("random.mp3"), crypto.getRandomValues(new Uint8Array(50_000)));
    await ffmpeg([...video(5), "-c:v", "libx264", at("silent-video.mp4")]);
  });

  afterAll(() => {
    server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  test("measures every upload format by decoding it", async () => {
    if (process.env.CI) expect(makeable.map(([n]) => n)).toEqual(formats.map(([n]) => n));
    for (const [name, format] of makeable) {
      const m = await measure(name, format);
      expect({ name, how: "how" in m ? m.how : m }).toEqual({ name, how: "decoded" });
      expect("seconds" in m && Math.abs(m.seconds - 20) < 0.5).toBe(true);
    }
  });

  test("a voice memo in a QuickTime container reads as m4a and converts", async () => {
    const head = readFileSync(at("voice-memo.m4a")).subarray(4, 12).toString("latin1");
    expect(head).toBe("ftypqt  ");
    const probe = await media.probe(src("voice-memo.m4a", "m4a"));
    expect(probe.streams?.map((s) => s.codec_type)).toEqual(["audio"]);
    // ogg is written with libvorbis (src/ffmpeg.ts); see `makeable` for why it may be missing.
    const vorbis = encoders.includes(" libvorbis ") || Boolean(process.env.CI);
    for (const out of vorbis ? (["mp3", "ogg"] as const) : (["mp3"] as const)) {
      const dest = at(`voice-memo.${out}`);
      await convertFile(at("voice-memo.m4a"), "m4a", dest, out);
      expect(Math.abs((durationOf(await probePlain(dest)) ?? 0) - 20)).toBeLessThan(0.5);
    }
  });

  test("missing declared length is decoded", async () => {
    const m = await measure("streamed.webm", "webm");
    expect("how" in m && m.how).toBe("decoded");
    expect("seconds" in m ? m.seconds : -1).toBeCloseTo(20, 0);
  });

  test("wrong declared length is decoded", async () => {
    // ffmpeg caps a WAV's declared data size at the file size, so this one reads true either way.
    const wav = await measure("long-header.wav", "wav");
    expect("seconds" in wav ? wav.seconds : -1).toBeCloseTo(20, 0);
    const webm = await measure("ten-hours.webm", "webm");
    expect(webm).toMatchObject({ how: "decoded" });
    expect("seconds" in webm ? webm.seconds : -1).toBeCloseTo(20, 0);
    const declared = await media.probe(src("concat.mp3", "mp3"));
    expect(Number(declared.format?.duration)).toBeCloseTo(10, 0);
    const mp3 = await measure("concat.mp3", "mp3");
    expect(mp3).toMatchObject({ how: "decoded" });
    expect("seconds" in mp3 ? mp3.seconds : -1).toBeCloseTo(40, 0);
  });

  test("a header declaring too short a length is not trusted", async () => {
    const webmProbe = await media.probe(src("short-header.webm", "webm"));
    expect(Number(webmProbe.format?.duration)).toBeCloseTo(10, 0);
    const webm = await measure("short-header.webm", "webm");
    expect(webm).toMatchObject({ how: "decoded" });
    expect("seconds" in webm ? webm.seconds : -1).toBeCloseTo(60, 0);
    const mp3Probe = await media.probe(src("short-xing.mp3", "mp3"));
    expect(Number(mp3Probe.format?.duration)).toBeLessThan(20);
    const mp3 = await measure("short-xing.mp3", "mp3");
    expect(mp3).toMatchObject({ how: "decoded" });
    expect("seconds" in mp3 ? mp3.seconds : -1).toBeCloseTo(60, 0);
  });

  test("a long true length is not shortened", async () => {
    const m = await measure("seventy.mp3", "mp3");
    expect(m).toMatchObject({ how: "decoded" });
    expect("seconds" in m ? m.seconds : -1).toBeCloseTo(70, 0);
  });

  test("only broken files are unreadable", async () => {
    expect(await measure("random.mp3", "mp3")).toMatchObject({ unreadable: true });
    expect(await measure("silent-video.mp4", "mp4")).toMatchObject({ unreadable: true });
  });

  test("a transient failure is rethrown", async () => {
    const flaky = {
      probe: async () => ({ format: { duration: "1" }, streams: [{ codec_type: "audio" }] }),
      decodedSeconds: async () => {
        throw new AudioError("transient", "media away");
      },
    } as unknown as Media;
    const err = await measureSeconds(flaky, src("cbr.mp3", "mp3"), 1000).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(AudioError);
    expect((err as AudioError).kind).toBe("transient");
  });

  test("a file the probe reads but the decode cannot keeps its declared length", async () => {
    const stub = {
      probe: async () => ({
        format: { duration: "7200" },
        streams: [{ codec_type: "audio" }],
      }),
      decodedSeconds: async () => {
        throw new AudioError("value", "decode failed");
      },
    } as unknown as Media;
    expect(await measureSeconds(stub, src("cbr.mp3", "mp3"), 10_000_000)).toEqual({
      seconds: 7200,
      how: "declared",
    });
  });

  test("measuring hands its signal to the decode and the probe", async () => {
    const seen: (AbortSignal | undefined)[] = [];
    const stub = {
      probe: async (_s: MediaSource, o?: { signal?: AbortSignal }) => {
        seen.push(o?.signal);
        return { format: { duration: "1" }, streams: [{ codec_type: "audio" }] };
      },
      decodedSeconds: async (_s: MediaSource, o?: { signal?: AbortSignal }) => {
        seen.push(o?.signal);
        throw new AudioError("value", "decode failed");
      },
    } as unknown as Media;
    const signal = new AbortController().signal;
    await measureSeconds(stub, src("cbr.mp3", "mp3"), 10_000, signal);
    expect(seen).toEqual([signal, signal]);
  });

  test("an aborted measure stops the download and the decode", async () => {
    const err = await media
      .decodedSeconds(src("seventy.mp3", "mp3"), { signal: AbortSignal.abort() })
      .catch((e) => e);
    expect((err as AudioError).kind).toBe("transient");
    const killed = await decodeSeconds(at("seventy.mp3"), "mp3", AbortSignal.abort()).catch(
      (e) => e,
    );
    expect((killed as AudioError).kind).toBe("transient");
    expect((killed as AudioError).message).toContain("killed");
  });

  test("convert reports the output length", async () => {
    const out = await media.convert({
      source: src("opus.webm", "webm"),
      target: { url: `http://127.0.0.1:${server.port}/converted.mp3`, contentType: "audio/mpeg" },
      outputFormat: "mp3",
    });
    expect(out.bytes).toBeGreaterThan(1000);
    expect(Math.abs((out.seconds ?? -1) - 20)).toBeLessThan(0.5);
  });
});
