import { useLingui } from "@lingui/react";
import { Alert, Anchor, Button, Group, Text } from "@mantine/core";
import { WarningCircleIcon } from "@phosphor-icons/react";
import { actionTarget } from "./actions";
import { useContactSupport } from "./contactSupport";
import { useErrorPresentation } from "./useErrorPresentation";

/**
 * A failed request, said in the person's language with the one thing they can do. Use it
 * wherever a screen used to print `error.message` or the API's `detail`.
 */
export const ErrorNotice = ({
	error,
	onRetry,
	title,
	className,
	inSupport,
}: {
	error: unknown;
	onRetry?: () => void;
	title?: string;
	className?: string;
	/** In a form that writes to support: a failure offers Try again instead of Contact support. */
	inSupport?: boolean;
}) => {
	const { i18n } = useLingui();
	const presented = useErrorPresentation(error);
	const contactSupport = useContactSupport();
	if (!presented) return null;
	const target = actionTarget(presented, i18n, {
		contactSupport,
		inSupport,
		onRetry,
	});
	return (
		<Alert
			color="red"
			icon={<WarningCircleIcon size={20} />}
			title={title}
			className={className}
			data-error-code={presented.code ?? "none"}
		>
			<Group gap="sm" wrap="wrap">
				<Text size="sm">{presented.message}</Text>
				{target?.onClick && (
					<Button
						data-testid="error-notice-button"
						size="xs"
						onClick={target.onClick}
					>
						{target.label}
					</Button>
				)}
				{target?.href && (
					<Anchor data-testid="error-notice-link" size="sm" href={target.href}>
						{target.label}
					</Anchor>
				)}
			</Group>
		</Alert>
	);
};
