import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	getDefaultZIndex,
	Loader,
	Modal,
	Stack,
	Text,
} from "@mantine/core";
import type { ReactNode } from "react";

type ConfirmModalProps = {
	opened: boolean;
	onClose: () => void;
	onConfirm: () => void;
	/** The second button, when it answers differently from closing (Decline). */
	onCancel?: () => void;
	title: string;
	message: ReactNode;
	/** A block under the message, such as the note someone wrote. It brings its own text. */
	detail?: ReactNode;
	confirmLabel?: ReactNode;
	cancelLabel?: ReactNode;
	confirmColor?: string;
	loading?: boolean;
	/**
	 * For a change that cannot be called off while it runs, such as one that ends on another
	 * site: the confirm button keeps its label beside the loader, and nothing else answers.
	 */
	committing?: boolean;
	/**
	 * For a dialog that opens by itself: focus starts on its text, not on a control, so no
	 * ring shows and Enter answers nothing by accident.
	 */
	focusBody?: boolean;
	"data-testid"?: string;
};

export const ConfirmModal = ({
	opened,
	onClose,
	onConfirm,
	onCancel,
	title,
	message,
	detail,
	confirmLabel,
	cancelLabel,
	confirmColor = "primary",
	loading = false,
	committing = false,
	focusBody = false,
	"data-testid": dataTestId,
}: ConfirmModalProps) => (
	<Modal
		opened={opened}
		onClose={onClose}
		title={title}
		// Above the dialog that asked for it, whichever mounted first.
		zIndex={getDefaultZIndex("modal") + 1}
		data-testid={dataTestId}
		{...(committing && {
			closeOnClickOutside: false,
			closeOnEscape: false,
			withCloseButton: false,
		})}
	>
		<Stack
			gap="md"
			{...(focusBody && {
				className: "outline-none",
				"data-autofocus": true,
				tabIndex: -1,
			})}
		>
			<Text size="sm">{message}</Text>
			{detail}
			<Group gap="sm">
				<Button
					variant="filled"
					color={confirmColor}
					// Not disabled and not Mantine's loading, which hides the label.
					onClick={committing ? undefined : onConfirm}
					loading={loading && !committing}
					leftSection={
						committing ? <Loader size="xs" color="currentColor" /> : undefined
					}
					aria-busy={committing || undefined}
					// A long label has no room beside the loader on a phone, so it wraps.
					{...(committing && {
						h: "auto",
						mih: "var(--button-height)",
						py: 6,
						styles: { label: { lineHeight: 1.35, whiteSpace: "normal" } },
					})}
					data-testid={dataTestId ? `${dataTestId}-confirm` : undefined}
				>
					{confirmLabel ?? <Trans>Confirm</Trans>}
				</Button>
				<Button
					variant="subtle"
					color="gray"
					onClick={onCancel ?? onClose}
					disabled={committing}
					data-testid={dataTestId ? `${dataTestId}-cancel` : undefined}
				>
					{cancelLabel ?? <Trans>Cancel</Trans>}
				</Button>
			</Group>
		</Stack>
	</Modal>
);
