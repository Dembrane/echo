import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";
import { Access, DrizzleAccessStore } from "@dembrane/access";
import { LocalMedia } from "@dembrane/audio";
import { newId, PlatformError } from "@dembrane/core";
import { createDb } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import type { EnqueueOptions, JobDefinition } from "@dembrane/queue";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { FakeTranscriber } from "@dembrane/transcription";
import { Hono } from "hono";
import postgres from "postgres";
import type { ConversationsDeps } from "../src/deps";
import { FREE_LIMIT_SKIPPED } from "../src/free-audio";
import { ParticipantTokens } from "../src/participant-token";
import { portalRoutes } from "../src/portal/routes";
import { conversationAudioRoutes } from "../src/v1/audio-routes";
import {
  admin,
  fakeModels,
  freshDatabase,
  localBucket,
  PROJECT,
  quiet,
  seed,
  tone,
} from "./pipeline-harness";

// The upload paths the parity stack cannot run (it has no bucket): the legacy upload,
// presigned form upload and confirm, the unplayable-file rule, merge on first play and
// retranscribe, against a real database, the filesystem bucket and real ffmpeg.
const run = admin && Bun.which("ffmpeg") ? describe : describe.skip;

run("portal uploads and audio routes", () => {
  setDefaultTimeout(60_000);
  let sql: postgres.Sql;
  let close: () => Promise<void>;
  let app: Hono<Env>;
  let d: ConversationsDeps;
  const bucket = localBucket();
  const enqueued: { job: string; payload: unknown; opts?: EnqueueOptions }[] = [];
  // The dashboard side (audio routes) acts as the project's owner: the seeded project has
  // no workspace, so its creator reaches it through the legacy path.
  const owner: Signed = { appUserId: newId(), directusUserId: newId(), isStaff: false };

  beforeAll(async () => {
    const url = await freshDatabase("conv_portal_test");
    const database = createDb({ url, poolMax: 3 });
    close = () => database.close();
    sql = postgres(url, { max: 2, onnotice: () => {} });
    d = {
      db: database.db,
      access: new Access(new DrizzleAccessStore(database.db)),
      audio: bucket.storage,
      audioUrls: bucket.urls,
      jobs: {
        async enqueue<J extends JobDefinition>(def: J, payload: unknown, opts?: EnqueueOptions) {
          enqueued.push({ job: def.name, payload, ...(opts && { opts }) });
          return "run";
        },
      },
      models: fakeModels().models,
      media: new LocalMedia(),
      transcriber: new FakeTranscriber(),
      hub: null,
      limiter: new RateLimiter(new MemoryRateCounter()),
      logger: quiet,
      tokens: new ParticipantTokens("t".repeat(48), false),
      settings: {
        participantTokenRequired: false,
        monitorEnabled: true,
        webhooksEnabled: false,
        dashboardUrl: "http://dashboard.test",
      },
      now: () => new Date(),
    };
    app = new Hono<Env>();
    app.use(async (c, next) => {
      c.set("principal", owner);
      await next();
    });
    app.route("/", portalRoutes(d));
    app.route("/", conversationAudioRoutes(d));
    // The API's error handler in one line: platform errors keep their status and detail.
    app.onError((err, c) =>
      err instanceof PlatformError
        ? c.json({ detail: err.details ?? err.message }, err.status as 400)
        : c.json({ detail: "Internal Server Error" }, 500),
    );
  });
  afterAll(async () => {
    bucket.server.stop(true);
    await sql.end();
    await close();
  });

  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  test("initiate issues a participant token that the conversation routes accept", async () => {
    await seed(sql, newId());
    const res = await post(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
      name: "P",
      pin: "",
    });
    expect(res.status).toBe(200);
    const token = res.headers.get("x-participant-token") as string;
    const { id } = (await res.json()) as { id: string };
    const ok = await app.request(`/api/participant/projects/${PROJECT}/conversations/${id}`, {
      headers: { "x-participant-token": token },
    });
    expect(ok.status).toBe(200);
    const forged = await app.request(`/api/participant/projects/${PROJECT}/conversations/${id}`, {
      headers: { "x-participant-token": `${token.slice(0, -2)}xx` },
    });
    expect(forged.status).toBe(403);
  });

  test("a new project's privacy setting is visible before recording and sticks to each conversation", async () => {
    const projectId = newId();
    await sql`insert into project (id, name, language, is_conversation_allowed) values (${projectId}, 'Privacy', 'en', true)`;
    const path = `/api/participant/projects/${projectId}`;
    const project = async () =>
      (await app.request(path)).json() as Promise<{ anonymize_transcripts: boolean }>;
    const start = async (incognito?: boolean) =>
      (
        await post(`${path}/conversations/initiate`, {
          incognito,
          name: "Test",
          pin: "",
          source: "PORTAL_AUDIO",
        })
      ).json() as Promise<{ id: string }>;
    expect((await project()).anonymize_transcripts).toBe(true);
    const first = await start(false);
    await sql`update project set anonymize_transcripts = false where id = ${projectId}`;
    expect((await project()).anonymize_transcripts).toBe(false);
    const second = await start();
    const mode = async (id: string) =>
      (await sql`select is_anonymized from conversation where id=${id}`)[0]?.is_anonymized;
    expect(await mode(first.id)).toBe(true);
    expect(await mode(second.id)).toBe(false);
    expect(await mode((await start(true)).id)).toBe(true);
  });

  test("the portal receives card timings and images without private Explore instructions", async () => {
    const projectId = newId(),
      id = newId(),
      image = { id: newId(), alt: "A flooded street" };
    const card = { id, rounds: 3, endsAt: null, image };
    const settings = {
      hostImages: [],
      explore: [
        { ...card, mode: "custom", prompt: "A private instruction", crossPollination: false },
      ],
    };
    await sql`insert into project (id, name, language, is_conversation_allowed, is_get_reply_enabled, explore_card_positions, portal_card_settings)
      values (${projectId}, 'Privacy', 'en', true, true, ARRAY[0], ${sql.json(settings)})`;
    const res = await app.request(`/api/participant/projects/${projectId}`);
    const value = (await res.json()) as { portal_card_plan: unknown };
    expect(value.portal_card_plan).toEqual({ hostImages: [], explore: [card] });
    expect(JSON.stringify(value)).not.toContain("A private instruction");
  });

  test("initiate with a tag the participant picked links the tag to the conversation", async () => {
    await seed(sql, newId());
    const tag = newId();
    await sql`insert into project_tag (id, project_id, text) values (${tag}, ${PROJECT}, 'Lighting')`;
    const res = await post(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
      name: "Tagged",
      pin: "",
      source: "PORTAL_AUDIO",
      tag_id_list: [tag],
      user_agent: "Mozilla/5.0",
      visitor_id: "69e5a80c-a25e-49db-84e5-7eb947c1ad84",
    });
    expect(res.status).toBe(200);
    const { id } = (await res.json()) as { id: string };
    const links =
      await sql`select project_tag_id from conversation_project_tag where conversation_id = ${id}`;
    expect(links.map((l) => l.project_tag_id)).toEqual([tag]);
  });

  test("initiate stamps recording consent columns from server legal basis and accepted consent payload", async () => {
    await seed(sql, newId());
    await sql`update project set legal_basis = 'consent' where id = ${PROJECT}`;
    try {
      const withConsent = await post(
        `/api/participant/projects/${PROJECT}/conversations/initiate`,
        {
          name: "Consented",
          pin: "",
          consent: { accepted: true, version: "2026-11-30", basis: "spoofed" },
        },
      );
      expect(withConsent.status).toBe(200);
      const { id: acceptedId } = (await withConsent.json()) as { id: string };
      const [acceptedRow] = await sql`
        select consent_accepted_at, consent_version, consent_basis
        from conversation
        where id = ${acceptedId}
      `;
      expect(acceptedRow?.consent_basis).toBe("consent");
      expect(acceptedRow?.consent_version).toBe("2026-11-30");
      expect(acceptedRow?.consent_accepted_at).not.toBeNull();

      const tooLong = await post(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
        name: "Overlong",
        pin: "",
        consent: { accepted: true, version: "x".repeat(33) },
      });
      expect(tooLong.status).toBe(422);
    } finally {
      await sql`update project set legal_basis = null where id = ${PROJECT}`;
    }

    // Without consent (e.g. older dembrane-go clients): backward-compatible, basis still stamped.
    const withoutConsent = await post(
      `/api/participant/projects/${PROJECT}/conversations/initiate`,
      {
        name: "LegacyClient",
        pin: "",
      },
    );
    expect(withoutConsent.status).toBe(200);
    const { id: legacyId } = (await withoutConsent.json()) as { id: string };
    const [legacyRow] = await sql`
      select consent_accepted_at, consent_version, consent_basis
      from conversation
      where id = ${legacyId}
    `;
    expect(legacyRow?.consent_basis).toBe("client-managed");
    expect(legacyRow?.consent_accepted_at).toBeNull();
    expect(legacyRow?.consent_version).toBeNull();

    // A notice-only card has no checkbox: the card version is kept, acceptance never is.
    const noticeOnly = await post(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
      name: "NoticeOnly",
      pin: "",
      consent: { accepted: true, version: "2026-11-30" },
    });
    expect(noticeOnly.status).toBe(200);
    const { id: noticeId } = (await noticeOnly.json()) as { id: string };
    const [noticeRow] = await sql`
      select consent_accepted_at, consent_version, consent_basis
      from conversation
      where id = ${noticeId}
    `;
    expect(noticeRow?.consent_basis).toBe("client-managed");
    expect(noticeRow?.consent_version).toBe("2026-11-30");
    expect(noticeRow?.consent_accepted_at).toBeNull();
  });

  test("replies: oldest first, only through the conversation's own project", async () => {
    const conv = newId();
    await seed(sql, conv);
    await sql`insert into conversation_reply (id, conversation_id, content_text, type, date_created)
      values (${newId()}, ${conv}, 'second', 'assistant_reply', '2026-09-27T10:05:00Z'),
             (${newId()}, ${conv}, 'first', 'assistant_reply', '2026-09-27T10:00:00Z')`;
    const res = await app.request(
      `/api/participant/projects/${PROJECT}/conversations/${conv}/replies`,
    );
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { content_text: string; date_created: string }[];
    expect(rows.map((r) => r.content_text)).toEqual(["first", "second"]);
    expect(rows[0]?.date_created).toBe("2026-09-27T10:00:00.000Z");
    const elsewhere = await app.request(
      `/api/participant/projects/${newId()}/conversations/${conv}/replies`,
    );
    expect(elsewhere.status).toBe(404);
  });

  test("a presigned form upload is confirmed into a chunk; one under 1 KB is marked unplayable", async () => {
    const cid = newId();
    await seed(sql, cid);
    const url = await post(`/api/participant/conversations/${cid}/get-upload-url`, {
      filename: "rec.webm",
      content_type: "audio/webm",
      conversation_id: cid,
    });
    expect(url.status).toBe(200);
    const issued = (await url.json()) as {
      chunk_id: string;
      upload_url: string;
      fields: Record<string, string>;
      file_url: string;
    };
    expect(issued.file_url).toBe(
      bucket.urls.fileUrl(`conversation/${cid}/chunks/${issued.chunk_id}-rec.webm`),
    );
    const form = new FormData();
    for (const [k, v] of Object.entries(issued.fields)) form.append(k, v);
    form.append("file", new Blob([new Uint8Array(5000)], { type: "audio/webm" }), "rec.webm");
    expect((await fetch(issued.upload_url, { method: "POST", body: form })).status).toBe(204);
    const done = await post(`/api/participant/conversations/${cid}/confirm-upload`, {
      chunk_id: issued.chunk_id,
      file_url: issued.file_url,
      timestamp: new Date().toISOString(),
    });
    expect(done.status).toBe(200);

    const small = (await (
      await post(`/api/participant/conversations/${cid}/get-upload-url`, {
        filename: "tiny.webm",
        content_type: "audio/webm",
        conversation_id: cid,
      })
    ).json()) as typeof issued;
    const f2 = new FormData();
    for (const [k, v] of Object.entries(small.fields)) f2.append(k, v);
    f2.append("file", new Blob([new Uint8Array(100)]), "tiny.webm");
    await fetch(small.upload_url, { method: "POST", body: f2 });
    const tiny = await post(`/api/participant/conversations/${cid}/confirm-upload`, {
      chunk_id: small.chunk_id,
      file_url: small.file_url,
      timestamp: new Date().toISOString(),
    });
    expect(tiny.status).toBe(200);
    const rows =
      await sql`select path, error from conversation_chunk where conversation_id = ${cid} order by created_at`;
    expect(rows.map((r) => r.error)).toEqual([null, "Audio not playable"]);
    const probe = await post(`/api/participant/conversations/${cid}/check-s3`, {});
    const { probe_url } = (await probe.json()) as { probe_url: string };
    expect(
      (
        await fetch(probe_url, {
          method: "PUT",
          body: "probe",
          headers: { "content-type": "text/plain" },
        })
      ).status,
    ).toBe(200);
  });

  test("a repeated confirm of one upload returns the same chunk and stores it once", async () => {
    const cid = newId();
    await seed(sql, cid);
    const issued = (await (
      await post(`/api/participant/conversations/${cid}/get-upload-url`, {
        filename: "rec.webm",
        content_type: "audio/webm",
        conversation_id: cid,
      })
    ).json()) as {
      chunk_id: string;
      upload_url: string;
      fields: Record<string, string>;
      file_url: string;
    };
    const form = new FormData();
    for (const [k, v] of Object.entries(issued.fields)) form.append(k, v);
    form.append("file", new Blob([new Uint8Array(5000)], { type: "audio/webm" }), "rec.webm");
    await fetch(issued.upload_url, { method: "POST", body: form });
    const confirm = () =>
      post(`/api/participant/conversations/${cid}/confirm-upload`, {
        chunk_id: issued.chunk_id,
        file_url: issued.file_url,
        timestamp: new Date().toISOString(),
      });
    const first = await confirm();
    const again = await confirm();
    expect([first.status, again.status]).toEqual([200, 200]);
    const ids = [
      ((await first.json()) as { id: string }).id,
      ((await again.json()) as { id: string }).id,
    ];
    expect(ids).toEqual([issued.chunk_id, issued.chunk_id]);
    const rows = await sql`select id from conversation_chunk where conversation_id = ${cid}`;
    expect(rows.map((r) => r.id)).toEqual([issued.chunk_id]);
  });

  test("no file name or browser breaks an upload: long names, dots, over-long name and user agent", async () => {
    // A dashboard upload: the conversation is named after the file, then the file is posted.
    const long =
      "(Audio) Jan Peeters - Voorbereidend gesprek thematafel Wanneer begint zorg - interview met de buurtwerking en het lokaal dienstencentrum 2026-10.m4a";
    for (const filename of [long, "Interview... deel 2.M4A", `${"x".repeat(300)}.m4a`]) {
      await seed(sql, newId());
      const started = await post(`/api/participant/projects/${PROJECT}/conversations/initiate`, {
        name: filename,
        pin: "",
        source: "DASHBOARD_UPLOAD",
        user_agent: `Mozilla/5.0 ${"[FBAN/FBIOS;FBAV/1]".repeat(20)}`,
      });
      expect(started.status).toBe(200);
      const { id: cid } = (await started.json()) as { id: string };
      const url = await post(`/api/participant/conversations/${cid}/get-upload-url`, {
        filename,
        content_type: "audio/x-m4a",
        conversation_id: cid,
      });
      expect(url.status).toBe(200);
      const issued = (await url.json()) as {
        chunk_id: string;
        upload_url: string;
        fields: Record<string, string>;
        file_url: string;
      };
      const form = new FormData();
      for (const [k, v] of Object.entries(issued.fields)) form.append(k, v);
      form.append("file", new Blob([new Uint8Array(5000)], { type: "audio/x-m4a" }), filename);
      expect((await fetch(issued.upload_url, { method: "POST", body: form })).status).toBe(204);
      const done = await post(`/api/participant/conversations/${cid}/confirm-upload`, {
        chunk_id: issued.chunk_id,
        file_url: issued.file_url,
        timestamp: new Date().toISOString(),
      });
      expect(done.status).toBe(200);
      const key = bucket.urls.keyOf(issued.file_url);
      expect(key.startsWith(`conversation/${cid}/chunks/${issued.chunk_id}-`)).toBe(true);
      expect(key.endsWith(".m4a")).toBe(true);
      expect(key.length).toBeLessThan(200);
      const [row] = await sql`select path from conversation_chunk where conversation_id = ${cid}`;
      expect(row?.path).toBe(issued.file_url);
      const [conv] =
        await sql`select participant_name, participant_user_agent from conversation where id = ${cid}`;
      expect(conv?.participant_name).toBe(filename.slice(0, 255));
      expect(conv?.participant_user_agent).toHaveLength(255);
    }
  });

  test("the first play merges the chunks; later plays reuse the merged file; retranscribe clones it", async () => {
    const cid = newId();
    await seed(sql, cid);
    await sql`insert into directus_users (id, email, status) values (${owner.directusUserId}, 'owner@example.test', 'active')
      on conflict do nothing`;
    await sql`update project set directus_user_id = ${owner.directusUserId} where id = ${PROJECT}`;
    for (const [i, name] of ["a.webm", "b.mp3"].entries()) {
      const key = `conversation/${cid}/chunks/${newId()}-${name}`;
      const codec = name.endsWith("mp3") ? ["-c:a", "libmp3lame"] : ["-c:a", "libopus"];
      await bucket.storage.put(key, await tone(join(bucket.root, `m${i}-${name}`), 2, codec));
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, source)
        values (${newId()}, ${cid}, now() + ${`${i} seconds`}::interval, ${bucket.urls.fileUrl(key)}, 'PORTAL_AUDIO')`;
    }
    const first = await app.request(
      `/api/conversations/${cid}/content?return_url=true&signed=false`,
    );
    expect(first.status).toBe(200);
    const merged = (await first.json()) as string;
    expect(merged).toContain(`audio-conversations/merged-${cid}-`);
    const [row] = await sql`select merged_audio_path, duration from conversation where id = ${cid}`;
    expect(row?.merged_audio_path).toBe(merged);
    expect(Number(row?.duration)).toBeGreaterThan(3.5);
    const again = await app.request(
      `/api/conversations/${cid}/content?return_url=true&signed=false`,
    );
    expect(await again.json()).toBe(merged);
    const redirect = await app.request(`/api/conversations/${cid}/content`);
    expect(redirect.status).toBe(307);
    expect(
      await (await fetch(redirect.headers.get("location") as string)).arrayBuffer(),
    ).toBeTruthy();

    const receipt = { v: 1, seq: 3, items: [{ id: "title", block: "title", status: "approved" }] };
    await sql`update conversation set title = 'Buses' where id = ${cid}`;
    await sql`insert into conversation_artifact (id, conversation_id, key, topic_label, content, receipt, approved_at, read_aloud_stream_url)
      values (${newId()}, ${cid}, 'receipt', 'Receipt', '# Buses', ${sql.json(receipt)}, now(), '')`;
    const clone = await post(`/api/conversations/${cid}/retranscribe`, {
      new_conversation_name: "Again",
      attach_verified_artifacts: true,
    });
    const body = (await clone.json()) as { status: string; new_conversation_id: string };
    expect(body.status).toBe("success");
    const [c] =
      await sql`select source, is_finished, participant_name, merged_audio_path from conversation where id = ${body.new_conversation_id}`;
    expect(c).toMatchObject({ source: "CLONE", is_finished: true, participant_name: "Again" });
    const links =
      await sql`select link_type from conversation_link where target_conversation_id = ${body.new_conversation_id}`;
    expect(links.map((l) => l.link_type)).toEqual(["CLONE"]);
    // The clone keeps the receipt, cards and history included, and its verified title.
    const [titled] =
      await sql`select title from conversation where id = ${body.new_conversation_id}`;
    const [source] = await sql`select title from conversation where id = ${cid}`;
    expect(titled?.title).toBe(source?.title);
    const [copied] =
      await sql`select key, content, receipt from conversation_artifact where conversation_id = ${body.new_conversation_id}`;
    expect(copied).toMatchObject({ key: "receipt", content: "# Buses", receipt });

    // Older approved text and its audio are unredacted too. Even a direct API
    // request to attach them must not bypass the redaction chosen for the copy.
    await sql`insert into conversation_artifact (id, conversation_id, key, topic_label, content, approved_at, read_aloud_stream_url)
      values (${newId()}, ${cid}, 'legacy', 'Next steps', 'Ask Alex at the station', now(), 'legacy-audio')`;
    const anon = await post(`/api/conversations/${cid}/retranscribe`, {
      new_conversation_name: "Again, anonymised",
      use_pii_redaction: true,
      attach_verified_artifacts: true,
    });
    const anonBody = (await anon.json()) as { status: string; new_conversation_id: string };
    expect(anonBody.status).toBe("success");
    const [anonTitled] =
      await sql`select title, is_anonymized from conversation where id = ${anonBody.new_conversation_id}`;
    expect(anonTitled).toMatchObject({ title: null, is_anonymized: true });
    const anonCopied =
      await sql`select key from conversation_artifact where conversation_id = ${anonBody.new_conversation_id}`;
    expect(anonCopied).toHaveLength(0);
    // The host can read the transcript. A direct playback request or another
    // transcription must not turn a protected copy back into playable audio.
    const incognito = anonBody.new_conversation_id;
    const [clip] =
      await sql`select id from conversation_chunk where conversation_id = ${incognito} limit 1`;
    expect(clip?.id).toBeTruthy();
    const base = `/api/conversations/${incognito}`;
    expect((await app.request(`${base}/content?return_url=true`)).status).toBe(404);
    expect((await app.request(`${base}/chunks/${clip?.id}/content`)).status).toBe(404);
    const attempt = await post(`${base}/retranscribe`, {
      new_conversation_name: "New copy",
      use_pii_redaction: false,
      attach_verified_artifacts: false,
    });
    expect(await attempt.json()).toMatchObject({ status: "error" });
    const originalArtifacts =
      await sql`select key from conversation_artifact where conversation_id = ${cid} order by key`;
    expect(originalArtifacts.map((row) => row.key)).toEqual(["legacy", "receipt"]);
  });

  describe("refusals answer with what happened, not a server error", () => {
    const askUrl = (cid: string) =>
      post(`/api/participant/conversations/${cid}/get-upload-url`, {
        filename: "rec.webm",
        content_type: "audio/webm",
        conversation_id: cid,
      });

    test("a closed portal answers 403 conversation.not_open", async () => {
      const closed = newId();
      const cid = newId();
      await sql`insert into project (id, name, language, is_conversation_allowed)
        values (${closed}, 'Closed', 'en', false)`;
      await sql`insert into conversation (id, project_id, participant_name, source, created_at, updated_at)
        values (${cid}, ${closed}, 'Tester', 'PORTAL_AUDIO', now(), now())`;

      const res = await askUrl(cid);

      expect(res.status).toBe(403);
    });

    test("the upload URL rate limit answers 429 with the wait", async () => {
      const cid = newId();
      await seed(sql, cid);
      for (let i = 0; i < 40; i++) expect((await askUrl(cid)).status).toBe(200);

      const res = await askUrl(cid);

      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ detail: "Too many requests. Try again later." });
    });

    test("a confirm with a file URL this API never issued answers 400", async () => {
      const cid = newId();
      await seed(sql, cid);

      const res = await post(`/api/participant/conversations/${cid}/confirm-upload`, {
        chunk_id: newId(),
        file_url: "not a url",
        timestamp: new Date().toISOString(),
      });

      expect(res.status).toBe(400);
    });
  });

  test("a chunk the free limit refused serves no audio", async () => {
    const cid = newId();
    await seed(sql, cid);
    await sql`insert into directus_users (id, email, status) values (${owner.directusUserId}, 'owner@example.test', 'active')
      on conflict do nothing`;
    await sql`update project set directus_user_id = ${owner.directusUserId} where id = ${PROJECT}`;
    const [ok, refused] = [newId(), newId()];
    for (const [id, error] of [
      [ok, null],
      [refused, FREE_LIMIT_SKIPPED],
    ] as const) {
      const url = bucket.urls.fileUrl(`conversation/${cid}/chunks/${id}-a.mp3`);
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, path, source, error)
        values (${id}, ${cid}, now(), ${url}, 'PORTAL_AUDIO', ${error})`;
    }
    const url = (id: string) =>
      `/api/conversations/${cid}/chunks/${id}/content?return_url=true&signed=false`;
    expect((await app.request(url(ok))).status).toBe(200);
    const res = await app.request(url(refused));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ detail: "No content found" });
  });
});
