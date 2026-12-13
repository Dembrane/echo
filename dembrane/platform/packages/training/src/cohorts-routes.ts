import { requireStaff, type StaffAudit } from "@dembrane/access";
import { BadRequestError, isUuid, NotFoundError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Ctx, type Env, requireUser, v } from "@dembrane/http";
import { Hono } from "hono";
import { LICENSE_DURATION_DAYS, parseIso } from "./catalog";
import {
  ATTENDANCE_STATUSES,
  type AttendanceEntryInput,
  type AttendanceStatus,
  normalizeOfferingSlug,
  OFFERING_DELIVERY_TYPES,
  PRACTITIONER_FILTER_STATUSES,
  SESSION_STATUSES,
  splitLocationOrUrl,
  type TrainingCohortsStorage,
  trainingCohortsStorage,
  type UpdateOfferingPatch,
  type UpdateSessionPatch,
} from "./cohorts-storage";

export type TrainingCohortsRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: TrainingCohortsStorage }
  | { readonly db?: Db; readonly storage: TrainingCohortsStorage }
);

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const BULK_ACTIONS = ["renew_1y", "renew", "revoke"] as const;
const DANGEROUS_URL_SCHEME_RE = /^(?:javascript|data|file|vbscript):/i;
const HTTP_URL_SCHEME_RE = /^https?:\/\//i;

function stripControlChars(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ASCII control characters before URL scheme checks
  return raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
}

function assertSafeLocationOrUrl(raw: string | null | undefined, fieldName: string): void {
  if (raw === null || raw === undefined) return;
  const cleaned = stripControlChars(raw);
  if (!cleaned) return;
  if (DANGEROUS_URL_SCHEME_RE.test(cleaned)) {
    throw new BadRequestError("request.invalid", {
      message: `${fieldName} uses a disallowed URL scheme`,
    });
  }
}

function assertSafeMeetingUrl(raw: string | null | undefined, fieldName = "meeting_url"): void {
  if (raw === null || raw === undefined) return;
  const cleaned = stripControlChars(raw);
  if (!cleaned) return;
  if (DANGEROUS_URL_SCHEME_RE.test(cleaned) || !HTTP_URL_SCHEME_RE.test(cleaned)) {
    throw new BadRequestError("request.invalid", {
      message: `${fieldName} must be an http:// or https:// URL`,
    });
  }
}

function parseIsoTimestamp(raw: string, fieldName: string): string {
  const parsed = parseIso(raw);
  if (!parsed) {
    throw new BadRequestError("request.invalid", {
      message: `Invalid ISO timestamp for ${fieldName}`,
    });
  }
  return parsed.toISOString();
}

function parseOptionalUuid(raw: string | null | undefined, fieldName: string): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!isUuid(trimmed)) {
    throw new BadRequestError("request.invalid", {
      message: `${fieldName} must be a valid UUID`,
    });
  }
  return trimmed;
}

