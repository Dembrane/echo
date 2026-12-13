import { cleanGeneratedTitle } from "@dembrane/core";
import {
  inOutputLanguage,
  keepToLanguage,
  type LanguageRequest,
  type Models,
  outputLanguage,
  THINKING_OFF,
  templateLanguage,
} from "@dembrane/llm";
import { renderPrompt } from "@dembrane/prompts";
import { generateText } from "ai";

/**
 * The conversation LLM helpers of stateless.py: summary on multi_modal_pro, title and
 * draft tags on text_fast with thinking off, each one user message with the rendered prompt.
 */

/** The language prompts name for the title and tags; English where the project fixes none. */
const languageName = (language: string | null) => outputLanguage(language)?.name ?? "English";

async function complete(
  models: Models,
  group: "multi_modal_pro" | "text_fast",
  { system, prompt }: LanguageRequest,
) {
  // Retries and fallback live in the model group, as they did in the LiteLLM router.
  const { text } = await generateText({
    model: models.model(group),
    ...(system && { system }),
    messages: [{ role: "user", content: prompt }],
    maxRetries: 0,
    ...(group === "text_fast" && { providerOptions: THINKING_OFF }),
  });
  return text;
}

export async function generateSummary(
  models: Models,
  transcript: string,
  language: string | null,
  projectContext: string | null,
  verifiedArtifacts: readonly Record<string, unknown>[],
  conversationTitle: string | null,
): Promise<string> {
  const prompt = renderPrompt("generate_conversation_summary", templateLanguage(language), {
    quote_text_joined: transcript,
    project_context: projectContext,
    verified_artifacts: verifiedArtifacts,
    conversation_title: conversationTitle,
  });
  const summary = await complete(
    models,
    "multi_modal_pro",
    inOutputLanguage(prompt, "summary", language),
  );
  return keepToLanguage(summary, "summary", language, (r) =>
    complete(models, "multi_modal_pro", r),
  );
}

export { cleanGeneratedTitle };

export async function generateConversationTitle(
  models: Models,
  summary: string,
  language: string | null,
  existingTitles: readonly string[],
  customPrompt: string | null,
): Promise<string> {
  const prompt = renderPrompt("generate_conversation_title", "en", {
    summary,
    language_name: languageName(language),
    existing_titles: existingTitles,
    custom_prompt: customPrompt,
  });
  return cleanGeneratedTitle(
    await complete(models, "text_fast", inOutputLanguage(prompt, "title", language)),
  );
}

function extractJson(content: string): unknown {
  let s = content.trim();
  if (s.startsWith("```")) {
    if (s.startsWith("```json")) s = s.slice(7);
    else if (s.startsWith("```")) s = s.slice(3);
    s = s.trim();
    if (s.endsWith("```")) s = s.slice(0, -3);
    s = s.trim();
  }
  return JSON.parse(s);
}

/** Tag ids the model chose that exist in the vocabulary, in its order, at most three. */
export function selectValidTagIds(
  content: string,
  allowed: ReadonlySet<string>,
  maxTags = 3,
): string[] {
  let parsed: unknown;
  try {
    parsed = extractJson(content);
  } catch {
    return [];
  }
  let raw: unknown[];
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const o = parsed as Record<string, unknown>;
    const v = (truthy(o.tag_ids) ? o.tag_ids : truthy(o.tags) ? o.tags : []) as unknown;
    raw = Array.isArray(v) ? v : [];
  } else if (Array.isArray(parsed)) raw = parsed;
  else return [];
  const out: string[] = [];
  for (const r of raw) {
    let id: unknown =
      r && typeof r === "object" && !Array.isArray(r) ? (r as { id?: unknown }).id : r;
    if (typeof id !== "string") continue;
    id = id.trim();
    if (allowed.has(id as string) && !out.includes(id as string)) out.push(id as string);
    if (out.length >= maxTags) break;
  }
  return out;
}

function truthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return Boolean(v);
}

/** Existing project tags that fit the summary. Never creates tags: a draft for review. */
export async function generateConversationTagIds(
  models: Models,
  summary: string,
  language: string | null,
  projectTags: readonly { id: string; text: string }[],
): Promise<string[]> {
  const allowed = new Set(projectTags.map((t) => t.id));
  if (!summary.trim() || !allowed.size) return [];
  const prompt = renderPrompt("generate_conversation_tag_ids", "en", {
    summary,
    language_name: languageName(language),
    project_tags: projectTags,
    max_tags: 3,
  });
  return selectValidTagIds(await complete(models, "text_fast", { prompt }), allowed);
}
