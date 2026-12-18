/**
 * The only function that turns `project_report.content` into a spec (builder spec 3.6). Both
 * read routes and the add job call it. null keeps today's meaning: the host detail shows no
 * artifact, the public route answers 404.
 */
import { type ReportV2Spec, ReportV2Spec as SpecSchema } from "./contract";
import { ReportV2ArtifactV1 } from "./contract-v1";
import type { ParseStored } from "./types";
import { upcastV1 } from "./upcast";

export const parseStored: ParseStored = (content: string | null): ReportV2Spec | null => {
  if (!content) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null;
  }
  const version = (raw as { version?: unknown } | null)?.version;
  if (version === 2) {
    const parsed = SpecSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  }
  if (version === 1) {
    const parsed = ReportV2ArtifactV1.safeParse(raw);
    if (!parsed.success) return null;
    const spec = SpecSchema.safeParse(upcastV1(parsed.data));
    return spec.success ? spec.data : null;
  }
  return null;
};
