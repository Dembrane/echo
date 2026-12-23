import { msg } from "@lingui/core/macro";
import type { Messages } from "./types";

export const role = {
	"role.in_use": msg({
		id: "error.role.in_use",
		message:
			"Members still have this role. Give them another role first, then delete it.",
	}),
	"role.missing_prerequisite": msg({
		id: "error.role.missing_prerequisite",
		message:
			"Some permissions need others you left out. Tick those too and save again.",
	}),
	"role.name_required": msg({
		id: "error.role.name_required",
		message: "Give the role a name.",
	}),
	"role.name_taken": msg({
		id: "error.role.name_taken",
		message: "A role with this name already exists. Choose another name.",
	}),
	"role.not_for_externals": msg({
		id: "error.role.not_for_externals",
		message:
			"Externals cannot have a role that manages the workspace or its billing.",
	}),
	"role.not_for_observers": msg({
		id: "error.role.not_for_observers",
		message:
			"Observers keep the observer role. Remove them and invite them again to give more access.",
	}),
	"role.not_found": msg({
		id: "error.role.not_found",
		message: "This role no longer exists. Refresh the page to see the list.",
	}),
	"role.permission_not_held": msg({
		id: "error.role.permission_not_held",
		message: "This role has permissions you don't have yourself.",
	}),
	"role.permissions_required": msg({
		id: "error.role.permissions_required",
		message: "Pick at least one permission.",
	}),
	"role.unknown_permission": msg({
		id: "error.role.unknown_permission",
		message:
			"One of these permissions no longer exists. Refresh the page and try again.",
	}),
} satisfies Messages<"role">;
