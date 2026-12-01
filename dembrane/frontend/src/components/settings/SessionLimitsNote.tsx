import { useTimeoutsCatalog } from "@/components/timeouts/i18n";
import { SessionLimits } from "@/components/timeouts/SessionLimits";

/** The section's strings are its own catalog, so it waits for them before it draws. */
export const SessionLimitsNote = () =>
	useTimeoutsCatalog() ? <SessionLimits /> : null;
