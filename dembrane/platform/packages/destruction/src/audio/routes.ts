import { requireStaff, type StaffAudit } from "@dembrane/access";
import { ForbiddenError } from "@dembrane/core";
import { type Ctx, type Env, requireUser } from "@dembrane/http";
import { Hono } from "hono";
import { type AudioServiceDeps, audioService } from "./service";

const caller = (c: Ctx) => {
  const who = requireUser(c);
  if (!who.appUserId) throw new ForbiddenError("access.not_onboarded");
  return { ...who, appUserId: who.appUserId };
};

/**
 * Whether and when a project's audio is deleted after inactivity, and keeping it: by the
 * organisation's owners and admins, or by staff for someone who replied to the email.
 */
export function audioInactivityRoutes(
  deps: AudioServiceDeps & { readonly staffAudit: StaffAudit },
) {
  const svc = audioService(deps);
  const pid = (c: Ctx) => c.req.param("project_id") ?? "";
  const oid = (c: Ctx) => c.req.param("org_id") ?? "";
  const staff = async (c: Ctx, action: string, targetType: string, targetId: string) => {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:workspaces",
      action,
      targetType,
      targetId,
      requestId: c.get("requestId"),
    });
    return who.appUserId ?? null;
  };
  const own = "/api/v2/projects/:project_id/audio";
  const admin = "/api/v2/admin/projects/:project_id/audio/keep";
  const exemption = "/api/v2/admin/orgs/:org_id/audio-exemption";
  return new Hono<Env>()
    .get(own, async (c) => c.json(await svc.read(caller(c), pid(c))))
    .post(`${own}/keep`, async (c) => c.json(await svc.keep(caller(c), pid(c))))
    .delete(`${own}/keep`, async (c) => c.json(await svc.release(caller(c), pid(c))))
    .post(admin, async (c) => {
      const by = await staff(c, "project.audio_keep", "project", pid(c));
      return c.json(await svc.staffKeep(by, pid(c)));
    })
    .delete(admin, async (c) => {
      await staff(c, "project.audio_keep_undo", "project", pid(c));
      return c.json(await svc.staffRelease(pid(c)));
    })
    .put(exemption, async (c) => {
      const by = await staff(c, "org.audio_exemption_set", "org", oid(c));
      return c.json(await svc.exempt(by, oid(c)));
    })
    .delete(exemption, async (c) => {
      await staff(c, "org.audio_exemption_remove", "org", oid(c));
      return c.json(await svc.unexempt(oid(c)));
    });
}
