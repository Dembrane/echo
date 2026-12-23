import { Trans } from "@lingui/react/macro";
import { Button, Group, Text } from "@mantine/core";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import type { SignInState } from "../useSignIn";
import classes from "./Setup.module.css";
import { Step } from "./Step";
import { useFinishSetup } from "./useSetup";

/** Step 4: finishing. Whether Microsoft is required is chosen under Two-step sign-in. */
export const FinishStep = ({
	orgId,
	state,
	onFinished,
}: {
	orgId: string;
	state: SignInState;
	onFinished: () => void;
}) => {
	const finish = useFinishSetup(orgId);
	const props = {
		number: 4,
		title: <Trans>Finish setup</Trans>,
		who: <Trans>You</Trans>,
	};

	if (!state.connection || !state.enforce.allowed)
		return (
			<Step {...props} state="todo" collapsed>
				<Text size="sm" c="dimmed">
					<Trans>First test the sign-in yourself.</Trans>
				</Text>
			</Step>
		);

	return (
		<Step {...props} state="current">
			<div className={classes.stack}>
				<Text size="sm">
					<Trans>
						To require Microsoft, choose it afterwards under Two-step sign-in.
					</Trans>
				</Text>
				<Group gap="sm">
					<Button
						variant="filled"
						loading={finish.isPending}
						onClick={() =>
							finish.mutate(undefined, { onSuccess: () => onFinished() })
						}
						data-testid="sso-finish"
					>
						<Trans>Finish setup</Trans>
					</Button>
				</Group>
				{finish.error && <ErrorNotice error={finish.error} />}
			</div>
		</Step>
	);
};
