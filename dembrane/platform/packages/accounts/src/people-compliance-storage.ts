import { BadRequestError, NotFoundError, newId } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { storedAs } from "@dembrane/support";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";

const {
  app_user,
  auth_user,
  directus_users,
  org,
  org_membership,
  workspace,
  workspace_membership,
  account_room_person,
  account_deal,
  account_document,
  account_signature,
  account_task,
  account_compliance_record,
  training_license,
  training_attendance,
  training_session,
  support_ticket,
  model_response_feedback,
} = schema;

export const COMPLIANCE_FRAMEWORKS = [
  "dpa",
  "gibit",
  "dpia",
  "ai_act",
  "bio_iso27001",
  "data_residency",
  "subprocessor_notice",
] as const;

export type ComplianceFramework = (typeof COMPLIANCE_FRAMEWORKS)[number];

export const COMPLIANCE_STATUSES = [
  "not_started",
  "in_review",
  "active",
  "expiring",
  "expired",
  "waived",
] as const;

export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export type PersonKind = "app_user" | "crm_contact";

export interface PersonOrgSummary {
  readonly org_id: string;
  readonly org_name: string;
  readonly role: string;
}

export interface PersonDirectoryItem {
  readonly person_id: string;
  readonly app_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string;
  readonly kind: PersonKind;
  readonly organisations: readonly PersonOrgSummary[];
  readonly active_certifications_count: number;
  readonly open_tickets_count: number;
  readonly signed_documents_count: number;
  readonly created_at: string | null;
}

export interface PersonDirectoryFilter {
  readonly q?: string;
  readonly kind?: PersonKind;
  readonly orgId?: string;
}

export interface PersonSummary {
  readonly person_id: string;
  readonly app_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string;
  readonly kind: PersonKind;
  readonly created_at: string | null;
}

export interface PersonOrganisationDetail {
  readonly org_id: string;
  readonly org_name: string;
  readonly account_stage: string | null;
  readonly role: string;
  readonly source: "org_membership" | "room_person";
  readonly labels: readonly string[];
  readonly other: string | null;
  readonly access_granted_at: string | null;
  readonly created_at: string | null;
}

export interface PersonWorkspaceDetail {
  readonly workspace_id: string;
  readonly workspace_name: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly role: string;
  readonly created_at: string | null;
}

export interface PersonLicenseDetail {
  readonly id: string;
  readonly status: string | null;
  readonly certificate_code: string | null;
  readonly completed_at: string | null;
  readonly expires_at: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly training_id: string | null;
  readonly created_at: string | null;
}

export interface PersonAttendanceDetail {
  readonly id: string;
  readonly session_id: string;
  readonly session_title: string | null;
  readonly starts_at: string | null;
  readonly ends_at: string | null;
  readonly status: string;
  readonly attended_at: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly license_id: string | null;
  readonly notes: string | null;
}

export interface PersonDealDetail {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly name: string;
  readonly kind: string;
  readonly stage: string;
  readonly expected_value_cents: number | null;
  readonly expected_close_date: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface PersonSignatureDetail {
  readonly id: string;
  readonly document_id: string;
  readonly document_title: string | null;
  readonly document_kind: string | null;
  readonly org_id: string;
  readonly org_name: string | null;
  readonly typed_name: string;
  readonly typed_role: string | null;
  readonly email: string;
  readonly method: string;
  readonly signed_at: string;
}

export interface PersonTaskDetail {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string | null;
  readonly document_id: string | null;
  readonly code: string | null;
  readonly title: string | null;
  readonly kind: string;
  readonly status: string;
  readonly due_on: string | null;
  readonly submitted_at: string | null;
  readonly created_at: string;
}

export interface PersonSupportTicketDetail {
  readonly id: string;
  readonly number: number | null;
  readonly subject: string;
  readonly status: string;
  readonly kind: string;
  readonly scope: string;
  readonly priority: string;
  readonly category: string | null;
  readonly org_id: string | null;
  readonly org_name: string | null;
  readonly workspace_id: string | null;
  readonly requester_user_id: string | null;
  readonly requester_email: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  readonly resolved_at: string | null;
}

export interface PersonResponseFeedbackDetail {
  readonly id: string;
  readonly project_id: string | null;
  readonly rating: string;
  readonly reason: string | null;
  readonly comment: string | null;
  readonly chat_mode: string | null;
  readonly target_type: string;
  readonly target_id: string;
  readonly triage_status: string;
  readonly linked_ticket_id: string | null;
  readonly date_created: string | null;
}

export interface Person360 {
  readonly person: PersonSummary;
  readonly organisations: readonly PersonOrganisationDetail[];
  readonly workspaces: readonly PersonWorkspaceDetail[];
  readonly certifications: {
    readonly licenses: readonly PersonLicenseDetail[];
    readonly attendances: readonly PersonAttendanceDetail[];
  };
  readonly deals_and_documents: {
    readonly deals: readonly PersonDealDetail[];
    readonly signatures: readonly PersonSignatureDetail[];
    readonly tasks: readonly PersonTaskDetail[];
  };
  readonly support_tickets: readonly PersonSupportTicketDetail[];
  readonly response_feedback: readonly PersonResponseFeedbackDetail[];
}

export interface ComplianceDocumentLink {
  readonly id: string;
  readonly title: string;
  readonly kind: string;
  readonly reference?: string | null;
  readonly status?: string | null;
  readonly signed_at: string | null;
}

export interface ComplianceRecordItem {
  readonly id: string | null;
  readonly org_id: string;
  readonly org_name: string;
  readonly framework: ComplianceFramework;
  readonly status: ComplianceStatus;
  readonly document_id: string | null;
  readonly document: ComplianceDocumentLink | null;
  readonly evidence_document_id: string | null;
  readonly evidence_document_title: string | null;
  readonly evidence_document_reference: string | null;
  readonly evidence_document_status: string | null;
  readonly evidence_url: string | null;
  readonly external_url: string | null;
  readonly owner_email: string | null;
  readonly effective_at: string | null;
  readonly expires_at: string | null;
  readonly notes: string | null;
  readonly updated_by: string | null;
  readonly updated_at: string | null;
  readonly auto_detected: boolean;
}

export interface ComplianceSummary {
  readonly total: number;
  readonly by_framework: Record<ComplianceFramework, number>;
  readonly by_status: Record<ComplianceStatus, number>;
}

export interface ComplianceListFilter {
  readonly orgId?: string;
  readonly framework?: ComplianceFramework;
  readonly status?: ComplianceStatus;
}

export interface UpsertComplianceInput {
  readonly org_id: string;
  readonly framework: ComplianceFramework;
  readonly status: ComplianceStatus;
  readonly document_id?: string | null;
  readonly external_url?: string | null;
  readonly owner_email?: string | null;
  readonly effective_at?: string | null;
  readonly expires_at?: string | null;
  readonly notes?: string | null;
  readonly updated_by: string | null;
  readonly now: Date;
}

export interface OrgSummaryRow {
  readonly id: string;
  readonly name: string;
}

export interface PeopleComplianceStorage {
  listPeople(filter: PersonDirectoryFilter, now: Date): Promise<PersonDirectoryItem[]>;
  getPerson360(target: ParsedPersonId): Promise<Person360 | null>;
  getLiveOrg(orgId: string): Promise<OrgSummaryRow | null>;
  listComplianceRecords(filter: ComplianceListFilter): Promise<ComplianceRecordItem[]>;
  listOrgComplianceRecords(orgId: string): Promise<ComplianceRecordItem[]>;
  listOrgDocuments?(orgId: string): Promise<ComplianceDocumentLink[]>;
  findLatestSignedDpa(orgId: string): Promise<ComplianceDocumentLink | null>;
  upsertComplianceRecord(input: UpsertComplianceInput): Promise<ComplianceRecordItem>;
}

export type ParsedPersonId =
  | { readonly kind: "app_user"; readonly id: string }
  | { readonly kind: "room"; readonly id: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePersonId(raw: string): ParsedPersonId | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith("room:")) {
    const id = trimmed.slice(5);
    return UUID_RE.test(id) ? { kind: "room", id } : null;
  }
  return UUID_RE.test(trimmed) ? { kind: "app_user", id: trimmed } : null;
}

