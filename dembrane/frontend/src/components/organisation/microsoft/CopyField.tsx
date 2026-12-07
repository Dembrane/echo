import { t } from "@lingui/core/macro";
import { ActionIcon, CopyButton, TextInput, Tooltip } from "@mantine/core";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";

/** A value the admin pastes elsewhere (Microsoft, a DNS provider). */
export const CopyField = ({
	label,
	value,
}: {
	label: string;
	value: string;
}) => (
	<TextInput
		label={label}
		value={value}
		readOnly
		onFocus={(e) => e.currentTarget.select()}
		rightSection={
			<CopyButton value={value} timeout={2000}>
				{({ copied, copy }) => (
					<Tooltip label={copied ? t`Copied` : t`Copy`} withArrow>
						<ActionIcon
							variant="subtle"
							color={copied ? "teal" : "gray"}
							onClick={copy}
							aria-label={copied ? t`Copied` : t`Copy ${label}`}
						>
							{copied ? <CheckIcon size={20} /> : <CopyIcon size={20} />}
						</ActionIcon>
					</Tooltip>
				)}
			</CopyButton>
		}
	/>
);
