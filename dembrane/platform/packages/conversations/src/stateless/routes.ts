import { hasHumanStaffWrite } from "@dembrane/access";
import { ForbiddenError, StatusError, ValidationError } from "@dembrane/core";
import { type Env, requireUser, v } from "@dembrane/http";
import { type Issue, p } from "@dembrane/legacy-shape";
import { Hono } from "hono";
import type { ConversationsDeps } from "../deps";
import { type StatelessInput, transcribeStateless } from "./service";

const { str, bool, nullable } = p;

// The purposes a caller may name to transcribe without a project.
const PURPOSES = ["pricing_intake", "issue_report", "onboarding"] as const;
// Tighter than any form's own ceiling: this spends transcription, not a row.
const unscopedStaffLimit = {
  name: "staff_unscoped_transcription",
  capacity: 30,
  windowSeconds: 3600,
};
const PURPOSE_LIMITS = {
  pricing_intake: { name: "pricing_intake_transcription", capacity: 30, windowSeconds: 3600 },
  issue_report: { name: "issue_report_transcription", capacity: 30, windowSeconds: 3600 },
  // One answer per person: a few retries a day is plenty, and it is free to anyone signed in.
  onboarding: { name: "onboarding_transcription", capacity: 20, windowSeconds: 86_400 },
} as const;
type Purpose = (typeof PURPOSES)[number];
// A new account is often at zero budget, and an invited person may have no workspace at all.
const BUDGET_EXEMPT: readonly Purpose[] = ["issue_report", "onboarding"];

const MAX_BYTES = 100 * 1024 * 1024;
// A five-minute voice note is a few MB; the onboarding answer takes nothing bigger.
const ONBOARDING_MAX_BYTES = 20 * 1024 * 1024;
// webm/mp4 recordings often carry a video/* type; octet-stream covers clients that set none.
const ALLOWED_TYPES = ["audio/", "video/", "application/octet-stream"];

const formShape = {
  project_id: nullable(str()),
  workspace_id: nullable(str()),
  purpose: nullable(str()),
  audio_file_uri: nullable(str()),
  language: nullable(str()),
  hotwords: nullable(str()),
  use_pii_redaction: bool(),
  anonymize_transcripts: bool(),
  custom_guidance_prompt: nullable(str()),
  prompt_override: nullable(str()),
};

/**
 * The declared Content-Type of a multipart part. Bun's form parser replaces it with a
 * type guessed from the file name; the content-type check reads what the client sent,
 * as Starlette's UploadFile.content_type did.
 */
function partType(raw: Uint8Array, contentType: string, field: string): string | null {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType)?.[1];
  if (!boundary) return null;
  // Part headers are ASCII; latin1 keeps byte offsets and never throws on binary bodies.
  const text = Buffer.from(raw).toString("latin1");
  for (const part of text.split(`--${boundary}`)) {
    const head = part.slice(0, part.indexOf("\r\n\r\n"));
    const name = /(?:^|;)[ \t]*name="([^"\r\n]*)"/im.exec(head)?.[1];
    if (name?.toLowerCase() === field.toLowerCase())
      return /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() ?? null;
  }
  return null;
}

