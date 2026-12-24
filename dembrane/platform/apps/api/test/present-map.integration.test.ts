import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Access, Policy } from "@dembrane/access";
import { type ChatRoutesDeps, chatDeps, conversationFocus } from "@dembrane/chats";
import { ForbiddenError, newId } from "@dembrane/core";
import { createDb, createTestDatabase } from "@dembrane/db";
import { FakeCompleter, takeUnscopedFakeCalls } from "@dembrane/llm";
import { type PopcornDeps, popcornDeps } from "@dembrane/popcorn";
import { type PilotSnapshot, type PresentRoutesDeps, presentRoutes } from "@dembrane/present";
import { MemoryRateCounter, RateLimiter } from "@dembrane/ratelimit";
import { readPresentationSources } from "@dembrane/reports";
import { Hono } from "hono";
import postgres from "postgres";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const dbName = `present_map_${process.pid}`;
const [project, other, legacy, entered, held, deleted, person] = [
  newId(),
  newId(),
  newId(),
  newId(),
  newId(),
  newId(),
  newId(),
] as const;
const url = `/api/v2/bff/present/projects/${project}/map-pilot`;

(admin ? describe : describe.skip)(
  "Saved views against stored Present results and receipts",
  () => {
    setDefaultTimeout(60_000);
    let database: ReturnType<typeof createDb>;
    const withdrawn = new Set<string>();
    const writes: string[] = [];
    let reads = 0;
    let deny: Policy | undefined;

    const app = (
      projects: string[] = [project],
      signedIn = true,
      present = true,
      readPublished?: NonNullable<PresentRoutesDeps["pilot"]>["readPublished"],
      createReport?: NonNullable<PresentRoutesDeps["pilot"]>["createReport"],
      completer?: FakeCompleter,
    ) => {
      const d = popcornDeps({
        db: database.db,
        flags: { present, canvas: true },
        deck: {
          currentDeck: async () => null,
          excludedObjectIds: async () => withdrawn,
          assembleDeck: async () => {
            writes.push("assembled");
            return null;
          },
          deckObjects: async () => {
            writes.push("assembled by unpinned read");
            throw new Error();
          },
        } as unknown as PopcornDeps["deck"],
        participantBaseUrl: "https://portal.example.test",
        adminBaseUrl: "https://dashboard.example.test",
        showFlow: false,
        dispatchTick: async (_tx, request) => {
          writes.push(request.tickKind);
        },
        logger: { warn: () => {} } as unknown as PopcornDeps["logger"],
        limiter: new RateLimiter(new MemoryRateCounter()),
      });
      const access = {
        project: async (_who: unknown, id: string, policy: Policy) => {
          if (policy === deny || id !== project) throw new ForbiddenError("access.forbidden");
          return { tier: "innovator", role: "owner" };
        },
      } as unknown as Access;
      const a = new Hono();
      a.use(async (c, next) => {
        if (signedIn)
          c.set("principal" as never, { appUserId: person, directusUserId: person } as never);
        await next();
      });
      a.onError((e, c) =>
        c.json(
          { code: (e as { code?: string }).code },
          ((e as { status?: number }).status ?? 500) as 403,
        ),
      );
      a.route(
        "/",
        presentRoutes({
          ...d,
          access,
          hub: async () => ({}) as never,
          map: {} as PresentRoutesDeps["map"],
          pilot: {
            projects,
            ...(completer ? { completer } : {}),
            ...(createReport ? { createReport } : {}),
            ...(readPublished ? { readPublished } : {}),
            focusChat: conversationFocus(
              chatDeps({
                ...d,
                access,
                capture: (() => {}) as unknown as ChatRoutesDeps["capture"],
                models: {} as ChatRoutesDeps["models"],
              }),
            ),
            readSources: async (id) => {
              reads++;
              return readPresentationSources(database.db, id);
            },
          },
        }),
      );
      return a;
    };

    beforeAll(async () => {
      database = createDb({ url: await createTestDatabase(admin as string, dbName), poolMax: 4 });
      const sql = database.client;
      await sql`insert into directus_users (id, email) values (${person}, 'present@example.test')`;
      for (const id of [project, other]) {
        await sql`insert into project (id, name, language, is_conversation_allowed, is_share_gate_pending, anonymize_transcripts, visibility)
        values (${id}, 'Workshop', 'en', true, false, false, 'workspace')`;
      }
      for (const cid of [legacy, entered, held, deleted]) {
        await sql`insert into conversation (id, project_id, title, summary, participant_name, created_at, landscape_status, landscape_entered_at, landscape_text, landscape_review, deleted_at)
        values (${cid}, ${project}, 'PRIVATE_TITLE', 'PRIVATE_SUMMARY', 'PRIVATE_NAME', now(),
          ${cid === legacy ? null : "accepted"}, ${cid === entered || cid === deleted ? new Date().toISOString() : null},
          'PRIVATE_ACCEPTED_TEXT', ${cid === legacy ? null : cid === held ? "held" : "auto_approved"}, ${cid === deleted ? new Date().toISOString() : null})`;
        if (cid === legacy) continue;
        const items = [
          { block: "title", id: "t", status: "approved", text: "A place to sit" },
          {
            block: "demographics",
            id: "d",
            status: "approved",
            rows: [{ key: "area", value: "PRIVATE_AREA" }],
          },
          {
            block: "popcorn",
            id: "p",
            status: "approved",
            kind: "need",
            rev: 2,
            phrase: cid === entered ? "A bench" : "PRIVATE_OTHER",
            quote: "PRIVATE_QUOTE",
          },
          {
            block: "popcorn",
            id: "dropped",
            status: "dropped",
            kind: "need",
            phrase: "PRIVATE_DROPPED",
          },
          {
            block: "popcorn",
            id: "pending",
            status: "pending",
            kind: "need",
            phrase: "PRIVATE_PENDING",
          },
        ];
        await sql`insert into conversation_artifact (id,conversation_id,key,content,receipt,approved_at,last_updated_at)
        values (${newId()},${cid},'receipt','PRIVATE_BODY',${JSON.stringify({ v: 2, items })},now(),now())`;
      }
      await sql`insert into project_report (id, project_id, kind, status, content, user_instructions, public_token, date_created)
      values (11, ${project}, 'popcorn', 'published', '', 'Workshop', 'PRIVATE_TOKEN', now())`;
      const settings = {
        presentation: { blocks: ["popcorn"], hidden_items: ["hidden"] },
        _present_draft: { settings: { presentation: { hidden_items: ["draft-hidden"] } } },
      };
      await sql`insert into canvas_config_revision (id,report_id,popcorn_settings,created_at,cadence_minutes)
      values (${newId()},11,${JSON.stringify(settings)},now(),2)`;
      const state = {
        version: 2,
        run: 1,
        order: [legacy, held, deleted, entered],
        analysis: {
          stakeholders: {
            stakeholders: [
              { id: "org", name: "Neighbours", evidence: { rung: "voiced" }, quoteIds: ["shared"] },
              { id: "board", name: "Council", evidence: { rung: "named" } },
              { id: "office", name: "Office", evidence: { rung: "inferred" } },
              { id: "former", name: "PRIVATE_DELETED_GROUP", quoteIds: ["gone"] },
            ],
            relations: [
              {
                between: ["org", "board"],
                label: "A bench",
                keyword: "PRIVATE_STALE",
                sentiment: -1,
                aspects: [{ quoteIds: ["shared", "gone"] }],
              },
              {
                between: ["office", "board"],
                label: "Maintenance",
                keyword: "Repairs",
                detail: "A private reading of this pair.",
                sentiment: 0.5,
                aspects: [{ quoteIds: ["shared"] }],
              },
              {
                between: ["org", "office"],
                label: "PRIVATE_STALE",
                aspects: [{ quoteIds: ["old"] }],
              },
            ],
          },
        },
        quotes: [
          { id: "shared", transcript: legacy, text: "PRIVATE_PASSAGE", context: "PRIVATE_CONTEXT" },
          { id: "gone", transcript: deleted, text: "PRIVATE_OLD" },
          { id: "old", transcript: entered, text: "PRIVATE_STALE" },
        ],
        conversations: {
          [legacy]: {
            done: true,
            revision: 7,
            items: [
              { id: "visible", phrase: "A bench", source: { text: "PRIVATE_SOURCE" } },
              { id: "hidden", phrase: "PRIVATE_HIDDEN" },
              { id: "withdrawn", phrase: "A shelter" },
              { id: "draft-hidden", phrase: "PRIVATE_DRAFT" },
            ],
          },
          [held]: { items: [{ id: "old", phrase: "PRIVATE_HELD" }] },
          [deleted]: { items: [{ id: "deleted", phrase: "PRIVATE_DELETED" }] },
          [entered]: { fingerprint: "outdated", items: [{ id: "stale", phrase: "PRIVATE_STALE" }] },
        },
      };
      await sql`insert into agent_loop (id,project_id,report_id,name,status,expires_at,cadence_minutes,acting_directus_user_id,failure_count,caps,popcorn_state,created_at)
      values (${newId()},${project},11,'popcorn','active',now()+interval '1 hour',2,${person},0,'{}',${JSON.stringify(state)},now())`;
    });

    afterAll(async () => {
      await database?.close();
      const sql = postgres(admin as string, { max: 1 });
      try {
        await sql.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      } finally {
        await sql.end();
      }
    });

    test("disabled, signed-out, inaccessible and observer requests never read result data", async () => {
      const start = reads;
      expect(await (await app([]).request(`${url}/access`)).json()).toEqual({
        enabled: false,
        canProject: false,
      });
      expect((await app([]).request(`${url}/host`)).status).toBe(404);
      expect((await app([project], true, false).request(`${url}/room`)).status).toBe(404);
      expect((await app([project], false).request(`${url}/host`)).status).toBe(401);
      expect((await app([other]).request(`${url.replace(project, other)}/host`)).status).toBe(404);
      const a = app();
      try {
        deny = "project:update";
        expect(await (await a.request(`${url}/access`)).json()).toEqual({
          enabled: false,
          canProject: false,
        });
        expect((await a.request(`${url}/host`)).status).toBe(403);
        deny = "conversation:read";
        expect((await a.request(`${url}/stakeholders`)).status).toBe(403);
        expect((await a.request(`${url}/host`)).status).toBe(403);
        deny = "report:publish";
        expect((await a.request(`${url}/room`)).status).toBe(404);
      } finally {
        deny = undefined;
      }
      expect(reads).toBe(start);
    });

    test("rechecks masks and withdrawals while keeping editable results and raw passages private", async () => {
      const a = app();
      const r = await a.request(`${url}/host`);
      expect(r.status).toBe(200);
      expect(r.headers.get("Cache-Control")).toContain("no-store");
      const host = (await r.json()) as PilotSnapshot;
      expect(host.staleConversations).toBe(1);
      expect(host.conversations.map((c) => c.title)).toEqual([null, "A place to sit"]);
      expect(host.points).toHaveLength(5);
      expect(host.points[0]).toMatchObject({
        origin: "present",
        verified: false,
        evidence: "PRIVATE_SOURCE",
      });
      expect(host.points[1]).toMatchObject({ roomEligible: false, phrase: "PRIVATE_HIDDEN" });
      expect(host.points[3]).toMatchObject({ roomEligible: false, phrase: "PRIVATE_DRAFT" });
      expect(host.points[4]).toMatchObject({
        origin: "receipt",
        verified: true,
        evidence: "PRIVATE_QUOTE",
      });
      expect(host.points[0]?.id).not.toBe(host.points[4]?.id);
      const room = (await (await a.request(`${url}/room?audience=host`)).json()) as PilotSnapshot;
      expect(room.points).toHaveLength(3);
      expect(room).not.toHaveProperty("staleConversations");
      for (const c of room.conversations) expect(c.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(room.points[0]?.revision).toBe(host.points[0]?.revision);
      for (const secret of ["PRIVATE_", project, legacy, entered])
        expect(JSON.stringify(room)).not.toContain(secret);
      try {
        withdrawn.add("withdrawn");
        expect(await (await a.request(`${url}/host`)).text()).not.toContain("A shelter");
        withdrawn.add("visible");
        const next = (await (await a.request(`${url}/room`)).json()) as PilotSnapshot;
        expect(next.points).toHaveLength(1);
        expect(next.conversations).toHaveLength(1);
        expect(next.conversations[0]?.id).toBe(host.conversations[1]?.id);
        expect(next.conversations[0]?.number).toBe(2);
        expect(next.conversations[0]?.number).toBe(host.conversations[1]?.number);
      } finally {
        withdrawn.clear();
      }
      expect(writes).toEqual([]);
    });

    test("an explicit opening can use just approved receipt text, then clears on withdrawal", async () => {
      const a = app();
      const sql = database.client;
      const [original] =
        await sql`select popcorn_state::text as state from agent_loop where report_id=11`;
      const [approved] =
        await sql`select receipt::text as receipt from conversation_artifact where conversation_id=${entered} and key='receipt'`;
      const items = [
        {
          block: "summary",
          id: "s",
          status: "approved",
          text: "Evening passengers need a sheltered seat.",
        },
        { block: "title", id: "t", status: "pending", text: "PRIVATE_TITLE" },
        { block: "abridged_transcript", id: "a", status: "approved", text: "PRIVATE_TRANSCRIPT" },
        { block: "summary", id: "d", status: "dropped", text: "PRIVATE_DROPPED" },
      ];
      const read = async (target: string) =>
        (await (await a.request(`${url}/${target}`)).json()) as PilotSnapshot;
      try {
        await sql`update agent_loop set popcorn_state='{}' where report_id=11`;
        await sql`update conversation_artifact set receipt=${JSON.stringify({ v: 2, items })} where conversation_id=${entered} and key='receipt'`;
        const host = await read("host");
        expect(host.points).toHaveLength(0);
        expect(host.conversations).toHaveLength(1);
        expect(host.conversations[0]).toMatchObject({ title: null, summary: items[0]?.text });
        expect(host.canOpenConversations).toBe(true);
        expect(host.joinUrl).toBeUndefined();
        expect((await read("room")).conversations).toEqual([]);
        const room = await read("room?opening=conversations");
        expect(room.conversations).toHaveLength(1);
        expect(room.conversations[0]?.summary).toBe(items[0]?.text);
        expect(room.conversations[0]?.revision).toBeUndefined();
        for (const secret of ["PRIVATE_", project, entered, held, deleted]) {
          expect(JSON.stringify([host, room])).not.toContain(secret);
        }
        const chatId = newId();
        await sql`insert into project_chat (id, project_id, chat_mode, is_private, user_created)
          values (${chatId},${project},'agentic',true,${person})`;
        await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript)
          values (${newId()}, ${entered}, now(), 'Private words')`;
        const refs = host.conversations.map(({ id, revision }) => ({ id, revision }));
        const focus = () =>
          a.request(`${url}/chats/${chatId}/focus`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "conversations", refs }),
          });
        expect(await (await focus()).json()).toEqual({ focused: 1, requested: 1 });
        expect([
          ...(await sql`select conversation_id from project_chat_conversation where project_chat_id=${chatId}`),
        ]).toEqual([{ conversation_id: entered }]);
        await sql`update conversation_artifact set receipt=jsonb_set(receipt, '{items,0,text}', '"A changed summary"'::jsonb) where conversation_id=${entered} and key='receipt'`;
        expect((await focus()).status).toBe(409);
        await sql`update conversation_artifact set approved_at=null where conversation_id=${entered} and key='receipt'`;
        expect((await focus()).status).toBe(409);
        expect((await read("room?opening=conversations")).conversations).toEqual([]);
        const empty = await read("host");
        expect(empty.conversations).toEqual([]);
        expect(empty.joinUrl).toBe(
          `https://portal.example.test/en-US/${project}/start?utm_source=popcorn_qr`,
        );
        expect((await read("room?opening=conversations")).joinUrl).toBeUndefined();
        await sql`update project set is_share_gate_pending=true where id=${project}`;
        expect((await read("host")).joinUrl).toBeUndefined();
        await sql`update project set is_share_gate_pending=false,is_conversation_allowed=false where id=${project}`;
        expect((await read("host")).joinUrl).toBeUndefined();
        await sql`update project set is_conversation_allowed=true,is_sample=true where id=${project}`;
        expect((await read("host")).joinUrl).toBeUndefined();
      } finally {
        await sql`update project set is_share_gate_pending=false,is_conversation_allowed=true,is_sample=false where id=${project}`;
        await sql`update agent_loop set popcorn_state=${original?.state} where report_id=11`;
        await sql`update conversation_artifact set receipt=${approved?.receipt}, approved_at=now() where conversation_id=${entered} and key='receipt'`;
      }
    });

    test("the published room reads only its report, intersected with current room permission", async () => {
      const current = (await (await app().request(`${url}/room`)).json()) as PilotSnapshot;
      const point = current.points.find((p) => p.verified);
      if (!point) throw new Error("Missing verified point");
      const item = {
        id: point.id,
        conversationId: point.conversationId,
        phrase: point.phrase,
        verified: true,
        quote: null as string | null,
        demographics: [] as string[],
      };
      const session = { id: point.conversationId, demographics: [] as string[] };
      const report = { popcorns: [item], conversations: [session] };
      let calls = 0;
      const a = app([project], true, true, async (id, version) => {
        expect(id).toBe(project);
        expect(version).toBe(17);
        calls++;
        return report;
      });
      const read = () => a.request(`${url}/room?report=17`);
      expect((await a.request(`${url}/room?report=bogus`)).status).toBe(404);
      expect((await app().request(`${url}/room?report=17`)).status).toBe(404);
      try {
        deny = "report:publish";
        expect((await read()).status).toBe(404);
      } finally {
        deny = undefined;
      }
      expect(calls).toBe(0);
      const response = await read();
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const body = (await response.json()) as PilotSnapshot;
      expect(body.points.map((p) => p.id)).toEqual([point.id]);
      expect(body.conversations.map((c) => c.id)).toEqual([session.id]);
      expect(body).toHaveProperty("report", report);
      expect(JSON.stringify(body)).not.toContain("PRIVATE_");
      for (const patch of [
        { id: "missing" },
        { phrase: "Changed" },
        { verified: false },
        { quote: "PRIVATE_QUOTE" },
        { demographics: ["PRIVATE_VALUE"] },
        { conversationId: "other" },
      ]) {
        report.popcorns = [{ ...item, ...patch }];
        expect((await read()).status).toBe(404);
      }
      report.popcorns = [item];
      report.conversations = [{ ...session, demographics: ["PRIVATE_VALUE"] }];
      expect((await read()).status).toBe(404);
    });

    test("builds a private report from a pinned, permission-checked version and approved sources only", async () => {
      const inputs: unknown[] = [];
      const a = app([project], true, true, undefined, async (id, _who, input) => {
        expect(id).toBe(project);
        inputs.push(input);
        return { id: 42, status: "draft" };
      });
      const host = (await (await a.request(`${url}/host`)).json()) as PilotSnapshot;
      const live = host.points.find((p) => p.origin === "present")!;
      const approved = host.points.find((p) => p.origin === "receipt")!;
      const id = newId();
      const path = `${url}/stories/${id}`;
      const step = {
        stepId: newId(),
        entity: "points",
        layout: "local",
        playback: false,
        selectedId: null,
        ids: [live.id, approved.id],
        revisions: [live.revision, approved.revision],
        title: "Private caption",
        body: "Private note",
      };
      const save = (baseVersion: number, selectedId: string | null) =>
        a.request(path, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseVersion,
            title: "Private sequence",
            steps: [{ ...step, selectedId }],
          }),
        });
      expect((await save(0, null)).status).toBe(201);
      expect((await save(1, live.id)).status).toBe(201);
      const start = (body: unknown, client = a) =>
        client.request(`${path}/report`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const request = { version: 1, excluded: 1 };
      expect((await start(request, app([]))).status).toBe(404);
      expect((await start({ ...request, ids: [approved.id] })).status).toBe(422);
      expect((await start({ version: 1, excluded: 0 })).status).toBe(409);
      expect((await start({ version: 2, excluded: 1 })).status).toBe(409);
      expect((await start({ ...request, version: 3 })).status).toBe(404);
      deny = "report:generate";
      try {
        expect((await start(request)).status).toBe(403);
      } finally {
        deny = undefined;
      }
      expect(inputs).toEqual([]);
      const created = await start(request);
      expect(created.status).toBe(202);
      expect(await created.json()).toEqual({ id: 42, status: "draft" });
      expect(inputs).toMatchObject([{ views: [{ ids: [approved.id], layout: "local" }] }]);
      for (const secret of [
        "Private",
        "PRIVATE_",
        live.phrase,
        live.id,
        approved.phrase,
        approved.revision,
      ]) {
        expect(JSON.stringify(inputs)).not.toContain(secret);
      }
      await database.client`delete from project_map_story_revision where project_id=${project} and story_id=${id}`;
    });

    test("saves private view versions without freezing sources or overwriting another host", async () => {
      const a = app();
      const host = (await (await a.request(`${url}/host`)).json()) as PilotSnapshot;
      const point = host.points[0];
      if (!point) throw new Error("Missing test point");
      const step = {
        stepId: newId(),
        entity: "points",
        layout: "connections",
        playback: false,
        ids: [point.id],
        revisions: [point.revision],
        selectedId: point.id,
        title: "Where to wait",
        body: "Host note",
      };
      const path = `${url}/stories/${newId()}`;
      const save = (baseVersion: number, title: string, steps: unknown[] = [step]) =>
        a.request(path, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ baseVersion, title, steps }),
        });
      expect((await app([]).request(path)).status).toBe(404);
      expect((await app([project], false).request(`${url}/stories`)).status).toBe(401);
      expect((await save(0, "Invalid", [{ ...step, passage: "secret" }])).status).toBe(422);
      expect((await save(0, "Invalid", [step, step])).status).toBe(422);
      expect((await save(0, "Invalid", [{ ...step, selectedId: "aaaaaaaaaaaa" }])).status).toBe(
        409,
      );
      expect((await save(0, "Invalid", [{ ...step, revisions: ["b".repeat(20)] }])).status).toBe(
        409,
      );
      expect((await save(2, "Gap")).status).toBe(409);
      const first = await save(0, "Bus stop");
      expect(first.status).toBe(201);
      expect(await first.json()).toMatchObject({ version: 1, title: "Bus stop", stepCount: 1 });
      const concurrent = await Promise.all([save(1, "Version A"), save(1, "Version B")]);
      expect(concurrent.map((r) => r.status).sort()).toEqual([201, 409]);
      expect((await save(1, "Old tab")).status).toBe(409);
      const list = await a.request(`${url}/stories`);
      expect(list.headers.get("Cache-Control")).toContain("no-store");
      expect(await list.json()).toMatchObject([{ version: 2, stepCount: 1 }]);
      const history = await (await a.request(`${path}/versions`)).json();
      expect(history).toMatchObject([{ version: 2 }, { version: 1 }]);
      expect(JSON.stringify(history)).not.toContain("Host note");
      const firstRead = await (await a.request(`${path}?version=1`)).json();
      expect(firstRead).toMatchObject({ title: "Bus stop", steps: [step] });
      for (const secret of ["PRIVATE_", project, legacy, entered, point.phrase])
        expect(JSON.stringify(firstRead)).not.toContain(secret);
      expect((await a.request(`${path}?version=3`)).status).toBe(404);
      expect((await a.request(`${path}?version=-1`)).status).toBe(404);
      try {
        withdrawn.add("visible");
        const redacted = await (await a.request(path)).json();
        expect(redacted).toMatchObject({ version: 2, steps: [{ body: null, title: null }] });
        expect((await save(2, "Changed")).status).toBe(409);
        deny = "project:update";
        expect((await save(2, "Forbidden")).status).toBe(403);
        expect((await a.request(path)).status).toBe(403);
        expect((await a.request(`${url}/stories`)).status).toBe(403);
        expect((await a.request(`${path}/versions`)).status).toBe(403);
      } finally {
        withdrawn.clear();
        deny = undefined;
      }
      expect(writes).toEqual([]);
    });

    test("Ask rechecks points and passages, attaches each conversation once and respects private threads", async () => {
      const a = app();
      const sql = database.client;
      const [chatId, privateId, otherChat] = [newId(), newId(), newId()];
      await sql`insert into project_chat (id, project_id, chat_mode, is_private, user_created)
        values (${chatId},${project},'agentic',true,${person}),
          (${privateId},${project},'agentic',true,null),
          (${otherChat},${other},'agentic',false,null)`;
      await sql`insert into conversation_chunk (id, conversation_id, timestamp, transcript)
        values (${newId()}, ${legacy}, now(), 'Private words')`;
      const { points } = (await (await a.request(`${url}/host`)).json()) as PilotSnapshot;
      const { quotes } = (await (await a.request(`${url}/stakeholders`)).json()) as {
        quotes: { id: string }[];
      };
      const send = (payload: unknown, target = chatId) =>
        a.request(`${url}/chats/${target}/focus`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
      const selected = {
        type: "points",
        refs: points.slice(0, 2).map(({ id, revision }) => ({ id, revision })),
      };
      const cited = { type: "passages", ids: quotes.map((q) => q.id) };
      expect((await send({ ...selected, project_id: other })).status).toBe(422);
      expect((await send({ type: "passages", ids: ["x".repeat(20)] })).status).toBe(409);
      expect((await send(selected, privateId)).status).toBe(404);
      expect((await send(selected, otherChat)).status).toBe(403);
      try {
        withdrawn.add("visible");
        expect((await send(selected)).status).toBe(409);
        deny = "conversation:read";
        expect((await send(cited)).status).toBe(403);
      } finally {
        withdrawn.clear();
        deny = undefined;
      }
      const attachments = () =>
        sql`select conversation_id from project_chat_conversation where project_chat_id=${chatId}`;
      expect(await attachments()).toHaveLength(0);
      expect(await (await send(selected)).json()).toEqual({ focused: 1, requested: 1 });
      expect(await (await send(cited)).json()).toEqual({ focused: 1, requested: 1 });
      expect([...(await attachments())]).toEqual([{ conversation_id: legacy }]);
    });

    test("only signed-in Analysis gets current citations, with one key for the same passage", async () => {
      const a = app();
      expect((await app([]).request(`${url}/stakeholders`)).status).toBe(404);
      expect((await app([project], false).request(`${url}/stakeholders`)).status).toBe(401);
      expect(await (await a.request(`${url}/stakeholders?availability=1`)).json()).toEqual({
        available: true,
      });
      const response = await a.request(`${url}/stakeholders`);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const result = (await response.json()) as {
        conversationCount: number;
        stakeholders: unknown[];
        relations: { quoteIds: string[] }[];
        quotes: { id: string }[];
      };
      expect(result.stakeholders).toHaveLength(3);
      expect(result.relations).toHaveLength(2);
      expect(result.conversationCount).toBe(2);
      expect(result.quotes).toHaveLength(1);
      expect(result.quotes[0]).toMatchObject({ text: "PRIVATE_PASSAGE", conversationNumber: 1 });
      expect(JSON.stringify(result)).not.toContain("A private reading");
      expect(result.relations).toContainEqual(
        expect.objectContaining({ keyword: "Repairs", sentiment: 0.5 }),
      );
      expect(result.relations).not.toContainEqual(expect.objectContaining({ sentiment: -1 }));
      const slides = await a.request(`${url}/stakeholders?view=slides`);
      expect(slides.headers.get("Cache-Control")).toContain("no-store");
      expect(await slides.text()).toContain("A private reading");
      expect((await app([]).request(`${url}/stakeholders?view=slides`)).status).toBe(404);
      for (const pair of result.relations) expect(pair.quoteIds).toEqual([result.quotes[0]!.id]);
      for (const text of [
        "PRIVATE_CONTEXT",
        "PRIVATE_DELETED_GROUP",
        "PRIVATE_STALE",
        legacy,
        project,
      ])
        expect(JSON.stringify(result)).not.toContain(text);
      expect(await (await a.request(`${url}/room`)).text()).not.toContain("Neighbours");
      try {
        withdrawn.add("board");
        const next = (await (await a.request(`${url}/stakeholders`)).json()) as {
          relations: unknown[];
          quotes: unknown[];
        };
        expect(next.relations).toEqual([]);
        expect(next.quotes).toEqual([]);
      } finally {
        withdrawn.clear();
      }
      expect(writes).toEqual([]);
    });

    describe("what a link stands for", () => {
      const ask = (a: ReturnType<typeof app>, body: unknown) =>
        a.request(`${url}/links`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const withModel = (completer: FakeCompleter, projects = [project], signedIn = true) =>
        app(projects, signedIn, true, undefined, undefined, completer);
      const points = async () => {
        const host = (await (await app().request(`${url}/host`)).json()) as PilotSnapshot;
        return host.points.map((p) => p.id);
      };
      const stored = () =>
        database.client`select link_key, kind from project_map_link where project_id=${project}`;

      test("reads each link once, whichever end comes first, and stores no words", async () => {
        const [one, two] = await points();
        const model = new FakeCompleter().on("PAIRS", '{"links":[{"pair":1,"kind":"negation"}]}');
        const a = withModel(model);
        takeUnscopedFakeCalls();
        const first = await ask(a, { entity: "points", pairs: [[one, two]] });
        expect(first.status).toBe(200);
        expect(first.headers.get("Cache-Control")).toContain("no-store");
        expect(await first.json()).toEqual({ kinds: ["negation"], more: false });
        const again = await ask(a, { entity: "points", pairs: [[two, one]] });
        expect(await again.json()).toEqual({ kinds: ["negation"], more: false });
        expect(model.calls).toHaveLength(1);
        expect(takeUnscopedFakeCalls()).toEqual([]);
        const rows = await stored();
        expect(rows).toHaveLength(1);
        expect(JSON.stringify(rows)).not.toContain("bench");
        // The model gets the two phrases, never what supports them or who said them.
        expect(JSON.stringify(model.calls)).not.toMatch(
          /PRIVATE_(QUOTE|NAME|SOURCE|PASSAGE|TITLE|SUMMARY|ACCEPTED|AREA|DELETED|STALE|HELD)/,
        );
        expect(await (await a.request(`${url}/room`)).text()).not.toContain("negation");
      });

      test("leaves a link plain when the model fails or answers something else", async () => {
        await database.client`delete from project_map_link`;
        const pairs = [(await points()).slice(0, 2)];
        const plain = { kinds: [null], more: false };
        for (const text of ["not json", '{"links":[{"pair":1,"kind":"agrees"}]}', '{"links":[]}'])
          expect(
            await (
              await ask(withModel(new FakeCompleter().on("PAIRS", text)), {
                entity: "points",
                pairs,
              })
            ).json(),
          ).toEqual(plain);
        expect(await (await ask(app(), { entity: "points", pairs })).json()).toEqual(plain);
        expect(await stored()).toHaveLength(0);
      });

      test("refuses outsiders and never asks about an id this host cannot see", async () => {
        const model = new FakeCompleter().on("PAIRS", '{"links":[{"pair":1,"kind":"strong"}]}');
        const [one] = await points();
        const body = { entity: "points", pairs: [[one, "unknownpoint"]] };
        expect((await ask(withModel(model, []), body)).status).toBe(404);
        expect((await ask(withModel(model, [project], false), body)).status).toBe(401);
        expect((await ask(withModel(model), { ...body, pairs: [] })).status).toBe(422);
        expect(await (await ask(withModel(model), body)).json()).toEqual({
          kinds: [null],
          more: false,
        });
        expect(model.calls).toHaveLength(0);
      });
    });

    test("a closed sharing gate and access revocation take effect on the next request", async () => {
      const a = app();
      expect((await a.request(`${url}/room`)).status).toBe(200);
      try {
        deny = "report:view";
        expect((await a.request(`${url}/room`)).status).toBe(403);
        deny = undefined;
        const sql = database.client;
        await sql`update project set is_share_gate_pending=true where id=${project}`;
        expect((await a.request(`${url}/room`)).status).toBe(404);
        const host = (await (await a.request(`${url}/host`)).json()) as PilotSnapshot;
        expect(host.points.every((p) => !p.roomEligible)).toBe(true);
      } finally {
        deny = undefined;
        const sql = database.client;
        await sql`update project set is_share_gate_pending=false where id=${project}`;
      }
      expect(writes).toEqual([]);
    });

    test("only an explicit host request prepares stakeholders, leaving the published slides unchanged", async () => {
      const sql = database.client;
      const settings = () =>
        sql`select popcorn_settings from canvas_config_revision where report_id=11 order by created_at`;
      const before = await settings();
      const prepare = (a: ReturnType<typeof app>) =>
        a.request(`${url}/stakeholders/prepare`, { method: "POST" });
      const host = app();
      try {
        expect((await prepare(app([]))).status).toBe(404);
        expect((await prepare(app([project], false))).status).toBe(401);
        for (const permission of ["project:update", "report:view", "conversation:read"] as const) {
          deny = permission;
          expect((await prepare(host)).status).toBe(403);
        }
        deny = undefined;
        expect(writes).toEqual([]);
        const response = await prepare(host);
        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ status: "queued" });
        expect((await prepare(host)).status).toBe(429);
        expect(writes).toEqual(["prepare:stakeholders"]);
        expect(await settings()).toEqual(before);
      } finally {
        deny = undefined;
        writes.length = 0;
      }
    });
  },
);
