import { t } from "@lingui/core/macro";
import { ActionIcon, Drawer, Group, Stack, Text, Title } from "@mantine/core";
import { CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef } from "react";
import styles from "./recordLayout.module.css";

export interface SplitDrawerProps {
	readonly actions?: ReactNode;
	readonly children: ReactNode;
	readonly enableKeyboardShortcuts?: boolean;
	readonly hasNext?: boolean;
	readonly hasPrevious?: boolean;
	readonly headerActions?: ReactNode;
	readonly mode?: "drawer" | "split";
	readonly onClose: () => void;
	readonly onNext?: () => void;
	readonly onPrevious?: () => void;
	readonly opened: boolean;
	readonly size?: string | number;
	readonly subtitle?: ReactNode;
	readonly title: ReactNode;
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	return target.isContentEditable;
}

export const SplitDrawer = ({
	actions,
	children,
	enableKeyboardShortcuts = true,
	hasNext,
	hasPrevious,
	headerActions,
	mode = "drawer",
	onClose,
	onNext,
	onPrevious,
	opened,
	size,
	subtitle,
	title,
}: SplitDrawerProps) => {
	const canGoPrevious = hasPrevious ?? Boolean(onPrevious);
	const canGoNext = hasNext ?? Boolean(onNext);
	const resolvedActions = actions ?? headerActions;
	const pane = useRef<HTMLElement>(null);

	useEffect(() => {
		if (!opened || !enableKeyboardShortcuts) return;

		const handleKeyDown = (event: KeyboardEvent) => {
			if (
				event.defaultPrevented ||
				event.metaKey ||
				event.ctrlKey ||
				event.altKey
			)
				return;
			// A menu or editor opened from the preview owns its shortcuts.
			if (event.target instanceof Element) {
				const overlay = event.target.closest(
					'[role="dialog"], [role="menu"], [role="listbox"]',
				);
				if (overlay && overlay !== pane.current?.closest('[role="dialog"]'))
					return;
			}

			if (event.key === "Escape") {
				event.preventDefault();
				onClose();
				return;
			}

			if (isEditableTarget(event.target)) return;

			if ((event.key === "j" || event.key === "J") && canGoNext && onNext) {
				event.preventDefault();
				onNext();
			} else if (
				(event.key === "k" || event.key === "K") &&
				canGoPrevious &&
				onPrevious
			) {
				event.preventDefault();
				onPrevious();
			}
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [
		canGoNext,
		canGoPrevious,
		enableKeyboardShortcuts,
		onClose,
		onNext,
		onPrevious,
		opened,
	]);

	const headerBar = (
		<div className={styles.previewHeader}>
			<Stack gap="xs" className={styles.previewTitle}>
				{mode === "split" ? (
					<Title order={4}>{title}</Title>
				) : (
					<Drawer.Title
						fz="var(--mantine-h4-font-size)"
						fw="var(--mantine-h4-font-weight)"
						lh="var(--mantine-h4-line-height)"
					>
						{title}
					</Drawer.Title>
				)}
				{subtitle ? (
					<Text component="div" size="sm" c="dimmed">
						{subtitle}
					</Text>
				) : null}
			</Stack>

			<Group
				gap="xs"
				className={styles.previewControls}
				justify={resolvedActions ? "space-between" : "flex-end"}
			>
				{resolvedActions}
				<Group gap="xs" wrap="nowrap" ml="auto">
					{(onPrevious ||
						onNext ||
						hasPrevious !== undefined ||
						hasNext !== undefined) && (
						<>
							<ActionIcon
								variant="subtle"
								color="gray"
								disabled={!canGoPrevious || !onPrevious}
								onClick={onPrevious}
								aria-label={t`Previous item`}
								data-testid="split-drawer-previous"
							>
								<CaretUp size={20} weight="light" />
							</ActionIcon>
							<ActionIcon
								variant="subtle"
								color="gray"
								disabled={!canGoNext || !onNext}
								onClick={onNext}
								aria-label={t`Next item`}
								data-testid="split-drawer-next"
							>
								<CaretDown size={20} weight="light" />
							</ActionIcon>
						</>
					)}
					<ActionIcon
						variant="subtle"
						color="gray"
						onClick={onClose}
						aria-label={t`Close detail pane`}
						data-testid="split-drawer-close"
					>
						<X size={20} weight="light" />
					</ActionIcon>
				</Group>
			</Group>
		</div>
	);

	if (mode === "split") {
		if (!opened) return null;
		const resolvedWidth =
			typeof size === "number" ? `${size}px` : (size ?? "480px");
		return (
			<section
				ref={pane}
				aria-label={typeof title === "string" ? title : t`Detail pane`}
				data-testid="split-drawer"
				className={`flex h-full shrink-0 flex-col ${styles.pane}`}
				style={{
					backgroundColor: "var(--mantine-color-body)",
					borderLeft: "1px solid var(--mantine-color-default-border)",
					width: resolvedWidth,
				}}
			>
				{headerBar}
				<div className={styles.previewBody}>{children}</div>
			</section>
		);
	}

	return (
		<Drawer
			opened={opened}
			onClose={onClose}
			position="right"
			size={size ?? "lg"}
			padding={0}
			withCloseButton={false}
			closeOnEscape={false}
			styles={{
				body: {
					display: "flex",
					flexDirection: "column",
					height: "100%",
					padding: 0,
				},
				content: {
					borderLeft: "1px solid var(--mantine-color-default-border)",
				},
				inner: {
					alignItems: "stretch",
					justifyContent: "flex-end",
				},
			}}
		>
			<div
				ref={(el) => {
					pane.current = el;
				}}
				data-testid="split-drawer"
				className={`flex h-full min-h-0 flex-col ${styles.pane}`}
			>
				{headerBar}
				<div className={styles.previewBody}>{children}</div>
			</div>
		</Drawer>
	);
};
