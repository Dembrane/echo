import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { MemoryStaffAudit, STAFF_POLICIES } from "@dembrane/access";
import { ConflictError, NotFoundError, newId, PlatformError } from "@dembrane/core";
import { connect, createDb, migrate } from "@dembrane/db";
import type { Env, Signed } from "@dembrane/http";
import { Hono } from "hono";
import { EXPIRING_SOON_DAYS, parseIso, rosterTrainingMap } from "../src/catalog";
import { createTrainingCohortsRoutes } from "../src/cohorts-routes";
import {
  type AttendanceStatus,
  catalogSeedSpecs,
  computePractitionerStatus,
  type IssuedCertificateSummary,
  lastTwelveMonthsUtc,
  type MonthlyCompletionPoint,
  makeCertificateCode,
  matchesPractitionerFilter,
  type PractitionerOrgMembership,
  type PractitionerView,
  type SessionAttendanceView,
  type SessionStatus,
  type TrainingCohortsStorage,
  type TrainingOfferingView,
  type TrainingSessionView,
  trainingCohortsStorage,
} from "../src/cohorts-storage";
import { trainingStorage } from "../src/storage";

const DAY_MS = 86_400_000;
const FIXED_NOW = new Date("2026-12-08T10:00:00.000Z");

const STAFF: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000001",
  directusUserId: "d0000000-0000-4000-8000-000000000001",
  isStaff: true,
  staffPolicies: STAFF_POLICIES,
};

const CUSTOMER: Signed = {
  appUserId: "a0000000-0000-4000-8000-000000000002",
  directusUserId: "d0000000-0000-4000-8000-000000000002",
  isStaff: false,
};

const ORG_A = "10000000-0000-4000-8000-000000000001";
const ORG_B = "10000000-0000-4000-8000-000000000002";
const TRAINING_1 = "20000000-0000-4000-8000-000000000001";
const TRAINING_2 = "20000000-0000-4000-8000-000000000002";
const USER_JANE = "30000000-0000-4000-8000-000000000001";
const USER_MARK = "30000000-0000-4000-8000-000000000002";
const USER_LISA = "30000000-0000-4000-8000-000000000003";

interface MemLicense {
  id: string;
  training_id: string | null;
  app_user_id: string | null;
  org_id: string | null;
  status: string;
  certificate_code: string | null;
  completed_at: string | null;
  expires_at: string | null;
  granted_by: string | null;
  revoked_reason: string | null;
  created_at: string;
}

