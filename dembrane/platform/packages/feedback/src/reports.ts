import { requireStaff, type StaffAudit } from "@dembrane/access";
import { BadRequestError, NotFoundError } from "@dembrane/core";
import { type Env, requireUser } from "@dembrane/http";
import type { ObjectStorage } from "@dembrane/storage";
import { Hono } from "hono";

export interface ReportAttachmentDeps {
  readonly staffAudit: StaffAudit;
  readonly storage: ObjectStorage;
}

const ATTACHMENT_URL_TTL_SECONDS = 300;

export function reportAttachmentRoutes(deps: ReportAttachmentDeps) {
  return new Hono<Env>().get("/api/v2/feedback/attachments/:report_id/:filename", async (c) => {
    const who = requireUser(c);
    const reportId = c.req.param("report_id");
    const filename = c.req.param("filename");
    await requireStaff(
      deps.staffAudit,
      who,
      {
        permission: "staff:feedback",
        action: "feedback.attachment.read",
        targetType: "feedback_report",
        targetId: reportId,
        detail: { filename },
        requestId: c.get("requestId"),
      },
      "Staff only.",
    );
    if ([reportId, filename].some((s) => s.includes("/") || s.includes("..")))
      throw new BadRequestError("feedback.attachment_path_invalid");
    const key = `feedback/${reportId}/${filename}`;
    let exists = false;
    try {
      exists = (await deps.storage.size(key)) !== null;
    } catch (err) {
      c.get("logger")?.warn({ err, key }, "attachment head failed");
    }
    if (!exists) throw new NotFoundError("feedback.attachment_not_found");
    return c.redirect(
      deps.storage.presignDownload(key, { expiresInSeconds: ATTACHMENT_URL_TTL_SECONDS }),
      307,
    );
  });
}