/** The form fields, checked as FastAPI checked Form(...) parameters (422 at ["body", name]). */
async function readForm(req: Request) {
  let form: FormData | null = null;
  let fileType: string | null = null;
  const ct = req.headers.get("content-type") ?? "";
  if (/multipart\/form-data|x-www-form-urlencoded/.test(ct)) {
    const raw = new Uint8Array(await req.arrayBuffer());
    form = (await new Response(raw, { headers: { "content-type": ct } })
      .formData()
      .catch(() => null)) as FormData | null;
    fileType = partType(raw, ct, "file");
  }
  const issues: Issue[] = [];
  const values: Record<string, unknown> = Object.create(null);
  let file: File | null = null;
  for (const [key, type] of Object.entries(formShape)) {
    const raw = form?.get(key);
    if (raw === null || raw === undefined) continue;
    const v = typeof raw === "string" ? raw : null;
    const r = type.parse(v, ["body", key], issues);
    if (typeof r !== "symbol") values[key] = r;
  }
  const f = form?.get("file");
  if (f instanceof File) file = new File([f], f.name, { type: fileType ?? f.type });
  if (issues.length)
    throw new ValidationError("validation.invalid_input", {
      details: issues,
      params: { fields: v.fieldProblems(issues as never) },
    });
  return {
    file,
    project_id: (values.project_id as string | null | undefined) ?? null,
    workspace_id: (values.workspace_id as string | null | undefined) ?? null,
    purpose: (values.purpose as string | null | undefined) ?? null,
    audio_file_uri: (values.audio_file_uri as string | null | undefined) ?? null,
    language: values.language === undefined ? "en" : (values.language as string | null),
    hotwords: (values.hotwords as string | null | undefined) ?? null,
    use_pii_redaction: (values.use_pii_redaction as boolean | undefined) ?? false,
    anonymize_transcripts: (values.anonymize_transcripts as boolean | undefined) ?? false,
    custom_guidance_prompt: (values.custom_guidance_prompt as string | null | undefined) ?? null,
    prompt_override: (values.prompt_override as string | null | undefined) ?? null,
  };
}

/**
 * POST /api/stateless/transcribe: one audio input transcribed synchronously, nothing but
 * a metering row kept.
 */
export function statelessRoutes(d: ConversationsDeps) {
  const app = new Hono<Env>();

  app.post("/api/stateless/transcribe", async (c) => {
    const who = requireUser(c);
    const f = await readForm(c.req.raw);
    if (f.purpose !== null && !(PURPOSES as readonly string[]).includes(f.purpose))
      throw new StatusError(422, "upload.unsupported_purpose", { params: { purpose: f.purpose } });
    const purpose = f.purpose as Purpose | null;
    // The onboarding answer is a voice note and nothing else: no payer, no stored audio, no
    // prompt of the caller's own. Anything else sent with it is treated as not sent.
    const voiceNoteOnly = purpose === "onboarding";
    const maxBytes = voiceNoteOnly ? ONBOARDING_MAX_BYTES : MAX_BYTES;
    const input: StatelessInput = {
      projectId: voiceNoteOnly ? null : f.project_id,
      workspaceId: voiceNoteOnly ? null : f.workspace_id,
      budgetExempt: purpose !== null && BUDGET_EXEMPT.includes(purpose),
      // The pricing form always spends a workspace's budget; issue reports may stay internal.
      ownWorkspace: purpose === "pricing_intake",
      file: f.file,
      audioFileUri: voiceNoteOnly ? null : f.audio_file_uri,
      language: f.language,
      hotwords: f.hotwords,
      usePiiRedaction: f.use_pii_redaction,
      anonymizeTranscripts: f.anonymize_transcripts,
      customGuidancePrompt: voiceNoteOnly ? null : f.custom_guidance_prompt,
      promptOverride: voiceNoteOnly ? null : f.prompt_override,
    };
    return c.json(
      await transcribeStateless(d, who, input, {
        async gate() {
          // An exempt purpose skips the budget, so it is rate limited even with a project.
          if (input.projectId) {
            if (purpose && input.budgetExempt)
              await d.limiter.check(PURPOSE_LIMITS[purpose], who.directusUserId);
            return;
          }
          if (purpose) return d.limiter.check(PURPOSE_LIMITS[purpose], who.directusUserId);
          if (!hasHumanStaffWrite(who, "staff:workspaces"))
            throw new ForbiddenError("upload.project_required");
          await d.limiter.checkSensitive(unscopedStaffLimit, who.directusUserId);
        },
        checkFile(file) {
          if (file.type && !ALLOWED_TYPES.some((t) => file.type.startsWith(t)))
            throw new StatusError(400, "upload.unsupported_type", {
              message: `Unsupported content type: ${file.type}`,
              params: { content_type: file.type },
            });
          if (file.size === 0) throw new StatusError(400, "upload.empty");
          if (file.size > maxBytes)
            throw new StatusError(413, "upload.too_large", {
              message: `File size exceeds ${maxBytes / 1024 / 1024}MB limit`,
              params: { max_mb: maxBytes / 1024 / 1024 },
            });
        },
      }),
    );
  });

  return app;
}
