import { t } from "@lingui/core/macro";
import { ActionIcon, Group, Text } from "@mantine/core";
import { LightbulbIcon, XIcon } from "@phosphor-icons/react";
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
		<Group
			gap="xs"
			wrap="nowrap"
			align="flex-start"
			className="bg-[var(--app-action-tint)] py-2 ps-2 pe-1"
		>
			<LightbulbIcon
				size={16}
				weight="light"
				aria-hidden
				className="h-[1lh] flex-none"
			/>
			<Text size="sm" className="flex-1" {...(name ? testId(name) : {})}>
				{children}
			</Text>
			<ActionIcon
				variant="subtle"
				color="gray"
				size="md"
				aria-label={t({
					id: "participant.channel.alert.dismiss",
					message: "Dismiss",
				})}
				onClick={() => {
					try {
						sessionStorage.setItem(storageKey, "1");
					} catch {}
					setHidden(true);
				}}
			>
				<XIcon size={16} />
			</ActionIcon>
		</Group>
	);
};
