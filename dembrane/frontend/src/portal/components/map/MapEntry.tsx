import { Trans } from "@lingui/react/macro";
import { Anchor, Button } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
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
	if (!ready) return null;
	return (
		<Button
			variant="filled"
			size="md"
			h="auto"
			py="xs"
			styles={{ label: { whiteSpace: "normal" } }}
			rightSection={<ArrowRightIcon size={16} weight="light" />}
			onClick={() => navigate(to, { state: { own } })}
			{...testId("portal-map-entry-button")}
		>
			<Trans>See the map</Trans>
		</Button>
	);
}

/**
 * The quiet "Start a dembrane project from your/this receipt" link, for a receipt without a
 * map. Hidden when the host switched dembrane's offers off; does nothing in the host's preview.
 */
export function StartProjectLink({
	projectId,
	token,
	own = false,
}: {
	projectId: string;
	token: string;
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
			{own ? (
				<Trans>Start a dembrane project from your receipt</Trans>
			) : (
				<Trans>Start a dembrane project from this receipt</Trans>
			)}
			<ArrowRightIcon size={16} weight="light" aria-hidden />
		</Anchor>
	);
}
