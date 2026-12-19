import { Trans } from "@lingui/react/macro";
import { Button, Group } from "@mantine/core";
import { ArrowRightIcon } from "@phosphor-icons/react";
import { testId } from "@/lib/testUtils";
import { portalButtons } from "@/portal/components/frame/portalButtons";
import { Dock } from "../../frame/PortalFrame";

/** A null next card ends the deck. A pending question only pauses navigation. */
export type TalkNext = "round" | "question" | "card" | "waiting" | null;

/** The last step offers Verify when enabled, or an explicit end to recording. */
export const TalkDock = ({
	name,
	onBack,
	moving,
	next,
	onNext,
	onVerify,
	onFinish,
}: {
	/** Test id prefix: `${name}-next-button` and so on. */
	name: string;
	/** Undoes the last step: the previous card, or on Card 1 the Now paused menu. */
	onBack?: () => void;
	moving?: boolean;
	next: TalkNext;
	onNext: () => void;
	/** Opens Verify; set when Verify is on. */
	onVerify?: () => void;
	onFinish: () => void;
}) => {
	const action = next !== null ? "next" : onVerify ? "check-receipt" : "finish";
	return (
		<Dock>
			<Group data-steps wrap="nowrap" gap="sm">
				<Button
					variant="subtle"
					color="gray"
					{...portalButtons.navigation}
					className="app-flush shrink-0"
					onClick={onBack}
					disabled={!onBack || moving}
					{...testId(`${name}-previous-button`)}
				>
					<Trans id="participant.button.back">Back</Trans>
				</Button>
				<Button
					variant="filled"
					{...portalButtons.navigation}
					data-wrap
					rightSection={<ArrowRightIcon size={16} weight="light" />}
					loading={moving}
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
