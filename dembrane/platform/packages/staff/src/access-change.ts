import type { StaffPolicy } from "@dembrane/access";
import type { Ctx } from "@dembrane/http";

type Change =
  | {
      action: "access.policy.grant";
      app_user_id: string;
      policy: StaffPolicy;
      access: "read" | "write";
    }
  | { action: "access.policy.revoke"; app_user_id: string; policy: StaffPolicy }
  | { action: "access.role.apply"; app_user_id: string; role_key: string }
  | { action: "governance.staff_key.mint"; key_id: string; principal_id: string }
  | { action: "governance.staff_key.revoke"; key_id: string };

/** The audit trail records authorised attempts. Report completed API changes
 * separately to operations. Only pass known identifiers and catalogue values. */
export function reportAccessChange(c: Ctx, actorId: string, change: Change) {
  c.get("logger")?.warn(
    { signal: "staff.access_changed", actor_id: actorId, ...change },
    "staff access change completed",
  );
}