interface MemAttendance {
  id: string;
  session_id: string;
  training_id: string | null;
  org_id: string | null;
  app_user_id: string | null;
  name: string | null;
  email: string | null;
  status: AttendanceStatus;
  attended_at: string | null;
  license_id: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

interface MemSession {
  id: string;
  training_id: string | null;
  offering_id: string | null;
  org_id: string | null;
  title: string;
  starts_at: string;
  ends_at: string | null;
  timezone: string;
  trainer_name: string | null;
  trainer_user_id: string | null;
  location: string | null;
  meeting_url: string | null;
  capacity: number | null;
  status: SessionStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function createMemoryCohortsStorage() {
  const orgs = new Map<string, { id: string; name: string; deleted_at: string | null }>();
  const users = new Map<
    string,
    { id: string; display_name: string | null; email: string | null }
  >();
  const memberships: Array<{
    id: string;
    org_id: string;
    user_id: string;
    role: string;
    deleted_at: string | null;
  }> = [];
  const trainings = new Map<
    string,
    {
      id: string;
      org_id: string | null;
      type: string;
      status: string;
      grants_license: boolean;
      scheduled_at: string | null;
      created_at: string;
      updated_at: string | null;
    }
  >();
  const offerings = new Map<string, TrainingOfferingView>();
  const sessions = new Map<string, MemSession>();
  const attendance = new Map<string, MemAttendance>();
  const licenses = new Map<string, MemLicense>();

  function renderSession(s: MemSession): TrainingSessionView {
    const t = s.training_id ? trainings.get(s.training_id) : undefined;
    const off = s.offering_id ? offerings.get(s.offering_id) : undefined;
    const orgId = s.org_id ?? t?.org_id ?? null;
    const orgName = orgId ? (orgs.get(orgId)?.name ?? null) : null;
    const attRows = [...attendance.values()].filter((a) => a.session_id === s.id);
    const registeredCount = attRows.length;
    const attendedCount = attRows.filter((a) => a.status === "attended").length;
    let durationMinutes = off?.duration_minutes ?? 120;
    if (s.ends_at) {
      const diff = Math.round((Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 60_000);
      if (diff > 0) durationMinutes = diff;
    }
    return {
      id: s.id,
      training_id: s.training_id,
      offering_id: s.offering_id,
      offering_title: off?.title ?? null,
      org_id: orgId,
      org_name: orgName,
      title: s.title,
      starts_at: s.starts_at,
      ends_at: s.ends_at,
      duration_minutes: durationMinutes,
      timezone: s.timezone,
      trainer_name: s.trainer_name,
      trainer_user_id: s.trainer_user_id,
      location: s.location,
      meeting_url: s.meeting_url,
      location_or_url: s.meeting_url ?? s.location,
      capacity: s.capacity,
      status: s.status,
      notes: s.notes,
      registered_count: registeredCount,
      attended_count: attendedCount,
      created_at: s.created_at,
      updated_at: s.updated_at,
    };
  }

  function renderAttendance(sessionId: string): SessionAttendanceView[] {
    return [...attendance.values()]
      .filter((a) => a.session_id === sessionId)
      .map((a) => {
        const u = a.app_user_id ? users.get(a.app_user_id) : undefined;
        const o = a.org_id ? orgs.get(a.org_id) : undefined;
        const l = a.license_id ? licenses.get(a.license_id) : undefined;
        return {
          id: a.id,
          session_id: a.session_id,
          training_id: a.training_id,
          app_user_id: a.app_user_id,
          name: a.name ?? u?.display_name ?? null,
          display_name: u?.display_name ?? a.name ?? null,
          email: a.email ?? u?.email ?? null,
          org_id: a.org_id,
          org_name: o?.name ?? null,
          status: a.status,
          attended_at: a.attended_at,
          license_id: a.license_id,
          certificate_code: l?.certificate_code ?? null,
          notes: a.notes,
          created_at: a.created_at,
          updated_at: a.updated_at,
        };
      })
      .sort((a, b) =>
        (a.name ?? a.email ?? "")
          .toLowerCase()
          .localeCompare((b.name ?? b.email ?? "").toLowerCase()),
      );
  }

  const storage: TrainingCohortsStorage = {
    async listOfferings(nowIso) {
      if (offerings.size === 0) {
        for (const spec of catalogSeedSpecs(nowIso)) {
          await this.createOffering(spec);
        }
      }
      return [...offerings.values()].sort(
        (a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at),
      );
    },

    async getOffering(id) {
      return offerings.get(id) ?? null;
    },

    async createOffering(input) {
      for (const existing of offerings.values()) {
        if (existing.slug === input.slug) {
          throw new ConflictError("request.invalid", {
            message: `Offering '${input.slug}' already exists`,
          });
        }
      }
      const view: TrainingOfferingView = {
        id: input.id,
        slug: input.slug,
        title: input.title,
        name: input.title,
        description: input.description,
        delivery_type: input.delivery_type,
        format: input.delivery_type,
        level: input.level,
        duration_hours: Math.round((input.duration_minutes / 60) * 100) / 100,
        duration_minutes: input.duration_minutes,
        included_participants: input.included_participants,
        max_participants: input.max_participants,
        base_price_eur: Math.round(input.price_cents) / 100,
        price_cents: input.price_cents,
        extra_price_eur:
          input.extra_participant_cents === null
            ? null
            : Math.round(input.extra_participant_cents) / 100,
        extra_participant_cents: input.extra_participant_cents,
        validity_days: input.license_duration_days,
        license_duration_days: input.license_duration_days,
        grants_license: input.grants_license,
        coming_soon: input.coming_soon,
        syllabus: [...input.syllabus],
        active: input.active,
        position: input.position,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      offerings.set(view.id, view);
      return view;
    },

    async updateOffering(offeringId, patch, nowIso) {
      const cur = offerings.get(offeringId);
      if (!cur) return null;
      if (patch.slug !== undefined) {
        for (const existing of offerings.values()) {
          if (existing.id !== offeringId && existing.slug === patch.slug) {
            throw new ConflictError("request.invalid", {
              message: `Offering '${patch.slug}' already exists`,
            });
          }
        }
      }
      const durationMinutes = patch.duration_minutes ?? cur.duration_minutes;
      const priceCents = patch.price_cents ?? cur.price_cents;
      const extraCents =
        patch.extra_participant_cents !== undefined
          ? patch.extra_participant_cents
          : cur.extra_participant_cents;
      const validityDays = patch.license_duration_days ?? cur.license_duration_days;
      const title = patch.title ?? cur.title;
      const delivery = patch.delivery_type ?? cur.delivery_type;

      const updated: TrainingOfferingView = {
        ...cur,
        slug: patch.slug ?? cur.slug,
        title,
        name: title,
        description: patch.description !== undefined ? patch.description : cur.description,
        delivery_type: delivery,
        format: delivery,
        level: patch.level ?? cur.level,
        duration_minutes: durationMinutes,
        duration_hours: Math.round((durationMinutes / 60) * 100) / 100,
        included_participants: patch.included_participants ?? cur.included_participants,
        max_participants:
          patch.max_participants !== undefined ? patch.max_participants : cur.max_participants,
        price_cents: priceCents,
        base_price_eur: Math.round(priceCents) / 100,
        extra_participant_cents: extraCents,
        extra_price_eur: extraCents === null ? null : Math.round(extraCents) / 100,
        license_duration_days: validityDays,
        validity_days: validityDays,
        grants_license: patch.grants_license ?? cur.grants_license,
        coming_soon: patch.coming_soon ?? cur.coming_soon,
        syllabus: patch.syllabus ? [...patch.syllabus] : cur.syllabus,
        active: patch.active ?? cur.active,
        position: patch.position ?? cur.position,
        updated_at: nowIso,
      };
      offerings.set(offeringId, updated);
      return updated;
    },

    async listSessions({ trainingId }) {
      return [...sessions.values()]
        .filter((s) => !trainingId || s.training_id === trainingId)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id))
        .map(renderSession);
    },

    async getSession(sessionId) {
      const s = sessions.get(sessionId);
      return s ? renderSession(s) : null;
    },

    async createSession(input) {
      let resolvedOrg = input.org_id;
      if (input.training_id) {
        const tr = trainings.get(input.training_id);
        if (!tr) throw new NotFoundError("training.not_found");
        if (!resolvedOrg) resolvedOrg = tr.org_id;
      }
      if (input.offering_id && !offerings.has(input.offering_id)) {
        throw new NotFoundError("training.not_found", { message: "Offering not found" });
      }
      const row: MemSession = {
        id: input.id,
        training_id: input.training_id,
        offering_id: input.offering_id,
        org_id: resolvedOrg,
        title: input.title,
        starts_at: input.starts_at,
        ends_at: input.ends_at,
        timezone: input.timezone,
        trainer_name: input.trainer_name,
        trainer_user_id: input.trainer_user_id,
        location: input.location,
        meeting_url: input.meeting_url,
        capacity: input.capacity,
        status: input.status,
        notes: input.notes,
        created_at: input.nowIso,
        updated_at: input.nowIso,
      };
      sessions.set(row.id, row);
      return renderSession(row);
    },

    async updateSession(sessionId, patch, nowIso) {
      const cur = sessions.get(sessionId);
      if (!cur) return null;
      if (patch.training_id && !trainings.has(patch.training_id)) {
        throw new NotFoundError("training.not_found");
      }
      if (patch.offering_id && !offerings.has(patch.offering_id)) {
        throw new NotFoundError("training.not_found", { message: "Offering not found" });
      }
      const next: MemSession = {
        ...cur,
        ...(patch.training_id !== undefined && { training_id: patch.training_id }),
        ...(patch.offering_id !== undefined && { offering_id: patch.offering_id }),
        ...(patch.org_id !== undefined && { org_id: patch.org_id }),
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.starts_at !== undefined && { starts_at: patch.starts_at }),
        ...(patch.ends_at !== undefined && { ends_at: patch.ends_at }),
        ...(patch.timezone !== undefined && { timezone: patch.timezone }),
        ...(patch.trainer_name !== undefined && { trainer_name: patch.trainer_name }),
        ...(patch.trainer_user_id !== undefined && { trainer_user_id: patch.trainer_user_id }),
        ...(patch.location !== undefined && { location: patch.location }),
        ...(patch.meeting_url !== undefined && { meeting_url: patch.meeting_url }),
        ...(patch.capacity !== undefined && { capacity: patch.capacity }),
        ...(patch.status !== undefined && { status: patch.status }),
        ...(patch.notes !== undefined && { notes: patch.notes }),
        updated_at: nowIso,
      };
      sessions.set(sessionId, next);
      return renderSession(next);
    },

    async deleteSession(sessionId) {
      const existed = sessions.delete(sessionId);
      if (existed) {
        for (const [attId, att] of attendance) {
          if (att.session_id === sessionId) attendance.delete(attId);
        }
      }
      return existed;
    },

    async getSessionAttendance(sessionId) {
      if (!sessions.has(sessionId)) return null;
      return renderAttendance(sessionId);
    },

    async upsertSessionAttendance(input) {
      const s = sessions.get(input.sessionId);
      if (!s) return null;
      const nowIso = input.now.toISOString();
      const tr = s.training_id ? trainings.get(s.training_id) : undefined;
      const off = s.offering_id ? offerings.get(s.offering_id) : undefined;
      const defaultOrgId = s.org_id ?? tr?.org_id ?? null;

      const emailToUserId = new Map<string, string>();
      for (const u of users.values()) {
        if (u.email) {
          const normalized = u.email.trim().toLowerCase();
          if (normalized && !emailToUserId.has(normalized)) {
            emailToUserId.set(normalized, u.id);
          }
        }
      }

      const deduped = input.entries.map((entry) => {
        if (entry.app_user_id || !entry.email) return entry;
        const matchedUserId = emailToUserId.get(entry.email.trim().toLowerCase());
        return matchedUserId ? { ...entry, app_user_id: matchedUserId } : entry;
      });
      const attendedToCertify: MemAttendance[] = [];

      for (const entry of deduped) {
        const existing = [...attendance.values()].find(
          (a) =>
            a.session_id === input.sessionId &&
            ((entry.id && a.id === entry.id) ||
              (entry.app_user_id && a.app_user_id === entry.app_user_id) ||
              (!a.app_user_id &&
                entry.email &&
                a.email?.toLowerCase() === entry.email.toLowerCase())),
        );
        const attendedAt = entry.status === "attended" ? (existing?.attended_at ?? nowIso) : null;

        if (existing) {
          const updated: MemAttendance = {
            ...existing,
            app_user_id: existing.app_user_id ?? entry.app_user_id ?? null,
            status: entry.status,
            attended_at: attendedAt,
            org_id: entry.org_id !== undefined ? entry.org_id : (existing.org_id ?? defaultOrgId),
            notes: entry.notes !== undefined ? entry.notes : existing.notes,
            name: entry.name !== undefined ? entry.name : existing.name,
            email: entry.email !== undefined ? entry.email : existing.email,
            updated_at: nowIso,
          };
          attendance.set(updated.id, updated);
          if (updated.status === "attended" && updated.app_user_id) {
            attendedToCertify.push(updated);
          }
        } else {
          const created: MemAttendance = {
            id: newId(),
            session_id: input.sessionId,
            training_id: s.training_id,
            org_id: entry.org_id ?? defaultOrgId,
            app_user_id: entry.app_user_id ?? null,
            name: entry.name ?? null,
            email: entry.email ?? null,
            status: entry.status,
            attended_at: attendedAt,
            license_id: null,
            notes: entry.notes ?? null,
            created_at: nowIso,
            updated_at: nowIso,
          };
          attendance.set(created.id, created);
          if (created.status === "attended" && created.app_user_id) {
            attendedToCertify.push(created);
          }
        }
      }

      const issued: IssuedCertificateSummary[] = [];
      const grantsLicense = off?.grants_license ?? tr?.grants_license ?? true;
      if (input.issueCertificates && grantsLicense) {
        const validityDays = off?.validity_days ?? 365;
        const expiresAtIso = new Date(input.now.getTime() + validityDays * DAY_MS).toISOString();
        const year = input.now.getUTCFullYear();

        const isActiveUnexpired = (lic: MemLicense | undefined): boolean => {
          if (!lic) return false;
          const exp = parseIso(lic.expires_at);
          return (
            (lic.status ?? "active") === "active" &&
            exp !== null &&
            exp.getTime() > input.now.getTime()
          );
        };

        for (const att of attendedToCertify) {
          if (!att.app_user_id) continue;
          const existingForTraining = s.training_id
            ? [...licenses.values()].find(
                (l) =>
                  l.training_id === s.training_id &&
                  l.app_user_id === att.app_user_id &&
                  isActiveUnexpired(l),
              )
            : undefined;
          const activeLinkedId =
            att.license_id && isActiveUnexpired(licenses.get(att.license_id))
              ? att.license_id
              : null;
          const alreadyId = existingForTraining?.id ?? activeLinkedId;
          if (alreadyId) {
            if (att.license_id !== alreadyId)
              attendance.set(att.id, { ...att, license_id: alreadyId });
            continue;
          }
          const licId = newId();
          const certCode = makeCertificateCode(year);
          licenses.set(licId, {
            id: licId,
            training_id: s.training_id,
            app_user_id: att.app_user_id,
            org_id: att.org_id,
            status: "active",
            certificate_code: certCode,
            completed_at: nowIso,
            expires_at: expiresAtIso,
            granted_by: input.grantedByAppUserId,
            revoked_reason: null,
            created_at: nowIso,
          });
          attendance.set(att.id, { ...att, license_id: licId, updated_at: nowIso });
          issued.push({
            id: licId,
            app_user_id: att.app_user_id,
            certificate_code: certCode,
            expires_at: expiresAtIso,
            training_id: s.training_id,
            org_id: att.org_id,
          });
        }
      }

      const rows = renderAttendance(input.sessionId);
      return {
        session_id: input.sessionId,
        attendance: rows,
        entries: rows,
        updated_count: deduped.length,
        issued_count: issued.length,
        licenses_issued: issued,
      };
    },

    async listPractitioners({ status, now }) {
      const out: PractitionerView[] = [];
      const sorted = [...licenses.values()].sort((a, b) =>
        String(b.expires_at ?? "").localeCompare(String(a.expires_at ?? "")),
      );

      for (const l of sorted) {
        const computed = computePractitionerStatus(
          { status: l.status, expires_at: l.expires_at },
          now,
        );
        if (!matchesPractitionerFilter(computed.computed_status, status)) continue;

        const u = l.app_user_id ? users.get(l.app_user_id) : undefined;
        const origOrg = l.org_id ? orgs.get(l.org_id) : undefined;
        const tr = l.training_id ? trainings.get(l.training_id) : undefined;

        const userOrgs: PractitionerOrgMembership[] = l.app_user_id
          ? memberships
              .filter((m) => m.user_id === l.app_user_id && m.deleted_at === null)
              .flatMap((m) => {
                const o = orgs.get(m.org_id);
                return o && o.deleted_at === null ? [{ id: o.id, name: o.name, role: m.role }] : [];
              })
              .sort((a, b) => a.name.localeCompare(b.name))
          : [];

        out.push({
          id: l.id,
          app_user_id: l.app_user_id,
          display_name: u?.display_name ?? null,
          email: u?.email ?? null,
          user_name: u?.display_name || u?.email || "Practitioner",
          user_email: u?.email ?? null,
          certificate_code: l.certificate_code,
          status: computed.status,
          computed_status: computed.computed_status,
          days_remaining: computed.days_remaining,
          days_until_expiry: computed.days_remaining,
          org_id: l.org_id,
          org_name: origOrg?.name ?? null,
          org_names: userOrgs.map((o) => o.name),
          orgs: userOrgs,
          training_id: l.training_id,
          training_type: tr?.type ?? null,
          completed_at: l.completed_at,
          expires_at: l.expires_at,
          revoked_reason: l.revoked_reason,
        });
      }
      return out;
    },

    async bulkPractitioners({ licenseIds, action, extendDays, reason, now }) {
      const updated: Array<{
        id: string;
        app_user_id: string | null;
        status: string;
        expires_at: string | null;
        revoked_reason: string | null;
      }> = [];
      const nowMs = now.getTime();
      for (const id of licenseIds) {
        const cur = licenses.get(id);
        if (!cur) continue;
        if (action === "renew_1y") {
          const curExp = parseIso(cur.expires_at);
          const baseMs = curExp && curExp.getTime() > nowMs ? curExp.getTime() : nowMs;
          const nextExpires = new Date(baseMs + extendDays * DAY_MS).toISOString();
          const next: MemLicense = {
            ...cur,
            status: "active",
            expires_at: nextExpires,
            revoked_reason: null,
          };
          licenses.set(id, next);
          updated.push({
            id: next.id,
            app_user_id: next.app_user_id,
            status: next.status,
            expires_at: next.expires_at,
            revoked_reason: null,
          });
        } else {
          const next: MemLicense = {
            ...cur,
            status: "revoked",
            revoked_reason: reason,
          };
          licenses.set(id, next);
          updated.push({
            id: next.id,
            app_user_id: next.app_user_id,
            status: next.status,
            expires_at: next.expires_at,
            revoked_reason: reason,
          });
        }
      }
      return {
        action,
        updated_count: updated.length,
        renewed_count: action === "renew_1y" ? updated.length : 0,
        revoked_count: action === "revoke" ? updated.length : 0,
        licenses: updated,
      };
    },

    async getMetrics(now) {
      const nowMs = now.getTime();
      const soonMs = nowMs + EXPIRING_SOON_DAYS * DAY_MS;
      const year = now.getUTCFullYear();
      let activePractitioners = 0;
      let expiring60d = 0;
      let expiredCount = 0;
      let issuedYtd = 0;

      const months = lastTwelveMonthsUtc(now);
      const licByMonth = new Map<string, number>();
      const sessByMonth = new Map<string, number>();

      for (const l of licenses.values()) {
        const exp = parseIso(l.expires_at);
        if (l.status === "active" && exp && exp.getTime() > nowMs) {
          activePractitioners++;
          if (exp.getTime() <= soonMs) expiring60d++;
        } else if (
          l.status === "expired" ||
          (l.status === "active" && (!exp || exp.getTime() <= nowMs))
        ) {
          expiredCount++;
        }

        const issuedDate = parseIso(l.completed_at ?? l.created_at);
        if (issuedDate && l.status !== "revoked") {
          if (issuedDate.getUTCFullYear() === year) issuedYtd++;
          const ym = `${issuedDate.getUTCFullYear()}-${String(issuedDate.getUTCMonth() + 1).padStart(2, "0")}`;
          licByMonth.set(ym, (licByMonth.get(ym) ?? 0) + 1);
        }
      }

      let openRequests = 0;
      let completedTrainingsYtd = 0;
      for (const t of trainings.values()) {
        if (t.status === "requested") openRequests++;
        if (t.status === "completed") {
          const dt = parseIso(t.scheduled_at ?? t.updated_at ?? t.created_at);
          if (dt && dt.getUTCFullYear() === year) completedTrainingsYtd++;
        }
      }

      let upcomingSessions = 0;
      for (const s of sessions.values()) {
        const start = parseIso(s.starts_at);
        if (start && start.getTime() >= nowMs && s.status !== "cancelled") {
          upcomingSessions++;
        }
        if (
          start &&
          (s.status === "completed" || (s.status !== "cancelled" && start.getTime() <= nowMs))
        ) {
          const ym = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`;
          sessByMonth.set(ym, (sessByMonth.get(ym) ?? 0) + 1);
        }
      }

      const monthly_completions: MonthlyCompletionPoint[] = months.map((month) => {
        const count = licByMonth.get(month) ?? 0;
        return {
          month,
          licences_issued: count,
          issued: count,
          sessions_held: sessByMonth.get(month) ?? 0,
        };
      });

      return {
        active_practitioners: activePractitioners,
        expiring_60d: expiring60d,
        expired_count: expiredCount,
        open_requests: openRequests,
        upcoming_sessions: upcomingSessions,
        completed_trainings_ytd: completedTrainingsYtd,
        issued_ytd: issuedYtd,
        monthly_completions,
        monthly_issued: monthly_completions,
      };
    },

    async getPublicCertificateByCode(code, now) {
      const target = code.trim().toUpperCase();
      for (const l of licenses.values()) {
        if (l.certificate_code?.toUpperCase() === target) {
          const exp = parseIso(l.expires_at);
          const status =
            l.status === "revoked"
              ? "revoked"
              : exp && exp.getTime() <= now.getTime()
                ? "expired"
                : "active";
          return {
            certificate_code: l.certificate_code,
            status,
            valid: status === "active",
            practitioner_name: l.app_user_id
              ? (users.get(l.app_user_id)?.display_name ?? null)
              : null,
            training_title: "Certified dembrane practitioner",
            org_name: l.org_id ? (orgs.get(l.org_id)?.name ?? null) : null,
            issued_at: l.completed_at,
            expires_at: l.expires_at,
            revoked_at: null,
          };
        }
      }
      return null;
    },
  };

  return {
    storage,
    orgs,
    users,
    memberships,
    trainings,
    offerings,
    sessions,
    attendance,
    licenses,
  };
}

function buildTestApp(
  storage: TrainingCohortsStorage,
  principal: Signed | null = STAFF,
  audit = new MemoryStaffAudit(),
  clock: () => Date = () => FIXED_NOW,
) {
  const app = new Hono<Env>();
  app.use(async (c, next) => {
    c.set("principal", principal);
    c.set("requestId", "req-cohorts-1");
    await next();
  });
  app.route("/", createTrainingCohortsRoutes({ storage, staffAudit: audit, clock }));
  app.onError((err, c) =>
    err instanceof PlatformError
      ? c.json({ detail: err.details ?? err.message, code: err.code }, err.status as 400)
      : c.json({ detail: String(err) }, 500),
  );
  return { app, audit };
}

describe("training cohorts, offerings, sessions, attendance & practitioners API", () => {
  test("EXPIRING_SOON_DAYS is 60 and rosterTrainingMap flags licences within 60 days", () => {
    expect(EXPIRING_SOON_DAYS).toBe(60);
    const map = rosterTrainingMap(
      [USER_JANE, USER_MARK],
      [
        {
          app_user_id: USER_JANE,
          status: "active",
          expires_at: "2027-01-20T00:00:00.000Z", // 43 days after FIXED_NOW
        },
        {
          app_user_id: USER_MARK,
          status: "active",
          expires_at: "2027-06-01T00:00:00.000Z", // > 60 days
        },
      ],
      FIXED_NOW,
    );
    expect(map.get(USER_JANE)).toEqual({
      trained: true,
      trained_until: "2027-01-20T00:00:00.000Z",
      expiring_soon: true,
    });
    expect(map.get(USER_MARK)?.expiring_soon).toBe(false);
  });

  test("enforces authentication and staff:training permission with audit trail", async () => {
    const { storage } = createMemoryCohortsStorage();

    const unauth = buildTestApp(storage, null);
    const r401 = await unauth.app.request("/api/v2/admin/training/offerings");
    expect(r401.status).toBe(401);
    expect(unauth.audit.entries).toHaveLength(0);

    const customer = buildTestApp(storage, CUSTOMER);
    const r403 = await customer.app.request("/api/v2/admin/training/offerings");
    expect(r403.status).toBe(403);
    expect(customer.audit.entries).toHaveLength(0);

    const staff = buildTestApp(storage, STAFF);
    const r200 = await staff.app.request("/api/v2/admin/training/offerings");
    expect(r200.status).toBe(200);
    expect(staff.audit.entries).toEqual([
      {
        permission: "staff:training",
        action: "training.offerings.list",
        requestId: "req-cohorts-1",
        staffUserId: STAFF.directusUserId,
      },
    ]);
  });

  test("GET /offerings idempotently seeds from CATALOG and POST/PATCH manage curriculum offerings", async () => {
    const { storage } = createMemoryCohortsStorage();
    const { app } = buildTestApp(storage);

    // First call seeds from CATALOG ordered by position ASC
    const list1 = await app.request("/api/v2/admin/training/offerings");
    expect(list1.status).toBe(200);
    const body1 = (await list1.json()) as { offerings: TrainingOfferingView[] };
    expect(body1.offerings.map((o) => o.slug)).toEqual(["online", "in_person", "flex"]);
    expect(body1.offerings[0]?.base_price_eur).toBe(675);
    expect(body1.offerings[0]?.duration_hours).toBe(2);
    expect(body1.offerings[1]?.base_price_eur).toBe(2500);
    expect(body1.offerings[1]?.duration_hours).toBe(4);

    // Second call is idempotent (no duplicate rows)
    const list2 = await app.request("/api/v2/admin/training/offerings");
    const body2 = (await list2.json()) as { offerings: TrainingOfferingView[] };
    expect(body2.offerings).toHaveLength(3);

    // Create custom offering with position = 5 (sorts between online=0 and in_person=10)
    const createRes = await app.request("/api/v2/admin/training/offerings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "hybrid_masterclass",
        title: "Hybrid Masterclass",
        delivery_type: "hybrid",
        duration_hours: 3.5,
        included_participants: 8,
        base_price_eur: 1450,
        extra_price_eur: 125,
        validity_days: 730,
        grants_license: true,
        syllabus: ["Facilitation setup", "Live synthesis", "Certification lab"],
        active: true,
        position: 5,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as TrainingOfferingView;
    expect(created.slug).toBe("hybrid_masterclass");
    expect(created.duration_minutes).toBe(210);
    expect(created.duration_hours).toBe(3.5);
    expect(created.price_cents).toBe(145_000);
    expect(created.extra_participant_cents).toBe(12_500);
    expect(created.validity_days).toBe(730);
    expect(created.syllabus).toEqual(["Facilitation setup", "Live synthesis", "Certification lab"]);

    // Duplicate slug returns 409
    const dupRes = await app.request("/api/v2/admin/training/offerings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug: "hybrid_masterclass",
        title: "Duplicate",
        delivery_type: "online",
      }),
    });
    expect(dupRes.status).toBe(409);

    // PATCH offering
    const patchRes = await app.request(`/api/v2/admin/training/offerings/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Hybrid Executive Masterclass",
        base_price_eur: 1600,
        active: false,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as TrainingOfferingView;
    expect(patched.title).toBe("Hybrid Executive Masterclass");
    expect(patched.base_price_eur).toBe(1600);
    expect(patched.active).toBe(false);

    // Verify ordering by position ASC
    const list3 = await app.request("/api/v2/admin/training/offerings");
    const body3 = (await list3.json()) as { offerings: TrainingOfferingView[] };
    expect(body3.offerings.map((o) => o.slug)).toEqual([
      "online",
      "hybrid_masterclass",
      "in_person",
      "flex",
    ]);
  });

  test("schedules, edits, filters, records attendance, and idempotently issues certificates", async () => {
    const ctx = createMemoryCohortsStorage();
    ctx.orgs.set(ORG_A, { id: ORG_A, name: "Gemeente Utrecht", deleted_at: null });
    ctx.orgs.set(ORG_B, { id: ORG_B, name: "Provincie Noord-Holland", deleted_at: null });
    ctx.users.set(USER_JANE, {
      id: USER_JANE,
      display_name: "Jane Doe",
      email: "jane@utrecht.nl",
    });
    ctx.users.set(USER_MARK, {
      id: USER_MARK,
      display_name: "Mark Visser",
      email: "mark@utrecht.nl",
    });
    ctx.users.set(USER_LISA, {
      id: USER_LISA,
      display_name: "Lisa Bakker",
      email: "lisa@utrecht.nl",
    });
    ctx.trainings.set(TRAINING_1, {
      id: TRAINING_1,
      org_id: ORG_A,
      type: "online",
      status: "scheduled",
      grants_license: true,
      scheduled_at: "2026-12-10T09:00:00.000Z",
      created_at: "2026-12-01T09:00:00.000Z",
      updated_at: null,
    });

    const { app } = buildTestApp(ctx.storage);

    // Seed offerings and grab the online offering
    const offRes = await app.request("/api/v2/admin/training/offerings");
    const { offerings } = (await offRes.json()) as { offerings: TrainingOfferingView[] };
    const onlineOffering = offerings[0]!;

    // Schedule cohort session
    const createSessRes = await app.request("/api/v2/admin/training/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        training_id: TRAINING_1,
        offering_id: onlineOffering.id,
        title: "Utrecht Cohort 1",
        starts_at: "2026-12-10T09:00:00Z",
        ends_at: "2026-12-10T11:00:00Z",
        timezone: "Europe/Amsterdam",
        trainer_name: "Pauline",
        location_or_url: "https://meet.dembrane.com/utrecht-1",
        capacity: 12,
        notes: "Bring municipal case study",
      }),
    });
    expect(createSessRes.status).toBe(201);
    const session = (await createSessRes.json()) as TrainingSessionView;
    expect(session.org_id).toBe(ORG_A);
    expect(session.org_name).toBe("Gemeente Utrecht");
    expect(session.offering_title).toBe("Online");
    expect(session.meeting_url).toBe("https://meet.dembrane.com/utrecht-1");
    expect(session.location).toBeNull();
    expect(session.location_or_url).toBe("https://meet.dembrane.com/utrecht-1");

    // Edit session location_or_url to physical venue
    const patchSessRes = await app.request(`/api/v2/admin/training/sessions/${session.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        location_or_url: "Stadhuisplein 1, Utrecht",
        capacity: 15,
      }),
    });
    expect(patchSessRes.status).toBe(200);
    const patchedSession = (await patchSessRes.json()) as TrainingSessionView;
    expect(patchedSession.location).toBe("Stadhuisplein 1, Utrecht");
    expect(patchedSession.meeting_url).toBeNull();
    expect(patchedSession.capacity).toBe(15);

    // Upsert initial registrations without issuing certificates
    const putRegRes = await app.request(
      `/api/v2/admin/training/sessions/${session.id}/attendance`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries: [
            { app_user_id: USER_JANE, status: "registered" },
            { app_user_id: USER_MARK, status: "registered" },
            { app_user_id: USER_LISA, status: "registered" },
          ],
          issue_certificates: false,
        }),
      },
    );
    expect(putRegRes.status).toBe(200);
    const regBody = (await putRegRes.json()) as {
      issued_count: number;
      entries: SessionAttendanceView[];
    };
    expect(regBody.issued_count).toBe(0);
    expect(regBody.entries).toHaveLength(3);

    // Mark Jane & Mark attended, Lisa no_show, and issue certificates
    const putAttRes = await app.request(
      `/api/v2/admin/training/sessions/${session.id}/attendance`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries: [
            { app_user_id: USER_JANE, status: "attended", notes: "Passed assessment" },
            { app_user_id: USER_MARK, status: "attended" },
            { app_user_id: USER_LISA, status: "no_show", notes: "Rescheduling" },
          ],
          issue_certificates: true,
        }),
      },
    );
    expect(putAttRes.status).toBe(200);
    const attBody = (await putAttRes.json()) as {
      issued_count: number;
      licenses_issued: IssuedCertificateSummary[];
      attendance: SessionAttendanceView[];
    };
    expect(attBody.issued_count).toBe(2);
    expect(attBody.licenses_issued).toHaveLength(2);
    for (const lic of attBody.licenses_issued) {
      expect(lic.certificate_code).toMatch(/^CERT-2026-[A-Z0-9]{8}$/);
      expect(lic.expires_at).toBe("2027-12-08T10:00:00.000Z");
    }

    // Re-running PUT with issue_certificates: true does NOT double-issue licences
    const repeatRes = await app.request(
      `/api/v2/admin/training/sessions/${session.id}/attendance`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries: [
            { app_user_id: USER_JANE, status: "attended" },
            { app_user_id: USER_MARK, status: "attended" },
            { app_user_id: USER_LISA, status: "no_show" },
          ],
          issue_certificates: true,
        }),
      },
    );
    expect(repeatRes.status).toBe(200);
    const repeatBody = (await repeatRes.json()) as { issued_count: number };
    expect(repeatBody.issued_count).toBe(0);
    expect(ctx.licenses.size).toBe(2);

    // GET /sessions?training_id=... includes registered_count and attended_count
    const sessListRes = await app.request(
      `/api/v2/admin/training/sessions?training_id=${TRAINING_1}`,
    );
    expect(sessListRes.status).toBe(200);
    const sessList = (await sessListRes.json()) as { sessions: TrainingSessionView[] };
    expect(sessList.sessions).toHaveLength(1);
    expect(sessList.sessions[0]?.registered_count).toBe(3);
    expect(sessList.sessions[0]?.attended_count).toBe(2);

    // DELETE session removes it cleanly
    const delRes = await app.request(`/api/v2/admin/training/sessions/${session.id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const afterDel = await app.request("/api/v2/admin/training/sessions");
    const afterDelBody = (await afterDel.json()) as { sessions: TrainingSessionView[] };
    expect(afterDelBody.sessions).toHaveLength(0);
  });

  test("walk-in entries matched by email receive app_user attendance rows and portable certificates", async () => {
    const ctx = createMemoryCohortsStorage();
    ctx.orgs.set(ORG_A, { id: ORG_A, name: "Gemeente Utrecht", deleted_at: null });
    ctx.users.set(USER_JANE, {
      id: USER_JANE,
      display_name: "Jane Doe",
      email: "jane@utrecht.nl",
    });
    ctx.trainings.set(TRAINING_1, {
      id: TRAINING_1,
      org_id: ORG_A,
      type: "online",
      status: "scheduled",
      grants_license: true,
      scheduled_at: "2026-12-08T09:00:00.000Z",
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: "2026-12-01T10:00:00.000Z",
    });

    const { app } = buildTestApp(ctx.storage);
    const offerRes = await app.request("/api/v2/admin/training/offerings");
    const online = (
      (await offerRes.json()) as { offerings: TrainingOfferingView[] }
    ).offerings.find((o) => o.slug === "online")!;

    const sessRes = await app.request("/api/v2/admin/training/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        training_id: TRAINING_1,
        offering_id: online.id,
        title: "Walk-in matching cohort",
        starts_at: "2026-12-08T09:00:00Z",
        duration_minutes: 120,
      }),
    });
    expect(sessRes.status).toBe(201);
    const session = (await sessRes.json()) as TrainingSessionView;

