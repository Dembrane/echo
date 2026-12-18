import { Trans } from "@lingui/react/macro";
import { Button, Group } from "@mantine/core";
import {
	ArrowRightIcon,
	ThumbsDownIcon,
	ThumbsUpIcon,
} from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { Dock } from "../../frame/PortalFrame";
import classes from "./TalkDock.module.css";

/** A null next card ends the deck. A pending question only pauses navigation. */
export type TalkNext = "round" | "question" | "card" | "waiting" | null;

/**
 * A question card's footer: Not helpful and Good question, which rate it and move on.
 */
export const TalkRate = ({
	name,
	selected,
	onRate,
}: {
	/** Test id prefix: `${name}-good-button` and so on. */
	name: string;
	selected?: "good" | "bad";
	onRate: (rating: "good" | "bad") => void;
}) => (
	<Group wrap="wrap" gap="xs" className={classes.row}>
		<Button
			variant="outline"
			size="md"
			className={`${classes.rate} ${classes.bad}`}
			leftSection={<ThumbsDownIcon size={20} weight="light" aria-hidden />}
			aria-pressed={selected === "bad"}
			onClick={() => onRate("bad")}
			{...testId(`${name}-bad-button`)}
		>
			<Trans id="participant.explore.not_helpful">Not helpful</Trans>
		</Button>
		<Button
			variant="outline"
			size="md"
			className={`${classes.rate} ${classes.good}`}
			leftSection={<ThumbsUpIcon size={20} weight="light" aria-hidden />}
			aria-pressed={selected === "good"}
			onClick={() => onRate("good")}
			{...testId(`${name}-good-button`)}
		>
			<Trans id="participant.explore.good_question">Good question</Trans>
		</Button>
	</Group>
);

/** The last step offers Verify when enabled, or an explicit end to recording. */
export const TalkDock = ({
	name,
	onBack,
	next,
	onNext,
	onVerify,
	onFinish,
}: {
	/** Test id prefix: `${name}-next-button` and so on. */
	name: string;
	/** Undoes the last step: the previous card, or on Card 1 the Now paused menu. */
	onBack?: () => void;
	next: TalkNext;
	onNext: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
	onFinish: () => void;
}) => {
	const action = next !== null ? "next" : onVerify ? "check-receipt" : "finish";
	return (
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
					disabled={next === "waiting"}
					onClick={next === null ? (onVerify ?? onFinish) : onNext}
					{...testId(`${name}-${action}-button`)}
				>
					{action === "finish" ? (
						<Trans id="participant.receipt.finish">Finish recording</Trans>
					) : action === "check-receipt" ? (
						<Trans id="participant.talk.did_we_hear_right">
							Did we hear you right?
						</Trans>
					) : next === "round" ? (
						<Trans id="participant.talk.next">Next card</Trans>
					) : next === "card" ? (
						<Trans id="participant.talk.next">Next card</Trans>
					) : (
						<Trans id="participant.talk.next_question">Next question</Trans>
					)}
				</Button>
			</Group>
		</Dock>
	);
};
