import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { ActionIcon, Group, Modal, Stack, Text, Title } from "@mantine/core";
import { Keyboard, X } from "@phosphor-icons/react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router";
import { stripLanguagePrefix } from "@/lib/language";

export const STAFF_SHORTCUTS_MODAL_OPEN_EVENT =
	"dembrane:staff-shortcuts-modal:open";
const PALETTE_OPEN_EVENT = "dembrane:staff-command-palette:open";

export function openKeyboardShortcutsModal(): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent(STAFF_SHORTCUTS_MODAL_OPEN_EVENT));
}

function isEditableElement(target: EventTarget | Element | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
	if (
		target.isContentEditable ||
		target.contentEditable === "true" ||
		target.getAttribute("contenteditable") === "true"
	) {
		return true;
	}
	return Boolean(
		target.closest("input, textarea, select, [contenteditable='true']"),
	);
}

interface KeyToken {
	readonly kind: "key" | "sep";
	readonly text: string;
}

interface ShortcutRow {
	readonly id: string;
	readonly label: ReactNode;
	readonly tokens: readonly KeyToken[];
}

interface ShortcutSection {
	readonly id: string;
	readonly items: readonly ShortcutRow[];
	readonly title: ReactNode;
}

const Keycap = ({ children }: { readonly children: ReactNode }) => (
	<kbd
		className="inline-flex items-center px-2 py-1 text-xs tabular-nums"
		style={{
			backgroundColor: "var(--mantine-color-body)",
			border: "1px solid var(--mantine-color-default-border)",
			color: "var(--mantine-color-text)",
		}}
	>
		{children}
	</kbd>
);

export interface KeyboardShortcutsModalProps {
	readonly defaultOpened?: boolean;
	readonly enableGlobalShortcut?: boolean;
	readonly onClose?: () => void;
	readonly onOpenedChange?: (opened: boolean) => void;
	readonly opened?: boolean;
}

