import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Alert, Anchor, Button, Stack, TextInput, Title } from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useSearchParams } from "react-router";
import { useRequestPasswordResetMutation } from "@/components/auth/hooks";
import { MicrosoftResetSent } from "@/components/auth/microsoft/LoginParts";
import { MicrosoftRequiredNotice } from "@/components/auth/microsoft/MicrosoftRequiredNotice";
import { I18nLink } from "@/components/common/i18nLink";
import { discoverOrgSignIn } from "@/lib/auth";
import { testId } from "@/lib/testUtils";

export const RequestPasswordResetRoute = () => {
	useDocumentTitle(t`Request password reset | dembrane`);
	// The "you already have an account" email links here with ?email=.
	const [searchParams] = useSearchParams();
	const { register, handleSubmit, formState } = useForm<{ email: string }>({
		defaultValues: { email: searchParams.get("email") ?? "" },
	});

	const requestPasswordResetMutation = useRequestPasswordResetMutation();

	// The address when its organisation signs in with Microsoft. The request is sent all
	// the same and answers every address alike; only the domain decides what is shown.
	const [microsoftEmail, setMicrosoftEmail] = useState<string | null>(null);

	const onSubmit = handleSubmit(async (data) => {
		// A failed look-up changes nothing: the server decides who gets a link.
		const found = await discoverOrgSignIn(data.email).catch(() => null);
		setMicrosoftEmail(found?.required ? data.email : null);
		requestPasswordResetMutation.mutate(data.email);
	});

	return (
		<div className="h-full w-full">
			<Stack className="h-full">
				<Stack className="flex-grow">
					<Title order={2}>
						<Trans>Request password reset</Trans>
					</Title>

					{requestPasswordResetMutation.isSuccess ? (
						<Stack {...testId("auth-password-reset-sent")}>
							{microsoftEmail ? (
								<MicrosoftRequiredNotice email={microsoftEmail}>
									<MicrosoftResetSent />
								</MicrosoftRequiredNotice>
							) : (
								<Alert color="green" variant="light">
									<Trans>
										If an account exists for{" "}
										<b>{requestPasswordResetMutation.variables}</b>, we sent it
										a link to reset your password. Check your inbox and spam
										folder.
									</Trans>
								</Alert>
							)}
							<Anchor
								data-testid="request-password-reset-back-to-log-in-link"
								component={I18nLink}
								to="/login"
								size="sm"
							>
								<Trans>Back to log in</Trans>
							</Anchor>
						</Stack>
					) : (
						<form onSubmit={onSubmit}>
							<Stack>
								<TextInput
									size="md"
									label={t`Email`}
									{...register("email")}
									{...testId("auth-password-reset-email-input")}
									placeholder={t`Email`}
									required
									type="email"
								/>
								<Button
									variant="filled"
									size="md"
									type="submit"
									loading={
										formState.isSubmitting ||
										requestPasswordResetMutation.isPending
									}
									{...testId("auth-password-reset-submit-button")}
								>
									<Trans>Send reset link</Trans>
								</Button>
							</Stack>
						</form>
					)}
				</Stack>
			</Stack>
		</div>
	);
};
