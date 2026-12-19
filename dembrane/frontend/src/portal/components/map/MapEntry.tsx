import { Trans } from "@lingui/react/macro";
import { Button, Text } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { useId } from "react";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { testId } from "@/lib/testUtils";
import { portalButtons } from "@/portal/components/frame/portalButtons";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { usePortalMapCatalog } from "./i18n";
import { startProjectFromReceipt } from "./paths";

/**
 * "See the map": a button (the address holds the share token, so never an `href`).
 */
export function MapEntryButton({
	to,
	own = false,
	readOnly = false,
}: {
	to: string;
	own?: boolean;
	readOnly?: boolean;
}) {
	const ready = usePortalMapCatalog();
	const navigate = useI18nNavigate();
	const noticeId = useId();
	const warn = own && !readOnly;
	if (!ready) return null;
	return (
		<>
			{warn && (
				<Text id={noticeId} size="sm" c="dimmed" mb="sm">
					<Trans>After you open the map, this receipt is read-only.</Trans>
				</Text>
			)}
			<Button
				variant="filled"
				{...portalButtons.navigation}
				data-wrap
				fullWidth
				aria-describedby={warn ? noticeId : undefined}
				rightSection={<ArrowRightIcon size={16} weight="light" />}
				onClick={() => navigate(to, { state: { own } })}
				{...testId("portal-map-entry-button")}
			>
				<Trans>See the map</Trans>
			</Button>
		</>
	);
}

/** The only forward action when the host ends the playlist with a project invitation. */
export function CreatePortalButton({
	projectId,
	token,
	surface = "receipt",
}: {
	projectId: string;
	token: string;
	surface?: "receipt" | "map";
}) {
	const ready = usePortalMapCatalog();
	const project = useParticipantProjectById(projectId);
	const { language } = useLanguage();
	if (!ready || !project.data || !project.data.is_project_invite_enabled)
		return null;
	return (
		<Button
			type="button"
			variant="filled"
			{...portalButtons.navigation}
			data-wrap
			fullWidth={surface === "receipt"}
			rightSection={<ArrowRightIcon size={16} weight="light" aria-hidden />}
			onClick={() =>
				startProjectFromReceipt({
					language,
					projectId,
					surface,
					token,
				})
			}
			{...testId(
				surface === "map"
					? "portal-map-start-project"
					: "portal-start-project-link",
			)}
		>
			<Trans>Create a dembrane portal</Trans>
		</Button>
	);
}
