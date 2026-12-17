import { t } from "@lingui/core/macro";
import {
	Button,
	type ButtonProps,
	Menu,
	type MenuItemProps,
	Stack,
	Text,
} from "@mantine/core";
import { type ReactNode, useId } from "react";

/** Mirror the platform ActionDecision. A missing decision is never an invitation
 * to infer access from the row, the menu or a cached identity. */
export type ActionDecision =
	| { state: "available"; confirm: boolean }
	| { state: "blocked"; code: string; reason: string }
	| null;

export function canAct(decision: ActionDecision | undefined) {
	return decision?.state === "available";
}

interface Props extends ButtonProps {
	decision: ActionDecision | undefined;
	children: ReactNode;
	onClick: () => void;
	"data-testid"?: string;
}

/** State explains why an action is blocked, separately from incomplete form
 * input. A sensitive request uses the standard server confirmation challenge. */
export function ActionButton({
	decision,
	onClick,
	children,
	disabled,
	loading,
	...props
}: Props) {
	const help = useId();
	if (!decision) return null;
	const enabled = canAct(decision) && !disabled && !loading;
	const reason = decision.state === "blocked" ? decision.reason : null;
	const button = (
		<Button
			{...props}
			type="button"
			disabled={!enabled}
			loading={loading}
			aria-describedby={reason ? help : undefined}
			title={
				decision.state === "available" && decision.confirm
					? t`May require a fresh verification code`
					: undefined
			}
			onClick={(event) => {
				event.stopPropagation();
				if (enabled) onClick();
			}}
		>
			{children}
		</Button>
	);
	if (!reason) return button;
	return (
		<Stack gap={4} align="flex-start">
			{button}
			<Text id={help} size="xs" c="dimmed" maw={400}>
				{reason}
			</Text>
		</Stack>
	);
}

/** A menu and a full page use the same decision. Include the reason in the
 * visible label as disabled menu items may be skipped by keyboard navigation. */
export function ActionMenuItem({
	decision,
	children,
	onClick,
	disabled,
	...props
}: MenuItemProps & {
	decision: ActionDecision | undefined;
	children: ReactNode;
	onClick: () => void;
	"data-testid"?: string;
}) {
	const help = useId();
	if (!decision) return null;
	const reason = decision.state === "blocked" ? decision.reason : null;
	const enabled = canAct(decision) && !disabled;
	return (
		<Menu.Item
			{...props}
			aria-describedby={reason ? help : undefined}
			disabled={!enabled}
			title={
				decision.state === "available" && decision.confirm
					? t`May require a fresh verification code`
					: undefined
			}
			onClick={(event) => {
				event.stopPropagation();
				if (enabled) onClick();
			}}
		>
			{children}
			{reason ? (
				<Text
					id={help}
					size="xs"
					c="dimmed"
					maw={270}
					style={{ whiteSpace: "normal" }}
				>
					{reason}
				</Text>
			) : null}
		</Menu.Item>
	);
}
