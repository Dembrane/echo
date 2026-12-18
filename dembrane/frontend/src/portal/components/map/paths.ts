import posthog from "posthog-js";
import { ADMIN_BASE_URL, IS_PORTAL_PREVIEW } from "@/config";

/**
 * The map view of a shared receipt. Ends in `/receipt`, so analytics strips `k`
 * (lib/stripShareToken.ts). Navigate to it from a button, never an `href`.
 */
export const mapPath = (projectId: string, token: string) =>
	`/${projectId}/receipt?${new URLSearchParams({ k: token, view: "map" })}`;

/** The dashboard's entry that stores the handoff and takes the person to Create project. */
export const startProjectUrl = (
	language: string | undefined,
	projectId: string,
	token: string,
) =>
	`${ADMIN_BASE_URL}${language ? `/${language}` : ""}/start/receipt?${new URLSearchParams({ k: token, p: projectId })}`;

/** Leaves the portal for the dashboard with this receipt. Does nothing in the host's preview. */
export const startProjectFromReceipt = (o: {
	language?: string;
	projectId: string;
	token: string;
	surface: "map" | "receipt";
}) => {
	if (IS_PORTAL_PREVIEW) return;
	posthog.capture("portal_start_project_clicked", {
		project_id: o.projectId,
		surface: o.surface,
	});
	window.location.assign(startProjectUrl(o.language, o.projectId, o.token));
};
