import { t } from "@lingui/core/macro";
import { Button, Menu } from "@mantine/core";
import {
	ChatCircleIcon,
	CheckIcon,
	GearSixIcon,
	PopcornIcon,
	StackSimpleIcon,
	UsersThreeIcon,
} from "@phosphor-icons/react";
import classes from "./ViewSettings.module.css";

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
}: {
	options: readonly T[];
	selected: T | null;
	onSelect: (content: T) => void;
	className: string;
}) {
	const labels = choices();
	return (
		<fieldset className={className} aria-label={t`Show`}>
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
						leftSection={<Icon aria-hidden size={18} />}
						data-testid={`map-${id}`}
					>
						{label}
					</Button>
				);
			})}
		</fieldset>
	);
}

export function ViewSettings<T extends keyof ReturnType<typeof choices>>({
	options,
	selected,
	onSelect,
	layouts,
	viewId,
	onView,
}: {
	options: readonly T[];
	selected: T;
	onSelect: (id: T) => void;
	layouts?: readonly { id: string; label: string }[];
	viewId?: string;
	onView?: (id: string) => void;
}) {
	const labels = choices();
	const [, content] = labels[selected];
	const layout = layouts?.find((v) => v.id === viewId);
	const showLayouts = layouts && layouts.length > 1 && onView;
	if (options.length < 2 && !showLayouts) return null;
	const label = t`View settings`;
	const description = layout ? `${content} · ${layout.label}` : content;
	return (
		<Menu position="top-start" width={252} withinPortal>
			<Menu.Target>
				<Button
					size="xs"
					color="gray"
					className={classes.trigger}
					aria-label={label}
					aria-description={description}
					title={`${label} · ${description}`}
					data-testid="presentation-content"
					data-content={selected}
					leftSection={<GearSixIcon aria-hidden size={16} />}
				>
					{label}
				</Button>
			</Menu.Target>
			<Menu.Dropdown
				className={classes.menu}
				onKeyDown={(e) => {
					if (e.key === "Escape") e.stopPropagation();
				}}
			>
				{options.length > 1 && (
					<>
						<Menu.Label>{t`Show`}</Menu.Label>
						{options.map((id) => {
							const [OptionIcon, name] = labels[id];
							return (
								<Menu.Item
									key={id}
									leftSection={<OptionIcon aria-hidden size={17} />}
									rightSection={
										id === selected && <CheckIcon aria-hidden size={16} />
									}
									aria-current={id === selected || undefined}
									data-testid={`presentation-${id}`}
									onClick={() => {
										if (id !== selected) onSelect(id);
									}}
								>
									{name}
								</Menu.Item>
							);
						})}
					</>
				)}
				{showLayouts && (
					<>
						{options.length > 1 && <Menu.Divider />}
						<Menu.Label>{t`Layout`}</Menu.Label>
						{layouts.map((v) => (
							<Menu.Item
								key={v.id}
								aria-current={v.id === viewId || undefined}
								data-testid={`report-v2-layout-${v.id}`}
								rightSection={
									v.id === viewId && <CheckIcon aria-hidden size={16} />
								}
								onClick={() => onView(v.id)}
							>
								{v.label}
							</Menu.Item>
						))}
					</>
				)}
			</Menu.Dropdown>
		</Menu>
	);
}
