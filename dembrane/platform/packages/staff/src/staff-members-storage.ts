import { STAFF_POLICIES, type StaffPolicy } from "@dembrane/access";
import { NotFoundError } from "@dembrane/core";
import { type Db, schema } from "@dembrane/db";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { storedStaffPolicies } from "./governance-storage";

const {
  account_room_config,
  app_user,
  auth_user,
  billing_account,
  directus_roles,
  directus_users,
  org,
  staff_member_profile,
} = schema;

const STAFF_ROLE_NAME = "Administrator";

export interface StaffMemberManagedOrg {
  readonly id: string;
  readonly name: string;
  readonly stage: string | null;
}

export interface StaffMemberRecord {
  readonly app_user_id: string;
  readonly directus_user_id: string | null;
  readonly display_name: string;
  readonly email: string;
  readonly job_title: string | null;
  readonly phone_number: string | null;
  readonly cal_booking_url: string | null;
  readonly bio: string | null;
  readonly active_account_manager: boolean;
  readonly policies: string[];
  readonly managed_orgs: StaffMemberManagedOrg[];
  readonly updated_at: string | null;
}

export interface StaffMemberProfilePatch {
  readonly job_title?: string | null | undefined;
  readonly phone_number?: string | null | undefined;
  readonly cal_booking_url?: string | null | undefined;
  readonly bio?: string | null | undefined;
  readonly active_account_manager?: boolean | undefined;
}

export interface StaffMembersStorage {
  listStaffMembers(): Promise<StaffMemberRecord[]>;
  getStaffMember(appUserId: string): Promise<StaffMemberRecord | null>;
  upsertStaffMemberProfile(
    appUserId: string,
    patch: StaffMemberProfilePatch,
    updatedBy: string | null,
    now?: Date,
  ): Promise<StaffMemberRecord>;
}

/**
 * Strips ASCII control characters from a phone number and collapses internal whitespace.
 * Returns null when nothing remains.
 */
