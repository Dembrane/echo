import { Trans } from "@lingui/react/macro";
import { Button, Group, Loader, SimpleGrid } from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	PencilSimpleIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { Dock } from "../frame/PortalFrame";
import { portalButtons } from "../frame/portalButtons";
import classes from "./ReceiptCard.module.css";

const cardAction = {
	...portalButtons.card,
	className: classes.action,
	color: "gray",
	"data-wrap": true,
} as const;

/** Gestures and the two outside buttons share the same handlers. */
export const CardActions = ({
	canRevise,
	onLeft,
	onRight,
	onEdit,
}: {
	canRevise: boolean;
	onLeft: () => void;
	onRight: () => void;
	onEdit: () => void;
}) => (
	<SimpleGrid cols={3} spacing={5} className={classes.actions}>
		<Button
			{...cardAction}
			leftSection={<ArrowLeftIcon size={16} weight="light" aria-hidden />}
			onClick={onLeft}
			disabled={!canRevise}
			{...testId("portal-receipt-revise-button")}
		>
			<Trans>Rewrite</Trans>
		</Button>
		<Button
			{...cardAction}
			leftSection={<PencilSimpleIcon size={16} weight="light" aria-hidden />}
			onClick={onEdit}
			{...testId("portal-receipt-edit-button")}
		>
			<Trans>Edit</Trans>
		</Button>
		<Button
			{...cardAction}
			rightSection={<ArrowRightIcon size={16} weight="light" aria-hidden />}
			onClick={onRight}
			{...testId("portal-receipt-approve-button")}
		>
			<Trans id="participant.receipt.action.approve">Approve</Trans>
		</Button>
	</SimpleGrid>
);

/** Back in the Dock: undoes the last step. */
const BackButton = ({ onBack }: { onBack?: () => void }) => (
	<Button
		variant="subtle"
		color="gray"
		{...portalButtons.navigation}
		className="app-flush shrink-0"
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
	saving,
	onCancel,
	onSave,
}: {
	/** Nothing typed: Save waits. */
	empty: boolean;
	saving?: boolean;
	onCancel: () => void;
	onSave: () => void;
}) => (
	<Dock>
		<Group data-steps wrap="nowrap" gap="sm">
			<Button
				variant="subtle"
				color="gray"
				{...portalButtons.navigation}
				className="app-flush shrink-0"
				onClick={onCancel}
				disabled={saving}
				{...testId("portal-receipt-cancel-button")}
			>
				<Trans id="participant.receipt.action.cancel">Cancel</Trans>
			</Button>
			<Button
				variant="filled"
				{...portalButtons.navigation}
				data-wrap
				onClick={onSave}
				loading={saving}
				disabled={empty}
				{...testId("portal-receipt-save-button")}
			>
				<Trans id="participant.receipt.action.save">Save</Trans>
			</Button>
		</Group>
	</Dock>
);

/** The Rewrite explainer card's one button: back to the deck. */
export const ExplainerDock = ({ onDismiss }: { onDismiss: () => void }) => (
	<Dock>
		<Button
			variant="filled"
			{...portalButtons.navigation}
			data-wrap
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
 * Back and Wrap up stay in the same positions throughout the deck. While the recording
 * finishes the pill says so, with a loader in place of the arrow; a second tap does nothing.
 */
export const FinishDock = ({
	loading,
	saving,
	onFinish,
	onBack,
}: {
	loading: boolean;
	saving?: boolean;
	onFinish: () => void;
	onBack?: () => void;
}) => (
	<Dock>
		<Group data-steps wrap="nowrap" gap="sm">
			<BackButton onBack={loading ? undefined : onBack} />
			<Button
				variant="filled"
				{...portalButtons.navigation}
				data-wrap
				aria-busy={loading || saving}
				disabled={saving}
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
					<Trans>Wrap up</Trans>
				)}
			</Button>
		</Group>
	</Dock>
);
