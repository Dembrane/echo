import { Trans } from "@lingui/react/macro";
import { Alert, Button, Group } from "@mantine/core";

export function LoadFailure({ retry }: { retry: () => void }) {
	return (
		<Alert color="red" role="alert">
			<Group gap="sm">
				<Trans>The records could not be loaded.</Trans>
				<Button size="xs" variant="default" onClick={retry}>
					<Trans>Try again</Trans>
				</Button>
			</Group>
		</Alert>
	);
}
