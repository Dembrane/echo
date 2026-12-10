import { ConflictError, NotFoundError, newId } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { sql } from "drizzle-orm";
import {
  CATALOG,
  EXPIRING_SOON_DAYS,
  LICENSE_DURATION_DAYS,
  parseIso,
  type TrainingProduct,
} from "./catalog";

const DAY_MS = 86_400_000;

export const OFFERING_DELIVERY_TYPES = ["online", "in_person", "hybrid", "flex", "remote"] as const;
export type OfferingDeliveryType = (typeof OFFERING_DELIVERY_TYPES)[number];

export const SESSION_STATUSES = ["scheduled", "in_progress", "completed", "cancelled"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const ATTENDANCE_STATUSES = ["registered", "attended", "no_show", "excused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const PRACTITIONER_FILTER_STATUSES = [
  "all",
  "active",
  "expiring_60d",
  "expired",
  "revoked",
] as const;
export type PractitionerFilterStatus = (typeof PRACTITIONER_FILTER_STATUSES)[number];

export type ComputedPractitionerStatus = "active" | "expiring_60d" | "expired" | "revoked";

export interface TrainingOfferingView {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly name: string;
  readonly description: string | null;
  readonly delivery_type: string;
  readonly format: string;
  readonly level: string;
  readonly duration_hours: number;
  readonly duration_minutes: number;
  readonly included_participants: number;
  readonly max_participants: number | null;
  readonly base_price_eur: number;
  readonly price_cents: number;
  readonly extra_price_eur: number | null;
  readonly extra_participant_cents: number | null;
  readonly validity_days: number;
  readonly license_duration_days: number;
  readonly grants_license: boolean;
  readonly coming_soon: boolean;
  readonly syllabus: string[];
  readonly active: boolean;
  readonly position: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CreateOfferingInput {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly description: string | null;
  readonly delivery_type: string;
  readonly level: string;
  readonly duration_minutes: number;
  readonly included_participants: number;
  readonly max_participants: number | null;
  readonly price_cents: number;
  readonly extra_participant_cents: number | null;
  readonly license_duration_days: number;
  readonly grants_license: boolean;
  readonly coming_soon: boolean;
  readonly syllabus: string[];
  readonly active: boolean;
  readonly position: number;
  readonly nowIso: string;
}

export interface UpdateOfferingPatch {
  readonly slug?: string;
  readonly title?: string;
  readonly description?: string | null;
  readonly delivery_type?: string;
  readonly level?: string;
  readonly duration_minutes?: number;
  readonly included_participants?: number;
  readonly max_participants?: number | null;
  readonly price_cents?: number;
  readonly extra_participant_cents?: number | null;
  readonly license_duration_days?: number;
  readonly grants_license?: boolean;
  readonly coming_soon?: boolean;
  readonly syllabus?: string[];
  readonly active?: boolean;
  readonly position?: number;
}

export interface TrainingSessionView {
  readonly id: string;
  readonly training_id: string | null;
  readonly offering_id: string | null;
  readonly offering_title: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly title: string;
  readonly starts_at: string;
  readonly ends_at: string | null;
  readonly duration_minutes: number;
  readonly timezone: string;
  readonly trainer_name: string | null;
  readonly trainer_user_id: string | null;
  readonly location: string | null;
  readonly meeting_url: string | null;
  readonly location_or_url: string | null;
  readonly capacity: number | null;
  readonly status: SessionStatus;
  readonly notes: string | null;
  readonly registered_count: number;
  readonly attended_count: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CreateSessionInput {
  readonly id: string;
  readonly training_id: string | null;
  readonly offering_id: string | null;
  readonly org_id: string | null;
  readonly title: string;
  readonly starts_at: string;
  readonly ends_at: string | null;
  readonly timezone: string;
  readonly trainer_name: string | null;
  readonly trainer_user_id: string | null;
  readonly location: string | null;
  readonly meeting_url: string | null;
  readonly capacity: number | null;
  readonly status: SessionStatus;
  readonly notes: string | null;
  readonly nowIso: string;
}

export interface UpdateSessionPatch {
  readonly training_id?: string | null;
  readonly offering_id?: string | null;
  readonly org_id?: string | null;
  readonly title?: string;
  readonly starts_at?: string;
  readonly ends_at?: string | null;
  readonly timezone?: string;
  readonly trainer_name?: string | null;
  readonly trainer_user_id?: string | null;
  readonly location?: string | null;
  readonly meeting_url?: string | null;
  readonly capacity?: number | null;
  readonly status?: SessionStatus;
  readonly notes?: string | null;
}

export interface SessionAttendanceView {
  readonly id: string;
  readonly session_id: string;
  readonly training_id: string | null;
  readonly app_user_id: string | null;
  readonly name: string | null;
  readonly display_name: string | null;
  readonly email: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly status: AttendanceStatus;
  readonly attended_at: string | null;
  readonly license_id: string | null;
  readonly certificate_code: string | null;
  readonly notes: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface AttendanceEntryInput {
  readonly id?: string | null;
  readonly app_user_id?: string | null;
  readonly name?: string | null;
  readonly email?: string | null;
  readonly org_id?: string | null;
  readonly status: AttendanceStatus;
  readonly notes?: string | null;
}

export interface IssuedCertificateSummary {
  readonly id: string;
  readonly app_user_id: string;
  readonly certificate_code: string;
  readonly expires_at: string;
  readonly training_id: string | null;
  readonly org_id: string | null;
}

export interface UpsertAttendanceInput {
  readonly sessionId: string;
  readonly entries: readonly AttendanceEntryInput[];
  readonly issueCertificates: boolean;
  readonly grantedByAppUserId: string | null;
  readonly now: Date;
}

export interface UpsertAttendanceResult {
  readonly session_id: string;
  readonly attendance: SessionAttendanceView[];
  readonly entries: SessionAttendanceView[];
  readonly updated_count: number;
  readonly issued_count: number;
  readonly licenses_issued: IssuedCertificateSummary[];
}

export interface PractitionerOrgMembership {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export interface PractitionerView {
  readonly id: string;
  readonly app_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string | null;
  readonly user_name: string;
  readonly user_email: string | null;
  readonly certificate_code: string | null;
  readonly status: "active" | "expired" | "revoked";
  readonly computed_status: ComputedPractitionerStatus;
  readonly days_remaining: number | null;
  readonly days_until_expiry: number | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly org_names: string[];
  readonly orgs: PractitionerOrgMembership[];
  readonly training_id: string | null;
  readonly training_type: string | null;
  readonly completed_at: string | null;
  readonly expires_at: string | null;
  readonly revoked_reason: string | null;
}

export interface BulkPractitionersInput {
  readonly licenseIds: readonly string[];
  readonly action: "renew_1y" | "revoke";
  readonly extendDays: number;
  readonly reason: string | null;
  readonly now: Date;
}

export interface BulkPractitionersResult {
  readonly action: "renew_1y" | "revoke";
  readonly updated_count: number;
  readonly renewed_count: number;
  readonly revoked_count: number;
  readonly licenses: Array<{
    readonly id: string;
    readonly app_user_id: string | null;
    readonly status: string;
    readonly expires_at: string | null;
    readonly revoked_reason: string | null;
  }>;
}

export interface MonthlyCompletionPoint {
  readonly month: string;
  readonly licences_issued: number;
  readonly issued: number;
  readonly sessions_held: number;
}

export interface TrainingMetricsView {
  readonly active_practitioners: number;
  readonly expiring_60d: number;
  readonly expired_count: number;
  readonly open_requests: number;
  readonly upcoming_sessions: number;
  readonly completed_trainings_ytd: number;
  readonly issued_ytd: number;
  readonly monthly_completions: MonthlyCompletionPoint[];
  readonly monthly_issued: MonthlyCompletionPoint[];
}

export interface PublicCertificateView {
  readonly certificate_code: string;
  readonly status: "active" | "expired" | "revoked";
  readonly valid: boolean;
  readonly practitioner_name: string | null;
  readonly training_title: string | null;
  readonly org_name: string | null;
  readonly issued_at: string | null;
  readonly expires_at: string | null;
  readonly revoked_at: string | null;
}

export interface TrainingCohortsStorage {
  listOfferings(nowIso: string): Promise<TrainingOfferingView[]>;
  getOffering(offeringId: string): Promise<TrainingOfferingView | null>;
  createOffering(input: CreateOfferingInput): Promise<TrainingOfferingView>;
  updateOffering(
    offeringId: string,
    patch: UpdateOfferingPatch,
    nowIso: string,
  ): Promise<TrainingOfferingView | null>;

  listSessions(opts: { trainingId?: string }): Promise<TrainingSessionView[]>;
  getSession(sessionId: string): Promise<TrainingSessionView | null>;
  createSession(input: CreateSessionInput): Promise<TrainingSessionView>;
  updateSession(
    sessionId: string,
    patch: UpdateSessionPatch,
    nowIso: string,
  ): Promise<TrainingSessionView | null>;
  deleteSession(sessionId: string): Promise<boolean>;

  getSessionAttendance(sessionId: string): Promise<SessionAttendanceView[] | null>;
  upsertSessionAttendance(input: UpsertAttendanceInput): Promise<UpsertAttendanceResult | null>;

  listPractitioners(opts: {
    status: PractitionerFilterStatus;
    now: Date;
  }): Promise<PractitionerView[]>;
  bulkPractitioners(input: BulkPractitionersInput): Promise<BulkPractitionersResult>;

  getMetrics(now: Date): Promise<TrainingMetricsView>;

  getPublicCertificateByCode(code: string, now: Date): Promise<PublicCertificateView | null>;
}

/** Builds a unique human-readable certificate code (`CERT-YYYY-XXXXXXXX`). */
export function makeCertificateCode(year: number): string {
  const shortCode = newId().replace(/-/g, "").slice(0, 8).toUpperCase();
  return `CERT-${year}-${shortCode}`;
}

/** Normalises a title or raw slug into a clean curriculum offering slug. */
export function normalizeOfferingSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
}

/** Splits a single `location_or_url` string into `location` vs `meeting_url`. */
export function splitLocationOrUrl(value: string | null): {
  location: string | null;
  meeting_url: string | null;
} {
  if (value === null) return { location: null, meeting_url: null };
  const trimmed = value.trim();
  if (!trimmed) return { location: null, meeting_url: null };
  if (/^https?:\/\//i.test(trimmed)) return { location: null, meeting_url: trimmed };
  return { location: trimmed, meeting_url: null };
}

/** Computes `computed_status` and `days_remaining` for a practitioner licence row. */
export function computePractitionerStatus(
  row: { status: string | null; expires_at: string | null },
  now: Date,
): {
  status: "active" | "expired" | "revoked";
  computed_status: ComputedPractitionerStatus;
  days_remaining: number | null;
} {
  const exp = parseIso(row.expires_at);
  const nowMs = now.getTime();
  let daysRemaining: number | null = null;
  if (exp !== null) {
    const expiresMs = exp.getTime();
    daysRemaining =
      expiresMs <= nowMs
        ? Math.min(-1, Math.floor((expiresMs - nowMs) / DAY_MS))
        : Math.ceil((expiresMs - nowMs) / DAY_MS);
  }

  const rawStatus = (row.status ?? "active").toLowerCase();
  if (rawStatus === "revoked") {
    return { status: "revoked", computed_status: "revoked", days_remaining: daysRemaining };
  }
  if (rawStatus === "expired" || exp === null || exp.getTime() <= nowMs) {
    return { status: "expired", computed_status: "expired", days_remaining: daysRemaining };
  }
  if (exp.getTime() <= nowMs + EXPIRING_SOON_DAYS * DAY_MS) {
    return { status: "active", computed_status: "expiring_60d", days_remaining: daysRemaining };
  }
  return { status: "active", computed_status: "active", days_remaining: daysRemaining };
}

export function matchesPractitionerFilter(
  computed: ComputedPractitionerStatus,
  filter: PractitionerFilterStatus,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "active":
      return computed === "active" || computed === "expiring_60d";
    case "expiring_60d":
      return computed === "expiring_60d";
    case "expired":
      return computed === "expired";
    case "revoked":
      return computed === "revoked";
  }
}

/** Converts `CATALOG` in `catalog.ts` into seed rows for an empty `training_offering` table. */
export function catalogSeedSpecs(
  nowIso: string,
  products: readonly TrainingProduct[] = CATALOG,
): CreateOfferingInput[] {
  return products.map((product, index) => {
    const hoursMatch = /(\d+(?:\.\d+)?)\s*h\b/i.exec(product.level);
    const durationMinutes = hoursMatch ? Math.round(Number(hoursMatch[1]) * 60) : 120;
    const levelPrefix = (product.level.split(",")[0] ?? "foundational")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_");
    return {
      id: newId(),
      slug: product.type,
      title: product.name,
      description: `${product.level} (${product.format})`,
      delivery_type: product.type,
      level: levelPrefix || "foundational",
      duration_minutes: durationMinutes,
      included_participants: product.included_participants,
      max_participants: null,
      price_cents: Math.round(product.price_eur * 100),
      extra_participant_cents:
        product.extra_price_eur === null ? null : Math.round(product.extra_price_eur * 100),
      license_duration_days: LICENSE_DURATION_DAYS,
      grants_license: product.grants_license,
      coming_soon: product.coming_soon,
      syllabus: [],
      active: !product.coming_soon,
      position: index * 10,
      nowIso,
    };
  });
}

/** Builds the last 12 UTC `YYYY-MM` month keys ending with `now`'s UTC month. */
export function lastTwelveMonthsUtc(now: Date): string[] {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const out: string[] = [];
  for (let offset = 11; offset >= 0; offset--) {
    const d = new Date(Date.UTC(year, month - offset, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push(ym);
  }
  return out;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  return value == null ? null : toIso(value);
}

function parseSyllabus(raw: unknown): string[] {
  const val =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw) as unknown;
          } catch {
            return [];
          }
        })()
      : raw;
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const rec = item as Record<string, unknown>;
        if (typeof rec.title === "string") return rec.title.trim();
        if (typeof rec.label === "string") return rec.label.trim();
      }
      return "";
    })
    .filter(Boolean);
}

