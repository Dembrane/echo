import { requireAiRequest } from "@dembrane/allowance";
import { type ReplyProject, sampleReply } from "@dembrane/conversations";
import { BadRequestError, StatusError } from "@dembrane/core";
import type { Signed } from "@dembrane/http";
import { modelErrorShape } from "@dembrane/llm";
import { withPayer } from "@dembrane/observability";
import { EXPLORE_MODES } from "@dembrane/projects";
import type { Limit } from "@dembrane/ratelimit";
import { focusOf, writeSummaryCard } from "../receipt/service";
import { type Ctx, projectOr404, requireUpdate, selected, topicsFor } from "../service";
import { type SampleLanguage, sampleConversation } from "./samples";

/**
 * "Try it" in the portal editor (ECHO-1061): the host's Explore or Verify settings as they
 * are now, saved or not, run on the built-in sample conversation, so the preview shows a
 * real model result in place of the hand-written example.
 *
 * The same prompt builders and model calls as the live features (replyPrompt and replyText
 * in conversations; for Verify, the receipt's summary card, writeSummaryCard, steered by
 * the topics in the editor). Nothing is stored: no conversation, transcript, reply or
 * draft. Gates, in order: may edit the project (observers may not), the per-person limit,
 * then the project's AI budget. The spend is filed under the project (payer) and the route
 * (operation), as every host call is.
 *
 * Later: running on one of the project's own conversations, which is the only way to show
 * "look at other conversations". That is a second TrySource, read in transcriptOf; the
 * prompts below take a transcript and other conversations already.
 */

/** Per person: each try is one model call, as suggestions' 20 are; the digest's 10 are several. */
export const TRY_IT_LIMIT: Limit = {
  name: "portal_editor_try_it",
  capacity: 20,
  windowSeconds: 3600,
};

/** The most of a result the dashboard gets; a reply or a draft is far shorter. */
export const TRY_IT_MAX_CHARS = 8_000;

/** What a try runs on. Only the built-in sample today. */
export type TrySource = { readonly kind: "sample" };

export interface TryItRequest {
  readonly kind: "explore" | "verify";
  /** The portal language in the editor now; the sample and the prompts follow it. */
  readonly language: string;
  readonly source: TrySource["kind"];
  /** Explore: the draft mode and custom prompt. */
  readonly get_reply_mode: string | null;
  readonly get_reply_prompt: string | null;
  /** Verify: one topic to steer the summary, built-in or the host's own (older dashboards). */
  readonly topic_key: string | null;
  /** Verify: the topics in the editor now, which steer the summary; over `topic_key`. */
  readonly topic_keys?: readonly string[] | null;
}

export interface TryItResponse {
  readonly kind: "explore" | "verify";
  /** The Explore mode, or "summary" for Verify, as the preview's result names it. */
  readonly key: string;
  readonly text: string;
  readonly fallback?: true;
  readonly source: TrySource["kind"];
  /** The sample's language: the request's, or English for one without a sample. */
  readonly language: SampleLanguage;
}

/** The transcript a try reads. The seam for the host's own conversations (see above). */
function transcriptOf(source: TrySource, language: string) {
  switch (source.kind) {
    case "sample":
      return sampleConversation(language);
  }
}

/** The result as the dashboard shows it: trimmed and within the size it accepts. */
export function boundResult(text: string): string {
  return text.trim().slice(0, TRY_IT_MAX_CHARS);
}

type Project = Awaited<ReturnType<typeof projectOr404>>;

/** The Explore prompt's project fields: the saved ones, with the draft mode and prompt. */
export function exploreProject(
  project: Pick<
    Project,
    | "context"
    | "default_conversation_title"
    | "default_conversation_description"
    | "default_conversation_transcript_prompt"
    | "anonymize_transcripts"
  >,
  body: Pick<TryItRequest, "get_reply_mode" | "get_reply_prompt">,
): ReplyProject {
  const mode = (EXPLORE_MODES as readonly string[]).includes(body.get_reply_mode ?? "")
    ? body.get_reply_mode
    : "summarize";
  return {
    context: project.context,
    default_conversation_title: project.default_conversation_title,
    default_conversation_description: project.default_conversation_description,
    default_conversation_transcript_prompt: project.default_conversation_transcript_prompt,
    anonymize_transcripts: project.anonymize_transcripts,
    get_reply_mode: mode,
    get_reply_prompt: body.get_reply_prompt,
  };
}

export async function tryPortalSettings(
  ctx: Ctx,
  who: Signed,
  projectId: string,
  body: TryItRequest,
): Promise<TryItResponse> {
  await requireUpdate(ctx, who, projectId);
  const project = await projectOr404(ctx, projectId);
  const payer = { ref: "project", id: projectId } as const;
  await requireAiRequest(ctx.d, { limit: TRY_IT_LIMIT, userId: who.directusUserId, payer });

  const sample = transcriptOf({ kind: body.source }, body.language);
  type Result = Pick<TryItResponse, "key" | "text" | "fallback">;
  const run = async (): Promise<Result> => {
    if (body.kind === "explore") {
      const replyProject = exploreProject(project, body);
      return {
        key: replyProject.get_reply_mode ?? "summarize",
        ...(await sampleReply(ctx.d, {
          project: { ...replyProject, is_card_portal_enabled: project.is_card_portal_enabled },
          language: sample.language,
          transcript: sample.transcript,
        })),
      };
    }
    // The topics named in the editor, else the one topic, else the saved selection.
    const topics = await topicsFor(ctx, projectId);
    const named = body.topic_keys?.length
      ? body.topic_keys
      : body.topic_key
        ? [body.topic_key]
        : null;
    const language = sample.language;
    const focus = focusOf(
      topics,
      named ?? selected(project.selected_verification_key_list, topics),
      language,
    );
    // Named topics of which none exists: the editor is out of date, not an empty focus.
    if (named && !focus.length)
      throw new BadRequestError("verify.topic_unknown", { params: { topic: named.join(", ") } });
    return {
      key: "summary",
      text: await writeSummaryCard(ctx, {
        project: { ...project, language },
        focus,
        transcript: sample.transcript,
      }),
    };
  };

  let result: Result;
  try {
    result = await withPayer(payer, run);
    if (!result.text.trim()) throw new Error("empty result");
  } catch (err) {
    if (err instanceof BadRequestError) throw err;
    // Never the error itself: the model SDK's errors carry the request body.
    ctx.d.logger.error(
      { error: modelErrorShape(err), kind: body.kind, project: projectId },
      "portal try-it failed",
    );
    throw new StatusError(502, "portal.try_failed");
  }
  return {
    kind: body.kind,
    key: result.key,
    ...(result.fallback && { fallback: true }),
    text: boundResult(result.text),
    source: body.source,
    language: sample.language,
  };
}
