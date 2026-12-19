import { Trans } from "@lingui/react/macro";
import { Button, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { testId } from "@/lib/testUtils";
import { portalButtons } from "./portalButtons";

/** Exiting early is a separate choice. Neither step changes a card's status. */
export function ReviewExit({
	onFinish,
	onReview,
	disabled,
}: {
	onFinish: () => void;
	onReview: () => void;
	disabled: boolean;
}) {
	const [confirm, setConfirm] = useState(false);
	return (
		<Stack gap="md">
			<Text aria-live="polite">
				{confirm ? (
					<Trans>
						Unchecked cards will stay unverified. Only approved cards appear on
						a shared receipt.
					</Trans>
				) : (
					<Trans>
						There are cards left to check. You can rewrite, edit or approve each
						one.
					</Trans>
				)}
			</Text>
			<Button
				{...portalButtons.navigation}
				data-wrap
				variant="filled"
				onClick={onReview}
				{...testId("portal-review-continue")}
			>
				<Trans>Continue review</Trans>
			</Button>
			{confirm ? (
				<Button
					{...portalButtons.card}
					data-wrap
					variant="outline"
					color="gray"
					disabled={disabled}
					onClick={onFinish}
					{...testId("portal-review-confirm-exit")}
				>
					<Trans>Finish without verifying</Trans>
				</Button>
			) : (
				<Button
					{...portalButtons.card}
					data-wrap
					variant="subtle"
					color="gray"
					onClick={() => setConfirm(true)}
					{...testId("portal-review-no-time")}
				>
					<Trans>I don’t have time</Trans>
				</Button>
			)}
		</Stack>
	);
}
