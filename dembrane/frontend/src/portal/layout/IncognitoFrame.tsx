import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Popover, Text, UnstyledButton } from "@mantine/core";
import { DetectiveIcon, InfoIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { incognitoNotice } from "@/lib/incognitoNotice";
import classes from "./IncognitoFrame.module.css";

/** Keep the recording subtree mounted when a query resolves or the preview changes. */
export function IncognitoFrame({
	active,
	children,
}: {
	active: boolean;
	children: ReactNode;
}) {
	const { i18n } = useLingui();
	return (
		<div className={classes.frame} data-incognito={active || undefined}>
			<main className="relative min-h-0 flex-1 overflow-y-auto">
				{children}
			</main>
			{active && (
				<Popover
					position="top"
					width="min(21rem, calc(100vw - 24px))"
					withArrow
					shadow="md"
					trapFocus
					returnFocus
				>
					<Popover.Target>
						<UnstyledButton className={classes.bar} type="button">
							<DetectiveIcon size={20} aria-hidden />
							<Trans>Incognito mode</Trans>
							<InfoIcon size={16} aria-hidden />
						</UnstyledButton>
					</Popover.Target>
					<Popover.Dropdown>
						<Text size="md">
							<Trans>Pseudonymized transcripts</Trans>
						</Text>
						<Text size="sm" mt="xs">
							{incognitoNotice(i18n.locale)}
						</Text>
					</Popover.Dropdown>
				</Popover>
			)}
		</div>
	);
}
