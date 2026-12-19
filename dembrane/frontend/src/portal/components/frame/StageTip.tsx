import { t } from "@lingui/core/macro";
import { Alert, Text } from "@mantine/core";
import { LightbulbIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { testId } from "@/lib/testUtils";

/** Session storage that may be blocked: a read gives false, a write does nothing. */
const dismissed = (key: string) => {
	try {
		return sessionStorage.getItem(key) !== null;
	} catch {
		return false;
	}
};

/**
 * A tip under the open card, on the stage: what to do with it. Dismissed once, it stays
 * away for the rest of the session (per `storageKey`).
 */
export const StageTip = ({
	storageKey,
	fallback = null,
	name,
	children,
}: {
	storageKey: string;
	fallback?: ReactNode;
	/** Test id of the tip's text. */
	name?: string;
	children: ReactNode;
}) => {
	const [hidden, setHidden] = useState(() => dismissed(storageKey));
	if (hidden) return fallback;
	return (
		<Alert
			color="gray"
			bg="transparent"
			styles={{
				closeButton: { marginInlineStart: "var(--mantine-spacing-sm)" },
				icon: { marginInlineEnd: "var(--mantine-spacing-sm)" },
			}}
			icon={<LightbulbIcon size={16} weight="light" aria-hidden />}
			withCloseButton
			closeButtonLabel={t({
				id: "participant.channel.alert.dismiss",
				message: "Dismiss",
			})}
			onClose={() => {
				try {
					sessionStorage.setItem(storageKey, "1");
				} catch {}
				setHidden(true);
			}}
			px={0}
			py="sm"
		>
			<Text size="sm" {...(name ? testId(name) : {})}>
				{children}
			</Text>
		</Alert>
	);
};
