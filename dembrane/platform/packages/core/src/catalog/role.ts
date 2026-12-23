import type { Codes } from "./types";

export const role = {
  "role.not_found": {
    action: "none",
    detail: "Role not found",
    description: "The custom role does not exist, was deleted, or belongs to another organisation.",
  },
  "role.name_required": {
    action: "fix_input",
    detail: "Give the role a name",
    description: "A custom role was saved with a blank name.",
  },
  "role.name_taken": {
    action: "fix_input",
    detail: "A role with this name already exists",
    description: "The name belongs to a built-in role or another custom role of the organisation.",
  },
  "role.permissions_required": {
    action: "fix_input",
    detail: "Pick at least one permission",
    description: "A custom role was saved with no permissions.",
  },
  "role.unknown_permission": {
    action: "fix_input",
    detail: "Unknown permission",
    params: ["permissions"],
    description: "A custom role named a permission the platform does not have.",
  },
  "role.missing_prerequisite": {
    action: "fix_input",
    detail: "Some permissions need others that are missing",
    params: ["permissions"],
    description:
      "A custom role held a permission without one it depends on, such as chat without reading conversations.",
  },
  "role.permission_not_held": {
    action: "contact_admin",
    detail: "You can only manage permissions you hold yourself",
    params: ["permissions", "admin_name", "admin_email"],
    description:
      "The caller tried to create, change, delete or assign a custom role holding a permission they do not hold.",
  },
  "role.in_use": {
    action: "fix_input",
    detail: "This role is still assigned to {count} members",
    description: "A custom role was deleted while memberships point at it.",
  },
  "role.not_for_externals": {
    action: "fix_input",
    detail: "Externals cannot hold a role that manages the workspace or its billing",
    description:
      "An external was given a custom role with permissions beyond a member's, or a role an external holds was edited to have them.",
  },
  "role.not_for_observers": {
    action: "fix_input",
    detail: "Observers keep the observer role",
    description: "A custom role was assigned to an observer, who takes no seat.",
  },
} as const satisfies Codes<"role">;