export const KeyboardShortcutsModal = ({
	defaultOpened = false,
	enableGlobalShortcut = true,
	onClose,
	onOpenedChange,
	opened: controlledOpened,
}: KeyboardShortcutsModalProps) => {
	const [internalOpened, setInternalOpened] = useState(defaultOpened);
	const location = useLocation();

	const opened = controlledOpened ?? internalOpened;
	const cleanPath = stripLanguagePrefix(location.pathname);
	const isOnStaffRoute =
		cleanPath === "/staff" ||
		cleanPath.startsWith("/staff/") ||
		cleanPath === "/admin" ||
		cleanPath.startsWith("/admin/");

	const setOpened = useCallback(
		(next: boolean) => {
			if (controlledOpened === undefined) {
				setInternalOpened(next);
			}
			onOpenedChange?.(next);
			if (!next) {
				onClose?.();
			}
		},
		[controlledOpened, onClose, onOpenedChange],
	);

	useEffect(() => {
		const handleOpen = () => {
			setOpened(true);
		};
		const handlePaletteOpen = () => {
			setOpened(false);
		};
		window.addEventListener(STAFF_SHORTCUTS_MODAL_OPEN_EVENT, handleOpen);
		window.addEventListener(PALETTE_OPEN_EVENT, handlePaletteOpen);
		return () => {
			window.removeEventListener(STAFF_SHORTCUTS_MODAL_OPEN_EVENT, handleOpen);
			window.removeEventListener(PALETTE_OPEN_EVENT, handlePaletteOpen);
		};
	}, [setOpened]);

	useEffect(() => {
		if (!enableGlobalShortcut) return;

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key !== "?") return;
			if (
				isEditableElement(event.target) ||
				isEditableElement(document.activeElement)
			) {
				return;
			}
			if (controlledOpened === undefined && !isOnStaffRoute && !opened) {
				return;
			}

			event.preventDefault();
			setOpened(!opened);
		};

		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [
		controlledOpened,
		enableGlobalShortcut,
		isOnStaffRoute,
		opened,
		setOpened,
	]);

	const sections: readonly ShortcutSection[] = [
		{
			id: "global",
			items: [
				{
					id: "command-palette",
					label: <Trans>Command palette & search</Trans>,
					tokens: [
						{ kind: "key", text: "⌘K" },
						{ kind: "sep", text: "/" },
						{ kind: "key", text: "Ctrl+K" },
					],
				},
				{
					id: "keyboard-shortcuts",
					label: <Trans>Keyboard shortcuts</Trans>,
					tokens: [{ kind: "key", text: "?" }],
				},
			],
			title: <Trans>Global</Trans>,
		},
		{
			id: "data-views",
			items: [
				{
					id: "focus-search",
					label: <Trans>Focus search</Trans>,
					tokens: [{ kind: "key", text: "/" }],
				},
				{
					id: "move-rows",
					label: <Trans>Move down / up rows</Trans>,
					tokens: [
						{ kind: "key", text: "J" },
						{ kind: "sep", text: "/" },
						{ kind: "key", text: "K" },
					],
				},
				{
					id: "open-record",
					label: <Trans>Open focused record</Trans>,
					tokens: [{ kind: "key", text: "Enter" }],
				},
				{
					id: "close-drawer",
					label: <Trans>Close drawer</Trans>,
					tokens: [{ kind: "key", text: "Esc" }],
				},
			],
			title: <Trans>Data views & tables</Trans>,
		},
		{
			id: "triage-support",
			items: [
				{
					id: "mark-done",
					label: <Trans>Mark done</Trans>,
					tokens: [{ kind: "key", text: "E" }],
				},
				{
					id: "snooze",
					label: <Trans>Snooze 24 hours</Trans>,
					tokens: [{ kind: "key", text: "H" }],
				},
				{
					id: "dismiss",
					label: <Trans>Dismiss</Trans>,
					tokens: [{ kind: "key", text: "X" }],
				},
				{
					id: "send-reply",
					label: <Trans>Send reply</Trans>,
					tokens: [{ kind: "key", text: "⌘+Enter" }],
				},
			],
			title: <Trans>Triage & support inbox</Trans>,
		},
	];

	return (
		<Modal
			opened={opened}
			onClose={() => setOpened(false)}
			size="lg"
			withCloseButton={false}
			padding={0}
			centered
			styles={{ body: { padding: 0 } }}
			transitionProps={{ duration: 0 }}
		>
			<div className="flex flex-col" data-testid="staff-shortcuts-modal">
				<div
					className="flex items-center justify-between gap-4 p-4"
					style={{
						borderBottom: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Group gap="sm" wrap="nowrap">
						<Keyboard size={20} weight="light" />
						<Title order={4}>
							<Trans>Keyboard shortcuts</Trans>
						</Title>
					</Group>
					<ActionIcon
						variant="subtle"
						color="gray"
						onClick={() => setOpened(false)}
						aria-label={t`Close keyboard shortcuts`}
						data-testid="staff-shortcuts-close"
					>
						<X size={20} weight="light" />
					</ActionIcon>
				</div>

				<Stack gap={0}>
					{sections.map((section, index) => (
						<div
							key={section.id}
							className="p-4"
							style={
								index > 0
									? {
											borderTop:
												"1px solid var(--mantine-color-default-border)",
										}
									: undefined
							}
						>
							<Stack gap="sm">
								<Title order={5}>{section.title}</Title>
								<Stack gap="xs">
									{section.items.map((item) => (
										<Group
											key={item.id}
											justify="space-between"
											align="center"
											gap="md"
											wrap="nowrap"
										>
											<Text size="sm" c="primary">
												{item.label}
											</Text>
											<Group gap="xs" wrap="nowrap">
												{item.tokens.map((token, tokenIndex) =>
													token.kind === "key" ? (
														<Keycap key={`${item.id}-${tokenIndex}`}>
															{token.text}
														</Keycap>
													) : (
														<Text
															key={`${item.id}-${tokenIndex}`}
															span
															size="xs"
															c="dimmed"
														>
															{token.text}
														</Text>
													),
												)}
											</Group>
										</Group>
									))}
								</Stack>
							</Stack>
						</div>
					))}
				</Stack>

				<div
					className="px-4 py-2"
					style={{
						borderTop: "1px solid var(--mantine-color-default-border)",
					}}
				>
					<Text size="xs" c="dimmed">
						<Trans>
							Shortcuts pause automatically while typing in a text field.
						</Trans>
					</Text>
				</div>
			</div>
		</Modal>
	);
};