export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** ISO 8601 always: raw Postgres text ("2026-09-28 09:00:00+00") is Invalid Date in Safari. */
function toIso(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function isFramework(value: string): value is ComplianceFramework {
  return (COMPLIANCE_FRAMEWORKS as readonly string[]).includes(value);
}

function isComplianceStatus(value: string): value is ComplianceStatus {
  return (COMPLIANCE_STATUSES as readonly string[]).includes(value);
}

export function roomRoleLabel(labels: readonly string[], other: string | null): string {
  const parts = [...labels];
  if (other?.trim()) parts.push(other.trim());
  return parts.length > 0 ? parts.join(", ") : "stakeholder";
}

export function summarizeCompliance(records: readonly ComplianceRecordItem[]): ComplianceSummary {
  const byFramework = Object.fromEntries(COMPLIANCE_FRAMEWORKS.map((fw) => [fw, 0])) as Record<
    ComplianceFramework,
    number
  >;
  const byStatus = Object.fromEntries(COMPLIANCE_STATUSES.map((st) => [st, 0])) as Record<
    ComplianceStatus,
    number
  >;

  for (const r of records) {
    if (isFramework(r.framework)) byFramework[r.framework]++;
    if (isComplianceStatus(r.status)) byStatus[r.status]++;
  }

  return {
    total: records.length,
    by_framework: byFramework,
    by_status: byStatus,
  };
}

/**
 * Produces the canonical 7-framework compliance matrix for one organisation, merging stored
 * rows with an auto-detected signed DPA from `account_document` when no manual `dpa` row exists.
 */
export function mergeOrgComplianceMatrix(
  orgInfo: OrgSummaryRow,
  stored: readonly ComplianceRecordItem[],
  signedDpa: ComplianceDocumentLink | null,
): ComplianceRecordItem[] {
  const byFramework = new Map<ComplianceFramework, ComplianceRecordItem>();
  for (const row of stored) {
    if (!byFramework.has(row.framework)) {
      byFramework.set(row.framework, row);
    }
  }

  return COMPLIANCE_FRAMEWORKS.map((framework): ComplianceRecordItem => {
    const existing = byFramework.get(framework);
    if (existing) return existing;

    if (framework === "dpa" && signedDpa) {
      const normalizedDoc: ComplianceDocumentLink = {
        id: signedDpa.id,
        title: signedDpa.title,
        kind: signedDpa.kind,
        reference: signedDpa.reference ?? null,
        status: signedDpa.status ?? "signed",
        signed_at: signedDpa.signed_at,
      };
      return {
        id: null,
        org_id: orgInfo.id,
        org_name: orgInfo.name,
        framework: "dpa",
        status: "active",
        document_id: signedDpa.id,
        document: normalizedDoc,
        evidence_document_id: signedDpa.id,
        evidence_document_title: signedDpa.title,
        evidence_document_reference: signedDpa.reference ?? null,
        evidence_document_status: signedDpa.status ?? "signed",
        evidence_url: null,
        external_url: null,
        owner_email: null,
        effective_at: signedDpa.signed_at,
        expires_at: null,
        notes: null,
        updated_by: null,
        updated_at: signedDpa.signed_at,
        auto_detected: true,
      };
    }

    return {
      id: null,
      org_id: orgInfo.id,
      org_name: orgInfo.name,
      framework,
      status: "not_started",
      document_id: null,
      document: null,
      evidence_document_id: null,
      evidence_document_title: null,
      evidence_document_reference: null,
      evidence_document_status: null,
      evidence_url: null,
      external_url: null,
      owner_email: null,
      effective_at: null,
      expires_at: null,
      notes: null,
      updated_by: null,
      updated_at: null,
      auto_detected: false,
    };
  });
}

export interface SignedDpaCandidateRow {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly title: string;
  readonly kind: string;
  readonly reference?: string | null;
  readonly status?: string | null;
  readonly signed_at: string | null;
  readonly updated_at: string | null;
}

/**
 * Merges cross-organisation manual compliance rows with auto-detected signed DPAs,
 * deduplicating manual `(org_id, framework)` rows and multiple historical signed DPAs
 * per `org_id` (ordered by `updated_at` DESC) so an org emits at most 1 `dpa` row and
 * never inflates `summary` counts.
 */
export function mergeCrossOrgComplianceRecords(
  manualRows: readonly ComplianceRecordItem[],
  signedDpaDocs: readonly SignedDpaCandidateRow[],
  filter: ComplianceListFilter = {},
): ComplianceRecordItem[] {
  const manualByOrgFramework = new Map<string, ComplianceRecordItem>();
  const orgsWithManualDpa = new Set<string>();

  const sortedManual = [...manualRows].sort((a, b) =>
    (b.updated_at ?? "").localeCompare(a.updated_at ?? ""),
  );
  for (const row of sortedManual) {
    if (filter.orgId && row.org_id !== filter.orgId) continue;
    if (row.framework === "dpa") {
      orgsWithManualDpa.add(row.org_id);
    }
    const key = `${row.org_id}:${row.framework}`;
    if (!manualByOrgFramework.has(key)) {
      manualByOrgFramework.set(key, row);
    }
  }

  const results: ComplianceRecordItem[] = [];
  for (const row of manualByOrgFramework.values()) {
    if (filter.framework && row.framework !== filter.framework) continue;
    if (filter.status && row.status !== filter.status) continue;
    results.push(row);
  }

  const includeAutoDpa =
    (!filter.framework || filter.framework === "dpa") &&
    (!filter.status || filter.status === "active");

  if (includeAutoDpa) {
    const latestDpaByOrg = new Map<string, SignedDpaCandidateRow>();
    const sortedDocs = [...signedDpaDocs].sort((a, b) => {
      const ua = a.updated_at ?? a.signed_at ?? "";
      const ub = b.updated_at ?? b.signed_at ?? "";
      return (
        ub.localeCompare(ua) ||
        (b.signed_at ?? "").localeCompare(a.signed_at ?? "") ||
        b.id.localeCompare(a.id)
      );
    });

    for (const doc of sortedDocs) {
      if (filter.orgId && doc.org_id !== filter.orgId) continue;
      if (orgsWithManualDpa.has(doc.org_id)) continue;
      if (!latestDpaByOrg.has(doc.org_id)) {
        latestDpaByOrg.set(doc.org_id, doc);
      }
    }

    for (const doc of latestDpaByOrg.values()) {
      results.push({
        id: null,
        org_id: doc.org_id,
        org_name: doc.org_name,
        framework: "dpa",
        status: "active",
        document_id: doc.id,
        document: {
          id: doc.id,
          title: doc.title,
          kind: doc.kind,
          reference: doc.reference ?? null,
          status: doc.status ?? "signed",
          signed_at: doc.signed_at,
        },
        evidence_document_id: doc.id,
        evidence_document_title: doc.title,
        evidence_document_reference: doc.reference ?? null,
        evidence_document_status: doc.status ?? "signed",
        evidence_url: null,
        external_url: null,
        owner_email: null,
        effective_at: doc.signed_at,
        expires_at: null,
        notes: null,
        updated_by: null,
        updated_at: doc.signed_at ?? doc.updated_at,
        auto_detected: true,
      });
    }
  }

  results.sort(
    (a, b) =>
      a.org_name.localeCompare(b.org_name) ||
      a.org_id.localeCompare(b.org_id) ||
      a.framework.localeCompare(b.framework),
  );
  return results;
}

function ticketContextEmail(context: unknown): string {
  if (!context || typeof context !== "object") return "";
  const rec = context as Record<string, unknown>;
  const raw =
    typeof rec.requester_email === "string"
      ? rec.requester_email
      : typeof rec.email === "string"
        ? rec.email
        : "";
  return normalizeEmail(raw);
}

const RESOLVED_STATUSES = new Set<string>(storedAs("resolved"));

function isActiveLicense(status: string | null, expiresAt: string | null, now: Date): boolean {
  if (status !== "active") return false;
  if (!expiresAt) return true;
  const ms = Date.parse(expiresAt);
  return Number.isNaN(ms) || ms > now.getTime();
}

export interface DirectoryAppUserRow {
  readonly id: string;
  readonly directus_user_id: string | null;
  readonly display_name: string | null;
  readonly email: string;
  readonly created_at: string | null;
}

export interface DirectoryRoomPersonRow {
  readonly id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly app_user_id: string | null;
  readonly email: string;
  readonly name: string;
  readonly labels: readonly string[];
  readonly other: string | null;
  readonly created_at: string | null;
}

export interface DirectoryOrgMembershipRow {
  readonly user_id: string;
  readonly org_id: string;
  readonly org_name: string;
  readonly role: string;
}

export interface DirectoryLicenseRow {
  readonly app_user_id: string | null;
  readonly status: string | null;
  readonly expires_at: string | null;
}

export interface DirectoryTicketRow {
  readonly id: string;
  readonly status: string;
  readonly kind: string;
  readonly requester_user_id: string | null;
  readonly requester_email: string;
}

export interface DirectorySignatureRow {
  readonly document_id: string;
  readonly signer_user_id: string | null;
  readonly email: string;
  readonly method: string;
}

export interface DirectoryFacts {
  readonly appUsers: readonly DirectoryAppUserRow[];
  readonly roomPeople: readonly DirectoryRoomPersonRow[];
  readonly orgMemberships: readonly DirectoryOrgMembershipRow[];
  readonly licenses: readonly DirectoryLicenseRow[];
  readonly tickets: readonly DirectoryTicketRow[];
  readonly signatures: readonly DirectorySignatureRow[];
}

/**
 * Builds the deduplicated unified People directory across `app_user` and `account_room_person`.
 * Exported as a pure function so unit tests can verify deduplication and counting directly.
 */
export function assemblePeopleDirectory(
  facts: DirectoryFacts,
  filter: PersonDirectoryFilter,
  now: Date,
): PersonDirectoryItem[] {
  interface Bucket {
    person_id: string;
    app_user_id: string | null;
    directus_user_id: string | null;
    display_name: string | null;
    email: string;
    kind: PersonKind;
    created_at: string | null;
    orgs: Map<string, PersonOrgSummary>;
    activeCerts: number;
    openTicketIds: Set<string>;
    signedDocIds: Set<string>;
  }

  const byKey = new Map<string, Bucket>();
  const byAppUserId = new Map<string, Bucket>();
  const byDirectusUserId = new Map<string, Bucket>();

  // 1. Seed all app_user rows first so app_user always wins deduplication by lowercase email.
  for (const u of facts.appUsers) {
    const email = normalizeEmail(u.email);
    const key = email ? `email:${email}` : `user:${u.id}`;
    const existing = byKey.get(key);
    if (existing) {
      byAppUserId.set(u.id, existing);
      if (u.directus_user_id) byDirectusUserId.set(u.directus_user_id, existing);
      if (!existing.display_name && u.display_name) existing.display_name = u.display_name;
      continue;
    }
    const bucket: Bucket = {
      person_id: u.id,
      app_user_id: u.id,
      directus_user_id: u.directus_user_id,
      display_name: u.display_name,
      email,
      kind: "app_user",
      created_at: toIso(u.created_at),
      orgs: new Map(),
      activeCerts: 0,
      openTicketIds: new Set(),
      signedDocIds: new Set(),
    };
    byKey.set(key, bucket);
    byAppUserId.set(u.id, bucket);
    if (u.directus_user_id) byDirectusUserId.set(u.directus_user_id, bucket);
  }

  // 2. Attach org memberships to app_user buckets.
  for (const m of facts.orgMemberships) {
    const bucket = byAppUserId.get(m.user_id);
    if (!bucket) continue;
    bucket.orgs.set(m.org_id, {
      org_id: m.org_id,
      org_name: m.org_name,
      role: m.role,
    });
  }

  // 3. Merge account_room_person rows (attach to matching app_user or create crm_contact).
  for (const rp of facts.roomPeople) {
    const email = normalizeEmail(rp.email);
    const key = email ? `email:${email}` : `room:${rp.id}`;
    let bucket = (rp.app_user_id ? byAppUserId.get(rp.app_user_id) : undefined) ?? byKey.get(key);

    if (!bucket) {
      bucket = {
        person_id: `room:${rp.id}`,
        app_user_id: null,
        directus_user_id: null,
        display_name: rp.name.trim() || null,
        email,
        kind: "crm_contact",
        created_at: rp.created_at,
        orgs: new Map(),
        activeCerts: 0,
        openTicketIds: new Set(),
        signedDocIds: new Set(),
      };
      byKey.set(key, bucket);
    } else {
      if (!bucket.display_name && rp.name.trim()) bucket.display_name = rp.name.trim();
      if (
        bucket.kind === "crm_contact" &&
        rp.created_at &&
        (!bucket.created_at || rp.created_at < bucket.created_at)
      ) {
        bucket.created_at = rp.created_at;
      }
    }

    if (!bucket.orgs.has(rp.org_id)) {
      bucket.orgs.set(rp.org_id, {
        org_id: rp.org_id,
        org_name: rp.org_name,
        role: roomRoleLabel(rp.labels, rp.other),
      });
    }
  }

  // 4. Count active training licenses per app_user.
  for (const lic of facts.licenses) {
    if (!lic.app_user_id) continue;
    if (!isActiveLicense(lic.status, lic.expires_at, now)) continue;
    const bucket = byAppUserId.get(lic.app_user_id);
    if (bucket) bucket.activeCerts++;
  }

  // 5. Count open support tickets matched by requester_user_id or requester_email.
  for (const t of facts.tickets) {
    if (t.kind === "internal" || RESOLVED_STATUSES.has(t.status)) continue;
    const matched = new Set<Bucket>();
    if (t.requester_user_id) {
      const byDirectus = byDirectusUserId.get(t.requester_user_id);
      if (byDirectus) matched.add(byDirectus);
      const byApp = byAppUserId.get(t.requester_user_id);
      if (byApp) matched.add(byApp);
    }
    const email = normalizeEmail(t.requester_email);
    if (email) {
      const byEmail = byKey.get(`email:${email}`);
      if (byEmail) matched.add(byEmail);
    }
    for (const bucket of matched) {
      bucket.openTicketIds.add(t.id);
    }
  }

  // 6. Count signed documents matched by signer_user_id or signer email (excluding dembrane presigns).
  for (const sig of facts.signatures) {
    if (sig.method === "presigned") continue;
    const matched = new Set<Bucket>();
    if (sig.signer_user_id) {
      const byDirectus = byDirectusUserId.get(sig.signer_user_id);
      if (byDirectus) matched.add(byDirectus);
      const byApp = byAppUserId.get(sig.signer_user_id);
      if (byApp) matched.add(byApp);
    }
    const email = normalizeEmail(sig.email);
    if (email) {
      const byEmail = byKey.get(`email:${email}`);
      if (byEmail) matched.add(byEmail);
    }
    for (const bucket of matched) {
      bucket.signedDocIds.add(sig.document_id);
    }
  }

  const needle = (filter.q ?? "").trim().toLowerCase();
  const results: PersonDirectoryItem[] = [];

  for (const bucket of byKey.values()) {
    if (filter.kind && bucket.kind !== filter.kind) continue;
    const organisations = [...bucket.orgs.values()].sort((a, b) =>
      a.org_name.localeCompare(b.org_name),
    );
    if (filter.orgId && !organisations.some((o) => o.org_id === filter.orgId)) continue;
    if (needle) {
      const hay = [bucket.display_name ?? "", bucket.email, ...organisations.map((o) => o.org_name)]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(needle)) continue;
    }

    results.push({
      person_id: bucket.person_id,
      app_user_id: bucket.app_user_id,
      display_name: bucket.display_name,
      email: bucket.email,
      kind: bucket.kind,
      organisations,
      active_certifications_count: bucket.activeCerts,
      open_tickets_count: bucket.openTicketIds.size,
      signed_documents_count: bucket.signedDocIds.size,
      created_at: bucket.created_at,
    });
  }

  results.sort((a, b) => {
    const left = (a.display_name ?? a.email).toLowerCase();
    const right = (b.display_name ?? b.email).toLowerCase();
    return left.localeCompare(right) || a.person_id.localeCompare(b.person_id);
  });

  return results;
}

