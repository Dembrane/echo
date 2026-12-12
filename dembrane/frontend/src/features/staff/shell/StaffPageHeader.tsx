import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack, Text, Title } from "@mantine/core";
import { MagnifyingGlass } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState } from "react";
import { openStaffCommandPalette } from "./commandPaletteEvents";
import {
	getStaffNavDescription,
	getStaffNavLabel,
	STAFF_NAV_BY_ID,
	STAFF_NAV_ITEMS,
	type StaffNavId,
} from "./navConfig";

export interface StaffPageHeaderProps {
	readonly actions?: ReactNode;
	readonly badge?: ReactNode;
	readonly description?: ReactNode;
	readonly hideCommandTrigger?: boolean;
	readonly navId?: StaffNavId;
	readonly onOpenCommandPalette?: () => void;
	readonly primaryAction?: ReactNode;
	readonly title?: ReactNode;
}

export const StaffPageHeader = ({
	actions,
	badge,
	description,
	hideCommandTrigger = true,
	navId,
	onOpenCommandPalette,
	primaryAction,
	title,
}: StaffPageHeaderProps) => {
	const [shortcutLabel, setShortcutLabel] = useState("⌘K");

	useEffect(() => {
		const isMac =
			typeof window !== "undefined" &&
			/Mac|iPod|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
		if (!isMac) {
			setShortcutLabel("Ctrl K");
		}
	}, []);

	const handleOpenPalette = () => {
		if (onOpenCommandPalette) {
			onOpenCommandPalette();
			return;
		}
		openStaffCommandPalette();
	};

	const matchedNav =
		navId !== undefined
			? STAFF_NAV_BY_ID[navId]
			: typeof title === "string"
				? STAFF_NAV_ITEMS.find((item) => item.label === title)
				: undefined;

	const resolvedTitle =
		navId !== undefined
			? (title ?? getStaffNavLabel(navId))
			: matchedNav && title === matchedNav.label
				? getStaffNavLabel(matchedNav.id)
				: title;

	const resolvedDescription =
		navId !== undefined
			? (description ?? getStaffNavDescription(navId))
			: matchedNav && description === matchedNav.description
				? getStaffNavDescription(matchedNav.id)
				: description;

	const hasRightControls = Boolean(
		primaryAction || actions || !hideCommandTrigger,
	);

	return (
		<header
			data-testid="staff-page-header"
			className="pb-4"
			style={{
				borderBottom: "1px solid var(--mantine-color-default-border)",
			}}
		>
			<Group align="flex-start" justify="space-between" gap="md">
				<Stack gap="xs">
					<Group gap="sm" wrap="wrap">
						<Title order={2}>{resolvedTitle}</Title>
						{badge}
					</Group>
					{resolvedDescription ? (
						<Text size="sm" c="dimmed">
							{resolvedDescription}
						</Text>
					) : null}
				</Stack>

				{hasRightControls && (
					<Group gap="xs" wrap="wrap">
						{primaryAction}
						{actions}
						{!hideCommandTrigger && (
							<Button
								variant="outline"
								size="xs"
								leftSection={<MagnifyingGlass size={16} weight="light" />}
								onClick={handleOpenPalette}
								aria-label={t`Search staff dashboard`}
								data-testid="staff-command-trigger"
							>
								<Group gap="xs" wrap="nowrap">
									<span>
										<Trans>Search</Trans>
									</span>
									<Text span size="xs" c="dimmed">
										{shortcutLabel}
									</Text>
								</Group>
							</Button>
						)}
					</Group>
				)}
			</Group>
		</header>
	);
};
