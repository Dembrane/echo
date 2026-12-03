import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Button, Group } from "@mantine/core";
import {
	ArrowLeftIcon,
	ArrowRightIcon,
	ArrowUpIcon,
	PencilSimpleIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { Dock } from "../frame/PortalFrame";

/** Slimmer sides on a phone, so the row fits on one line in German at 360 px. */
const PHONE_PX = { base: "xs", sm: "sm" };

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
}) => {
	// On a phone, Leave out keeps its word, so a bare arrow never reads as Back; to fit
	// German, the popcorn row drops its arrows instead. Skip, which Undo brings back, keeps
	// only its arrow.
	const arrows = popcorn ? { section: "max-sm:hidden" } : undefined;
	return (
		<Dock>
			<Group data-steps wrap="nowrap" gap="xs">
				<Button
					variant="subtle"
					color="gray"
					size="md"
					px={PHONE_PX}
					leftSection={<ArrowLeftIcon size={16} weight="light" />}
					classNames={arrows}
					onClick={onLeft}
					{...testId(
						popcorn
							? "portal-receipt-leave-out-button"
							: "portal-receipt-skip-button",
					)}
				>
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
				</Button>
				<Button.Group>
					<Button
						size="md"
						px={PHONE_PX}
						leftSection={<ArrowUpIcon size={16} weight="light" />}
						classNames={arrows}
						onClick={onRevise}
						disabled={!canRevise}
						{...testId("portal-receipt-revise-button")}
					>
						<Trans id="participant.receipt.action.revise">Revise</Trans>
					</Button>
					<Button
						size="md"
						px={PHONE_PX}
						aria-label={t`Edit`}
						onClick={onEdit}
						{...testId("portal-receipt-edit-button")}
					>
						<PencilSimpleIcon size={20} weight="light" />
					</Button>
				</Button.Group>
				<Button
					variant="filled"
					size="md"
					px={PHONE_PX}
					rightSection={<ArrowRightIcon size={16} weight="light" />}
					classNames={arrows}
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
	);
};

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

/** The done card: Finish, alone, on the left (not a row of steps). */
export const FinishDock = ({
	loading,
	onFinish,
}: {
	loading: boolean;
	onFinish: () => void;
}) => (
	<Dock>
		<Group gap="sm" wrap="nowrap">
			<Button
				variant="filled"
				size="md"
				onClick={onFinish}
				loading={loading}
				disabled={loading}
				{...testId("portal-receipt-finish-button")}
			>
				<Trans id="participant.receipt.finish">Finish recording</Trans>
			</Button>
		</Group>
	</Dock>
);