function mapComplianceRow(row: {
  id: string;
  orgId: string;
  orgName: string;
  framework: string;
  status: string;
  documentId: string | null;
  docTitle: string | null;
  docKind: string | null;
  docReference: string | null;
  docStatus: string | null;
  docSignedAt: Date | null;
  externalUrl: string | null;
  ownerEmail: string | null;
  effectiveAt: Date | null;
  expiresAt: Date | null;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: Date;
}): ComplianceRecordItem {
  const framework: ComplianceFramework = isFramework(row.framework) ? row.framework : "dpa";
  const status: ComplianceStatus = isComplianceStatus(row.status) ? row.status : "not_started";
  return {
    id: row.id,
    org_id: row.orgId,
    org_name: row.orgName,
    framework,
    status,
    document_id: row.documentId,
    document: row.documentId
      ? {
          id: row.documentId,
          title: row.docTitle ?? "",
          kind: row.docKind ?? "other",
          reference: row.docReference ?? null,
          status: row.docStatus ?? null,
          signed_at: toIso(row.docSignedAt),
        }
      : null,
    evidence_document_id: row.documentId,
    evidence_document_title: row.docTitle ?? null,
    evidence_document_reference: row.docReference ?? null,
    evidence_document_status: row.docStatus ?? null,
    evidence_url: row.externalUrl,
    external_url: row.externalUrl,
    owner_email: row.ownerEmail,
    effective_at: toIso(row.effectiveAt),
    expires_at: toIso(row.expiresAt),
    notes: row.notes,
    updated_by: row.updatedBy,
    updated_at: toIso(row.updatedAt),
    auto_detected: false,
  };
}

