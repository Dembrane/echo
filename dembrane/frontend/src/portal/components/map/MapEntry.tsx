import { Trans } from "@lingui/react/macro";
import { Anchor, Button, Text } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { type ReactNode, useId } from "react";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useLanguage } from "@/hooks/useLanguage";
import { testId } from "@/lib/testUtils";
import { useParticipantProjectById } from "@/portal/hooks/useParticipantProjectById";
import { usePortalMapCatalog } from "./i18n";
import { startProjectFromReceipt } from "./paths";

/**
 * "See the map": a button (the address holds the share token, so never an `href`).
 * `fallback` is today's pill, shown by the page's lazy import when this chunk fails to load.
 */
export function MapEntryButton({
	to,
	own = false,
}: {
	to: string;
	own?: boolean;
	fallback?: ReactNode;
}) {
	const ready = usePortalMapCatalog();
	const navigate = useI18nNavigate();
	const noticeId = useId();
	if (!ready) return null;
	return (
		<>
			{own && (
				<Text
					id={noticeId}
					size="sm"
					ta="center"
					c="dimmed"
					className="order-first basis-full"
				>
					<Trans>After you open the map, this receipt is read-only.</Trans>
				</Text>
			)}
			<Button
				variant="filled"
				size="md"
				aria-describedby={own ? noticeId : undefined}
				rightSection={<ArrowRightIcon size={16} weight="light" />}
				onClick={() => navigate(to, { state: { own } })}
				{...testId("portal-map-entry-button")}
			>
				<Trans>See the map</Trans>
			</Button>
		</>
	);
}

/**
 * The quiet "Start your own project" link, for a receipt without a map. Hidden when the
 * host switched dembrane's offers off; does nothing in the host's preview.
 */
export function StartProjectLink({
	projectId,
	token,
}: {
	projectId: string;
	token: string;
	/** Kept for callers; the label is the same for a participant and a reader. */
	own?: boolean;
}) {
	const ready = usePortalMapCatalog();
	const project = useParticipantProjectById(projectId);
	const { language } = useLanguage();
	if (
		!ready ||
		!project.data ||
		project.data.is_dembrane_event_cta_enabled === false
	)
		return null;
	return (
		<Anchor
			component="button"
			type="button"
			size="sm"
			c="dimmed"
			className="inline-flex items-center gap-1"
			onClick={() =>
				startProjectFromReceipt({
					language,
					projectId,
					surface: "receipt",
					token,
				})
			}
			{...testId("portal-start-project-link")}
		>
			<Trans id="portal.map.start_own_project">Start your own project</Trans>
			<ArrowRightIcon size={16} weight="light" aria-hidden />
		</Anchor>
	);
}