function parseAttendanceItems(
  rawList: readonly Record<string, unknown>[],
  requireAppUserId: boolean,
): AttendanceEntryInput[] {
  return rawList.map((item, idx) => {
    const statusRaw = item.status;
    if (
      typeof statusRaw !== "string" ||
      !(ATTENDANCE_STATUSES as readonly string[]).includes(statusRaw)
    ) {
      throw new BadRequestError("request.invalid", {
        message: `entries[${idx}].status must be one of ${ATTENDANCE_STATUSES.join(", ")}`,
      });
    }
    const status = statusRaw as AttendanceStatus;

    const emailRaw = item.email;
    const email =
      emailRaw === null
        ? null
        : typeof emailRaw === "string"
          ? emailRaw.trim().toLowerCase() || null
          : undefined;

    const appUserRaw = item.app_user_id;
    let appUserId: string | null = null;
    if (appUserRaw !== undefined && appUserRaw !== null && String(appUserRaw).trim() !== "") {
      if (typeof appUserRaw !== "string" || !isUuid(appUserRaw)) {
        throw new BadRequestError("request.invalid", {
          message: `entries[${idx}].app_user_id must be a valid UUID`,
        });
      }
      appUserId = appUserRaw;
    } else if (requireAppUserId && !email) {
      throw new BadRequestError("request.field_required", {
        params: { field: `entries[${idx}].app_user_id` },
        message: `entries[${idx}].app_user_id is required`,
      });
    }

    const idRaw = item.id;
    let id: string | null | undefined;
    if (idRaw !== undefined && idRaw !== null && String(idRaw).trim() !== "") {
      if (typeof idRaw !== "string" || !isUuid(idRaw)) {
        throw new BadRequestError("request.invalid", {
          message: `entries[${idx}].id must be a valid UUID`,
        });
      }
      id = idRaw;
    }

    const orgIdRaw = item.org_id;
    let orgId: string | null | undefined;
    if (orgIdRaw === null) {
      orgId = null;
    } else if (orgIdRaw !== undefined && String(orgIdRaw).trim() !== "") {
      if (typeof orgIdRaw !== "string" || !isUuid(orgIdRaw)) {
        throw new BadRequestError("request.invalid", {
          message: `entries[${idx}].org_id must be a valid UUID`,
        });
      }
      orgId = orgIdRaw;
    }

    const notesRaw = item.notes;
    let notes: string | null | undefined;
    if (notesRaw === null) notes = null;
    else if (typeof notesRaw === "string") notes = notesRaw;
    else if (notesRaw !== undefined) {
      throw new BadRequestError("request.invalid", {
        message: `entries[${idx}].notes must be a string`,
      });
    }

    const nameRaw = item.name;
    const name =
      nameRaw === null ? null : typeof nameRaw === "string" ? nameRaw.trim() || null : undefined;

    return {
      ...(id !== undefined && { id }),
      app_user_id: appUserId,
      ...(name !== undefined && { name }),
      ...(email !== undefined && { email }),
      ...(orgId !== undefined && { org_id: orgId }),
      status,
      ...(notes !== undefined && { notes }),
    };
  });
}

/**
 * Staff cohorts, curriculum offerings, sessions, attendance + certificate issuance,
 * global cross-org practitioners directory, bulk actions, and training metrics.
 *
 * Mounted under `/api/v2/admin/training` and gated on `staff:training`.
 */