export function sanitizePhoneNumber(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of ASCII control characters
  const stripped = raw.replace(/[\u0000-\u001f\u007f]/g, "");
  const normalized = stripped.replace(/\s+/g, " ").trim();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Validates that a URL is a well-formed https:// URL with a hostname and no control
 * characters, whitespace, or HTML angle brackets. Rejects http:, javascript:, data:, etc.
 */
export function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional rejection of control characters in URLs
  if (/[\u0000-\u001f\u007f\s<>]/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return trimmed;
}

function formatDisplayName(
  appDisplayName: string | null,
  firstName: string | null,
  lastName: string | null,
  authName: string | null,
  email: string,
): string {
  const appTrimmed = appDisplayName?.trim();
  if (appTrimmed) return appTrimmed;
  const directusFull = [firstName, lastName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(" ");
  if (directusFull) return directusFull;
  const authTrimmed = authName?.trim();
  if (authTrimmed) return authTrimmed;
  return email;
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : value;
}

interface RawStaffRow {
  readonly appUserId: string;
  readonly directusUserId: string | null;
  readonly appDisplayName: string | null;
  readonly appEmail: string | null;
  readonly directusEmail: string | null;
  readonly directusFirstName: string | null;
  readonly directusLastName: string | null;
  readonly directusStatus: string | null;
  readonly roleName: string | null;
  readonly authName: string | null;
  readonly authEmail: string | null;
  readonly profileAppUserId: string | null;
  readonly jobTitle: string | null;
  readonly phoneNumber: string | null;
  readonly calBookingUrl: string | null;
  readonly bio: string | null;
  readonly activeAccountManager: boolean | null;
  readonly profileUpdatedAt: Date | null;
}

export function staffMembersStorage(db: Db): StaffMembersStorage {
  async function loadManagedOrgs(
    appUserIds: readonly string[],
  ): Promise<Map<string, StaffMemberManagedOrg[]>> {
    const byUser = new Map<string, Map<string, StaffMemberManagedOrg>>();
    if (appUserIds.length === 0) return new Map();

    const [billingRows, roomRows] = await Promise.all([
      db
        .select({
          staffUserId: billing_account.account_manager_id,
          orgId: org.id,
          orgName: org.name,
          orgStage: org.account_stage,
        })
        .from(billing_account)
        .innerJoin(org, eq(org.id, billing_account.org_id))
        .where(
          and(
            inArray(billing_account.account_manager_id, [...appUserIds]),
            isNull(billing_account.deleted_at),
            isNull(org.deleted_at),
          ),
        ),
      db
        .select({
          staffUserId: account_room_config.accountLeadUserId,
          orgId: org.id,
          orgName: org.name,
          orgStage: org.account_stage,
        })
        .from(account_room_config)
        .innerJoin(org, eq(org.id, account_room_config.orgId))
        .where(
          and(
            inArray(account_room_config.accountLeadUserId, [...appUserIds]),
            isNull(org.deleted_at),
          ),
        ),
    ]);

    for (const row of [...billingRows, ...roomRows]) {
      if (!row.staffUserId) continue;
      let orgs = byUser.get(row.staffUserId);
      if (!orgs) {
        orgs = new Map();
        byUser.set(row.staffUserId, orgs);
      }
      if (!orgs.has(row.orgId)) {
        orgs.set(row.orgId, {
          id: row.orgId,
          name: row.orgName,
          stage: row.orgStage ?? null,
        });
      }
    }

    const result = new Map<string, StaffMemberManagedOrg[]>();
    for (const [staffUserId, orgs] of byUser) {
      result.set(
        staffUserId,
        [...orgs.values()].sort((a, b) => a.name.localeCompare(b.name)),
      );
    }
    return result;
  }

  function mapRows(
    rows: readonly RawStaffRow[],
    managedOrgsByUser: ReadonlyMap<string, StaffMemberManagedOrg[]>,
    granted: ReadonlyMap<string, StaffPolicy[]>,
  ): StaffMemberRecord[] {
    return rows
      .map((row): StaffMemberRecord => {
        const email =
          row.appEmail?.trim() || row.directusEmail?.trim() || row.authEmail?.trim() || "";
        const displayName = formatDisplayName(
          row.appDisplayName,
          row.directusFirstName,
          row.directusLastName,
          row.authName,
          email,
        );
        const isActiveAdmin = row.roleName === STAFF_ROLE_NAME && row.directusStatus === "active";
        return {
          app_user_id: row.appUserId,
          directus_user_id: row.directusUserId,
          display_name: displayName,
          email,
          job_title: row.jobTitle ?? null,
          phone_number: row.phoneNumber ?? null,
          cal_booking_url: safeHttpsUrl(row.calBookingUrl),
          bio: row.bio ?? null,
          active_account_manager: row.activeAccountManager ?? true,
          // Their stored grants; every policy for a staff member who has none stored.
          policies: isActiveAdmin ? (granted.get(row.appUserId) ?? [...STAFF_POLICIES]) : [],
          managed_orgs: managedOrgsByUser.get(row.appUserId) ?? [],
          updated_at: row.profileAppUserId ? toIso(row.profileUpdatedAt) : null,
        };
      })
      .sort(
        (a, b) => a.display_name.localeCompare(b.display_name) || a.email.localeCompare(b.email),
      );
  }

  const baseSelect = () =>
    db
      .select({
        appUserId: app_user.id,
        directusUserId: app_user.directus_user_id,
        appDisplayName: app_user.display_name,
        appEmail: app_user.email,
        directusEmail: directus_users.email,
        directusFirstName: directus_users.first_name,
        directusLastName: directus_users.last_name,
        directusStatus: directus_users.status,
        roleName: directus_roles.name,
        authName: auth_user.name,
        authEmail: auth_user.email,
        profileAppUserId: staff_member_profile.appUserId,
        jobTitle: staff_member_profile.jobTitle,
        phoneNumber: staff_member_profile.phoneNumber,
        calBookingUrl: staff_member_profile.calBookingUrl,
        bio: staff_member_profile.bio,
        activeAccountManager: staff_member_profile.activeAccountManager,
        profileUpdatedAt: staff_member_profile.updatedAt,
      })
      .from(app_user)
      .leftJoin(directus_users, eq(directus_users.id, app_user.directus_user_id))
      .leftJoin(directus_roles, eq(directus_roles.id, directus_users.role))
      .leftJoin(auth_user, eq(auth_user.id, app_user.directus_user_id))
      .leftJoin(staff_member_profile, eq(staff_member_profile.appUserId, app_user.id));

  return {
    async listStaffMembers(): Promise<StaffMemberRecord[]> {
      const rows = await baseSelect().where(
        or(eq(directus_roles.name, STAFF_ROLE_NAME), isNotNull(staff_member_profile.appUserId)),
      );
      const managedOrgs = await loadManagedOrgs(rows.map((r) => r.appUserId));
      return mapRows(rows, managedOrgs, await storedStaffPolicies(db, new Date()));
    },

    async getStaffMember(appUserId: string): Promise<StaffMemberRecord | null> {
      const rows = await baseSelect().where(eq(app_user.id, appUserId)).limit(1);
      if (rows.length === 0) return null;
      const managedOrgs = await loadManagedOrgs([appUserId]);
      return mapRows(rows, managedOrgs, await storedStaffPolicies(db, new Date()))[0] ?? null;
    },

    async upsertStaffMemberProfile(
      appUserId: string,
      patch: StaffMemberProfilePatch,
      updatedBy: string | null,
      now: Date = new Date(),
    ): Promise<StaffMemberRecord> {
      const [existingUser] = await db
        .select({ id: app_user.id })
        .from(app_user)
        .where(eq(app_user.id, appUserId))
        .limit(1);
      if (!existingUser) {
        throw new NotFoundError("account.user_not_found", {
          message: "Staff member not found",
        });
      }

      const updateSet = {
        ...(patch.job_title !== undefined && { jobTitle: patch.job_title }),
        ...(patch.phone_number !== undefined && { phoneNumber: patch.phone_number }),
        ...(patch.cal_booking_url !== undefined && { calBookingUrl: patch.cal_booking_url }),
        ...(patch.bio !== undefined && { bio: patch.bio }),
        ...(patch.active_account_manager !== undefined && {
          activeAccountManager: patch.active_account_manager,
        }),
        updatedBy,
        updatedAt: now,
      };

      await db
        .insert(staff_member_profile)
        .values({
          appUserId,
          jobTitle: patch.job_title ?? null,
          phoneNumber: patch.phone_number ?? null,
          calBookingUrl: patch.cal_booking_url ?? null,
          bio: patch.bio ?? null,
          activeAccountManager: patch.active_account_manager ?? true,
          updatedBy,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: staff_member_profile.appUserId,
          set: updateSet,
        });

      const updated = await this.getStaffMember(appUserId);
      if (!updated) {
        throw new NotFoundError("account.user_not_found", {
          message: "Staff member not found",
        });
      }
      return updated;
    },
  };
}
