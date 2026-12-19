import { PARTICIPANT_TOKEN_HEADER } from "@dembrane/conversations";
import { type Env, requireUser } from "@dembrane/http";
import { p, type Type } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import {
  makeAbridgement,
  questionFeedback,
  readFlow,
  readPrivateOutcome,
  recordVisit,
} from "./flow";
import {
  decideItem,
  editItem,
  editReceipt,
  generateBlock,
  getPopcornMap,
  getReceipt,
  getSharedPopcornMap,
  getSharedReceipt,
  markSeen,
  reviseItem,
  startReceipt,
  upgradePopcorns,
} from "./receipt/service";
import {
  createCustomTopic,
  deleteCustomTopic,
  generateArtifact,
  getArtifact,
  getTopics,
  listArtifacts,
  updateArtifact,
  updateCustomTopic,
  type VerifyDeps,
  verifyContext,
} from "./service";
import { tryPortalSettings } from "./try-it/service";

const { model, required, optional, nullable, str, list, datetime, nested, literal, int, bool } = p;

/** Dict[str, str]: every value a string, reported per key. */
function strDict(): Type<Record<string, string>> {
  const dict = p.dict();
  const s = str();
  return {
    parse(v, loc, issues) {
      const d = dict.parse(v, loc, issues);
      if (typeof d !== "object" || d === null) return d;
      const out: Record<string, string> = {};
      let failed = false;
      for (const [k, x] of Object.entries(d)) {
        const r = s.parse(x, [...loc, k], issues);
        if (typeof r === "string") out[k] = r;
        else failed = true;
      }
      return failed ? (s.parse(undefined, loc, []) as never) : out;
    },
  };
}

const useConversation = nested(
  model({ conversationId: required(str()), timestamp: required(datetime()) }),
);

// Only the camelCase aliases bind: the models' v1-style allow_population_by_field_name is
// ignored by pydantic 2, so approved_at and use_conversation were silently dropped.
const updateArtifactBody = model({
  useConversation: optional(nullable(useConversation), null),
  content: optional(nullable(str({ max: 20_000 })), null),
  approvedAt: optional(nullable(str()), null),
});

// ECHO-1061: the portal editor's draft settings, saved or not. Context and key terms are
// the project's own (Brief saves them), so they are read, not sent.
const tryItBody = model({
  kind: required(literal("explore", "verify")),
  language: optional(str({ max: 16 }), "en"),
  source: optional(literal("sample"), "sample" as const),
  get_reply_mode: optional(nullable(str({ max: 32 })), null),
  get_reply_prompt: optional(nullable(str({ max: 20_000 })), null),
  topic_key: optional(nullable(str({ max: 80 })), null),
  topic_keys: optional(nullable(list(str({ max: 80 }), { max: 20 })), null),
});

/** The header a read-only receipt share token travels in: never the path or the query. */
export const RECEIPT_SHARE_HEADER = "x-receipt-share";

// The receipt (portal-receipt spec, section 3). `rev` is the item version the participant saw.
const receiptSeenBody = model({
  ids: required(list(str({ min: 1, max: 300 }), { min: 1, max: 3 })),
});
const receiptDecisionBody = model({
  status: required(literal("approved", "dropped", "pending")),
  rev: required(int({ ge: 1 })),
});
const receiptEditFields = {
  text: optional(nullable(str({ max: 4_000 })), null),
  // A transport cap like `text`: a long phrase is cut after redaction, never refused.
  phrase: optional(nullable(str({ max: 1_000 })), null),
  kind: optional(nullable(str({ min: 1, max: 24 })), null),
  rows: optional(
    nullable(
      list(
        nested(
          model({ key: required(str({ min: 1, max: 40 })), value: required(str({ max: 500 })) }),
        ),
        { max: 8 },
      ),
    ),
    null,
  ),
};
const receiptEditBody = model({
  rev: required(int({ ge: 1 })),
  ...receiptEditFields,
  approve: optional(bool(), false),
});
const receiptEditsBody = model({
  changes: required(
    list(
      nested(
        model({
          id: required(str({ min: 1, max: 300 })),
          rev: required(int({ ge: 1 })),
          from: required(literal("approved", "dropped", "pending")),
          status: required(literal("approved", "dropped", "pending")),
          edit: optional(nullable(nested(model(receiptEditFields))), null),
        }),
      ),
      { min: 1, max: 64 },
    ),
  ),
});
const receiptReviseBody = model({
  card_shown_at: required(datetime()),
  until: required(datetime()),
  rev: required(int({ ge: 1 })),
});

/**
 * Verification topics and artifacts (v1 /api/verify). Topic reads and artifact routes
 * serve the portal without a session; topic writes need a host with project:update.
 */
