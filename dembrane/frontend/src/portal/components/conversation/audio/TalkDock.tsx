import { Trans } from "@lingui/react/macro";
import { Button, Group, Stack } from "@mantine/core";
import {
	ArrowRightIcon,
	ThumbsDownIcon,
	ThumbsUpIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { testId } from "@/lib/testUtils";
import { Dock, StageControls } from "../../frame/PortalFrame";
import classes from "./TalkDock.module.css";

/**
 * What the pill leads to: a question, another card, a question still on its way (the pill
 * waits), or nothing more (the pill is Check receipt with Verify on, else it waits).
 */
export type TalkNext = "question" | "card" | "waiting" | null;

/**
 * The Talk controls, as Verify's. On the stage, on a question card: Not helpful and Good
 * question, which rate it and move on. In the Dock, one row: Back on the left, the pill on
 * the right, Next question (or Next card). Past the last card the pill is Check receipt.
 */
export const TalkDock = ({
	name,
	notice,
	onRate,
	onBack,
	next,
	onNext,
	onVerify,
}: {
	/** Test id prefix: `${name}-good-button` and so on. */
	name: string;
	/** A line above the buttons. */
	notice?: ReactNode;
	/** Set on a question card. */
	onRate?: (rating: "good" | "bad") => void;
	/** Undoes the last step: the previous card, or on Card 1 the Now paused menu. */
	onBack?: () => void;
	next: TalkNext;
	onNext: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
}) => {
	const receiptPill = next === null && !!onVerify;
	return (
		<>
			{(notice || onRate) && (
				<StageControls>
					<Stack gap="xs">
						{notice}
						{onRate && (
							<Group wrap="wrap" gap="xs" className={classes.row}>
								<Button
									variant="outline"
									size="md"
									className={`${classes.rate} ${classes.bad}`}
									leftSection={
										<ThumbsDownIcon size={20} weight="light" aria-hidden />
									}
									onClick={() => onRate("bad")}
									{...testId(`${name}-bad-button`)}
								>
									<Trans id="participant.explore.not_helpful">
										Not helpful
									</Trans>
								</Button>
								<Button
									variant="outline"
									size="md"
									className={`${classes.rate} ${classes.good}`}
									leftSection={
										<ThumbsUpIcon size={20} weight="light" aria-hidden />
									}
									onClick={() => onRate("good")}
									{...testId(`${name}-good-button`)}
								>
									<Trans id="participant.explore.good_question">
										Good question
									</Trans>
								</Button>
							</Group>
						)}
					</Stack>
				</StageControls>
			)}
			<Dock>
				<Group data-steps wrap="wrap" gap="xs" className={classes.row}>
					<Button
						variant="subtle"
						color="gray"
						size="md"
						onClick={onBack}
						disabled={!onBack}
						{...testId(`${name}-previous-button`)}
					>
						<Trans id="participant.button.back">Back</Trans>
					</Button>
					<Button
						variant="filled"
						size="md"
						rightSection={<ArrowRightIcon size={16} weight="light" />}
						disabled={!receiptPill && (next === null || next === "waiting")}
						onClick={receiptPill ? onVerify : onNext}
						{...testId(
							receiptPill
								? `${name}-check-receipt-button`
								: `${name}-next-button`,
						)}
					>
						{receiptPill ? (
							<Trans id="participant.button.verify_prompt.check_receipt">
								Check receipt
							</Trans>
						) : next === "card" ? (
							<Trans id="participant.talk.next">Next card</Trans>
						) : (
							<Trans id="participant.talk.next_question">Next question</Trans>
						)}
					</Button>
				</Group>
			</Dock>
		</>
	);
};