function pgErrorCode(err: unknown): string | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur && typeof cur === "object"; i++) {
    const rec = cur as { code?: unknown; cause?: unknown; error?: unknown };
    if (typeof rec.code === "string") return rec.code;
    cur = rec.cause ?? rec.error;
  }
  return null;
}

type RawOfferingRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  format: string;
  level: string;
  duration_minutes: number;
  included_participants: number;
  max_participants: number | null;
  price_cents: number;
  extra_participant_cents: number | null;
  license_duration_days: number;
  grants_license: boolean;
  coming_soon: boolean;
  syllabus: unknown;
  active: boolean;
  position: number;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawSessionRow = {
  id: string;
  training_id: string | null;
  offering_id: string | null;
  offering_title: string | null;
  offering_duration_minutes: number | null;
  org_id: string | null;
  org_name: string | null;
  title: string;
  starts_at: Date | string;
  ends_at: Date | string | null;
  timezone: string;
  trainer_name: string | null;
  trainer_user_id: string | null;
  location: string | null;
  meeting_url: string | null;
  capacity: number | null;
  status: string;
  notes: string | null;
  registered_count: number;
  attended_count: number;
  created_at: Date | string;
  updated_at: Date | string;
};

type RawAttendanceRow = {
  id: string;
  session_id: string;
  training_id: string | null;
  app_user_id: string | null;
  name: string | null;
  user_display_name: string | null;
  email: string | null;
  user_email: string | null;
  org_id: string | null;
  org_name: string | null;
  status: string;
  attended_at: Date | string | null;
  license_id: string | null;
  certificate_code: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

function mapOffering(r: RawOfferingRow): TrainingOfferingView {
  const durationMinutes = Number(r.duration_minutes);
  const priceCents = Number(r.price_cents);
  const extraCents =
    r.extra_participant_cents === null || r.extra_participant_cents === undefined
      ? null
      : Number(r.extra_participant_cents);
  const validityDays = Number(r.license_duration_days);
  return {
    id: r.id,
    slug: r.slug,
    title: r.name,
    name: r.name,
    description: r.description ?? null,
    delivery_type: r.format,
    format: r.format,
    level: r.level,
    duration_hours: Math.round((durationMinutes / 60) * 100) / 100,
    duration_minutes: durationMinutes,
    included_participants: Number(r.included_participants),
    max_participants:
      r.max_participants === null || r.max_participants === undefined
        ? null
        : Number(r.max_participants),
    base_price_eur: Math.round(priceCents) / 100,
    price_cents: priceCents,
    extra_price_eur: extraCents === null ? null : Math.round(extraCents) / 100,
    extra_participant_cents: extraCents,
    validity_days: validityDays,
    license_duration_days: validityDays,
    grants_license: Boolean(r.grants_license),
    coming_soon: Boolean(r.coming_soon),
    syllabus: parseSyllabus(r.syllabus),
    active: Boolean(r.active),
    position: Number(r.position),
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapSession(r: RawSessionRow): TrainingSessionView {
  const startsIso = toIso(r.starts_at);
  const endsIso = toIsoOrNull(r.ends_at);
  let durationMinutes =
    r.offering_duration_minutes != null ? Number(r.offering_duration_minutes) : 120;
  if (endsIso) {
    const diff = Math.round((Date.parse(endsIso) - Date.parse(startsIso)) / 60_000);
    if (Number.isFinite(diff) && diff > 0) durationMinutes = diff;
  }
  const statusRaw = r.status;
  const status: SessionStatus =
    statusRaw === "in_progress" || statusRaw === "completed" || statusRaw === "cancelled"
      ? statusRaw
      : "scheduled";
  const location = r.location ?? null;
  const meetingUrl = r.meeting_url ?? null;
  return {
    id: r.id,
    training_id: r.training_id ?? null,
    offering_id: r.offering_id ?? null,
    offering_title: r.offering_title ?? null,
    org_id: r.org_id ?? null,
    org_name: r.org_name ?? null,
    title: r.title,
    starts_at: startsIso,
    ends_at: endsIso,
    duration_minutes: durationMinutes,
    timezone: r.timezone,
    trainer_name: r.trainer_name ?? null,
    trainer_user_id: r.trainer_user_id ?? null,
    location,
    meeting_url: meetingUrl,
    location_or_url: meetingUrl ?? location,
    capacity: r.capacity === null || r.capacity === undefined ? null : Number(r.capacity),
    status,
    notes: r.notes ?? null,
    registered_count: Number(r.registered_count ?? 0),
    attended_count: Number(r.attended_count ?? 0),
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

function mapAttendance(r: RawAttendanceRow): SessionAttendanceView {
  const statusRaw = r.status;
  const status: AttendanceStatus =
    statusRaw === "attended" || statusRaw === "no_show" || statusRaw === "excused"
      ? statusRaw
      : "registered";
  return {
    id: r.id,
    session_id: r.session_id,
    training_id: r.training_id ?? null,
    app_user_id: r.app_user_id ?? null,
    name: r.name ?? r.user_display_name ?? null,
    display_name: r.user_display_name ?? r.name ?? null,
    email: r.email ?? r.user_email ?? null,
    org_id: r.org_id ?? null,
    org_name: r.org_name ?? null,
    status,
    attended_at: toIsoOrNull(r.attended_at),
    license_id: r.license_id ?? null,
    certificate_code: r.certificate_code ?? null,
    notes: r.notes ?? null,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
  };
}

const OFFERING_COLUMNS = sql`
  id, slug, name, description, format, level, duration_minutes,
  included_participants, max_participants, price_cents, extra_participant_cents,
  license_duration_days, grants_license, coming_soon, syllabus, active, position,
  created_at, updated_at
`;

/**
 * Drizzle SQL storage for curriculum offerings, cohort sessions, attendance + certificate
 * issuance, cross-org practitioner directory, bulk licence actions, and training metrics.
 */
export function trainingCohortsStorage(db: Db): TrainingCohortsStorage {
  async function selectSessionWhere(whereClause: ReturnType<typeof sql>): Promise<RawSessionRow[]> {
    return db.execute<RawSessionRow>(sql`
      SELECT
        s.id,
        s.training_id,
        s.offering_id,
        off.name AS offering_title,
        off.duration_minutes AS offering_duration_minutes,
        COALESCE(s.org_id, t.org_id) AS org_id,
        o.name AS org_name,
        s.title,
        s.starts_at,
        s.ends_at,
        s.timezone,
        s.trainer_name,
        s.trainer_user_id,
        s.location,
        s.meeting_url,
        s.capacity,
        s.status,
        s.notes,
        s.created_at,
        s.updated_at,
        COALESCE(att.registered_count, 0)::int AS registered_count,
        COALESCE(att.attended_count, 0)::int AS attended_count
      FROM training_session s
      LEFT JOIN training t ON t.id = s.training_id
      LEFT JOIN org o ON o.id = COALESCE(s.org_id, t.org_id)
      LEFT JOIN training_offering off ON off.id = s.offering_id
      LEFT JOIN (
        SELECT
          session_id,
          COUNT(*)::int AS registered_count,
          COUNT(*) FILTER (WHERE status = 'attended')::int AS attended_count
        FROM training_attendance
        GROUP BY session_id
      ) att ON att.session_id = s.id
      WHERE ${whereClause}
      ORDER BY s.starts_at ASC, s.id ASC
    `);
  }

  async function selectAttendanceRows(
    runner: Pick<Db, "execute">,
    sessionId: string,
  ): Promise<SessionAttendanceView[]> {
    const rows = await runner.execute<RawAttendanceRow>(sql`
      SELECT
        a.id,
        a.session_id,
        a.training_id,
        a.app_user_id,
        a.name,
        u.display_name AS user_display_name,
        a.email,
        u.email AS user_email,
        a.org_id,
        o.name AS org_name,
        a.status,
        a.attended_at,
        a.license_id,
        l.certificate_code,
        a.notes,
        a.created_at,
        a.updated_at
      FROM training_attendance a
      LEFT JOIN app_user u ON u.id = a.app_user_id
      LEFT JOIN org o ON o.id = a.org_id
      LEFT JOIN training_license l ON l.id = a.license_id
      WHERE a.session_id = ${sessionId}::uuid
      ORDER BY LOWER(COALESCE(a.name, u.display_name, a.email, u.email, '')) ASC, a.id ASC
    `);
    return rows.map(mapAttendance);
  }

  return {
    async listOfferings(nowIso) {
      let rows = await db.execute<RawOfferingRow>(sql`
        SELECT ${OFFERING_COLUMNS}
        FROM training_offering
        ORDER BY position ASC, created_at ASC, id ASC
      `);
      if (!rows.length) {
        const specs = catalogSeedSpecs(nowIso);
        const values = specs.map(
          (s) => sql`(
            ${s.id}::uuid,
            ${s.slug},
            ${s.title},
            ${s.description},
            ${s.delivery_type},
            ${s.level},
            ${s.duration_minutes},
            ${s.included_participants},
            ${s.max_participants},
            ${s.price_cents},
            ${s.extra_participant_cents},
            ${s.license_duration_days},
            ${s.grants_license},
            ${s.coming_soon},
            ${JSON.stringify(s.syllabus)}::jsonb,
            ${s.active},
            ${s.position},
            ${s.nowIso}::timestamptz,
            ${s.nowIso}::timestamptz
          )`,
        );
        await db.execute(sql`
          INSERT INTO training_offering (
            id, slug, name, description, format, level, duration_minutes,
            included_participants, max_participants, price_cents, extra_participant_cents,
            license_duration_days, grants_license, coming_soon, syllabus, active, position,
            created_at, updated_at
          )
          VALUES ${sql.join(values, sql`, `)}
          ON CONFLICT (slug) DO NOTHING
        `);
        rows = await db.execute<RawOfferingRow>(sql`
          SELECT ${OFFERING_COLUMNS}
          FROM training_offering
          ORDER BY position ASC, created_at ASC, id ASC
        `);
      }
      return rows.map(mapOffering);
    },

    async getOffering(offeringId) {
      const [row] = await db.execute<RawOfferingRow>(sql`
        SELECT ${OFFERING_COLUMNS}
        FROM training_offering
        WHERE id = ${offeringId}::uuid
        LIMIT 1
      `);
      return row ? mapOffering(row) : null;
    },

    async createOffering(input) {
      try {
        const [row] = await db.execute<RawOfferingRow>(sql`
          INSERT INTO training_offering (
            id, slug, name, description, format, level, duration_minutes,
            included_participants, max_participants, price_cents, extra_participant_cents,
            license_duration_days, grants_license, coming_soon, syllabus, active, position,
            created_at, updated_at
          )
          VALUES (
            ${input.id}::uuid,
            ${input.slug},
            ${input.title},
            ${input.description},
            ${input.delivery_type},
            ${input.level},
            ${input.duration_minutes},
            ${input.included_participants},
            ${input.max_participants},
            ${input.price_cents},
            ${input.extra_participant_cents},
            ${input.license_duration_days},
            ${input.grants_license},
            ${input.coming_soon},
            ${JSON.stringify(input.syllabus)}::jsonb,
            ${input.active},
            ${input.position},
            ${input.nowIso}::timestamptz,
            ${input.nowIso}::timestamptz
          )
          RETURNING ${OFFERING_COLUMNS}
        `);
        if (!row) throw new Error("training_offering insert returned no row");
        return mapOffering(row);
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("request.invalid", {
            message: `Offering '${input.slug}' already exists`,
          });
        }
        throw err;
      }
    },

    async updateOffering(offeringId, patch, nowIso) {
      const sets = [sql`updated_at = ${nowIso}::timestamptz`];
      if (patch.slug !== undefined) sets.push(sql`slug = ${patch.slug}`);
      if (patch.title !== undefined) sets.push(sql`name = ${patch.title}`);
      if (patch.description !== undefined) sets.push(sql`description = ${patch.description}`);
      if (patch.delivery_type !== undefined) sets.push(sql`format = ${patch.delivery_type}`);
      if (patch.level !== undefined) sets.push(sql`level = ${patch.level}`);
      if (patch.duration_minutes !== undefined)
        sets.push(sql`duration_minutes = ${patch.duration_minutes}`);
      if (patch.included_participants !== undefined)
        sets.push(sql`included_participants = ${patch.included_participants}`);
      if (patch.max_participants !== undefined)
        sets.push(sql`max_participants = ${patch.max_participants}`);
      if (patch.price_cents !== undefined) sets.push(sql`price_cents = ${patch.price_cents}`);
      if (patch.extra_participant_cents !== undefined)
        sets.push(sql`extra_participant_cents = ${patch.extra_participant_cents}`);
      if (patch.license_duration_days !== undefined)
        sets.push(sql`license_duration_days = ${patch.license_duration_days}`);
      if (patch.grants_license !== undefined)
        sets.push(sql`grants_license = ${patch.grants_license}`);
      if (patch.coming_soon !== undefined) sets.push(sql`coming_soon = ${patch.coming_soon}`);
      if (patch.syllabus !== undefined)
        sets.push(sql`syllabus = ${JSON.stringify(patch.syllabus)}::jsonb`);
      if (patch.active !== undefined) sets.push(sql`active = ${patch.active}`);
      if (patch.position !== undefined) sets.push(sql`position = ${patch.position}`);

      try {
        const [row] = await db.execute<RawOfferingRow>(sql`
          UPDATE training_offering
          SET ${sql.join(sets, sql`, `)}
          WHERE id = ${offeringId}::uuid
          RETURNING ${OFFERING_COLUMNS}
        `);
        return row ? mapOffering(row) : null;
      } catch (err) {
        if (pgErrorCode(err) === "23505") {
          throw new ConflictError("request.invalid", {
            message: `Offering '${patch.slug ?? ""}' already exists`,
          });
        }
        throw err;
      }
    },

    async listSessions({ trainingId }) {
      const clause = trainingId ? sql`s.training_id = ${trainingId}::uuid` : sql`TRUE`;
      const rows = await selectSessionWhere(clause);
      return rows.map(mapSession);
    },

    async getSession(sessionId) {
      const [row] = await selectSessionWhere(sql`s.id = ${sessionId}::uuid`);
      return row ? mapSession(row) : null;
    },

    async createSession(input) {
      let resolvedOrgId = input.org_id;
      if (input.training_id) {
        const [tr] = await db.execute<{ id: string; org_id: string | null }>(sql`
          SELECT id, org_id FROM training WHERE id = ${input.training_id}::uuid LIMIT 1
        `);
        if (!tr) throw new NotFoundError("training.not_found");
        if (!resolvedOrgId) resolvedOrgId = tr.org_id ?? null;
      }
      if (input.offering_id) {
        const [off] = await db.execute<{ id: string }>(sql`
          SELECT id FROM training_offering WHERE id = ${input.offering_id}::uuid LIMIT 1
        `);
        if (!off) {
          throw new NotFoundError("training.not_found", { message: "Offering not found" });
        }
      }

      const trainingCol = input.training_id ? sql`${input.training_id}::uuid` : sql`NULL`;
      const offeringCol = input.offering_id ? sql`${input.offering_id}::uuid` : sql`NULL`;
      const orgCol = resolvedOrgId ? sql`${resolvedOrgId}::uuid` : sql`NULL`;
      const trainerCol = input.trainer_user_id ? sql`${input.trainer_user_id}::uuid` : sql`NULL`;
      const endsCol = input.ends_at ? sql`${input.ends_at}::timestamptz` : sql`NULL`;

      await db.execute(sql`
        INSERT INTO training_session (
          id, training_id, offering_id, org_id, title, starts_at, ends_at,
          timezone, trainer_name, trainer_user_id, location, meeting_url,
          capacity, status, notes, created_at, updated_at
        )
        VALUES (
          ${input.id}::uuid,
          ${trainingCol},
          ${offeringCol},
          ${orgCol},
          ${input.title},
          ${input.starts_at}::timestamptz,
          ${endsCol},
          ${input.timezone},
          ${input.trainer_name},
          ${trainerCol},
          ${input.location},
          ${input.meeting_url},
          ${input.capacity},
          ${input.status},
          ${input.notes},
          ${input.nowIso}::timestamptz,
          ${input.nowIso}::timestamptz
        )
      `);

      const [created] = await selectSessionWhere(sql`s.id = ${input.id}::uuid`);
      if (!created) throw new Error("training_session insert returned no row");
      return mapSession(created);
    },

    async updateSession(sessionId, patch, nowIso) {
      if (patch.training_id) {
        const [tr] = await db.execute<{ id: string }>(sql`
          SELECT id FROM training WHERE id = ${patch.training_id}::uuid LIMIT 1
        `);
        if (!tr) throw new NotFoundError("training.not_found");
      }
      if (patch.offering_id) {
        const [off] = await db.execute<{ id: string }>(sql`
          SELECT id FROM training_offering WHERE id = ${patch.offering_id}::uuid LIMIT 1
        `);
        if (!off) {
          throw new NotFoundError("training.not_found", { message: "Offering not found" });
        }
      }

      const sets = [sql`updated_at = ${nowIso}::timestamptz`];
      if (patch.training_id !== undefined) {
        sets.push(
          patch.training_id === null
            ? sql`training_id = NULL`
            : sql`training_id = ${patch.training_id}::uuid`,
        );
      }
      if (patch.offering_id !== undefined) {
        sets.push(
          patch.offering_id === null
            ? sql`offering_id = NULL`
            : sql`offering_id = ${patch.offering_id}::uuid`,
        );
      }
      if (patch.org_id !== undefined) {
        sets.push(patch.org_id === null ? sql`org_id = NULL` : sql`org_id = ${patch.org_id}::uuid`);
      }
      if (patch.title !== undefined) sets.push(sql`title = ${patch.title}`);
      if (patch.starts_at !== undefined)
        sets.push(sql`starts_at = ${patch.starts_at}::timestamptz`);
      if (patch.ends_at !== undefined) {
        sets.push(
          patch.ends_at === null
            ? sql`ends_at = NULL`
            : sql`ends_at = ${patch.ends_at}::timestamptz`,
        );
      }
      if (patch.timezone !== undefined) sets.push(sql`timezone = ${patch.timezone}`);
      if (patch.trainer_name !== undefined) sets.push(sql`trainer_name = ${patch.trainer_name}`);
      if (patch.trainer_user_id !== undefined) {
        sets.push(
          patch.trainer_user_id === null
            ? sql`trainer_user_id = NULL`
            : sql`trainer_user_id = ${patch.trainer_user_id}::uuid`,
        );
      }
      if (patch.location !== undefined) sets.push(sql`location = ${patch.location}`);
      if (patch.meeting_url !== undefined) sets.push(sql`meeting_url = ${patch.meeting_url}`);
      if (patch.capacity !== undefined) sets.push(sql`capacity = ${patch.capacity}`);
      if (patch.status !== undefined) sets.push(sql`status = ${patch.status}`);
      if (patch.notes !== undefined) sets.push(sql`notes = ${patch.notes}`);

      const updated = await db.execute<{ id: string }>(sql`
        UPDATE training_session
        SET ${sql.join(sets, sql`, `)}
        WHERE id = ${sessionId}::uuid
        RETURNING id
      `);
      if (!updated.length) return null;
      const [row] = await selectSessionWhere(sql`s.id = ${sessionId}::uuid`);
      return row ? mapSession(row) : null;
    },

    async deleteSession(sessionId) {
      const deleted = await db.execute<{ id: string }>(sql`
        DELETE FROM training_session
        WHERE id = ${sessionId}::uuid
        RETURNING id
      `);
      return deleted.length > 0;
    },

    async getSessionAttendance(sessionId) {
      const [exists] = await db.execute<{ id: string }>(sql`
        SELECT id FROM training_session WHERE id = ${sessionId}::uuid LIMIT 1
      `);
      if (!exists) return null;
      return selectAttendanceRows(db, sessionId);
    },

    async upsertSessionAttendance(input) {
      const nowIso = input.now.toISOString();
      return db.transaction(async (tx) => {
        const [sessionMeta] = await tx.execute<{
          id: string;
          training_id: string | null;
          offering_id: string | null;
          session_org_id: string | null;
          training_org_id: string | null;
          training_grants_license: boolean | null;
          offering_validity_days: number | null;
          offering_grants_license: boolean | null;
        }>(sql`
          SELECT
            s.id,
            s.training_id,
            s.offering_id,
            s.org_id AS session_org_id,
            t.org_id AS training_org_id,
            t.grants_license AS training_grants_license,
            off.license_duration_days AS offering_validity_days,
            off.grants_license AS offering_grants_license
          FROM training_session s
          LEFT JOIN training t ON t.id = s.training_id
          LEFT JOIN training_offering off ON off.id = s.offering_id
          WHERE s.id = ${input.sessionId}::uuid
          LIMIT 1
        `);
        if (!sessionMeta) return null;

        const defaultOrgId = sessionMeta.session_org_id ?? sessionMeta.training_org_id ?? null;

        type ExistingAtt = {
          id: string;
          app_user_id: string | null;
          email: string | null;
          attended_at: Date | string | null;
          license_id: string | null;
          org_id: string | null;
        };
        const existingRows = await tx.execute<ExistingAtt>(sql`
          SELECT id, app_user_id, email, attended_at, license_id, org_id
          FROM training_attendance
          WHERE session_id = ${input.sessionId}::uuid
        `);

        // Resolve walk-in entries that provide an email without app_user_id against app_user
        // so dembrane account holders receive portable training_license certificates.
        const emailsToResolve = [
          ...new Set(
            input.entries.flatMap((entry) => {
              if (entry.app_user_id || typeof entry.email !== "string") return [];
              const normalized = entry.email.trim().toLowerCase();
              return normalized ? [normalized] : [];
            }),
          ),
        ];

        const emailToUserId = new Map<string, string>();
        if (emailsToResolve.length > 0) {
          const emailList = sql.join(
            emailsToResolve.map((em) => sql`${em}`),
            sql`, `,
          );
          const matchedUsers = await tx.execute<{ id: string; email_lower: string }>(sql`
            SELECT id, LOWER(email) AS email_lower
            FROM app_user
            WHERE LOWER(email) IN (${emailList})
            ORDER BY created_at ASC NULLS LAST, id ASC
          `);
          for (const u of matchedUsers) {
            if (u.email_lower && !emailToUserId.has(u.email_lower)) {
              emailToUserId.set(u.email_lower, u.id);
            }
          }
        }

        const resolvedEntries: AttendanceEntryInput[] = input.entries.map((entry) => {
          if (entry.app_user_id || typeof entry.email !== "string") return entry;
          const normalized = entry.email.trim().toLowerCase();
          const matchedUserId = normalized ? emailToUserId.get(normalized) : undefined;
          return matchedUserId ? { ...entry, app_user_id: matchedUserId } : entry;
        });

        // Deduplicate entries in request order (later entry for same user/id wins).
        const deduped: AttendanceEntryInput[] = [];
        const seenKeys = new Map<string, number>();
        for (const entry of resolvedEntries) {
          const key = entry.app_user_id
            ? `user:${entry.app_user_id}`
            : entry.id
              ? `id:${entry.id}`
              : entry.email
                ? `email:${entry.email.trim().toLowerCase()}`
                : null;
          if (key !== null && seenKeys.has(key)) {
            const idx = seenKeys.get(key);
            if (idx !== undefined) deduped[idx] = entry;
          } else {
            if (key !== null) seenKeys.set(key, deduped.length);
            deduped.push(entry);
          }
        }

        const upsertedAttended: Array<{
          attendanceId: string;
          appUserId: string;
          orgId: string | null;
          existingLicenseId: string | null;
        }> = [];

        for (const entry of deduped) {
          const match = existingRows.find(
            (r) =>
              (entry.id && r.id === entry.id) ||
              (entry.app_user_id && r.app_user_id === entry.app_user_id) ||
              (!r.app_user_id &&
                entry.email &&
                r.email &&
                r.email.toLowerCase() === entry.email.trim().toLowerCase()),
          );

          const attendedAtIso =
            entry.status === "attended" ? (toIsoOrNull(match?.attended_at) ?? nowIso) : null;
          const attendedCol = attendedAtIso ? sql`${attendedAtIso}::timestamptz` : sql`NULL`;

          if (match) {
            const nextOrgId =
              entry.org_id !== undefined ? entry.org_id : (match.org_id ?? defaultOrgId);
            const orgCol = nextOrgId ? sql`${nextOrgId}::uuid` : sql`NULL`;
            const sets = [
              sql`status = ${entry.status}`,
              sql`attended_at = ${attendedCol}`,
              sql`org_id = ${orgCol}`,
              sql`updated_at = ${nowIso}::timestamptz`,
            ];
            if (!match.app_user_id && entry.app_user_id) {
              sets.push(sql`app_user_id = ${entry.app_user_id}::uuid`);
              match.app_user_id = entry.app_user_id;
            }
            if (entry.notes !== undefined) sets.push(sql`notes = ${entry.notes}`);
            if (entry.name !== undefined) sets.push(sql`name = ${entry.name}`);
            if (entry.email !== undefined) sets.push(sql`email = ${entry.email}`);

            await tx.execute(sql`
              UPDATE training_attendance
              SET ${sql.join(sets, sql`, `)}
              WHERE id = ${match.id}::uuid
            `);

            const effectiveUserId = entry.app_user_id ?? match.app_user_id;
            if (entry.status === "attended" && effectiveUserId) {
              upsertedAttended.push({
                attendanceId: match.id,
                appUserId: effectiveUserId,
                orgId: nextOrgId ?? null,
                existingLicenseId: match.license_id,
              });
            }
          } else {
            const attId = newId();
            const userCol = entry.app_user_id ? sql`${entry.app_user_id}::uuid` : sql`NULL`;
            const resolvedOrgId = entry.org_id ?? defaultOrgId;
            const orgCol = resolvedOrgId ? sql`${resolvedOrgId}::uuid` : sql`NULL`;
            const trainingCol = sessionMeta.training_id
              ? sql`${sessionMeta.training_id}::uuid`
              : sql`NULL`;

            await tx.execute(sql`
              INSERT INTO training_attendance (
                id, session_id, training_id, org_id, app_user_id,
                name, email, status, attended_at, notes, created_at, updated_at
              )
              VALUES (
                ${attId}::uuid,
                ${input.sessionId}::uuid,
                ${trainingCol},
                ${orgCol},
                ${userCol},
                ${entry.name ?? null},
                ${entry.email ?? null},
                ${entry.status},
                ${attendedCol},
                ${entry.notes ?? null},
                ${nowIso}::timestamptz,
                ${nowIso}::timestamptz
              )
            `);
            existingRows.push({
              id: attId,
              app_user_id: entry.app_user_id ?? null,
              email: entry.email ?? null,
              attended_at: attendedAtIso,
              license_id: null,
              org_id: resolvedOrgId,
            });

            if (entry.status === "attended" && entry.app_user_id) {
              upsertedAttended.push({
                attendanceId: attId,
                appUserId: entry.app_user_id,
                orgId: resolvedOrgId ?? null,
                existingLicenseId: null,
              });
            }
          }
        }

        const issued: IssuedCertificateSummary[] = [];
        const grantsLicense =
          sessionMeta.offering_grants_license ?? sessionMeta.training_grants_license ?? true;

        if (input.issueCertificates && grantsLicense && upsertedAttended.length > 0) {
          const validityDays = sessionMeta.offering_validity_days ?? LICENSE_DURATION_DAYS;
          const expiresAtIso = new Date(input.now.getTime() + validityDays * DAY_MS).toISOString();
          const year = input.now.getUTCFullYear();

          // Check existing active, unexpired licences from this training so we never duplicate
          // valid credentials while still re-issuing for attendees whose prior licence expired or was revoked.
          const existingByUser = new Map<string, string>();
          if (sessionMeta.training_id) {
            const held = await tx.execute<{ id: string; app_user_id: string | null }>(sql`
              SELECT id, app_user_id
              FROM training_license
              WHERE training_id = ${sessionMeta.training_id}::uuid
                AND app_user_id IS NOT NULL
                AND COALESCE(status, 'active') = 'active'
                AND expires_at > ${nowIso}::timestamptz
              ORDER BY expires_at DESC NULLS LAST, id ASC
            `);
            for (const h of held) {
              if (h.app_user_id && !existingByUser.has(h.app_user_id)) {
                existingByUser.set(h.app_user_id, h.id);
              }
            }
          }

          const linkedLicenseIds = [
            ...new Set(
              upsertedAttended.flatMap((item) =>
                item.existingLicenseId ? [item.existingLicenseId] : [],
              ),
            ),
          ];
          const activeLinkedLicenseIds = new Set<string>();
          if (linkedLicenseIds.length > 0) {
            const idList = sql.join(
              linkedLicenseIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            );
            const activeLinked = await tx.execute<{ id: string }>(sql`
              SELECT id
              FROM training_license
              WHERE id IN (${idList})
                AND COALESCE(status, 'active') = 'active'
                AND expires_at > ${nowIso}::timestamptz
            `);
            for (const row of activeLinked) {
              activeLinkedLicenseIds.add(row.id);
            }
          }

          for (const item of upsertedAttended) {
            const activeExistingLicenseId =
              item.existingLicenseId && activeLinkedLicenseIds.has(item.existingLicenseId)
                ? item.existingLicenseId
                : null;
            const alreadyId = existingByUser.get(item.appUserId) ?? activeExistingLicenseId;
            if (alreadyId) {
              if (item.existingLicenseId !== alreadyId) {
                await tx.execute(sql`
                  UPDATE training_attendance
                  SET license_id = ${alreadyId}::uuid,
                      updated_at = ${nowIso}::timestamptz
                  WHERE id = ${item.attendanceId}::uuid
                `);
              }
              continue;
            }

            const licenseId = newId();
            const certificateCode = makeCertificateCode(year);
            const orgCol = item.orgId ? sql`${item.orgId}::uuid` : sql`NULL`;
            const trainingCol = sessionMeta.training_id
              ? sql`${sessionMeta.training_id}::uuid`
              : sql`NULL`;
            const grantedByCol = input.grantedByAppUserId
              ? sql`${input.grantedByAppUserId}::uuid`
              : sql`NULL`;

            await tx.execute(sql`
              INSERT INTO training_license (
                id, training_id, app_user_id, org_id, status,
                certificate_code, completed_at, expires_at, granted_by, created_at
              )
              VALUES (
                ${licenseId}::uuid,
                ${trainingCol},
                ${item.appUserId}::uuid,
                ${orgCol},
                'active',
                ${certificateCode},
                ${nowIso}::timestamptz,
                ${expiresAtIso}::timestamptz,
                ${grantedByCol},
                ${nowIso}::timestamptz
              )
            `);

            await tx.execute(sql`
              UPDATE training_attendance
              SET license_id = ${licenseId}::uuid,
                  updated_at = ${nowIso}::timestamptz
              WHERE id = ${item.attendanceId}::uuid
            `);

            existingByUser.set(item.appUserId, licenseId);
            issued.push({
              id: licenseId,
              app_user_id: item.appUserId,
              certificate_code: certificateCode,
              expires_at: expiresAtIso,
              training_id: sessionMeta.training_id ?? null,
              org_id: item.orgId,
            });
          }
        }

        const attendance = await selectAttendanceRows(tx, input.sessionId);
        return {
          session_id: input.sessionId,
          attendance,
          entries: attendance,
          updated_count: deduped.length,
          issued_count: issued.length,
          licenses_issued: issued,
        };
      });
    },

    async listPractitioners({ status, now }) {
      type RawPractitionerRow = {
        id: string;
        app_user_id: string | null;
        display_name: string | null;
        email: string | null;
        certificate_code: string | null;
        status: string | null;
        org_id: string | null;
        org_name: string | null;
        training_id: string | null;
        training_type: string | null;
        completed_at: Date | string | null;
        expires_at: Date | string | null;
        revoked_reason: string | null;
      };

      const rows = await db.execute<RawPractitionerRow>(sql`
        SELECT
          l.id,
          l.app_user_id,
          u.display_name,
          u.email,
          l.certificate_code,
          l.status,
          l.org_id,
          orig.name AS org_name,
          l.training_id,
          t.type AS training_type,
          l.completed_at,
          l.expires_at,
          l.revoked_reason
        FROM training_license l
        LEFT JOIN app_user u ON u.id = l.app_user_id
        LEFT JOIN org orig ON orig.id = l.org_id
        LEFT JOIN training t ON t.id = l.training_id
        ORDER BY l.expires_at DESC NULLS LAST, l.id ASC
      `);

      const userIds = [...new Set(rows.flatMap((r) => (r.app_user_id ? [r.app_user_id] : [])))];
      const membershipsByUser = new Map<string, PractitionerOrgMembership[]>();

      if (userIds.length > 0) {
        const idList = sql.join(
          userIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const memberRows = await db.execute<{
          user_id: string;
          org_id: string;
          org_name: string | null;
          role: string;
        }>(sql`
          SELECT
            m.user_id,
            m.org_id,
            o.name AS org_name,
            m.role
          FROM org_membership m
          INNER JOIN org o ON o.id = m.org_id
          WHERE m.user_id IN (${idList})
            AND m.deleted_at IS NULL
            AND o.deleted_at IS NULL
          ORDER BY o.name ASC, m.id ASC
        `);

        for (const m of memberRows) {
          let list = membershipsByUser.get(m.user_id);
          if (!list) {
            list = [];
            membershipsByUser.set(m.user_id, list);
          }
          if (!list.some((existing) => existing.id === m.org_id)) {
            list.push({
              id: m.org_id,
              name: m.org_name ?? "",
              role: m.role,
            });
          }
        }
      }

      const out: PractitionerView[] = [];
      for (const r of rows) {
        const expiresAt = toIsoOrNull(r.expires_at);
        const computed = computePractitionerStatus(
          { status: r.status, expires_at: expiresAt },
          now,
        );
        if (!matchesPractitionerFilter(computed.computed_status, status)) continue;

        const orgs = r.app_user_id ? (membershipsByUser.get(r.app_user_id) ?? []) : [];
        const displayName = r.display_name ?? null;
        const email = r.email ?? null;
        out.push({
          id: r.id,
          app_user_id: r.app_user_id ?? null,
          display_name: displayName,
          email,
          user_name: displayName?.trim() || email || "Practitioner",
          user_email: email,
          certificate_code: r.certificate_code ?? null,
          status: computed.status,
          computed_status: computed.computed_status,
          days_remaining: computed.days_remaining,
          days_until_expiry: computed.days_remaining,
          org_id: r.org_id ?? null,
          org_name: r.org_name ?? null,
          org_names: orgs.map((o) => o.name).filter(Boolean),
          orgs,
          training_id: r.training_id ?? null,
          training_type: r.training_type ?? null,
          completed_at: toIsoOrNull(r.completed_at),
          expires_at: expiresAt,
          revoked_reason: r.revoked_reason ?? null,
        });
      }
      return out;
    },

    async bulkPractitioners({ licenseIds, action, extendDays, reason, now }) {
      if (!licenseIds.length) {
        return {
          action,
          updated_count: 0,
          renewed_count: 0,
          revoked_count: 0,
          licenses: [],
        };
      }

      return db.transaction(async (tx) => {
        const idList = sql.join(
          licenseIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        );
        const existing = await tx.execute<{
          id: string;
          app_user_id: string | null;
          status: string | null;
          expires_at: Date | string | null;
          revoked_reason: string | null;
        }>(sql`
          SELECT id, app_user_id, status, expires_at, revoked_reason
          FROM training_license
          WHERE id IN (${idList})
          ORDER BY id ASC
        `);

        const updated: BulkPractitionersResult["licenses"] = [];
        const nowMs = now.getTime();

        for (const row of existing) {
          if (action === "renew_1y") {
            const curExp = parseIso(toIsoOrNull(row.expires_at));
            const baseMs = curExp && curExp.getTime() > nowMs ? curExp.getTime() : nowMs;
            const nextExpiresIso = new Date(baseMs + extendDays * DAY_MS).toISOString();
            await tx.execute(sql`
              UPDATE training_license
              SET status = 'active',
                  expires_at = ${nextExpiresIso}::timestamptz,
                  revoked_reason = NULL
              WHERE id = ${row.id}::uuid
            `);
            updated.push({
              id: row.id,
              app_user_id: row.app_user_id ?? null,
              status: "active",
              expires_at: nextExpiresIso,
              revoked_reason: null,
            });
          } else {
            await tx.execute(sql`
              UPDATE training_license
              SET status = 'revoked',
                  revoked_reason = ${reason}
              WHERE id = ${row.id}::uuid
            `);
            updated.push({
              id: row.id,
              app_user_id: row.app_user_id ?? null,
              status: "revoked",
              expires_at: toIsoOrNull(row.expires_at),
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
      });
    },

    async getMetrics(now) {
      const nowIso = now.toISOString();
      const soonIso = new Date(now.getTime() + EXPIRING_SOON_DAYS * DAY_MS).toISOString();
      const year = now.getUTCFullYear();
      const yearStartIso = new Date(Date.UTC(year, 0, 1)).toISOString();
      const nextYearStartIso = new Date(Date.UTC(year + 1, 0, 1)).toISOString();
      const months = lastTwelveMonthsUtc(now);
      const firstMonthStartIso = `${months[0]}-01T00:00:00.000Z`;

      const [licenseStats, trainingStats, sessionStats, monthlyLicences, monthlySessions] =
        await Promise.all([
          db.execute<{
            active_practitioners: number;
            expiring_60d: number;
            expired_count: number;
            issued_ytd: number;
          }>(sql`
            SELECT
              COUNT(*) FILTER (
                WHERE COALESCE(status, 'active') = 'active'
                  AND expires_at IS NOT NULL
                  AND expires_at > ${nowIso}::timestamptz
              )::int AS active_practitioners,
              COUNT(*) FILTER (
                WHERE COALESCE(status, 'active') = 'active'
                  AND expires_at IS NOT NULL
                  AND expires_at > ${nowIso}::timestamptz
                  AND expires_at <= ${soonIso}::timestamptz
              )::int AS expiring_60d,
              COUNT(*) FILTER (
                WHERE status = 'expired'
                   OR (
                     COALESCE(status, 'active') = 'active'
                     AND (expires_at IS NULL OR expires_at <= ${nowIso}::timestamptz)
                   )
              )::int AS expired_count,
              COUNT(*) FILTER (
                WHERE COALESCE(status, 'active') <> 'revoked'
                  AND COALESCE(completed_at, created_at) >= ${yearStartIso}::timestamptz
                  AND COALESCE(completed_at, created_at) < ${nextYearStartIso}::timestamptz
              )::int AS issued_ytd
            FROM training_license
          `),
          db.execute<{ open_requests: number; completed_trainings_ytd: number }>(sql`
            SELECT
              COUNT(*) FILTER (WHERE status = 'requested')::int AS open_requests,
              COUNT(*) FILTER (
                WHERE status = 'completed'
                  AND COALESCE(scheduled_at, updated_at, created_at) >= ${yearStartIso}::timestamptz
                  AND COALESCE(scheduled_at, updated_at, created_at) < ${nextYearStartIso}::timestamptz
              )::int AS completed_trainings_ytd
            FROM training
          `),
          db.execute<{ upcoming_sessions: number }>(sql`
            SELECT
              COUNT(*) FILTER (
                WHERE starts_at >= ${nowIso}::timestamptz
                  AND status <> 'cancelled'
              )::int AS upcoming_sessions
            FROM training_session
          `),
          db.execute<{ month: string; n: number }>(sql`
            SELECT
              TO_CHAR(DATE_TRUNC('month', COALESCE(completed_at, created_at) AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM training_license
            WHERE COALESCE(completed_at, created_at) >= ${firstMonthStartIso}::timestamptz
              AND COALESCE(status, 'active') <> 'revoked'
            GROUP BY 1
          `),
          db.execute<{ month: string; n: number }>(sql`
            SELECT
              TO_CHAR(DATE_TRUNC('month', starts_at AT TIME ZONE 'UTC'), 'YYYY-MM') AS month,
              COUNT(*)::int AS n
            FROM training_session
            WHERE starts_at >= ${firstMonthStartIso}::timestamptz
              AND (status = 'completed' OR (status <> 'cancelled' AND starts_at <= ${nowIso}::timestamptz))
            GROUP BY 1
          `),
        ]);

      const licByMonth = new Map(monthlyLicences.map((r) => [r.month, Number(r.n)]));
      const sessByMonth = new Map(monthlySessions.map((r) => [r.month, Number(r.n)]));

      const monthly_completions: MonthlyCompletionPoint[] = months.map((month) => {
        const licencesIssued = licByMonth.get(month) ?? 0;
        const sessionsHeld = sessByMonth.get(month) ?? 0;
        return {
          month,
          licences_issued: licencesIssued,
          issued: licencesIssued,
          sessions_held: sessionsHeld,
        };
      });

      const ls = licenseStats[0];
      const ts = trainingStats[0];
      const ss = sessionStats[0];

      return {
        active_practitioners: Number(ls?.active_practitioners ?? 0),
        expiring_60d: Number(ls?.expiring_60d ?? 0),
        expired_count: Number(ls?.expired_count ?? 0),
        open_requests: Number(ts?.open_requests ?? 0),
        upcoming_sessions: Number(ss?.upcoming_sessions ?? 0),
        completed_trainings_ytd: Number(ts?.completed_trainings_ytd ?? 0),
        issued_ytd: Number(ls?.issued_ytd ?? 0),
        monthly_completions,
        monthly_issued: monthly_completions,
      };
    },

    async getPublicCertificateByCode(code, now) {
      const normalized = code.trim();
      if (!normalized || normalized.length > 64) return null;

      type RawCertRow = {
        certificate_code: string;
        status: string | null;
        display_name: string | null;
        org_name: string | null;
        training_type: string | null;
        offering_title: string | null;
        completed_at: Date | string | null;
        expires_at: Date | string | null;
      };

      const rows = await db.execute<RawCertRow>(sql`
        SELECT
          l.certificate_code,
          l.status,
          u.display_name,
          orig.name AS org_name,
          t.type AS training_type,
          o.name AS offering_title,
          l.completed_at,
          l.expires_at
        FROM training_license l
        LEFT JOIN app_user u ON u.id = l.app_user_id
        LEFT JOIN org orig ON orig.id = l.org_id
        LEFT JOIN training t ON t.id = l.training_id
        LEFT JOIN training_offering o ON o.slug = t.type
        WHERE UPPER(l.certificate_code) = UPPER(${normalized})
        LIMIT 1
      `);

      const row = rows[0];
      if (!row) return null;

      const toIso = (value: Date | string | null): string | null => {
        if (!value) return null;
        const d = value instanceof Date ? value : new Date(value);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      };

      const issuedAt = toIso(row.completed_at);
      const expiresAt = toIso(row.expires_at);
      const rawStatus = (row.status ?? "active").toLowerCase();
      const isExpired = expiresAt !== null && new Date(expiresAt).getTime() <= now.getTime();
      const status: PublicCertificateView["status"] =
        rawStatus === "revoked" ? "revoked" : isExpired ? "expired" : "active";

      const fallbackTitle = row.training_type
        ? row.training_type
            .replace(/[_-]+/g, " ")
            .replace(/\b\w/g, (ch) => ch.toUpperCase())
        : "Certified dembrane practitioner";

      return {
        certificate_code: row.certificate_code,
        status,
        valid: status === "active",
        practitioner_name: row.display_name ?? null,
        training_title: row.offering_title ?? fallbackTitle,
        org_name: row.org_name ?? null,
        issued_at: issuedAt,
        expires_at: expiresAt,
        revoked_at: null,
      };
    },
  };
}
