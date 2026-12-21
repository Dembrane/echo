import { expect, test } from "bun:test";
import { PRODUCERS_KEY, type ProducerServices } from "@dembrane/analysis";
import { createDb } from "@dembrane/db";
import { FakeCompleter } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import postgres from "postgres";
import { RevisionService } from "../../analysis/src/revisions";
import { appClient, executorDeps, quiet } from "../../analysis/test/harness";
import { analysisDeck } from "../src/deck";
import { dict, type Json, list } from "../src/py";
import {
  type PopcornDeps,
  popcornDeps,
  readRehearsalDeck,
  readStakeholderFiles,
} from "../src/service";
import { voiceHostNote } from "../src/settings";
import { Publisher } from "../src/tick/publish";
import { readingFingerprint } from "../src/tick/run";
import { QuoteBook } from "../src/tick/shapes";
import { fixture, freshDatabase, ids, seed } from "./fixtures/tick/seed";

const admin = process.env.TEST_DATABASE_ADMIN_URL;
const project = { id: ids.project, language: "en" };

(admin ? test : test.skip)(
  "rehearsal never materialises a deck and follows edits and exclusions on a pinned read",
  async () => {
    const name = `popcorn_rehearsal_${process.pid}`;
    const url = await freshDatabase(admin as string, name);
    const db = createDb({ url, poolMax: 2 });
    const { sql, close } = appClient(url);
    try {
      const raw = postgres(url, { max: 1 });
      try {
        await seed(raw);
      } finally {
        await raw.end();
      }
      const completer = new FakeCompleter();
      const executor = executorDeps(sql, { completer });
      const deck = analysisDeck(executor.store);
      const d = popcornDeps({
        db: db.db,
        deck,
        flags: { present: true, canvas: false },
        logger: quiet,
        limiter: {} as PopcornDeps["limiter"],
        participantBaseUrl: "https://portal.example.test",
        adminBaseUrl: "https://dashboard.example.test",
        showFlow: false,
        dispatchTick: async () => {
          throw new Error("Rehearsing cannot dispatch a read");
        },
      });

      const producers = executor.services[PRODUCERS_KEY] as ProducerServices;
      const transcripts = await producers.transcripts(ids.project);
      const [transcript] = transcripts;
      if (!transcript) throw new Error("Missing workshop transcript");
      const state = structuredClone(fixture.ticks[0]!.state);
      const settings = dict(fixture.seed.canvas_config_revision?.[0]?.popcorn_settings);
      dict(dict(state.conversations)[transcript.id]).fingerprint = readingFingerprint(
        transcript.text,
        voiceHostNote(settings.voice),
      );
      await db.client`update agent_loop set popcorn_state=${JSON.stringify(state)} where id=${ids.loop}`;
      const publish = new Publisher({ executor, deck, logger: quiet }, ids.project, []);
      await withPayer({ ref: "popcorn_loop", id: ids.loop }, () =>
        publish.conversation(state, { id: transcript.id, text: transcript.text }),
      );
      // There is a producer, so an ordinary unpinned deck read would assemble a snapshot.
      const counts = () => sql`select (select count(*) from analysis_snapshot) as snapshots,
      (select count(*) from analysis_scope) as scopes,
      (select count(*) from agent_loop) as loops,
      (select count(*) from canvas_config_revision) as versions`;
      const before = await counts();
      expect(await deck.currentDeck(ids.project)).toBeNull();
      for (const host of [true, false])
        expect(await readRehearsalDeck(d, project, host)).not.toBeNull();
      const legacy = await readStakeholderFiles(d, ids.project);
      expect(list(dict(legacy["stakeholders.json"]).relations)).toHaveLength(1);
      expect(await counts()).toEqual(before);
      expect(await deck.currentDeck(ids.project)).toBeNull();

      // Publication is a separate, deliberate action outside the projection.
      const snapshot = await deck.assembleDeck(ids.project);
      expect(snapshot).not.toBeNull();
      const published = await deck.deckObjects(ids.project, snapshot!.id);
      const [first, second] = published.popcorn.get(transcript.id) ?? [];
      if (!first || !second) throw new Error("Missing published phrases");
      const revisions = new RevisionService(executor.store);
      const edit = await revisions.authorEdit({
        projectId: ids.project,
        objectId: first.objectId,
        expected: first.id,
        payload: { ...first.payload, phrase: "A second charging point" },
        actorId: ids.user,
      });
      await revisions.setExcluded({
        projectId: ids.project,
        objectId: second.objectId,
        expected: second.id,
        excluded: true,
        actorId: ids.user,
      });
      const after = await counts();
      for (const host of [true, false]) {
        const read = await readRehearsalDeck(d, project, host);
        expect(read?.matchesAcceptedText(transcript.id, `\uFEFF${transcript.text}`)).toBe(true);
        expect(read?.matchesAcceptedText(transcript.id, "Edited transcript")).toBe(false);
        const items = list(dict(read?.files[`popcorn/${transcript.id}.json`]).items).map(dict);
        expect(items.find((p: Json) => p.objectId === first.objectId)).toMatchObject({
          revisionId: edit.id,
          id: first.extra.phraseId,
          qualifiers: first.extra.qualifiers,
          phrase: "A second charging point",
        });
        expect(items.find((p: Json) => p.objectId === second.objectId)).toBeUndefined();
      }
      expect(await counts()).toEqual(after);
      expect(completer.calls).toHaveLength(0);

      // Publish the recorded workshop answer, then read the real Analysis
      // objects. Their registry must link the relation to the original words.
      const answer = fixture.ticks[0]!.calls.find((call) => call.name.startsWith("stakeholders-"));
      if (!answer) throw new Error("Missing workshop answer");
      completer.on("Stakeholders", JSON.stringify(answer.answer));
      const book = new QuoteBook(new Map(transcripts.map((t) => [t.id, t.text])));
      await withPayer({ ref: "popcorn_loop", id: ids.loop }, () =>
        publish.stakeholders(
          transcripts.map((t) => ({ ...t, created_at: t.createdAt })),
          book,
        ),
      );
      const current = await deck.currentDeck(ids.project);
      const objects = await deck.deckObjects(ids.project, current!.id);
      expect(objects.ownsStakeholders).toBe(true);
      const calls = completer.calls.length;
      const publishedCounts = await counts();
      const files = await readStakeholderFiles(d, ids.project);
      const slide = dict(files["stakeholders.json"]);
      const [pair] = list(slide.relations).map(dict);
      const [aspect] = list(pair?.aspects).map(dict);
      const [key] = list(aspect?.quoteIds);
      const quote = list(dict(files["quotes.json"]).quotes)
        .map(dict)
        .find((q) => q.id === key);
      expect(quote?.text).toStartWith("We need more charging points");
      expect(
        transcripts.some((t) => t.id === quote?.transcript && t.text.includes(String(quote.text))),
      ).toBe(true);
      const group = objects.stakeholders[0]!;
      await revisions.setExcluded({
        projectId: ids.project,
        objectId: group.objectId,
        expected: group.id,
        excluded: true,
        actorId: ids.user,
      });
      const reduced = await readStakeholderFiles(d, ids.project);
      expect(list(dict(reduced["stakeholders.json"]).relations)).toHaveLength(0);
      expect(await counts()).toEqual(publishedCounts);
      expect(completer.calls).toHaveLength(calls);
    } finally {
      await close();
      await db.close();
      const root = postgres(admin as string, { max: 1 });
      try {
        await root.unsafe(`drop database if exists "${name}" with (force)`);
      } finally {
        await root.end();
      }
    }
  },
  60_000,
);
