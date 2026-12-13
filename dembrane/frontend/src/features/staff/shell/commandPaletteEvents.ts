export const STAFF_COMMAND_PALETTE_OPEN_EVENT =
	"dembrane:staff-command-palette:open";

export function openStaffCommandPalette(): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent(STAFF_COMMAND_PALETTE_OPEN_EVENT));
}