    // Submit walk-ins without app_user_id (one matching Jane case-insensitively, one unknown)
    const putRes = await app.request(`/api/v2/admin/training/sessions/${session.id}/attendance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: [
          { email: "JANE@UTRECHT.NL", name: "Jane Walk-in", status: "attended" },
          { email: "guest@external.example", name: "External Guest", status: "attended" },
        ],
        issue_certificates: true,
      }),
    });
    expect(putRes.status).toBe(200);
    const body = (await putRes.json()) as {
      issued_count: number;
      licenses_issued: IssuedCertificateSummary[];
      attendance: SessionAttendanceView[];
    };
    expect(body.attendance).toHaveLength(2);
    expect(body.issued_count).toBe(1);
    expect(body.licenses_issued).toHaveLength(1);
    expect(body.licenses_issued[0]?.app_user_id).toBe(USER_JANE);

    const janeRow = body.attendance.find((a) => a.email === "jane@utrecht.nl");
    expect(janeRow?.app_user_id).toBe(USER_JANE);
    expect(janeRow?.license_id).toBe(body.licenses_issued[0]?.id);

    const guestRow = body.attendance.find((a) => a.email === "guest@external.example");
    expect(guestRow?.app_user_id).toBeNull();
    expect(guestRow?.license_id).toBeNull();
  });

  test("trainingCohortsStorage resolves walk-in emails via LOWER(email) SQL lookup and issues training_license", async () => {
    const sessionId = "60000000-0000-4000-8000-000000000001";
    const queries: string[] = [];
    const insertedAttendanceUserIds: Array<string | null> = [];
    const insertedLicenseUserIds: string[] = [];

    // Helper to flatten drizzle sql chunks into inspectable text + params.
    function flattenSql(q: unknown): { text: string; params: unknown[] } {
      const chunks: string[] = [];
      const params: unknown[] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        const rec = node as { value?: unknown; queryChunks?: unknown[] };
        if (Array.isArray(rec.value)) {
          chunks.push(rec.value.map(String).join(""));
        } else if (Array.isArray(rec.queryChunks)) {
          for (const ch of rec.queryChunks) {
            if (ch && typeof ch === "object" && ("value" in ch || "queryChunks" in ch)) {
              walk(ch);
            } else {
              chunks.push("?");
              params.push(ch);
            }
          }
        }
      };
      walk(q);
      return { text: chunks.join(""), params };
    }

    const fakeTx = {
      async execute(q: unknown) {
        const { text, params } = flattenSql(q);
        queries.push(text);
        if (text.includes("FROM training_session s")) {
          return [
            {
              id: sessionId,
              training_id: TRAINING_1,
              offering_id: null,
              session_org_id: ORG_A,
              training_org_id: ORG_A,
              training_grants_license: true,
              offering_validity_days: 365,
              offering_grants_license: true,
            },
          ];
        }
        if (text.includes("SELECT id, app_user_id, email, attended_at, license_id, org_id")) {
          return [];
        }
        if (text.includes("FROM app_user") && text.includes("LOWER(email)")) {
          return [{ id: USER_JANE, email_lower: "jane@utrecht.nl" }];
        }
        if (text.includes("INSERT INTO training_attendance")) {
          // Params: attId, sessionId, trainingId, orgId, userId (or omitted if NULL), name, email, status, ...
          const maybeUserId = params.find((p) => p === USER_JANE) as string | undefined;
          insertedAttendanceUserIds.push(maybeUserId ?? null);
          return [];
        }
        if (text.includes("FROM training_license")) {
          return [];
        }
        if (text.includes("INSERT INTO training_license")) {
          const maybeUserId = params.find((p) => p === USER_JANE) as string | undefined;
          if (maybeUserId) insertedLicenseUserIds.push(maybeUserId);
          return [];
        }
        if (text.includes("FROM training_attendance a")) {
          return [
            {
              id: "70000000-0000-4000-8000-000000000001",
              session_id: sessionId,
              training_id: TRAINING_1,
              org_id: ORG_A,
              org_name: "Gemeente Utrecht",
              app_user_id: USER_JANE,
              name: "Jane Walk-in",
              email: "jane@utrecht.nl",
              user_display_name: "Jane Doe",
              user_email: "jane@utrecht.nl",
              status: "attended",
              attended_at: FIXED_NOW.toISOString(),
              license_id: "80000000-0000-4000-8000-000000000001",
              certificate_code: "CERT-2026-TEST1234",
              notes: null,
              created_at: FIXED_NOW.toISOString(),
              updated_at: FIXED_NOW.toISOString(),
            },
          ];
        }
        return [];
      },
    };

    const fakeDb = {
      async transaction<T>(fn: (tx: typeof fakeTx) => Promise<T>): Promise<T> {
        return fn(fakeTx);
      },
    } as unknown as Parameters<typeof trainingCohortsStorage>[0];

    const storage = trainingCohortsStorage(fakeDb);
    const result = await storage.upsertSessionAttendance({
      sessionId,
      entries: [
        { app_user_id: null, email: "Jane@Utrecht.NL", name: "Jane Walk-in", status: "attended" },
        { app_user_id: null, email: "guest@external.test", name: "Guest", status: "attended" },
      ],
      issueCertificates: true,
      grantedByAppUserId: STAFF.appUserId,
      now: FIXED_NOW,
    });

    expect(queries.some((q) => q.includes("FROM app_user") && q.includes("LOWER(email)"))).toBe(
      true,
    );
    expect(insertedAttendanceUserIds).toEqual([USER_JANE, null]);
    expect(insertedLicenseUserIds).toEqual([USER_JANE]);
    expect(result?.issued_count).toBe(1);
    expect(result?.licenses_issued[0]?.app_user_id).toBe(USER_JANE);
  });

  test("global cross-org practitioners directory, status filters, bulk renew/revoke, and metrics", async () => {
    const ctx = createMemoryCohortsStorage();
    ctx.orgs.set(ORG_A, { id: ORG_A, name: "Gemeente Utrecht", deleted_at: null });
    ctx.orgs.set(ORG_B, { id: ORG_B, name: "Adviesbureau Delta", deleted_at: null });
    ctx.users.set(USER_JANE, {
      id: USER_JANE,
      display_name: "Jane Portable",
      email: "jane@delta.nl",
    });
    ctx.users.set(USER_MARK, {
      id: USER_MARK,
      display_name: "Mark Expiring",
      email: "mark@utrecht.nl",
    });
    ctx.users.set(USER_LISA, {
      id: USER_LISA,
      display_name: "Lisa Expired",
      email: "lisa@utrecht.nl",
    });

    // Jane belongs to BOTH Org A and Org B (cross-org portable practitioner!)
    ctx.memberships.push(
      { id: "m1", org_id: ORG_A, user_id: USER_JANE, role: "member", deleted_at: null },
      { id: "m2", org_id: ORG_B, user_id: USER_JANE, role: "admin", deleted_at: null },
      { id: "m3", org_id: ORG_A, user_id: USER_MARK, role: "member", deleted_at: null },
    );

    ctx.trainings.set(TRAINING_1, {
      id: TRAINING_1,
      org_id: ORG_A,
      type: "in_person",
      status: "completed",
      grants_license: true,
      scheduled_at: "2026-06-15T10:00:00.000Z",
      created_at: "2026-06-01T10:00:00.000Z",
      updated_at: "2026-06-15T10:00:00.000Z",
    });
    ctx.trainings.set(TRAINING_2, {
      id: TRAINING_2,
      org_id: ORG_B,
      type: "online",
      status: "requested",
      grants_license: true,
      scheduled_at: null,
      created_at: "2026-12-01T10:00:00.000Z",
      updated_at: null,
    });

    const licActive = "40000000-0000-4000-8000-000000000001";
    const licExpiring = "40000000-0000-4000-8000-000000000002";
    const licExpired = "40000000-0000-4000-8000-000000000003";

    ctx.licenses.set(licActive, {
      id: licActive,
      training_id: TRAINING_1,
      app_user_id: USER_JANE,
      org_id: ORG_A,
      status: "active",
      certificate_code: makeCertificateCode(2026),
      completed_at: "2026-06-15T10:00:00.000Z",
      expires_at: "2027-06-15T10:00:00.000Z", // 189 days left -> active
      granted_by: STAFF.appUserId,
      revoked_reason: null,
      created_at: "2026-06-15T10:00:00.000Z",
    });
    ctx.licenses.set(licExpiring, {
      id: licExpiring,
      training_id: TRAINING_1,
      app_user_id: USER_MARK,
      org_id: ORG_A,
      status: "active",
      certificate_code: makeCertificateCode(2026),
      completed_at: "2026-01-15T10:00:00.000Z",
      expires_at: "2027-01-15T10:00:00.000Z", // 38 days left -> expiring_60d
      granted_by: STAFF.appUserId,
      revoked_reason: null,
      created_at: "2026-01-15T10:00:00.000Z",
    });
    ctx.licenses.set(licExpired, {
      id: licExpired,
      training_id: TRAINING_1,
      app_user_id: USER_LISA,
      org_id: ORG_A,
      status: "active",
      certificate_code: makeCertificateCode(2025),
      completed_at: "2025-11-01T10:00:00.000Z",
      expires_at: "2026-11-01T10:00:00.000Z", // -37 days -> expired
      granted_by: STAFF.appUserId,
      revoked_reason: null,
      created_at: "2025-11-01T10:00:00.000Z",
    });

    // Held session in June 2026 + upcoming session in Dec 2026
    ctx.sessions.set("50000000-0000-4000-8000-000000000001", {
      id: "50000000-0000-4000-8000-000000000001",
      training_id: TRAINING_1,
      offering_id: null,
      org_id: ORG_A,
      title: "June Session",
      starts_at: "2026-06-15T09:00:00.000Z",
      ends_at: "2026-06-15T13:00:00.000Z",
      timezone: "Europe/Amsterdam",
      trainer_name: "Pauline",
      trainer_user_id: null,
      location: "Utrecht",
      meeting_url: null,
      capacity: 10,
      status: "completed",
      notes: null,
      created_at: "2026-06-01T10:00:00.000Z",
      updated_at: "2026-06-15T13:00:00.000Z",
    });
    ctx.sessions.set("50000000-0000-4000-8000-000000000002", {
      id: "50000000-0000-4000-8000-000000000002",
      training_id: TRAINING_2,
      offering_id: null,
      org_id: ORG_B,
      title: "Upcoming Session",
      starts_at: "2026-12-20T09:00:00.000Z",
      ends_at: "2026-12-20T11:00:00.000Z",
      timezone: "Europe/Amsterdam",
      trainer_name: "Pauline",
      trainer_user_id: null,
      location: null,
      meeting_url: "https://meet.dembrane.com/delta",
      capacity: 10,
      status: "scheduled",
      notes: null,
      created_at: "2026-12-02T10:00:00.000Z",
      updated_at: "2026-12-02T10:00:00.000Z",
    });

    const { app } = buildTestApp(ctx.storage);

    // GET /practitioners (all)
    const allRes = await app.request("/api/v2/admin/training/practitioners");
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as { practitioners: PractitionerView[] };
    expect(allBody.practitioners).toHaveLength(3);

    const jane = allBody.practitioners.find((p) => p.app_user_id === USER_JANE)!;
    expect(jane.org_name).toBe("Gemeente Utrecht");
    expect(jane.org_names).toEqual(["Adviesbureau Delta", "Gemeente Utrecht"]);
    expect(jane.computed_status).toBe("active");
    expect(jane.days_remaining).toBe(189);

    // Filter ?status=expiring_60d
    const expSoonRes = await app.request(
      "/api/v2/admin/training/practitioners?status=expiring_60d",
    );
    const expSoonBody = (await expSoonRes.json()) as { practitioners: PractitionerView[] };
    expect(expSoonBody.practitioners).toHaveLength(1);
    expect(expSoonBody.practitioners[0]?.app_user_id).toBe(USER_MARK);
    expect(expSoonBody.practitioners[0]?.computed_status).toBe("expiring_60d");
    expect(expSoonBody.practitioners[0]?.days_remaining).toBe(38);

    // Filter ?status=expired
    const expiredRes = await app.request("/api/v2/admin/training/practitioners?status=expired");
    const expiredBody = (await expiredRes.json()) as { practitioners: PractitionerView[] };
    expect(expiredBody.practitioners).toHaveLength(1);
    expect(expiredBody.practitioners[0]?.app_user_id).toBe(USER_LISA);
    expect(expiredBody.practitioners[0]?.computed_status).toBe("expired");

    // GET /metrics before bulk operations
    const metricsRes = await app.request("/api/v2/admin/training/metrics");
    expect(metricsRes.status).toBe(200);
    const metrics = (await metricsRes.json()) as {
      active_practitioners: number;
      expiring_60d: number;
      expired_count: number;
      open_requests: number;
      upcoming_sessions: number;
      completed_trainings_ytd: number;
      monthly_completions: MonthlyCompletionPoint[];
    };
    expect(metrics.active_practitioners).toBe(2);
    expect(metrics.expiring_60d).toBe(1);
    expect(metrics.expired_count).toBe(1);
    expect(metrics.open_requests).toBe(1);
    expect(metrics.upcoming_sessions).toBe(1);
    expect(metrics.completed_trainings_ytd).toBe(1);
    expect(metrics.monthly_completions).toHaveLength(12);
    const june = metrics.monthly_completions.find((m) => m.month === "2026-06");
    expect(june).toEqual({
      month: "2026-06",
      licences_issued: 1,
      issued: 1,
      sessions_held: 1,
    });

    // POST /practitioners/bulk -> renew_1y on expiring + expired
    const renewRes = await app.request("/api/v2/admin/training/practitioners/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_ids: [licExpiring, licExpired],
        action: "renew_1y",
      }),
    });
    expect(renewRes.status).toBe(200);
    const renewBody = (await renewRes.json()) as { renewed_count: number };
    expect(renewBody.renewed_count).toBe(2);
    // Expiring licence extends by 365d from its future expiry; expired licence extends 365d from now
    expect(ctx.licenses.get(licExpiring)?.expires_at).toBe("2028-01-15T10:00:00.000Z");
    expect(ctx.licenses.get(licExpired)?.expires_at).toBe("2027-12-08T10:00:00.000Z");

    // POST /practitioners/bulk -> revoke with reason
    const revokeRes = await app.request("/api/v2/admin/training/practitioners/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        license_ids: [licActive],
        action: "revoke",
        reason: "Compliance audit withdrawal",
      }),
    });
    expect(revokeRes.status).toBe(200);
    const revokedListRes = await app.request("/api/v2/admin/training/practitioners?status=revoked");
    const revokedList = (await revokedListRes.json()) as { practitioners: PractitionerView[] };
    expect(revokedList.practitioners).toHaveLength(1);
    expect(revokedList.practitioners[0]?.id).toBe(licActive);
    expect(revokedList.practitioners[0]?.revoked_reason).toBe("Compliance audit withdrawal");
  });

  test("rejects dangerous URL schemes in location_or_url and meeting_url while allowing room names and http(s) URLs", async () => {
    const ctx = createMemoryCohortsStorage();
    const { app } = buildTestApp(ctx.storage);
    const json = (method: string, body: unknown) => ({
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "vbscript:msgbox(1)",
    ]) {
      const badLocRes = await app.request(
        "/api/v2/admin/training/sessions",
        json("POST", {
          title: "Bad URL session",
          starts_at: "2026-12-10T09:00:00Z",
          location_or_url: bad,
        }),
      );
      expect(badLocRes.status).toBe(400);

      const badMeetRes = await app.request(
        "/api/v2/admin/training/sessions",
        json("POST", {
          title: "Bad meeting URL session",
          starts_at: "2026-12-10T09:00:00Z",
          meeting_url: bad,
        }),
      );
      expect(badMeetRes.status).toBe(400);
    }

    // Plain room name is allowed
    const roomRes = await app.request(
      "/api/v2/admin/training/sessions",
      json("POST", {
        title: "In-person cohort",
        starts_at: "2026-12-10T09:00:00Z",
        location_or_url: "Room 3B, Utrecht",
      }),
    );
    expect(roomRes.status).toBe(201);
    const roomSession = (await roomRes.json()) as TrainingSessionView;
    expect(roomSession.location).toBe("Room 3B, Utrecht");
    expect(roomSession.meeting_url).toBeNull();

    // Empty / null location_or_url and meeting_url are allowed
    const emptyRes = await app.request(
      "/api/v2/admin/training/sessions",
      json("POST", {
        title: "TBD cohort",
        starts_at: "2026-12-11T09:00:00Z",
        location_or_url: "",
        meeting_url: null,
      }),
    );
    expect(emptyRes.status).toBe(201);

    // PATCH rejects dangerous schemes and allows https://
    const badPatch = await app.request(
      `/api/v2/admin/training/sessions/${roomSession.id}`,
      json("PATCH", { location_or_url: "javascript:void(0)" }),
    );
    expect(badPatch.status).toBe(400);

    const badMeetPatch = await app.request(
      `/api/v2/admin/training/sessions/${roomSession.id}`,
      json("PATCH", { meeting_url: "data:text/html,hi" }),
    );
    expect(badMeetPatch.status).toBe(400);

    const goodPatch = await app.request(
      `/api/v2/admin/training/sessions/${roomSession.id}`,
      json("PATCH", { location_or_url: "https://meet.example.test/cohort-1" }),
    );
    expect(goodPatch.status).toBe(200);
    const updated = (await goodPatch.json()) as TrainingSessionView;
    expect(updated.meeting_url).toBe("https://meet.example.test/cohort-1");
  });

  test("computePractitionerStatus returns strictly negative days_remaining when expires_at <= now", () => {
    const atNow = computePractitionerStatus(
      { status: "active", expires_at: FIXED_NOW.toISOString() },
      FIXED_NOW,
    );
    expect(atNow.status).toBe("expired");
    expect(atNow.computed_status).toBe("expired");
    expect(atNow.days_remaining).toBe(-1);

    const oneSecondAgo = computePractitionerStatus(
      { status: "active", expires_at: new Date(FIXED_NOW.getTime() - 1000).toISOString() },
      FIXED_NOW,
    );
    expect(oneSecondAgo.status).toBe("expired");
    expect(oneSecondAgo.days_remaining).toBe(-1);

    const thirtySixHoursAgo = computePractitionerStatus(
      { status: "active", expires_at: new Date(FIXED_NOW.getTime() - 1.5 * DAY_MS).toISOString() },
      FIXED_NOW,
    );
    expect(thirtySixHoursAgo.status).toBe("expired");
    expect(thirtySixHoursAgo.days_remaining).toBe(-2);
  });

  test("trainingCohortsStorage.upsertSessionAttendance re-issues a fresh active certificate when existing licence is expired or revoked", async () => {
    const sessionId = "60000000-0000-4000-8000-000000000099";
    const revokedLicId = "80000000-0000-4000-8000-000000000091";
    const expiredLicId = "80000000-0000-4000-8000-000000000092";
    const queries: string[] = [];
    const insertedUsers: string[] = [];

    function flattenSql(q: unknown): { text: string; params: unknown[] } {
      const chunks: string[] = [];
      const params: unknown[] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        const rec = node as { value?: unknown; queryChunks?: unknown[] };
        if (Array.isArray(rec.value)) {
          chunks.push(rec.value.map(String).join(""));
        } else if (Array.isArray(rec.queryChunks)) {
          for (const ch of rec.queryChunks) {
            if (ch && typeof ch === "object" && ("value" in ch || "queryChunks" in ch)) {
              walk(ch);
            } else {
              chunks.push("?");
              params.push(ch);
            }
          }
        }
      };
      walk(q);
      return { text: chunks.join(""), params };
    }

    const fakeTx = {
      async execute(q: unknown) {
        const { text, params } = flattenSql(q);
        queries.push(text);
        if (text.includes("FROM training_session s")) {
          return [
            {
              id: sessionId,
              training_id: TRAINING_1,
              offering_id: null,
              session_org_id: ORG_A,
              training_org_id: ORG_A,
              training_grants_license: true,
              offering_validity_days: 365,
              offering_grants_license: true,
            },
          ];
        }
        if (text.includes("SELECT id, app_user_id, email, attended_at, license_id, org_id")) {
          return [
            {
              id: "70000000-0000-4000-8000-000000000091",
              app_user_id: USER_JANE,
              email: "jane@utrecht.nl",
              attended_at: FIXED_NOW.toISOString(),
              license_id: revokedLicId,
              org_id: ORG_A,
            },
            {
              id: "70000000-0000-4000-8000-000000000092",
              app_user_id: USER_MARK,
              email: "mark@utrecht.nl",
              attended_at: FIXED_NOW.toISOString(),
              license_id: expiredLicId,
              org_id: ORG_A,
            },
          ];
        }
        // Both training_license lookups filter by COALESCE(status, 'active') = 'active' AND expires_at > now,
        // so neither the revoked nor expired licence is returned.
        if (text.includes("FROM training_license")) {
          return [];
        }
        if (text.includes("INSERT INTO training_license")) {
          const uid = params.find((p) => p === USER_JANE || p === USER_MARK) as string | undefined;
          if (uid) insertedUsers.push(uid);
          return [];
        }
        if (text.includes("FROM training_attendance a")) {
          return [];
        }
        return [];
      },
    };

    const fakeDb = {
      async transaction<T>(fn: (tx: typeof fakeTx) => Promise<T>): Promise<T> {
        return fn(fakeTx);
      },
    } as unknown as Parameters<typeof trainingCohortsStorage>[0];

    const storage = trainingCohortsStorage(fakeDb);
    const result = await storage.upsertSessionAttendance({
      sessionId,
      entries: [
        { app_user_id: USER_JANE, status: "attended" },
        { app_user_id: USER_MARK, status: "attended" },
      ],
      issueCertificates: true,
      grantedByAppUserId: STAFF.appUserId,
      now: FIXED_NOW,
    });

    const licenseLookups = queries.filter((q) => q.includes("FROM training_license"));
    expect(licenseLookups).toHaveLength(2);
    for (const q of licenseLookups) {
      expect(q).toContain("COALESCE(status, 'active') = 'active'");
      expect(q).toContain("expires_at >");
    }
    expect(insertedUsers).toEqual([USER_JANE, USER_MARK]);
    expect(result?.issued_count).toBe(2);
  });
});

// Optional live PostgreSQL integration test when TEST_DATABASE_ADMIN_URL is set.
const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runPg = adminUrl ? describe : describe.skip;
const pgDbName = `training_cohorts_${process.pid}`;

runPg("training cohorts & cross-org portability against Postgres", () => {
  setDefaultTimeout(60_000);
  let database: ReturnType<typeof createDb>;
  let app: Hono<Env>;

  beforeAll(async () => {
    const admin = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await admin.unsafe(`drop database if exists ${pgDbName} with (force)`);
    await admin.unsafe(`create database ${pgDbName}`);
    await admin.end();

    const url = `${(adminUrl as string).slice(0, (adminUrl as string).lastIndexOf("/"))}/${pgDbName}`;
    await migrate(url, { appEnv: "test" });
    database = createDb({ url, poolMax: 4 });

    const sql = connect(url, { max: 1, onnotice: () => {} });
    await sql`
      INSERT INTO org (id, name) VALUES
        (${ORG_A}, 'Gemeente Utrecht'),
        (${ORG_B}, 'Adviesbureau Delta')
    `;
    await sql`
      INSERT INTO app_user (id, display_name, email) VALUES
        (${STAFF.appUserId}, 'Pauline Staff', 'pauline@example.test'),
        (${USER_JANE}, 'Jane Portable', 'jane@delta.nl'),
        (${USER_MARK}, 'Mark Member', 'mark@utrecht.nl')
    `;
    await sql`
      INSERT INTO org_membership (id, org_id, user_id, role) VALUES
        (${newId()}, ${ORG_A}, ${USER_JANE}, 'member'),
        (${newId()}, ${ORG_B}, ${USER_JANE}, 'admin'),
        (${newId()}, ${ORG_A}, ${USER_MARK}, 'member')
    `;
    await sql`
      INSERT INTO training (id, org_id, type, status, grants_license, created_at)
      VALUES (${TRAINING_1}, ${ORG_A}, 'online', 'scheduled', true, '2026-12-01T10:00:00Z')
    `;
    await sql.end();

    const built = buildTestApp(trainingCohortsStorage(database.db));
    app = built.app;
  });

  afterAll(async () => {
    await database?.close();
    const admin = connect(adminUrl as string, { max: 1, onnotice: () => {} });
    await admin.unsafe(`drop database if exists ${pgDbName} with (force)`);
    await admin.end();
  });

  test("portable person-owned licence issued in Org A is recognised in Org B's roster", async () => {
    const offRes = await app.request("/api/v2/admin/training/offerings");
    const { offerings } = (await offRes.json()) as { offerings: TrainingOfferingView[] };
    const online = offerings.find((o) => o.slug === "online")!;

    const sessRes = await app.request("/api/v2/admin/training/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        training_id: TRAINING_1,
        offering_id: online.id,
        title: "SQL Cohort 1",
        starts_at: "2026-12-08T09:00:00Z",
        ends_at: "2026-12-08T11:00:00Z",
      }),
    });
    expect(sessRes.status).toBe(201);
    const session = (await sessRes.json()) as TrainingSessionView;

    const attRes = await app.request(`/api/v2/admin/training/sessions/${session.id}/attendance`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: [{ app_user_id: USER_JANE, status: "attended" }],
        issue_certificates: true,
      }),
    });
    expect(attRes.status).toBe(200);

    // Verify trainingStorage.licensesOfOrgUsers returns Jane's Org A licence when queried for Org B!
    const store = trainingStorage(database.db);
    const orgBLicenses = await store.licensesOfOrgUsers(ORG_B, [USER_JANE]);
    expect(orgBLicenses).toHaveLength(1);
    expect(orgBLicenses[0]?.app_user_id).toBe(USER_JANE);
    expect(orgBLicenses[0]?.org_id).toBe(ORG_A);
  });

  test("accepts the request bodies the staff dashboard sends", async () => {
    const json = (method: string, body: unknown) => ({
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // OfferingModal + useCreateTrainingOffering: both field-name sets in one body.
    const form = {
      active: true,
      base_price_eur: 1250,
      delivery_type: "hybrid",
      duration_hours: 3,
      extra_price_eur: 95,
      included_participants: 8,
      syllabus: ["Facilitation", "Assessment"],
      title: "Dashboard Offering",
      validity_days: 200,
    };
    const offering = {
      ...form,
      duration_minutes: 180,
      extra_participant_cents: 9500,
      format: "hybrid",
      license_duration_days: 200,
      name: form.title,
      price_cents: 125000,
    };
    const offRes = await app.request("/api/v2/admin/training/offerings", json("POST", offering));
    expect(offRes.status).toBe(201);
    const created = (await offRes.json()) as TrainingOfferingView;
    expect(created.validity_days).toBe(200);
    const patchRes = await app.request(
      `/api/v2/admin/training/offerings/${created.id}`,
      json("PATCH", { ...offering, active: false }),
    );
    expect(patchRes.status).toBe(200);

    // ScheduleSessionModal + useCreateTrainingSession.
    const sessRes = await app.request(
      "/api/v2/admin/training/sessions",
      json("POST", {
        capacity: null,
        duration_minutes: 90,
        ends_at: "2026-12-09T10:30:00.000Z",
        location_or_url: "https://meet.example.test/x",
        notes: null,
        offering_id: created.id,
        starts_at: "2026-12-09T09:00:00.000Z",
        timezone: "Europe/Amsterdam",
        title: "Dashboard Cohort",
        trainer_name: null,
      }),
    );
    expect(sessRes.status).toBe(201);
    const session = (await sessRes.json()) as TrainingSessionView;
    expect(session.meeting_url).toBe("https://meet.example.test/x");
    expect(session.location).toBeNull();

    // SessionAttendanceDrawer + useSaveSessionAttendance: an account holder and a walk-in.
    const attRes = await app.request(
      `/api/v2/admin/training/sessions/${session.id}/attendance`,
      json("PUT", {
        attendees: [
          {
            app_user_id: USER_MARK,
            email: null,
            name: "Mark Member",
            notes: null,
            org_id: null,
            status: "attended",
          },
          {
            app_user_id: null,
            email: "walkin@example.test",
            name: "Walk In",
            notes: null,
            org_id: null,
            status: "attended",
          },
        ],
        issue_certificates: true,
      }),
    );
    expect(attRes.status).toBe(200);
    const att = (await attRes.json()) as {
      issued_count: number;
      licenses_issued: IssuedCertificateSummary[];
    };
    expect(att.issued_count).toBe(1);
    const markLicence = att.licenses_issued[0]!;
    expect(markLicence.app_user_id).toBe(USER_MARK);
    expect(Date.parse(markLicence.expires_at) - Date.parse(FIXED_NOW.toISOString())).toBe(
      200 * DAY_MS,
    );

    // Practitioners bulk renew from useBulkPractitionerAction.
    const bulkRes = await app.request(
      "/api/v2/admin/training/practitioners/bulk",
      json("POST", { action: "renew", extend_days: 365, license_ids: [markLicence.id] }),
    );
    expect(bulkRes.status).toBe(200);
    expect(((await bulkRes.json()) as { renewed_count: number }).renewed_count).toBe(1);
  });
});
