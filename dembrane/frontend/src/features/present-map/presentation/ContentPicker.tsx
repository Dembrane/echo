import { t } from "@lingui/core/macro";
import { Button } from "@mantine/core";
import {
	ChatCircleIcon,
	PopcornIcon,
	StackSimpleIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";

const choices = () =>
	({
		both: [StackSimpleIcon, t`Both`],
		conversations: [ChatCircleIcon, t`Conversations`],
		points: [PopcornIcon, t`Key points`],
		stakeholders: [UsersThreeIcon, t`Stakeholders`],
	}) as const;

/** The content stays in the same order wherever the reader can change the layout. */
export function ContentPicker<T extends keyof ReturnType<typeof choices>>({
	options,
	selected,
	onSelect,
	className,
	presenting = false,
}: {
	options: readonly T[];
	selected: T | null;
	onSelect: (content: T) => void;
	className: string;
	presenting?: boolean;
}) {
	const labels = choices();
	return (
		<fieldset
			className={className}
			aria-label={t`Show`}
			data-testid={presenting ? "presentation-content" : undefined}
		>
			{options.map((id) => {
				const [Icon, label] = labels[id];
				return (
					<Button
						color="gray"
						size="sm"
						key={id}
						variant="subtle"
						aria-pressed={id === selected}
						onClick={() => {
							if (id !== selected) onSelect(id);
						}}
						leftSection={!presenting && <Icon aria-hidden size={18} />}
						data-testid={`${presenting ? "presentation" : "map"}-${id}`}
					>
						{label}
					</Button>
				);
			})}
		</fieldset>
	);
}
