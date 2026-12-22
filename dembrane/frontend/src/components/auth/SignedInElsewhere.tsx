import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Radio, Stack, Text, Title } from "@mantine/core";
import { useEffect, useState } from "react";
import { CodeStep } from "@/components/twoStep/CodeStep";
import type { OtherDevice } from "@/lib/auth";
import { testId } from "@/lib/testUtils";

const nameOf = ({ browser, platform }: OtherDevice) =>
	browser && platform
		? t`${browser} on ${platform}`
		: browser || platform || t`Unknown device`;

/**
 * The page a sign-in lands on when the account has reached its two-device limit: one
 * decision, to sign out one selected device or to go back. An account over the limit loses
 * its older devices too, and the line under the button names the one that stays. It covers the login page it is rendered
 * from, in the look of onboarding, and sits under the transition curtain so the curtain
 * opens onto it.
 */
export const SignedInElsewhere = ({
	devices,
	loading,
	error,
	onConfirm,
	onCancel,
	onCode,
}: {
	devices: OtherDevice[];
	loading: boolean;
	error?: string;
	onConfirm: (sessionId: string) => void;
	onCancel: () => void;
	/** Set when this sign-in still owes its two-step code; called once it is given. */
	onCode?: () => void;
}) => {
	const [ready, setReady] = useState(false);
	const [choice, setChoice] = useState("");
	const selected = devices.some((device) => device.id === choice) ? choice : "";
	// Over the limit, the server signs out all but the most recently active of the devices
	// not chosen. The list comes most recently active first, so that is the first one left.
	const staying = selected
		? devices.find((device) => device.id !== selected)
		: undefined;
	const stayingName = staying ? nameOf(staying) : "";
	useEffect(() => {
		const frame = requestAnimationFrame(() => setReady(true));
		return () => cancelAnimationFrame(frame);
	}, []);

	return (
		<div
			style={{
				background: "var(--app-background)",
				display: "flex",
				flexDirection: "column",
				inset: 0,
				overflow: "hidden",
				position: "fixed",
				zIndex: 90,
			}}
			{...testId("auth-login-elsewhere")}
		>
			<div
				style={{
					alignItems: "center",
					display: "flex",
					flex: "1 1 auto",
					justifyContent: "center",
					overflowY: "auto",
					padding: "24px",
					position: "relative",
				}}
			>
				<div
					style={{
						maxWidth: 400,
						opacity: ready ? 1 : 0,
						transform: ready ? "translateY(0)" : "translateY(12px)",
						transition: "opacity 0.5s ease 0.3s, transform 0.5s ease 0.3s",
						width: "100%",
					}}
				>
					{onCode ? (
						<Stack gap="lg">
							<Title order={2}>
								<Trans>Two-step sign-in</Trans>
							</Title>
							<CodeStep onDone={onCode} />
							<Button
								fullWidth
								variant="subtle"
								color="gray"
								onClick={onCancel}
								{...testId("auth-login-elsewhere-cancel")}
							>
								<Trans>Back to log in</Trans>
							</Button>
						</Stack>
					) : (
						<Stack gap="lg">
							<Stack gap="xs">
								<Title order={2}>
									<Trans>Choose a device to sign out</Trans>
								</Title>
								<Text size="sm" lh={1.6}>
									<Trans>
										Your account can be signed in on up to two devices. Choose
										one to sign out so you can continue here.
									</Trans>
								</Text>
								<Text size="xs" c="dimmed" lh={1.6}>
									<Trans>
										Sharing this login with a colleague? An admin of your
										organisation can invite them, so each of you has a login of
										your own.
									</Trans>
								</Text>
							</Stack>
							<Radio.Group
								value={selected}
								onChange={setChoice}
								aria-label={t`Choose a device to sign out`}
							>
								<Stack gap="md">
									{devices.map((device) => {
										const label = nameOf(device);
										const lastActiveAt = new Date(
											device.lastActiveAt,
										).toLocaleString(undefined, {
											dateStyle: "medium",
											timeStyle: "short",
										});
										return (
											<Radio
												data-testid="signed-in-elsewhere-last-active-radio"
												key={device.id}
												value={device.id}
												disabled={loading}
												label={
													<Stack gap={0}>
														<Text size="sm">{label}</Text>
														<Text size="xs" c="dimmed">
															<Trans>Last active {lastActiveAt}</Trans>
														</Text>
													</Stack>
												}
											/>
										);
									})}
								</Stack>
							</Radio.Group>
							<Stack gap="sm">
								{error && (
									<Text role="alert" c="red" size="sm">
										{error}
									</Text>
								)}
								<Button
									variant="filled"
									fullWidth
									size="md"
									loading={loading}
									disabled={!selected}
									onClick={() => {
										if (selected) onConfirm(selected);
									}}
									{...testId("auth-login-elsewhere-confirm")}
								>
									<Trans>Sign out selected device and continue</Trans>
								</Button>
								<Text size="xs" c="dimmed">
									{devices.length <= 2 ? (
										<Trans>The other device will stay signed in.</Trans>
									) : stayingName ? (
										<Trans>
											{stayingName} will stay signed in. Your other devices will
											be signed out.
										</Trans>
									) : (
										<Trans>
											Only your most recently active other device will stay
											signed in.
										</Trans>
									)}
								</Text>
								<Button
									fullWidth
									variant="subtle"
									color="gray"
									disabled={loading}
									onClick={onCancel}
									{...testId("auth-login-elsewhere-cancel")}
								>
									<Trans>Back to log in</Trans>
								</Button>
							</Stack>
						</Stack>
					)}
				</div>
			</div>
		</div>
	);
};
