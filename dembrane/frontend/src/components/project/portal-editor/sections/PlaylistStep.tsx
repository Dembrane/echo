import { ActionIcon, Tooltip, UnstyledButton } from "@mantine/core";
import {
	CaretDownIcon,
	CaretRightIcon,
	ChatCircleTextIcon,
	CompassIcon,
	MapTrifoldIcon,
	PlusCircleIcon,
	ReceiptIcon,
	SealCheckIcon,
	TextTIcon,
	UsersIcon,
} from "@phosphor-icons/react";
import type { ComponentProps, ReactNode } from "react";
import styles from "./PlaylistStep.module.css";

/** Keep the same label for the icon, its tooltip and keyboard users. */
export function PlaylistAction({
	label,
	...props
}: ComponentProps<"button"> & { label: string }) {
	return (
		<Tooltip
			label={label}
			events={{ focus: true, hover: true, touch: true }}
			withArrow
		>
			<span className={styles.action}>
				<ActionIcon
					type="button"
					size="lg"
					variant="subtle"
					color="gray"
					aria-label={label}
					{...props}
				/>
			</span>
		</Tooltip>
	);
}

const icons = {
	demographics: UsersIcon,
	explore: CompassIcon,
	invite: PlusCircleIcon,
	map: MapTrifoldIcon,
	question: ChatCircleTextIcon,
	receipt: ReceiptIcon,
	title: TextTIcon,
	verify: SealCheckIcon,
};

export type StepKind = keyof typeof icons;

interface Props {
	kind: StepKind;
	label: string;
	description?: ReactNode;
	actions?: ReactNode;
	children?: ReactNode;
	id?: string;
	testId?: string;
	triggerId?: string;
	onSelect?: () => void;
	expanded?: boolean;
	controls?: string;
}

/** One header for the whole playlist. Keep the disclosure and the controls
 * beside each other so toggling a switch never also toggles the disclosure. */
export function PlaylistStep({
	kind,
	label,
	description,
	actions,
	children,
	id,
	testId,
	triggerId,
	onSelect,
	expanded,
	controls,
}: Props) {
	const Icon = icons[kind];
	const reorderable =
		kind === "question" || kind === "demographics" || kind === "explore";
	const Caret = expanded ? CaretDownIcon : CaretRightIcon;
	const model = kind === "explore" || kind === "verify";
	const header = (
		<>
			{!model && <Icon size={20} aria-hidden />}
			<span className={styles.copy}>
				<span data-model-label={model || undefined}>
					{model && <Icon size={20} aria-hidden />}
					{label}
				</span>
				{description && (
					<span className={styles.description}>{description}</span>
				)}
			</span>
			{expanded !== undefined && <Caret size={16} aria-hidden />}
		</>
	);
	return (
		<div
			id={id}
			data-testid={testId}
			data-kind={kind}
			data-expanded={expanded || undefined}
			className={styles.step}
		>
			<div className={styles.header}>
				<h3 className={styles.heading}>
					{onSelect ? (
						<UnstyledButton
							type="button"
							className={styles.title}
							data-testid={triggerId}
							aria-expanded={expanded}
							aria-controls={controls}
							onClick={onSelect}
						>
							{header}
						</UnstyledButton>
					) : (
						<span className={styles.title}>{header}</span>
					)}
				</h3>
				{actions && (
					<div
						className={
							reorderable
								? `${styles.actions} ${styles.reorder}`
								: styles.actions
						}
					>
						{actions}
					</div>
				)}
			</div>
			{children}
		</div>
	);
}
