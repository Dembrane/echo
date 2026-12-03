import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group, Loader } from "@mantine/core";
import {
	ArrowDownIcon,
	ArrowLeftIcon,
	ArrowRightIcon,
	ArrowUpIcon,
	PencilSimpleIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { Dock } from "../frame/PortalFrame";
import classes from "./ReceiptDock.module.css";

/**
 * The compass row: the buttons sit where the card's gestures point. Left is Leave out (a
 * popcorn) or Skip, the middle is Revise (push up) and Edit (pull down), right is the pill.
 */
export const CompassDock = ({
	popcorn,
	canRevise,
	onLeft,
	onRevise,
	onEdit,
	onRight,
}: {
	popcorn: boolean;
	/** False while the recording is paused; Edit still works. */
	canRevise: boolean;
	onLeft: () => void;
	onRevise: () => void;
	onEdit: () => void;
	onRight: () => void;
}) => (
	<Dock>
		<Group data-steps wrap="wrap" gap="xs" className={classes.row}>
			<Button
				variant="subtle"
				color="gray"
				size="md"
				onClick={onLeft}
				{...testId(
					popcorn
						? "portal-receipt-leave-out-button"
						: "portal-receipt-skip-button",
				)}
			>
				{/* On a phone, Skip (which Undo brings back) is its arrow; Leave out keeps its
				    word, so a bare arrow never reads as Back. */}
				<Box component="span" className={classes.direction}>
					<ArrowLeftIcon size={16} weight="light" aria-hidden />
					<Box
						component="span"
						className={popcorn ? undefined : "max-sm:sr-only"}
					>
						{popcorn ? (
							<Trans id="participant.receipt.action.leave_out">Leave out</Trans>
						) : (
							<Trans id="participant.receipt.action.skip">Skip</Trans>
						)}
					</Box>
				</Box>
			</Button>
			<Button.Group>
				<Button
					size="md"
					onClick={onRevise}
					disabled={!canRevise}
					{...testId("portal-receipt-revise-button")}
				>
					<Box component="span" className={classes.direction}>
						<ArrowUpIcon size={16} weight="light" aria-hidden />
						<span>
							<Trans id="participant.receipt.action.revise">Revise</Trans>
						</span>
					</Box>
				</Button>
				<Button
					size="md"
					aria-label={t`Edit`}
					onClick={onEdit}
					{...testId("portal-receipt-edit-button")}
				>
					<Box component="span" className={classes.direction}>
						<ArrowDownIcon size={16} weight="light" aria-hidden />
						<PencilSimpleIcon size={20} weight="light" aria-hidden />
					</Box>
				</Button>
			</Button.Group>
			<Button
				variant="filled"
				size="md"
				rightSection={<ArrowRightIcon size={16} weight="light" />}
				// Keep's longer words (Behalten, Behouden) need the room on a phone.
				classNames={popcorn ? { section: "max-sm:hidden" } : undefined}
				onClick={onRight}
				{...testId("portal-receipt-approve-button")}
			>
				{popcorn ? (
					<Trans id="participant.receipt.action.keep">Keep</Trans>
				) : (
					<Trans id="participant.receipt.action.looks_right">Looks right</Trans>
				)}
			</Button>
		</Group>
	</Dock>
);

/** While a card is edited: Cancel on the left, Save on the right. */
export const EditDock = ({
	empty,
	onCancel,
	onSave,
}: {
	/** Nothing typed: Save waits. */
	empty: boolean;
	onCancel: () => void;
	onSave: () => void;
}) => (
	<Dock>
		<Group data-steps wrap="nowrap" gap="sm">
			<Button
				variant="subtle"
				color="gray"
				size="md"
				onClick={onCancel}
				{...testId("portal-receipt-cancel-button")}
			>
				<Trans id="participant.receipt.action.cancel">Cancel</Trans>
			</Button>
			<Button
				variant="filled"
				size="md"
				onClick={onSave}
				disabled={empty}
				{...testId("portal-receipt-save-button")}
			>
				<Trans id="participant.receipt.action.save">Save</Trans>
			</Button>
		</Group>
	</Dock>
);

/** The onboarding card's one button. */
export const StartDock = ({ onStart }: { onStart: () => void }) => (
	<Dock>
		<Button
			variant="filled"
			size="md"
			fullWidth
			onClick={onStart}
			{...testId("portal-receipt-start-button")}
		>
			<Trans id="participant.receipt.onboarding.start">Start checking</Trans>
		</Button>
	</Dock>
);

/** The Revise explainer card's one button: back to the deck. */
export const ExplainerDock = ({ onDismiss }: { onDismiss: () => void }) => (
	<Dock>
		<Button
			variant="filled"
			size="md"
			fullWidth
			rightSection={<ArrowRightIcon size={16} weight="light" />}
			onClick={onDismiss}
			{...testId("portal-receipt-explainer-dismiss")}
		>
			<Trans id="participant.receipt.explainer.next_card">
				Got it, next card
			</Trans>
		</Button>
	</Dock>
);

/**
 * The done card's one button. While the recording finishes it says so, with a loader in
 * place of the arrow; a second tap does nothing.
 */
export const FinishDock = ({
	loading,
	onFinish,
}: {
	loading: boolean;
	onFinish: () => void;
}) => (
	<Dock>
		<Button
			variant="filled"
			size="md"
			fullWidth
			aria-busy={loading}
			rightSection={
				loading ? (
					<Loader size="xs" color="currentColor" />
				) : (
					<ArrowRightIcon size={16} weight="light" />
				)
			}
			onClick={loading ? undefined : onFinish}
			{...testId("portal-receipt-finish-button")}
		>
			{loading ? (
				<Trans id="participant.receipt.finishing">
					Wrapping up your receipt
				</Trans>
			) : (
				<Trans id="participant.receipt.finish">Finish recording</Trans>
			)}
		</Button>
	</Dock>
);
