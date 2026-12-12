import type { summarySelection } from "@dembrane/core";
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
  ...args: Parameters<typeof generateSummaryParts>
): Promise<string> {
  return (await generateSummaryParts(...args)).summary;
}

export async function generateSummaryParts(
  models: Models,
  transcript: string,
  language: string | null,
  projectContext: string | null,
  verifiedArtifacts: readonly Record<string, unknown>[],
  conversationTitle: string | null,
  selection?: ReturnType<typeof summarySelection>,
) {
  const prompt = renderPrompt("generate_conversation_summary", templateLanguage(language), {
    quote_text_joined: selection?.transcript ?? transcript,
    project_context: projectContext,
    verified_artifacts: verifiedArtifacts,
    conversation_title: conversationTitle,
  });
  const output = await complete(
    models,
    "multi_modal_pro",
    inOutputLanguage(
      selection ? `${prompt}\n\n${selection.instructions}` : prompt,
      "summary",
      language,
    ),
  );
  // Language repair, titles and tags only see the public-facing prose.
  const parts = selection?.split(output) ?? { summary: output, passages: [] };
  const summary = await keepToLanguage(parts.summary, "summary", language, (r) =>
    complete(models, "multi_modal_pro", r),
  );
  return { summary, passages: parts.passages };
}

/**
 * _clean_generated_title: the model sometimes lists options or wraps the title in quotes
 * or markdown; keep the first candidate as plain text.
 */
export function cleanGeneratedTitle(content: string): string {
  const lines = content
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return "";
  const listItem = /^(?:[-*•]\s+|\d+[.):]\s+)(.+)$/;
  let candidate = "";
  for (const line of lines) {
    const m = listItem.exec(line);
    if (m) {
      candidate = m[1] as string;
      break;
    }
  }
  if (!candidate) {
    for (const [i, line] of lines.entries()) {
      // Skip a preamble like "Here are some options:" when more lines follow.
      if (line.endsWith(":") && i < lines.length - 1) continue;
      candidate = line;
      break;
    }
  }
  candidate = candidate.replace(/^\*\*(.+?)\*\*$/, "$1");
  return pyStrip(pyStrip(candidate).replace(/^["'“”‘’]+|["'“”‘’]+$/g, ""));
}

/** Python's str.strip(): whitespace only, which trim() also covers for these inputs. */
function pyStrip(s: string): string {
  return s.trim();
}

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
