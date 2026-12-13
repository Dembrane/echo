import {
  hasStaffPolicy,
  requireStaff,
  type StaffAudit,
  type StaffPolicy,
  staffPoliciesOf,
} from "@dembrane/access";
import { isUuid, NotFoundError } from "@dembrane/core";
import type { Db } from "@dembrane/db";
import { type Env, requireUser } from "@dembrane/http";
import { body } from "@dembrane/http/zod";
import { Hono } from "hono";
import { z } from "zod";
import {
  type StaffMemberProfilePatch,
  type StaffMemberRecord,
  type StaffMembersStorage,
  safeHttpsUrl,
  sanitizePhoneNumber,
  staffMembersStorage,
} from "./staff-members-storage";

export type StaffMembersRouteDeps = {
  readonly staffAudit: StaffAudit;
  readonly clock?: () => Date;
} & (
  | { readonly db: Db; readonly storage?: StaffMembersStorage }
  | { readonly db?: Db; readonly storage: StaffMembersStorage }
);

const LIST_POLICIES: readonly StaffPolicy[] = [
  "staff:accounts",
  "staff:audit",
  "staff:grant",
  "staff:support",
];

const WRITE_ANY_POLICIES: readonly StaffPolicy[] = ["staff:accounts", "staff:grant"];

// The same directory is used by support, CRM and access administrators.
function directoryEntry(
  who: ReturnType<typeof requireUser>,
  entry: StaffMemberRecord,
): StaffMemberRecord {
  const reviewer = hasStaffPolicy(who, "staff:audit") || hasStaffPolicy(who, "staff:grant");
  return {
    ...entry,
    policies: reviewer ? entry.policies : [],
    managed_orgs: hasStaffPolicy(who, "staff:accounts") ? entry.managed_orgs : [],
  };
}

const PHONE_ALLOWED = /^[0-9 +\-()]+$/;

function stripTextControls(raw: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of control characters in text fields
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

const NullableJobTitle = z
  .string()
  .transform((v) => {
    const cleaned = stripTextControls(v);
    return cleaned.length > 0 ? cleaned : null;
  })
  .refine((v) => v === null || v.length <= 120, {
    message: "Job title must be at most 120 characters",
  })
  .nullable()
  .optional();

const NullablePhoneNumber = z
  .string()
  .transform((v) => sanitizePhoneNumber(v))
  .refine((v) => v === null || v.length <= 40, {
    message: "Phone number must be at most 40 characters",
  })
  .refine((v) => v === null || PHONE_ALLOWED.test(v), {
    message: "Phone number may only contain digits, spaces, +, -, (, and )",
  })
  .nullable()
  .optional();

const NullableCalBookingUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v.length > 0 ? v : null))
  .refine((v) => v === null || safeHttpsUrl(v) !== null, {
    message: "Booking URL must be a valid https:// URL",
  })
  .nullable()
  .optional();

const NullableBio = z
  .string()
  .transform((v) => {
    const cleaned = stripTextControls(v);
    return cleaned.length > 0 ? cleaned : null;
  })
  .refine((v) => v === null || v.length <= 500, {
    message: "Bio must be at most 500 characters",
  })
  .nullable()
  .optional();

const PatchStaffMemberBody = z.object({
  job_title: NullableJobTitle,
  phone_number: NullablePhoneNumber,
  cal_booking_url: NullableCalBookingUrl,
  bio: NullableBio,
  active_account_manager: z.boolean().optional(),
});

/**
 * Staff members directory and profile management under `/api/v2/admin/staff-members`.
 * Stores job title, phone number, Cal.com booking link, bio, and active account manager
 * status so they flow automatically into Sales Data Rooms.
 */
export function createStaffMembersRoutes(deps: StaffMembersRouteDeps) {
  const storage = deps.storage ?? (deps.db ? staffMembersStorage(deps.db) : null);
  if (!storage) {
    throw new Error("createStaffMembersRoutes requires either db or storage");
  }
  const now = deps.clock ?? (() => new Date());
  const app = new Hono<Env>();

  app.get("/api/v2/admin/staff-members", async (c) => {
    const who = requireUser(c);
    const permission = LIST_POLICIES.find((p) => hasStaffPolicy(who, p)) ?? "staff:accounts";
    await requireStaff(deps.staffAudit, who, {
      permission,
      action: "staff_members.list",
      requestId: c.get("requestId"),
    });
    const staff_members = await storage.listStaffMembers();
    return c.json({ staff_members: staff_members.map((entry) => directoryEntry(who, entry)) });
  });

  app.patch("/api/v2/admin/staff-members/:app_user_id", async (c) => {
    const who = requireUser(c);
    const targetAppUserId = c.req.param("app_user_id");
    const isSelf = Boolean(who.appUserId && who.appUserId === targetAppUserId);

    let permission: StaffPolicy | undefined = WRITE_ANY_POLICIES.find((p) =>
      hasStaffPolicy(who, p),
    );
    if (!permission && isSelf) {
      const held = staffPoliciesOf(who);
      permission = held.values().next().value;
    }

    await requireStaff(deps.staffAudit, who, {
      permission: permission ?? "staff:accounts",
      action: "staff_members.profile.update",
      targetType: "app_user",
      targetId: targetAppUserId,
      detail: { self_update: isSelf },
      requestId: c.get("requestId"),
    });

    if (!isUuid(targetAppUserId)) {
      throw new NotFoundError("account.user_not_found", {
        message: "Staff member not found",
      });
    }

    const parsed: StaffMemberProfilePatch = await body(c, PatchStaffMemberBody);
    const staff_member = await storage.upsertStaffMemberProfile(
      targetAppUserId,
      parsed,
      who.appUserId,
      now(),
    );
    return c.json({ staff_member: directoryEntry(who, staff_member) }, 200);
  });

  return app;
}
