import { Trans } from "@lingui/react/macro";
import { Container, Stack, Text, Title } from "@mantine/core";

/** What a signed-in person who is not staff sees on a staff page. */
export const StaffOnlyNotice = () => (
	<Container size="sm" py="xl">
		<Stack align="center" gap="sm" mt="15vh">
			<Title order={2}>
				<Trans>Staff only</Trans>
			</Title>
			<Text c="dimmed" size="sm" ta="center">
				<Trans>
					This area is for dembrane staff. If you think you should have access,
					email support@dembrane.com.
				</Trans>
			</Text>
		</Stack>
	</Container>
);
