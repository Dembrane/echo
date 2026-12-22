import { Trans } from "@lingui/react/macro";
import { Button, Code, CopyButton, SimpleGrid } from "@mantine/core";
import { signOut } from "@/lib/auth";
import { testId } from "@/lib/testUtils";

/** Log out and in again, for an account with no password whose login is not fresh. */
export const loginAgain = async () => {
	await signOut().catch(() => {});
	window.location.assign("/login");
};

/** The codes to keep, and a way to copy them all. */
export const RecoveryCodes = ({ codes }: { codes: string[] }) => (
	<>
		<SimpleGrid cols={2} spacing="xs">
			{codes.map((c) => (
				<Code key={c} fz="sm" p={8} ta="center">
					{c}
				</Code>
			))}
		</SimpleGrid>
		<CopyButton value={codes.join("\n")}>
			{({ copied, copy }) => (
				<Button
					variant="outline"
					onClick={copy}
					{...testId("two-step-copy-codes")}
				>
					{copied ? <Trans>Copied</Trans> : <Trans>Copy codes</Trans>}
				</Button>
			)}
		</CopyButton>
	</>
);
