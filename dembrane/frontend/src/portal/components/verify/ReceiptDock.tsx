import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader } from "@mantine/core";
import {
	ArrowRightIcon,
	MicrophoneIcon,
	PencilSimpleIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { Dock, StageControls } from "../frame/PortalFrame";
import classes from "./ReceiptDock.module.css";

/**
 * A card's buttons, every one with its word. On the stage, what to do with the card: Rewrite
 * this (from what was said out loud), Edit (type it), and Skip or Leave out (swipe left).
 * In the Dock, Back to the last card on the left and Looks right or Keep (swipe right) on
 * the right.
 */
export const DecideDock = ({
	popcorn,
	canRevise,
	onLeft,
	onRevise,
	onEdit,
	onRight,
	onBack,
}: {
	popcorn: boolean;
	/** False while the recording is paused; Edit still works. */
	canRevise: boolean;
	onLeft: () => void;
	onRevise: () => void;
	onEdit: () => void;
	onRight: () => void;
	/** Undoes the last step: the last decision, or else coming to Verify. */
	onBack?: () => void;
}) => (
	<>
		<StageControls>
			<Group wrap="wrap" gap="xs" className={classes.row}>
				<Button
					variant="outline"
					size="md"
					className={classes.grow}
					leftSection={<MicrophoneIcon size={20} weight="light" aria-hidden />}
					onClick={onRevise}
					disabled={!canRevise}
					{...testId("portal-receipt-revise-button")}
				>
					<Trans id="participant.receipt.action.rewrite">Rewrite this</Trans>
				</Button>
				<Button
					variant="outline"
					size="md"
					className={classes.grow}
					leftSection={
						<PencilSimpleIcon size={20} weight="light" aria-hidden />
					}
					onClick={onEdit}
					{...testId("portal-receipt-edit-button")}
				>
					{t`Edit`}
				</Button>
				<Button
					variant="outline"
					size="md"
					className={classes.grow}
					onClick={onLeft}
					{...testId(
						popcorn
							? "portal-receipt-leave-out-button"
							: "portal-receipt-skip-button",
					)}
				>
					{popcorn ? (
						<Trans id="participant.receipt.action.leave_out">Leave out</Trans>
					) : (
						<Trans id="participant.receipt.action.skip">Skip</Trans>
					)}
				</Button>
			</Group>
		</StageControls>
		<Dock>
			<Group data-steps wrap="wrap" gap="xs" className={classes.row}>
				<BackButton onBack={onBack} />
				<Button
					variant="filled"
					size="md"
					rightSection={<ArrowRightIcon size={16} weight="light" />}
					onClick={onRight}
					{...testId("portal-receipt-approve-button")}
				>
					{popcorn ? (
						<Trans id="participant.receipt.action.keep">Keep</Trans>
					) : (
						<Trans id="participant.receipt.action.looks_right">
							Looks right
						</Trans>
					)}
				</Button>
			</Group>
		</Dock>
	</>
);

/** Back in the Dock: undoes the last step. */
const BackButton = ({ onBack }: { onBack?: () => void }) => (
	<Button
		variant="subtle"
		color="gray"
		size="md"
		onClick={onBack}
		disabled={!onBack}
		{...testId("portal-receipt-undo-button")}
	>
		<Trans id="participant.button.back">Back</Trans>
	</Button>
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

/** The Rewrite this explainer card's one button: back to the deck. */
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
 * The done card's buttons: Back to the last card, and Finish recording. While the recording
 * finishes the pill says so, with a loader in place of the arrow; a second tap does nothing.
 */
export const FinishDock = ({
	loading,
	onFinish,
	onBack,
}: {
	loading: boolean;
	onFinish: () => void;
	onBack?: () => void;
}) => (
	<Dock>
		<Group data-steps wrap="wrap" gap="xs" className={classes.row}>
			<BackButton onBack={loading ? undefined : onBack} />
			<Button
				variant="filled"
				size="md"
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
		</Group>
	</Dock>
);
