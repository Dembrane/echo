import { Trans } from "@lingui/react/macro";
import { Button, Container, Stack, Text, Title } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { V2_ME_KEY } from "@/hooks/useV2Me";
import { StaffI18n } from "../i18n";
import { confirmStaffAction } from "./ConfirmStaffAction";

export function StaffLockedNotice() {
	const client = useQueryClient();
	const [busy, setBusy] = useState(false);
	const pending = useRef<AbortController | null>(null);
	useEffect(() => () => pending.current?.abort(), []);
	async function unlock() {
		if (pending.current) return;
		const controller = new AbortController();
		pending.current = controller;
		setBusy(true);
		try {
			if (await confirmStaffAction(controller.signal))
				await client.invalidateQueries({ exact: true, queryKey: V2_ME_KEY });
		} finally {
			pending.current = null;
			setBusy(false);
		}
	}
	return (
		<StaffI18n>
			<Container size="sm" py="xl">
				<Stack align="center" gap="sm" mt="15vh">
					<Title order={2}>
						<Trans>Staff dashboard locked</Trans>
					</Title>
					<Text c="dimmed" size="sm" ta="center">
						<Trans>
							After ten minutes of inactivity, use your authenticator code to
							reopen the dashboard.
						</Trans>
					</Text>
					<Button loading={busy} onClick={() => void unlock()}>
						<Trans>Unlock dashboard</Trans>
					</Button>
				</Stack>
			</Container>
		</StaffI18n>
	);
}