export function createTrainingCohortsRoutes(deps: TrainingCohortsRouteDeps) {
  if (!deps.storage && !deps.db) {
    throw new Error("createTrainingCohortsRoutes requires either storage or db");
  }
  const storage = deps.storage ?? trainingCohortsStorage(deps.db as Db);
  const clock = deps.clock ?? (() => new Date());

  async function staff(
    c: Ctx,
    action: string,
    target?: [string, string],
    details?: Record<string, unknown>,
  ) {
    const who = requireUser(c);
    await requireStaff(deps.staffAudit, who, {
      permission: "staff:training",
      action,
      ...(target && { targetType: target[0], targetId: target[1] }),
      ...(details && { details }),
      requestId: c.get("requestId"),
    });
    return who;
  }

  const A = "/api/v2/admin/training";
  const app = new Hono<Env>();

  app.get(`${A}/offerings`, async (c) => {
    await staff(c, "training.offerings.list");
    const offerings = await storage.listOfferings(clock().toISOString());
    return c.json({ offerings });
  });

  app.post(`${A}/offerings`, async (c) => {
    const id = newId();
    await staff(c, "training.offerings.create", ["training_offering", id]);
    const { body } = await v.validate(c, {
      body: {
        slug: v.optional(v.str({ min: 1, max: 64 })),
        title: v.optional(v.str({ min: 1, max: 255 })),
        name: v.optional(v.str({ min: 1, max: 255 })),
        description: v.optional(v.str({ max: 4000 })),
        delivery_type: v.optional(v.literal(OFFERING_DELIVERY_TYPES)),
        format: v.optional(v.literal(OFFERING_DELIVERY_TYPES)),
        level: v.optional(v.str({ min: 1, max: 64 })),
        duration_hours: v.optional(v.num({ gt: 0 })),
        duration_minutes: v.optional(v.int({ ge: 1, le: 10_080 })),
        included_participants: v.withDefault(v.int({ ge: 1, le: 1000 }), 5),
        max_participants: v.optional(v.int({ ge: 1, le: 1000 })),
        base_price_eur: v.optional(v.num({ ge: 0 })),
        price_cents: v.optional(v.int({ ge: 0 })),
        extra_price_eur: v.optional(v.num({ ge: 0 })),
        extra_participant_cents: v.optional(v.int({ ge: 0 })),
        validity_days: v.optional(v.int({ ge: 1, le: 3650 })),
        license_duration_days: v.optional(v.int({ ge: 1, le: 3650 })),
        grants_license: v.withDefault(v.bool(), true),
        coming_soon: v.withDefault(v.bool(), false),
        syllabus: v.withDefault(v.list(v.str({ min: 1, max: 500 })), []),
        active: v.withDefault(v.bool(), true),
        position: v.withDefault(v.int({ ge: 0, le: 100_000 }), 0),
      },
    });

    const title = (body.title ?? body.name ?? "").trim();
    if (!title) {
      throw new BadRequestError("request.field_required", {
        params: { field: "title" },
        message: "title is required",
      });
    }

    const slug = normalizeOfferingSlug(body.slug ?? title);
    if (!SLUG_RE.test(slug)) {
      throw new BadRequestError("request.invalid", {
        message: "slug must contain lowercase alphanumeric characters, hyphens, or underscores",
      });
    }

    const deliveryType = body.delivery_type ?? body.format ?? "online";
    const durationMinutes =
      body.duration_hours !== null
        ? Math.max(1, Math.round(body.duration_hours * 60))
        : (body.duration_minutes ?? 120);
    const priceCents =
      body.base_price_eur !== null
        ? Math.round(body.base_price_eur * 100)
        : (body.price_cents ?? 0);
    const extraCents =
      body.extra_price_eur !== null
        ? Math.round(body.extra_price_eur * 100)
        : body.extra_participant_cents;
    const validityDays = body.validity_days ?? body.license_duration_days ?? LICENSE_DURATION_DAYS;

    const created = await storage.createOffering({
      id,
      slug,
      title,
      description: body.description,
      delivery_type: deliveryType,
      level: body.level?.trim() || "foundational",
      duration_minutes: durationMinutes,
      included_participants: body.included_participants,
      max_participants: body.max_participants,
      price_cents: priceCents,
      extra_participant_cents: extraCents,
      license_duration_days: validityDays,
      grants_license: body.grants_license,
      coming_soon: body.coming_soon,
      syllabus: body.syllabus.map((s) => s.trim()).filter(Boolean),
      active: body.active,
      position: body.position,
      nowIso: clock().toISOString(),
    });
    return c.json(created, 201);
  });

  app.patch(`${A}/offerings/:offering_id`, async (c) => {
    const offeringId = c.req.param("offering_id");
    await staff(c, "training.offerings.update", ["training_offering", offeringId]);
    if (!isUuid(offeringId)) {
      throw new NotFoundError("training.not_found", { message: "Offering not found" });
    }

    const { body, bodySet } = await v.validate(c, {
      body: {
        slug: v.optional(v.str({ min: 1, max: 64 })),
        title: v.optional(v.str({ min: 1, max: 255 })),
        name: v.optional(v.str({ min: 1, max: 255 })),
        description: v.optional(v.str({ max: 4000 })),
        delivery_type: v.optional(v.literal(OFFERING_DELIVERY_TYPES)),
        format: v.optional(v.literal(OFFERING_DELIVERY_TYPES)),
        level: v.optional(v.str({ min: 1, max: 64 })),
        duration_hours: v.optional(v.num({ gt: 0 })),
        duration_minutes: v.optional(v.int({ ge: 1, le: 10_080 })),
        included_participants: v.optional(v.int({ ge: 1, le: 1000 })),
        max_participants: v.optional(v.int({ ge: 1, le: 1000 })),
        base_price_eur: v.optional(v.num({ ge: 0 })),
        price_cents: v.optional(v.int({ ge: 0 })),
        extra_price_eur: v.optional(v.num({ ge: 0 })),
        extra_participant_cents: v.optional(v.int({ ge: 0 })),
        validity_days: v.optional(v.int({ ge: 1, le: 3650 })),
        license_duration_days: v.optional(v.int({ ge: 1, le: 3650 })),
        grants_license: v.optional(v.bool()),
        coming_soon: v.optional(v.bool()),
        syllabus: v.optional(v.list(v.str({ min: 1, max: 500 }))),
        active: v.optional(v.bool()),
        position: v.optional(v.int({ ge: 0, le: 100_000 })),
      },
    });

    if (bodySet.size === 0) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    let normalizedSlug: string | undefined;
    if (bodySet.has("slug") && body.slug !== null) {
      normalizedSlug = normalizeOfferingSlug(body.slug);
      if (!SLUG_RE.test(normalizedSlug)) {
        throw new BadRequestError("request.invalid", {
          message: "slug must contain lowercase alphanumeric characters, hyphens, or underscores",
        });
      }
    }

    const nextTitle = body.title ?? body.name;
    if ((bodySet.has("title") || bodySet.has("name")) && !nextTitle?.trim()) {
      throw new BadRequestError("request.field_empty", {
        params: { field: "title" },
        message: "title cannot be empty",
      });
    }

    const patch: UpdateOfferingPatch = {
      ...(normalizedSlug !== undefined && { slug: normalizedSlug }),
      ...(nextTitle !== null && nextTitle !== undefined && { title: nextTitle.trim() }),
      ...(bodySet.has("description") && { description: body.description }),
      ...((body.delivery_type ?? body.format) !== null && {
        delivery_type: (body.delivery_type ?? body.format) as string,
      }),
      ...(body.level !== null && { level: body.level.trim() }),
      ...(body.duration_hours !== null
        ? { duration_minutes: Math.max(1, Math.round(body.duration_hours * 60)) }
        : body.duration_minutes !== null
          ? { duration_minutes: body.duration_minutes }
          : {}),
      ...(body.included_participants !== null && {
        included_participants: body.included_participants,
      }),
      ...(bodySet.has("max_participants") && { max_participants: body.max_participants }),
      ...(body.base_price_eur !== null
        ? { price_cents: Math.round(body.base_price_eur * 100) }
        : body.price_cents !== null
          ? { price_cents: body.price_cents }
          : {}),
      ...(bodySet.has("extra_price_eur")
        ? {
            extra_participant_cents:
              body.extra_price_eur === null ? null : Math.round(body.extra_price_eur * 100),
          }
        : bodySet.has("extra_participant_cents")
          ? { extra_participant_cents: body.extra_participant_cents }
          : {}),
      ...(body.validity_days !== null
        ? { license_duration_days: body.validity_days }
        : body.license_duration_days !== null
          ? { license_duration_days: body.license_duration_days }
          : {}),
      ...(body.grants_license !== null && { grants_license: body.grants_license }),
      ...(body.coming_soon !== null && { coming_soon: body.coming_soon }),
      ...(body.syllabus !== null && {
        syllabus: body.syllabus.map((s) => s.trim()).filter(Boolean),
      }),
      ...(body.active !== null && { active: body.active }),
      ...(body.position !== null && { position: body.position }),
    };

    const updated = await storage.updateOffering(offeringId, patch, clock().toISOString());
    if (!updated) {
      throw new NotFoundError("training.not_found", { message: "Offering not found" });
    }
    return c.json(updated);
  });

  app.get(`${A}/sessions`, async (c) => {
    const { query } = await v.validate(c, {
      query: { training_id: v.optional(v.str()) },
    });
    await staff(c, "training.sessions.list");
    if (query.training_id && !isUuid(query.training_id)) {
      return c.json({ sessions: [] });
    }
    const sessions = await storage.listSessions({
      ...(query.training_id && { trainingId: query.training_id }),
    });
    return c.json({ sessions });
  });

  app.post(`${A}/sessions`, async (c) => {
    const id = newId();
    await staff(c, "training.sessions.create", ["training_session", id]);
    const { body, bodySet } = await v.validate(c, {
      body: {
        training_id: v.optional(v.str()),
        offering_id: v.optional(v.str()),
        org_id: v.optional(v.str()),
        title: v.str({ min: 1, max: 255 }),
        starts_at: v.str({ min: 1, max: 100 }),
        ends_at: v.optional(v.str({ min: 1, max: 100 })),
        duration_minutes: v.optional(v.int({ ge: 1, le: 10_080 })),
        timezone: v.withDefault(v.str({ min: 1, max: 64 }), "Europe/Amsterdam"),
        trainer_name: v.optional(v.str({ max: 255 })),
        trainer_user_id: v.optional(v.str()),
        location_or_url: v.optional(v.str({ max: 2000 })),
        location: v.optional(v.str({ max: 2000 })),
        meeting_url: v.optional(v.str({ max: 2000 })),
        capacity: v.optional(v.int({ ge: 1, le: 1000 })),
        status: v.withDefault(v.literal(SESSION_STATUSES), "scheduled"),
        notes: v.optional(v.str({ max: 4000 })),
      },
    });

    const title = body.title.trim();
    if (!title) {
      throw new BadRequestError("request.field_empty", {
        params: { field: "title" },
        message: "title cannot be empty",
      });
    }

    const startsAtIso = parseIsoTimestamp(body.starts_at, "starts_at");
    let endsAtIso: string | null = null;
    if (body.ends_at !== null) {
      endsAtIso = parseIsoTimestamp(body.ends_at, "ends_at");
    } else if (body.duration_minutes !== null) {
      endsAtIso = new Date(Date.parse(startsAtIso) + body.duration_minutes * 60_000).toISOString();
    }

    if (endsAtIso && Date.parse(endsAtIso) < Date.parse(startsAtIso)) {
      throw new BadRequestError("request.invalid", {
        message: "ends_at must be on or after starts_at",
      });
    }

    assertSafeLocationOrUrl(body.location_or_url, "location_or_url");
    assertSafeLocationOrUrl(body.location, "location");
    assertSafeMeetingUrl(body.meeting_url, "meeting_url");

    let location = body.location?.trim() || null;
    let meetingUrl = body.meeting_url?.trim() || null;
    if (bodySet.has("location_or_url")) {
      const split = splitLocationOrUrl(body.location_or_url);
      if (!bodySet.has("location")) location = split.location;
      if (!bodySet.has("meeting_url")) meetingUrl = split.meeting_url;
    }

    const created = await storage.createSession({
      id,
      training_id: parseOptionalUuid(body.training_id, "training_id"),
      offering_id: parseOptionalUuid(body.offering_id, "offering_id"),
      org_id: parseOptionalUuid(body.org_id, "org_id"),
      title,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
      timezone: body.timezone.trim() || "Europe/Amsterdam",
      trainer_name: body.trainer_name?.trim() || null,
      trainer_user_id: parseOptionalUuid(body.trainer_user_id, "trainer_user_id"),
      location,
      meeting_url: meetingUrl,
      capacity: body.capacity,
      status: body.status,
      notes: body.notes,
      nowIso: clock().toISOString(),
    });
    return c.json(created, 201);
  });

  app.patch(`${A}/sessions/:session_id`, async (c) => {
    const sessionId = c.req.param("session_id");
    await staff(c, "training.sessions.update", ["training_session", sessionId]);
    if (!isUuid(sessionId)) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }

    const { body, bodySet } = await v.validate(c, {
      body: {
        training_id: v.optional(v.str()),
        offering_id: v.optional(v.str()),
        org_id: v.optional(v.str()),
        title: v.optional(v.str({ min: 1, max: 255 })),
        starts_at: v.optional(v.str({ min: 1, max: 100 })),
        ends_at: v.optional(v.str({ min: 1, max: 100 })),
        duration_minutes: v.optional(v.int({ ge: 1, le: 10_080 })),
        timezone: v.optional(v.str({ min: 1, max: 64 })),
        trainer_name: v.optional(v.str({ max: 255 })),
        trainer_user_id: v.optional(v.str()),
        location_or_url: v.optional(v.str({ max: 2000 })),
        location: v.optional(v.str({ max: 2000 })),
        meeting_url: v.optional(v.str({ max: 2000 })),
        capacity: v.optional(v.int({ ge: 1, le: 1000 })),
        status: v.optional(v.literal(SESSION_STATUSES)),
        notes: v.optional(v.str({ max: 4000 })),
      },
    });

    if (bodySet.size === 0) {
      throw new BadRequestError("request.nothing_to_update", { message: "Nothing to update" });
    }

    const existing = await storage.getSession(sessionId);
    if (!existing) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }

    const startsAtIso =
      body.starts_at !== null ? parseIsoTimestamp(body.starts_at, "starts_at") : undefined;

    let endsAtIso: string | null | undefined;
    if (bodySet.has("ends_at")) {
      endsAtIso = body.ends_at === null ? null : parseIsoTimestamp(body.ends_at, "ends_at");
    } else if (body.duration_minutes !== null) {
      const baseStart = startsAtIso ?? existing.starts_at;
      endsAtIso = new Date(Date.parse(baseStart) + body.duration_minutes * 60_000).toISOString();
    }

    const effectiveStart = startsAtIso ?? existing.starts_at;
    const effectiveEnd = endsAtIso !== undefined ? endsAtIso : existing.ends_at;
    if (effectiveEnd && Date.parse(effectiveEnd) < Date.parse(effectiveStart)) {
      throw new BadRequestError("request.invalid", {
        message: "ends_at must be on or after starts_at",
      });
    }

    if (bodySet.has("title") && !body.title?.trim()) {
      throw new BadRequestError("request.field_empty", {
        params: { field: "title" },
        message: "title cannot be empty",
      });
    }

    let locationPatch: { location?: string | null; meeting_url?: string | null } = {};
    if (bodySet.has("location_or_url")) {
      assertSafeLocationOrUrl(body.location_or_url, "location_or_url");
      const split = splitLocationOrUrl(body.location_or_url);
      locationPatch = { location: split.location, meeting_url: split.meeting_url };
    }
    if (bodySet.has("location")) {
      assertSafeLocationOrUrl(body.location, "location");
      locationPatch = {
        ...locationPatch,
        location: body.location === null ? null : body.location.trim() || null,
      };
    }
    if (bodySet.has("meeting_url")) {
      assertSafeMeetingUrl(body.meeting_url, "meeting_url");
      locationPatch = {
        ...locationPatch,
        meeting_url: body.meeting_url === null ? null : body.meeting_url.trim() || null,
      };
    }

    const patch: UpdateSessionPatch = {
      ...(bodySet.has("training_id") && {
        training_id: parseOptionalUuid(body.training_id, "training_id"),
      }),
      ...(bodySet.has("offering_id") && {
        offering_id: parseOptionalUuid(body.offering_id, "offering_id"),
      }),
      ...(bodySet.has("org_id") && { org_id: parseOptionalUuid(body.org_id, "org_id") }),
      ...(body.title !== null && { title: body.title.trim() }),
      ...(startsAtIso !== undefined && { starts_at: startsAtIso }),
      ...(endsAtIso !== undefined && { ends_at: endsAtIso }),
      ...(body.timezone !== null && { timezone: body.timezone.trim() }),
      ...(bodySet.has("trainer_name") && {
        trainer_name: body.trainer_name === null ? null : body.trainer_name.trim() || null,
      }),
      ...(bodySet.has("trainer_user_id") && {
        trainer_user_id: parseOptionalUuid(body.trainer_user_id, "trainer_user_id"),
      }),
      ...locationPatch,
      ...(bodySet.has("capacity") && { capacity: body.capacity }),
      ...(body.status !== null && { status: body.status }),
      ...(bodySet.has("notes") && { notes: body.notes }),
    };

    const updated = await storage.updateSession(sessionId, patch, clock().toISOString());
    if (!updated) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    return c.json(updated);
  });

  app.delete(`${A}/sessions/:session_id`, async (c) => {
    const sessionId = c.req.param("session_id");
    await staff(c, "training.sessions.delete", ["training_session", sessionId]);
    if (!isUuid(sessionId)) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    const deleted = await storage.deleteSession(sessionId);
    if (!deleted) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    return c.json({ status: "ok", id: sessionId });
  });

  app.get(`${A}/sessions/:session_id/attendance`, async (c) => {
    const sessionId = c.req.param("session_id");
    await staff(c, "training.attendance.read", ["training_session", sessionId]);
    if (!isUuid(sessionId)) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    const attendance = await storage.getSessionAttendance(sessionId);
    if (!attendance) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    return c.json({ session_id: sessionId, attendance, entries: attendance });
  });

  app.put(`${A}/sessions/:session_id/attendance`, async (c) => {
    const sessionId = c.req.param("session_id");
    const who = await staff(c, "training.attendance.upsert", ["training_session", sessionId]);
    if (!isUuid(sessionId)) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }

    const { body, bodySet } = await v.validate(c, {
      body: {
        entries: v.optional(v.list(v.dict())),
        attendees: v.optional(v.list(v.dict())),
        attendance: v.optional(v.list(v.dict())),
        issue_certificates: v.withDefault(v.bool(), false),
      },
    });

    const rawItems = body.entries ?? body.attendees ?? body.attendance;
    if (rawItems === null) {
      throw new BadRequestError("request.field_required", {
        params: { field: "entries" },
        message: "entries is required",
      });
    }

    const parsedEntries = parseAttendanceItems(rawItems, bodySet.has("entries"));
    const result = await storage.upsertSessionAttendance({
      sessionId,
      entries: parsedEntries,
      issueCertificates: body.issue_certificates,
      grantedByAppUserId: isUuid(who.appUserId) ? who.appUserId : null,
      now: clock(),
    });

    if (!result) {
      throw new NotFoundError("training.not_found", { message: "Session not found" });
    }
    return c.json(result);
  });

  app.get(`${A}/practitioners`, async (c) => {
    const { query } = await v.validate(c, {
      query: {
        status: v.withDefault(v.literal(PRACTITIONER_FILTER_STATUSES), "all"),
      },
    });
    await staff(c, "training.practitioners.list", undefined, { status: query.status });
    const practitioners = await storage.listPractitioners({
      status: query.status,
      now: clock(),
    });
    return c.json({ practitioners });
  });

  app.post(`${A}/practitioners/bulk`, async (c) => {
    await staff(c, "training.practitioners.bulk");
    const { body } = await v.validate(c, {
      body: {
        license_ids: v.list(v.str({ min: 1 }), { min: 1 }),
        action: v.literal(BULK_ACTIONS),
        extend_days: v.withDefault(v.int({ ge: 1, le: 3650 }), LICENSE_DURATION_DAYS),
        reason: v.optional(v.str({ max: 2000 })),
      },
    });

    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of body.license_ids) {
      const trimmed = rawId.trim();
      if (!isUuid(trimmed)) {
        throw new BadRequestError("request.invalid", {
          message: `Invalid license_id '${rawId}'`,
        });
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        uniqueIds.push(trimmed);
      }
    }

    const normalizedAction = body.action === "revoke" ? "revoke" : "renew_1y";
    const extendDays = body.action === "renew_1y" ? LICENSE_DURATION_DAYS : body.extend_days;
    const reason = body.reason?.trim() || null;

    const result = await storage.bulkPractitioners({
      licenseIds: uniqueIds,
      action: normalizedAction,
      extendDays,
      reason,
      now: clock(),
    });
    return c.json(result);
  });

  app.get(`${A}/metrics`, async (c) => {
    await staff(c, "training.metrics.read");
    return c.json(await storage.getMetrics(clock()));
  });

  app.get("/api/v2/public/certificates/:code", async (c) => {
    const code = c.req.param("code").trim();
    if (!code || code.length > 64 || !/^[A-Za-z0-9_-]+$/.test(code)) {
      throw new NotFoundError("training.not_found", {
        message: "Certificate not found",
      });
    }
    const cert = await storage.getPublicCertificateByCode(code, clock());
    if (!cert) {
      throw new NotFoundError("training.not_found", {
        message: "Certificate not found",
      });
    }
    c.header("cache-control", "public, max-age=60");
    return c.json(cert);
  });

  return app;
}