export function verifyRoutes(d: VerifyDeps) {
  const ctx = verifyContext(d);
  const app = new Hono<Env>();
  const token = (c: { req: { header(n: string): string | undefined } }) =>
    c.req.header(PARTICIPANT_TOKEN_HEADER);

  app.post("/api/verify/flow/:conversation_id/events", async (c) => {
    await recordVisit(
      ctx,
      c.req.param("conversation_id"),
      token(c),
      await c.req.json().catch(() => null),
    );
    return c.body(null, 204);
  });
  app.get("/api/verify/flow/:conversation_id/abridged-transcript", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await readPrivateOutcome(ctx, c.req.param("conversation_id"), token(c)));
  });
  app.get("/api/v2/projects/:project_id/question-feedback", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await questionFeedback(ctx, requireUser(c), c.req.param("project_id")));
  });
  app.get("/api/v2/conversations/:conversation_id/flow", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await readFlow(ctx, requireUser(c), c.req.param("conversation_id")));
  });
  app.post("/api/v2/conversations/:conversation_id/abridged-transcript", async (c) => {
    c.header("Cache-Control", "private, no-store");
    return c.json(await makeAbridgement(ctx, requireUser(c), c.req.param("conversation_id")));
  });
  app.get("/api/verify/topics/:project_id", async (c) =>
    c.json(await getTopics(ctx, c.req.param("project_id"))),
  );

  app.post("/api/verify/topics/:project_id/custom", async (c) => {
    const who = requireUser(c);
    const { body } = await p.validate(c.req, {
      body: model({
        label: required(str({ max: 100 })),
        prompt: required(str({ max: 10000 })),
        icon: optional(nullable(str({ max: 10 })), null),
        translations: optional(strDict(), {} as Record<string, string>),
      }),
    });
    return c.json(await createCustomTopic(ctx, who, c.req.param("project_id"), body.data), 201);
  });

  app.patch("/api/verify/topics/:project_id/custom/:topic_key", async (c) => {
    const who = requireUser(c);
    const { body } = await p.validate(c.req, {
      body: model({
        label: optional(nullable(str({ max: 100 })), null),
        prompt: optional(nullable(str({ max: 10000 })), null),
        icon: optional(nullable(str({ max: 10 })), null),
        translations: optional(nullable(strDict()), null),
      }),
    });
    return c.json(
      await updateCustomTopic(
        ctx,
        who,
        c.req.param("project_id"),
        c.req.param("topic_key"),
        body.data,
      ),
    );
  });

  app.delete("/api/verify/topics/:project_id/custom/:topic_key", async (c) => {
    const who = requireUser(c);
    return c.json(
      await deleteCustomTopic(ctx, who, c.req.param("project_id"), c.req.param("topic_key")),
    );
  });

  app.get("/api/verify/artifacts/:conversation_id", async (c) =>
    c.json(await listArtifacts(ctx, c.req.param("conversation_id"), token(c))),
  );

  app.get("/api/verify/artifact/:artifact_id", async (c) =>
    c.json(await getArtifact(ctx, c.req.param("artifact_id"), token(c))),
  );

  app.post("/api/verify/generate", async (c) => {
    const { body } = await p.validate(c.req, {
      body: model({ topic_list: required(list(str())), conversation_id: required(str()) }),
    });
    return c.json(await generateArtifact(ctx, body.data, token(c)));
  });

  app.put("/api/verify/artifact/:artifact_id", async (c) => {
    const { body } = await p.validate(c.req, { body: updateArtifactBody });
    return c.json(await updateArtifact(ctx, c.req.param("artifact_id"), body.data, token(c)));
  });

  const receipt = "/api/verify/receipt/:conversation_id";
  const cid = (c: { req: { param(n: "conversation_id"): string } }) =>
    c.req.param("conversation_id");

  app.post(`${receipt}/start`, async (c) =>
    c.json(await startReceipt(ctx, cid(c), token(c), c.req.query("prepare") === "1")),
  );

  // Before the `:conversation_id` read, which would take "shared" as an id.
  app.get("/api/verify/receipt/shared", async (c) =>
    c.json(
      await getSharedReceipt(ctx, c.req.header(RECEIPT_SHARE_HEADER), c.req.query("project_id")),
    ),
  );

  app.get(receipt, async (c) => c.json(await getReceipt(ctx, cid(c), token(c))));

  // Before `${receipt}/map`, which would take "shared" as a conversation id.
  app.get("/api/verify/receipt/shared/map", async (c) =>
    c.json(
      await getSharedPopcornMap(ctx, c.req.header(RECEIPT_SHARE_HEADER), c.req.query("project_id")),
    ),
  );

  app.get(`${receipt}/map`, async (c) => c.json(await getPopcornMap(ctx, cid(c), token(c))));

  app.post(`${receipt}/blocks/:block_id/generate`, async (c) =>
    c.json(
      await generateBlock(
        ctx,
        cid(c),
        c.req.param("block_id"),
        token(c),
        c.req.query("prepare") === "1",
      ),
    ),
  );

  app.post(`${receipt}/popcorns/upgrade`, async (c) =>
    c.json(await upgradePopcorns(ctx, cid(c), token(c))),
  );

  app.post(`${receipt}/seen`, async (c) => {
    const { body } = await p.validate(c.req, { body: receiptSeenBody });
    return c.json(await markSeen(ctx, cid(c), body.data.ids, token(c)));
  });

  app.post(`${receipt}/items/:item_id/decision`, async (c) => {
    const { body } = await p.validate(c.req, { body: receiptDecisionBody });
    return c.json(await decideItem(ctx, cid(c), c.req.param("item_id"), body.data, token(c)));
  });

  app.put(`${receipt}/items`, async (c) => {
    const { body } = await p.validate(c.req, { body: receiptEditsBody });
    return c.json(await editReceipt(ctx, cid(c), body.data.changes, token(c)));
  });

  app.put(`${receipt}/items/:item_id`, async (c) => {
    const { body } = await p.validate(c.req, { body: receiptEditBody });
    return c.json(await editItem(ctx, cid(c), c.req.param("item_id"), body.data, token(c)));
  });

  app.post(`${receipt}/items/:item_id/revise`, async (c) => {
    const { body } = await p.validate(c.req, { body: receiptReviseBody });
    return c.json(await reviseItem(ctx, cid(c), c.req.param("item_id"), body.data, token(c)));
  });

  // The portal editor's "Try it" (ECHO-1061): Explore or Verify on the sample conversation.
  app.post("/api/v2/projects/:project_id/portal-editor/try", async (c) => {
    const who = requireUser(c);
    const { body } = await p.validate(c.req, { body: tryItBody });
    return c.json(await tryPortalSettings(ctx, who, c.req.param("project_id"), body.data));
  });

  return app;
}
