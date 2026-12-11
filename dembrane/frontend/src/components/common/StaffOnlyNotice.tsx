import { Trans } from "@lingui/react/macro";
import { Button, Container, Stack, Text, Title } from "@mantine/core";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import { useV2Me } from "@/hooks/useV2Me";
import { signOut } from "@/lib/auth";

/**
 * What a signed-in person who is not staff sees on a staff page. Staff whose session was not
 * made with the authenticator code are told how to get their access back instead.
 */
export const StaffOnlyNotice = () => {
	const { data: me } = useV2Me();
	const navigate = useI18nNavigate();

	if (me?.staff_needs_second_factor)
		return (
			<Container size="sm" py="xl" data-testid="staff-needs-second-factor">
				<Stack align="center" gap="sm" mt="15vh">
					<Title order={2}>
						<Trans>Sign in with your authenticator code</Trans>
					</Title>
					<Text c="dimmed" size="sm" ta="center">
						<Trans>
							Staff access needs two-factor authentication. If you have not set
							it up, turn it on in your settings. Then sign out and sign in again
							with your password and the code from your authenticator app.
						</Trans>
					</Text>
					<Stack gap="xs" align="center">
						<Button variant="outline" onClick={() => navigate("/settings")}>
							<Trans>Open settings</Trans>
						</Button>
						<Button
							variant="filled"
							onClick={async () => {
								await signOut();
								window.location.assign("/");
							}}
						>
							<Trans>Sign out</Trans>
						</Button>
					</Stack>
				</Stack>
			</Container>
		);

	return (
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
};