export function peopleComplianceStorage(db: Db): PeopleComplianceStorage {
  const loadComplianceQuery = () =>
    db
      .select({
        id: account_compliance_record.id,
        orgId: account_compliance_record.orgId,
        orgName: org.name,
        framework: account_compliance_record.framework,
        status: account_compliance_record.status,
        documentId: account_compliance_record.documentId,
        docTitle: account_document.title,
        docKind: account_document.kind,
        docReference: account_document.reference,
        docStatus: account_document.status,
        docSignedAt: account_document.signedAt,
        externalUrl: account_compliance_record.externalUrl,
        ownerEmail: account_compliance_record.ownerEmail,
        effectiveAt: account_compliance_record.effectiveAt,
        expiresAt: account_compliance_record.expiresAt,
        notes: account_compliance_record.notes,
        updatedBy: account_compliance_record.updatedBy,
        updatedAt: account_compliance_record.updatedAt,
      })
      .from(account_compliance_record)
      .innerJoin(org, and(eq(org.id, account_compliance_record.orgId), isNull(org.deleted_at)))
      .leftJoin(account_document, eq(account_document.id, account_compliance_record.documentId));

  return {
    async listPeople(filter, now) {
      const [userRows, roomRows, membershipRows, licenseRows, ticketRows, signatureRows] =
        await Promise.all([
          db
            .select({
              id: app_user.id,
              directusUserId: app_user.directus_user_id,
              displayName: app_user.display_name,
              appEmail: app_user.email,
              authEmail: auth_user.email,
              authName: auth_user.name,
              directusEmail: directus_users.email,
              createdAt: app_user.created_at,
            })
            .from(app_user)
            .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
            .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
            .orderBy(asc(app_user.created_at), asc(app_user.id)),

          db
            .select({
              id: account_room_person.id,
              orgId: account_room_person.orgId,
              orgName: org.name,
              appUserId: account_room_person.appUserId,
              email: account_room_person.email,
              name: account_room_person.name,
              labels: account_room_person.labels,
              other: account_room_person.other,
              createdAt: account_room_person.createdAt,
            })
            .from(account_room_person)
            .innerJoin(org, and(eq(org.id, account_room_person.orgId), isNull(org.deleted_at)))
            .orderBy(asc(account_room_person.createdAt), asc(account_room_person.id)),

          db
            .select({
              userId: org_membership.user_id,
              orgId: org_membership.org_id,
              orgName: org.name,
              role: org_membership.role,
            })
            .from(org_membership)
            .innerJoin(org, and(eq(org.id, org_membership.org_id), isNull(org.deleted_at)))
            .where(isNull(org_membership.deleted_at)),

          db
            .select({
              appUserId: training_license.app_user_id,
              status: training_license.status,
              expiresAt: training_license.expires_at,
            })
            .from(training_license),

          db
            .select({
              id: support_ticket.id,
              status: support_ticket.status,
              kind: support_ticket.kind,
              requesterUserId: support_ticket.requesterUserId,
              context: support_ticket.context,
              directusEmail: directus_users.email,
              authEmail: auth_user.email,
            })
            .from(support_ticket)
            .leftJoin(directus_users, eq(directus_users.id, support_ticket.requesterUserId))
            .leftJoin(auth_user, eq(auth_user.id, support_ticket.requesterUserId)),

          db
            .select({
              documentId: account_signature.documentId,
              signerUserId: account_signature.signerUserId,
              email: account_signature.email,
              method: account_signature.method,
            })
            .from(account_signature),
        ]);

      return assemblePeopleDirectory(
        {
          appUsers: userRows.map((u) => ({
            id: u.id,
            directus_user_id: u.directusUserId,
            display_name: u.displayName ?? u.authName ?? null,
            email: normalizeEmail(u.appEmail ?? u.authEmail ?? u.directusEmail),
            created_at: toIso(u.createdAt),
          })),
          roomPeople: roomRows.map((r) => ({
            id: r.id,
            org_id: r.orgId,
            org_name: r.orgName,
            app_user_id: r.appUserId,
            email: normalizeEmail(r.email),
            name: r.name,
            labels: r.labels ?? [],
            other: r.other,
            created_at: toIso(r.createdAt),
          })),
          orgMemberships: membershipRows.map((m) => ({
            user_id: m.userId,
            org_id: m.orgId,
            org_name: m.orgName,
            role: m.role,
          })),
          licenses: licenseRows.map((l) => ({
            app_user_id: l.appUserId,
            status: l.status,
            expires_at: toIso(l.expiresAt),
          })),
          tickets: ticketRows.map((t) => ({
            id: t.id,
            status: t.status,
            kind: t.kind,
            requester_user_id: t.requesterUserId,
            requester_email:
              normalizeEmail(t.directusEmail ?? t.authEmail) || ticketContextEmail(t.context),
          })),
          signatures: signatureRows.map((s) => ({
            document_id: s.documentId,
            signer_user_id: s.signerUserId,
            email: normalizeEmail(s.email),
            method: s.method,
          })),
        },
        filter,
        now,
      );
    },

    async getPerson360(target) {
      let resolvedAppUser: {
        id: string;
        directusUserId: string | null;
        displayName: string | null;
        email: string;
        createdAt: string | null;
      } | null = null;
      let resolvedRoomSeed: {
        id: string;
        email: string;
        name: string;
        createdAt: string | null;
      } | null = null;

      if (target.kind === "app_user") {
        const [u] = await db
          .select({
            id: app_user.id,
            directusUserId: app_user.directus_user_id,
            displayName: app_user.display_name,
            appEmail: app_user.email,
            authEmail: auth_user.email,
            authName: auth_user.name,
            directusEmail: directus_users.email,
            createdAt: app_user.created_at,
          })
          .from(app_user)
          .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
          .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
          .where(eq(app_user.id, target.id))
          .limit(1);
        if (!u) return null;
        resolvedAppUser = {
          id: u.id,
          directusUserId: u.directusUserId,
          displayName: u.displayName ?? u.authName ?? null,
          email: normalizeEmail(u.appEmail ?? u.authEmail ?? u.directusEmail),
          createdAt: toIso(u.createdAt),
        };
      } else {
        const [rp] = await db
          .select({
            id: account_room_person.id,
            appUserId: account_room_person.appUserId,
            email: account_room_person.email,
            name: account_room_person.name,
            createdAt: account_room_person.createdAt,
          })
          .from(account_room_person)
          .where(eq(account_room_person.id, target.id))
          .limit(1);
        if (!rp) return null;
        resolvedRoomSeed = {
          id: rp.id,
          email: normalizeEmail(rp.email),
          name: rp.name,
          createdAt: toIso(rp.createdAt),
        };

        // Upgrade to full app_user if this room contact already has an app account.
        const [linkedUser] = await db
          .select({
            id: app_user.id,
            directusUserId: app_user.directus_user_id,
            displayName: app_user.display_name,
            appEmail: app_user.email,
            authEmail: auth_user.email,
            authName: auth_user.name,
            directusEmail: directus_users.email,
            createdAt: app_user.created_at,
          })
          .from(app_user)
          .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
          .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
          .where(
            rp.appUserId
              ? or(
                  eq(app_user.id, rp.appUserId),
                  sql`lower(coalesce(${app_user.email}, ${auth_user.email}, ${directus_users.email}, '')) = ${resolvedRoomSeed.email}`,
                )
              : sql`lower(coalesce(${app_user.email}, ${auth_user.email}, ${directus_users.email}, '')) = ${resolvedRoomSeed.email}`,
          )
          .limit(1);

        if (linkedUser) {
          resolvedAppUser = {
            id: linkedUser.id,
            directusUserId: linkedUser.directusUserId,
            displayName: linkedUser.displayName ?? linkedUser.authName ?? rp.name ?? null,
            email:
              normalizeEmail(
                linkedUser.appEmail ?? linkedUser.authEmail ?? linkedUser.directusEmail,
              ) || resolvedRoomSeed.email,
            createdAt: toIso(linkedUser.createdAt),
          };
        }
      }

      const email = resolvedAppUser?.email ?? resolvedRoomSeed?.email ?? "";
      const appUserId = resolvedAppUser?.id ?? null;
      const directusUserId = resolvedAppUser?.directusUserId ?? null;
      const userIds = [
        ...new Set([appUserId, directusUserId].filter((v): v is string => Boolean(v))),
      ];

      let person: PersonSummary;
      if (resolvedAppUser) {
        person = {
          person_id: resolvedAppUser.id,
          app_user_id: resolvedAppUser.id,
          display_name: resolvedAppUser.displayName,
          email,
          kind: "app_user",
          created_at: toIso(resolvedAppUser.createdAt),
        };
      } else if (resolvedRoomSeed) {
        person = {
          person_id: `room:${resolvedRoomSeed.id}`,
          app_user_id: null,
          display_name: resolvedRoomSeed.name.trim() || null,
          email,
          kind: "crm_contact",
          created_at: toIso(resolvedRoomSeed.createdAt),
        };
      } else {
        return null;
      }

      const roomConds = [
        ...(appUserId ? [eq(account_room_person.appUserId, appUserId)] : []),
        ...(email ? [sql`lower(${account_room_person.email}) = ${email}`] : []),
        ...(resolvedRoomSeed ? [eq(account_room_person.id, resolvedRoomSeed.id)] : []),
      ];

      const [orgMemberships, roomStakeholders, workspaceRows, licenseRows, attendanceRows] =
        await Promise.all([
          appUserId
            ? db
                .select({
                  orgId: org_membership.org_id,
                  orgName: org.name,
                  accountStage: org.account_stage,
                  role: org_membership.role,
                  createdAt: org_membership.created_at,
                })
                .from(org_membership)
                .innerJoin(org, and(eq(org.id, org_membership.org_id), isNull(org.deleted_at)))
                .where(
                  and(eq(org_membership.user_id, appUserId), isNull(org_membership.deleted_at)),
                )
                .orderBy(asc(org.name))
            : Promise.resolve([]),

          roomConds.length > 0
            ? db
                .select({
                  orgId: account_room_person.orgId,
                  orgName: org.name,
                  accountStage: org.account_stage,
                  labels: account_room_person.labels,
                  other: account_room_person.other,
                  accessGrantedAt: account_room_person.accessGrantedAt,
                  createdAt: account_room_person.createdAt,
                })
                .from(account_room_person)
                .innerJoin(org, and(eq(org.id, account_room_person.orgId), isNull(org.deleted_at)))
                .where(or(...roomConds))
                .orderBy(asc(org.name))
            : Promise.resolve([]),

          appUserId
            ? db
                .select({
                  workspaceId: workspace_membership.workspace_id,
                  workspaceName: workspace.name,
                  orgId: workspace.org_id,
                  orgName: org.name,
                  role: workspace_membership.role,
                  createdAt: workspace_membership.created_at,
                })
                .from(workspace_membership)
                .innerJoin(
                  workspace,
                  and(
                    eq(workspace.id, workspace_membership.workspace_id),
                    isNull(workspace.deleted_at),
                  ),
                )
                .innerJoin(org, and(eq(org.id, workspace.org_id), isNull(org.deleted_at)))
                .where(
                  and(
                    eq(workspace_membership.user_id, appUserId),
                    isNull(workspace_membership.deleted_at),
                  ),
                )
                .orderBy(asc(org.name), asc(workspace.name))
            : Promise.resolve([]),

          appUserId
            ? db
                .select({
                  id: training_license.id,
                  status: training_license.status,
                  certificateCode: training_license.certificate_code,
                  completedAt: training_license.completed_at,
                  expiresAt: training_license.expires_at,
                  orgId: training_license.org_id,
                  orgName: org.name,
                  trainingId: training_license.training_id,
                  createdAt: training_license.created_at,
                })
                .from(training_license)
                .leftJoin(org, eq(org.id, training_license.org_id))
                .where(eq(training_license.app_user_id, appUserId))
                .orderBy(desc(training_license.completed_at), desc(training_license.created_at))
            : Promise.resolve([]),

          appUserId || email
            ? db
                .select({
                  id: training_attendance.id,
                  sessionId: training_attendance.session_id,
                  sessionTitle: training_session.title,
                  startsAt: training_session.starts_at,
                  endsAt: training_session.ends_at,
                  status: training_attendance.status,
                  attendedAt: training_attendance.attended_at,
                  orgId: training_attendance.org_id,
                  orgName: org.name,
                  licenseId: training_attendance.license_id,
                  notes: training_attendance.notes,
                })
                .from(training_attendance)
                .leftJoin(training_session, eq(training_session.id, training_attendance.session_id))
                .leftJoin(org, eq(org.id, training_attendance.org_id))
                .where(
                  appUserId && email
                    ? or(
                        eq(training_attendance.app_user_id, appUserId),
                        sql`lower(${training_attendance.email}) = ${email}`,
                      )
                    : appUserId
                      ? eq(training_attendance.app_user_id, appUserId)
                      : sql`lower(${training_attendance.email}) = ${email}`,
                )
                .orderBy(desc(training_session.starts_at), desc(training_attendance.created_at))
            : Promise.resolve([]),
        ]);

      // Merge org memberships and account_room_person stakeholder roles per org.
      const orgMap = new Map<string, PersonOrganisationDetail>();
      for (const m of orgMemberships) {
        orgMap.set(m.orgId, {
          org_id: m.orgId,
          org_name: m.orgName,
          account_stage: m.accountStage,
          role: m.role,
          source: "org_membership",
          labels: [],
          other: null,
          access_granted_at: null,
          created_at: toIso(m.createdAt),
        });
      }
      for (const rp of roomStakeholders) {
        const existing = orgMap.get(rp.orgId);
        if (existing) {
          orgMap.set(rp.orgId, {
            ...existing,
            labels: [...new Set([...existing.labels, ...(rp.labels ?? [])])],
            other: existing.other ?? rp.other,
            access_granted_at: existing.access_granted_at ?? toIso(rp.accessGrantedAt),
          });
        } else {
          orgMap.set(rp.orgId, {
            org_id: rp.orgId,
            org_name: rp.orgName,
            account_stage: rp.accountStage,
            role: roomRoleLabel(rp.labels ?? [], rp.other),
            source: "room_person",
            labels: rp.labels ?? [],
            other: rp.other,
            access_granted_at: toIso(rp.accessGrantedAt),
            created_at: toIso(rp.createdAt),
          });
        }
      }
      const organisations = [...orgMap.values()].sort((a, b) =>
        a.org_name.localeCompare(b.org_name),
      );
      const orgIds = organisations.map((o) => o.org_id);

      const sigConds = [
        ...(userIds.length > 0 ? [inArray(account_signature.signerUserId, userIds)] : []),
        ...(email ? [sql`lower(${account_signature.email}) = ${email}`] : []),
      ];

      const taskConds = [
        ...(userIds.length > 0
          ? [inArray(account_task.submittedBy, userIds), inArray(account_task.createdBy, userIds)]
          : []),
        ...(email ? [sql`lower(${account_document.signerEmail}) = ${email}`] : []),
      ];

      const ticketConds = [
        ...(userIds.length > 0 ? [inArray(support_ticket.requesterUserId, userIds)] : []),
        ...(email
          ? [
              sql`lower(${directus_users.email}) = ${email}`,
              sql`lower(${auth_user.email}) = ${email}`,
              sql`lower(${support_ticket.context}->>'requester_email') = ${email}`,
              sql`lower(${support_ticket.context}->>'email') = ${email}`,
            ]
          : []),
      ];

      const [dealRows, signatureRows, taskRows, ticketRows, feedbackRows] = await Promise.all([
        orgIds.length > 0
          ? db
              .select({
                id: account_deal.id,
                orgId: account_deal.orgId,
                orgName: org.name,
                name: account_deal.name,
                kind: account_deal.kind,
                stage: account_deal.stage,
                expectedValueCents: account_deal.expectedValueCents,
                expectedCloseDate: account_deal.expectedCloseDate,
                createdAt: account_deal.createdAt,
                updatedAt: account_deal.updatedAt,
              })
              .from(account_deal)
              .innerJoin(org, eq(org.id, account_deal.orgId))
              .where(inArray(account_deal.orgId, orgIds))
              .orderBy(desc(account_deal.updatedAt))
          : Promise.resolve([]),

        sigConds.length > 0
          ? db
              .select({
                id: account_signature.id,
                documentId: account_signature.documentId,
                documentTitle: account_document.title,
                documentKind: account_document.kind,
                orgId: account_signature.orgId,
                orgName: org.name,
                typedName: account_signature.typedName,
                typedRole: account_signature.typedRole,
                email: account_signature.email,
                method: account_signature.method,
                signedAt: account_signature.signedAt,
              })
              .from(account_signature)
              .leftJoin(account_document, eq(account_document.id, account_signature.documentId))
              .leftJoin(org, eq(org.id, account_signature.orgId))
              .where(and(sql`${account_signature.method} <> 'presigned'`, or(...sigConds)))
              .orderBy(desc(account_signature.signedAt))
          : Promise.resolve([]),

        taskConds.length > 0
          ? db
              .select({
                id: account_task.id,
                orgId: account_task.orgId,
                orgName: org.name,
                documentId: account_task.documentId,
                code: account_task.code,
                title: account_task.title,
                kind: account_task.kind,
                status: account_task.status,
                dueOn: account_task.dueOn,
                submittedAt: account_task.submittedAt,
                createdAt: account_task.createdAt,
              })
              .from(account_task)
              .leftJoin(account_document, eq(account_document.id, account_task.documentId))
              .leftJoin(org, eq(org.id, account_task.orgId))
              .where(or(...taskConds))
              .orderBy(desc(account_task.createdAt))
          : Promise.resolve([]),

        ticketConds.length > 0
          ? db
              .select({
                id: support_ticket.id,
                number: support_ticket.number,
                subject: support_ticket.subject,
                status: support_ticket.status,
                kind: support_ticket.kind,
                scope: support_ticket.scope,
                priority: support_ticket.priority,
                category: support_ticket.category,
                orgId: support_ticket.orgId,
                orgName: org.name,
                workspaceId: support_ticket.workspaceId,
                requesterUserId: support_ticket.requesterUserId,
                context: support_ticket.context,
                directusEmail: directus_users.email,
                authEmail: auth_user.email,
                createdAt: support_ticket.createdAt,
                updatedAt: support_ticket.updatedAt,
                resolvedAt: support_ticket.resolvedAt,
              })
              .from(support_ticket)
              .leftJoin(org, eq(org.id, support_ticket.orgId))
              .leftJoin(directus_users, eq(directus_users.id, support_ticket.requesterUserId))
              .leftJoin(auth_user, eq(auth_user.id, support_ticket.requesterUserId))
              .where(or(...ticketConds))
              .orderBy(desc(support_ticket.updatedAt))
          : Promise.resolve([]),

        userIds.length > 0
          ? db
              .select({
                id: model_response_feedback.id,
                projectId: model_response_feedback.project_id,
                rating: model_response_feedback.rating,
                reason: model_response_feedback.reason,
                comment: model_response_feedback.comment,
                chatMode: model_response_feedback.chat_mode,
                targetType: model_response_feedback.target_type,
                targetId: model_response_feedback.target_id,
                triageStatus: model_response_feedback.triage_status,
                linkedTicketId: model_response_feedback.linked_ticket_id,
                dateCreated: model_response_feedback.date_created,
              })
              .from(model_response_feedback)
              .where(inArray(model_response_feedback.user_id, userIds))
              .orderBy(desc(model_response_feedback.date_created))
          : Promise.resolve([]),
      ]);

      return {
        person,
        organisations,
        workspaces: workspaceRows.map((w) => ({
          workspace_id: w.workspaceId,
          workspace_name: w.workspaceName,
          org_id: w.orgId,
          org_name: w.orgName,
          role: w.role,
          created_at: toIso(w.createdAt),
        })),
        certifications: {
          licenses: licenseRows.map((l) => ({
            id: l.id,
            status: l.status,
            certificate_code: l.certificateCode,
            completed_at: toIso(l.completedAt),
            expires_at: toIso(l.expiresAt),
            org_id: l.orgId,
            org_name: l.orgName ?? null,
            training_id: l.trainingId,
            created_at: toIso(l.createdAt),
          })),
          attendances: attendanceRows.map((a) => ({
            id: a.id,
            session_id: a.sessionId,
            session_title: a.sessionTitle ?? null,
            starts_at: toIso(a.startsAt),
            ends_at: toIso(a.endsAt),
            status: a.status,
            attended_at: toIso(a.attendedAt),
            org_id: a.orgId,
            org_name: a.orgName ?? null,
            license_id: a.licenseId,
            notes: a.notes,
          })),
        },
        deals_and_documents: {
          deals: dealRows.map((d) => ({
            id: d.id,
            org_id: d.orgId,
            org_name: d.orgName,
            name: d.name,
            kind: d.kind,
            stage: d.stage,
            expected_value_cents: d.expectedValueCents,
            expected_close_date: d.expectedCloseDate,
            created_at: d.createdAt.toISOString(),
            updated_at: d.updatedAt.toISOString(),
          })),
          signatures: signatureRows.map((s) => ({
            id: s.id,
            document_id: s.documentId,
            document_title: s.documentTitle ?? null,
            document_kind: s.documentKind ?? null,
            org_id: s.orgId,
            org_name: s.orgName ?? null,
            typed_name: s.typedName,
            typed_role: s.typedRole,
            email: s.email,
            method: s.method,
            signed_at: s.signedAt.toISOString(),
          })),
          tasks: taskRows.map((t) => ({
            id: t.id,
            org_id: t.orgId,
            org_name: t.orgName ?? null,
            document_id: t.documentId,
            code: t.code,
            title: t.title,
            kind: t.kind,
            status: t.status,
            due_on: t.dueOn,
            submitted_at: toIso(t.submittedAt),
            created_at: t.createdAt.toISOString(),
          })),
        },
        support_tickets: ticketRows.map((t) => ({
          id: t.id,
          number: t.number,
          subject: t.subject,
          status: t.status,
          kind: t.kind,
          scope: t.scope,
          priority: t.priority,
          category: t.category,
          org_id: t.orgId,
          org_name: t.orgName ?? null,
          workspace_id: t.workspaceId,
          requester_user_id: t.requesterUserId,
          requester_email:
            normalizeEmail(t.directusEmail ?? t.authEmail) || ticketContextEmail(t.context) || null,
          created_at: t.createdAt.toISOString(),
          updated_at: t.updatedAt.toISOString(),
          resolved_at: toIso(t.resolvedAt),
        })),
        response_feedback: feedbackRows.map((f) => ({
          id: f.id,
          project_id: f.projectId,
          rating: f.rating,
          reason: f.reason,
          comment: f.comment,
          chat_mode: f.chatMode,
          target_type: f.targetType,
          target_id: f.targetId,
          triage_status: f.triageStatus,
          linked_ticket_id: f.linkedTicketId,
          date_created: toIso(f.dateCreated),
        })),
      };
    },

    async getLiveOrg(orgId) {
      const [row] = await db
        .select({ id: org.id, name: org.name })
        .from(org)
        .where(and(eq(org.id, orgId), isNull(org.deleted_at)))
        .limit(1);
      return row ?? null;
    },

    async listComplianceRecords(filter) {
      const manualConds = [
        ...(filter.orgId ? [eq(account_compliance_record.orgId, filter.orgId)] : []),
        ...(filter.framework && filter.framework !== "dpa"
          ? [eq(account_compliance_record.framework, filter.framework)]
          : []),
      ];
      const rows = await loadComplianceQuery()
        .where(manualConds.length > 0 ? and(...manualConds) : undefined)
        .orderBy(desc(account_compliance_record.updatedAt));
      const manualItems = rows.map(mapComplianceRow);

      const includeAutoDpa =
        (!filter.framework || filter.framework === "dpa") &&
        (!filter.status || filter.status === "active");

      let signedDpaCandidates: SignedDpaCandidateRow[] = [];
      if (includeAutoDpa) {
        const dpaResult = await db.execute<{
          id: string;
          org_id: string;
          org_name: string;
          title: string;
          kind: string;
          reference: string | null;
          status: string | null;
          signed_at: Date | string | null;
          updated_at: Date | string | null;
        }>(sql`
          SELECT DISTINCT ON (d.org_id)
            d.id,
            d.org_id,
            o.name AS org_name,
            d.title,
            d.kind,
            d.reference,
            d.status,
            d.signed_at,
            d.updated_at
          FROM ${account_document} d
          INNER JOIN ${org} o ON o.id = d.org_id AND o.deleted_at IS NULL
          WHERE d.kind = 'dpa'
            AND d.status = 'signed'
            ${filter.orgId ? sql`AND d.org_id = ${filter.orgId}` : sql``}
            AND NOT EXISTS (
              SELECT 1
              FROM ${account_compliance_record} acr
              WHERE acr.org_id = d.org_id
                AND acr.framework = 'dpa'
            )
          ORDER BY d.org_id, d.updated_at DESC, d.signed_at DESC NULLS LAST, d.created_at DESC
        `);

        signedDpaCandidates = [...dpaResult].map((d) => ({
          id: d.id,
          org_id: d.org_id,
          org_name: d.org_name,
          title: d.title,
          kind: d.kind,
          reference: d.reference ?? null,
          status: d.status ?? null,
          signed_at: toIso(d.signed_at),
          updated_at: toIso(d.updated_at),
        }));
      }

      return mergeCrossOrgComplianceRecords(manualItems, signedDpaCandidates, filter);
    },

    async listOrgComplianceRecords(orgId) {
      const rows = await loadComplianceQuery()
        .where(eq(account_compliance_record.orgId, orgId))
        .orderBy(desc(account_compliance_record.updatedAt));
      return rows.map(mapComplianceRow);
    },

    async listOrgDocuments(orgId) {
      const rows = await db
        .select({
          id: account_document.id,
          title: account_document.title,
          kind: account_document.kind,
          reference: account_document.reference,
          status: account_document.status,
          signedAt: account_document.signedAt,
        })
        .from(account_document)
        .where(eq(account_document.orgId, orgId))
        .orderBy(desc(account_document.updatedAt), desc(account_document.createdAt));

      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        kind: row.kind,
        reference: row.reference ?? null,
        status: row.status ?? null,
        signed_at: toIso(row.signedAt),
      }));
    },

    async findLatestSignedDpa(orgId) {
      const [row] = await db
        .select({
          id: account_document.id,
          title: account_document.title,
          kind: account_document.kind,
          reference: account_document.reference,
          status: account_document.status,
          signedAt: account_document.signedAt,
        })
        .from(account_document)
        .where(
          and(
            eq(account_document.orgId, orgId),
            eq(account_document.kind, "dpa"),
            eq(account_document.status, "signed"),
          ),
        )
        .orderBy(
          desc(account_document.updatedAt),
          desc(account_document.signedAt),
          desc(account_document.createdAt),
        )
        .limit(1);

      if (!row) return null;
      return {
        id: row.id,
        title: row.title,
        kind: row.kind,
        reference: row.reference ?? null,
        status: row.status ?? null,
        signed_at: toIso(row.signedAt),
      };
    },

    async upsertComplianceRecord(input) {
      const recordId = await db.transaction(async (tx) => {
        // Lock the parent org row so concurrent PUTs for the same (org_id, framework) serialize cleanly
        // and never insert duplicate rows.
        const [lockedOrg] = await tx
          .select({ id: org.id })
          .from(org)
          .where(and(eq(org.id, input.org_id), isNull(org.deleted_at)))
          .limit(1)
          .for("update");
        if (!lockedOrg) {
          throw new NotFoundError("organisation.not_found", {
            message: "Organisation not found",
          });
        }

        if (input.document_id) {
          const [doc] = await tx
            .select({ id: account_document.id })
            .from(account_document)
            .where(
              and(
                eq(account_document.id, input.document_id),
                eq(account_document.orgId, input.org_id),
              ),
            )
            .limit(1);
          if (!doc) {
            throw new BadRequestError("document.not_found", {
              message: "Linked document does not belong to this organisation",
            });
          }
        }

        const existingRows = await tx
          .select({ id: account_compliance_record.id })
          .from(account_compliance_record)
          .where(
            and(
              eq(account_compliance_record.orgId, input.org_id),
              eq(account_compliance_record.framework, input.framework),
            ),
          )
          .orderBy(desc(account_compliance_record.updatedAt));
        const existing = existingRows[0];

        const effectiveAt = input.effective_at ? new Date(input.effective_at) : null;
        const expiresAt = input.expires_at ? new Date(input.expires_at) : null;

        if (existing) {
          await tx
            .update(account_compliance_record)
            .set({
              status: input.status,
              ...(input.document_id !== undefined && { documentId: input.document_id }),
              ...(input.external_url !== undefined && { externalUrl: input.external_url }),
              ...(input.owner_email !== undefined && {
                ownerEmail: input.owner_email ? normalizeEmail(input.owner_email) : null,
              }),
              ...(input.effective_at !== undefined && { effectiveAt }),
              ...(input.expires_at !== undefined && { expiresAt }),
              ...(input.notes !== undefined && { notes: input.notes }),
              updatedBy: input.updated_by,
              updatedAt: input.now,
            })
            .where(eq(account_compliance_record.id, existing.id));

          if (existingRows.length > 1) {
            await tx.delete(account_compliance_record).where(
              inArray(
                account_compliance_record.id,
                existingRows.slice(1).map((r) => r.id),
              ),
            );
          }
          return existing.id;
        }

        const id = newId();
        await tx.insert(account_compliance_record).values({
          id,
          orgId: input.org_id,
          framework: input.framework,
          status: input.status,
          documentId: input.document_id ?? null,
          externalUrl: input.external_url ?? null,
          ownerEmail: input.owner_email ? normalizeEmail(input.owner_email) : null,
          effectiveAt,
          expiresAt,
          notes: input.notes ?? null,
          updatedBy: input.updated_by,
          updatedAt: input.now,
        });
        return id;
      });

      const [saved] = await loadComplianceQuery()
        .where(eq(account_compliance_record.id, recordId))
        .limit(1);
      if (!saved) {
        throw new BadRequestError("request.invalid", {
          message: "Compliance record could not be loaded after upsert",
        });
      }
      return mapComplianceRow(saved);
    },
  };
}
