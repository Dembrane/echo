import { t } from "@lingui/core/macro";
import { Stack } from "@mantine/core";
import { useMemo } from "react";
import { StatStrip, type StatStripItem } from "@/features/staff/charts";
import {
	InAppBannersObjectPage,
	isBannerActive,
} from "@/features/staff/objects";
import type { InAppAnnouncementDto } from "./api";

export const isAnnouncementActive = isBannerActive;

export interface InAppAnnouncementsPanelProps {
	readonly announcements: readonly InAppAnnouncementDto[];
	readonly isLoading: boolean;
	readonly isError?: boolean;
	readonly createModalOpen?: boolean;
	readonly onOpenCreateModal?: () => void;
	readonly onCloseCreateModal?: () => void;
}

export function InAppAnnouncementsPanel({
	announcements,
	createModalOpen,
	onOpenCreateModal,
	onCloseCreateModal,
}: InAppAnnouncementsPanelProps) {
	const counts = useMemo(() => {
		let active = 0;
		let urgentActive = 0;
		let retired = 0;
		for (const item of announcements) {
			if (isAnnouncementActive(item)) {
				active += 1;
				if (item.level === "urgent") urgentActive += 1;
			} else {
				retired += 1;
			}
		}
		return { active, retired, urgentActive };
	}, [announcements]);

	const kpis: StatStripItem[] = [
		{
			hint: t`Currently visible in user inboxes`,
			id: "banners-active",
			label: t`Active banners`,
			tone: counts.active > 0 ? "primary" : "default",
			value: counts.active,
		},
		{
			hint: t`High-priority notices`,
			id: "banners-urgent",
			label: t`Urgent active`,
			tone: counts.urgentActive > 0 ? "danger" : "default",
			value: counts.urgentActive,
		},
		{
			hint: t`Expired or retired by staff`,
			id: "banners-retired",
			label: t`Retired / expired`,
			value: counts.retired,
		},
	];

	return (
		<Stack gap="lg">
			<StatStrip items={kpis} ariaLabel={t`In-app banner summary metrics`} />

			<InAppBannersObjectPage
				embedded
				hideEmbeddedPrimaryAction={createModalOpen !== undefined}
				createModalOpen={createModalOpen}
				onOpenCreateModal={onOpenCreateModal}
				onCloseCreateModal={onCloseCreateModal}
			/>
		</Stack>
	);
}
