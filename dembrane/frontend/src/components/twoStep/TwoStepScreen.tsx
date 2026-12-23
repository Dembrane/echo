import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Anchor, Box, Button, Group, Stack, Text, Title } from "@mantine/core";
import { useState } from "react";
import { Logo } from "@/components/common/Logo";
import { Toaster } from "@/components/common/Toaster";
import { LanguagePicker } from "@/components/language/LanguagePicker";
import { testId } from "@/lib/testUtils";
import type { TwoStepOrg } from "./api";
import { CodeStep } from "./CodeStep";
import { SetupStep } from "./SetupStep";

export interface TwoStepScreenProps {
	/** The organisations waiting on the person. */
	waiting: TwoStepOrg[];
	/** The person's other organisations, which open as usual. */
	others: { id: string; name: string }[];
	hasPassword: boolean;
	onDone: () => Promise<void> | void;
	onStarted: () => void;
	onSkip: () => void;
	skipping: boolean;
	error: string | null;
	onOpen: (path: string) => void;
	onLogOut: () => void;
}

/** What someone sees before an organisation that requires two-step opens to them. */
export const TwoStepScreen = ({
	waiting,
	others,
	hasPassword,
	onDone,
	onStarted,
	onSkip,
	skipping,
	error,
	onOpen,
	onLogOut,
}: TwoStepScreenProps) => {
	const needsCode = waiting.some((o) => o.state === "code");
	const [verified, setVerified] = useState(false);
	// A skip puts off every organisation that still allows one; the others stay closed.
	const skippable = waiting.filter((o) => o.skips_left > 0);
	const canSkip = !needsCode && skippable.length > 0;
	const skipsLeft = Math.min(...skippable.map((o) => o.skips_left));
	const { t } = useLingui();
	const named = (orgs: TwoStepOrg[]) =>
		orgs.map((o) => o.name).filter((name): name is string => Boolean(name));
	/** "Harbour, Meadow and Quay". */
	const listed = (orgs: TwoStepOrg[]) => {
		const all = named(orgs);
		const last = all.pop();
		if (!all.length) return last ?? "";
		const first = all.join(", ");
		return t`${first} and ${last}`;
	};
	const names = listed(waiting);
	const closed = waiting.filter((o) => o.skips_left === 0);
	const closedNames = listed(closed);
	const byMicrosoft = waiting.filter((o) => o.provider === "microsoft");
	const microsoftNames = listed(byMicrosoft);

	return (
		<div
			className="flex min-h-dvh flex-col"
			style={{ backgroundColor: "var(--app-background)" }}
		>
			<Group
				component="header"
				justify="space-between"
				wrap="nowrap"
				h={60}
				px="md"
			>
				<Logo hideTitle={false} alwaysDembrane to="/" />
				<Box w={190} className="shrink-0">
					<LanguagePicker />
				</Box>
			</Group>
			<main className="flex flex-1 flex-col items-center px-6 py-8 sm:justify-center">
				<Stack
					className="w-full max-w-md"
					gap="lg"
					{...testId("two-step-screen")}
				>
					<Stack gap="xs">
						<Title order={2}>
							{needsCode ? (
								<Trans>Enter your two-step sign-in code</Trans>
							) : (
								<Trans>Set up two-step sign-in</Trans>
							)}
						</Title>
						<Text>
							{names ? (
								<Plural
									value={named(waiting).length}
									one={`${names} requires two-step sign-in.`}
									other={`${names} require two-step sign-in.`}
								/>
							) : (
								<Trans>This organisation requires two-step sign-in.</Trans>
							)}
						</Text>
						{byMicrosoft.length > 0 && (
							<Text {...testId("two-step-provider")}>
								{byMicrosoft.length === waiting.length ? (
									<Trans>Logging in with Microsoft also counts.</Trans>
								) : (
									<Trans>
										For {microsoftNames}, logging in with Microsoft also counts.
									</Trans>
								)}
							</Text>
						)}
						{canSkip && !verified && (
							<Text size="sm" c="dimmed" {...testId("two-step-skips-left")}>
								<Plural
									value={skipsLeft}
									one="You can skip this # more time. A skip lasts for the rest of today."
									other="You can skip this # more times. A skip lasts for the rest of today."
								/>
							</Text>
						)}
					</Stack>

					{needsCode ? (
						<CodeStep onDone={onDone} />
					) : (
						<SetupStep
							hasPassword={hasPassword}
							onDone={onDone}
							onStarted={onStarted}
							onVerified={() => setVerified(true)}
						/>
					)}

					{error && (
						<Text size="sm" c="red">
							{error}
						</Text>
					)}
					{canSkip && !verified && (
						<Button
							variant="outline"
							size="md"
							loading={skipping}
							onClick={onSkip}
							{...testId("two-step-skip")}
						>
							<Trans>Skip for today</Trans>
						</Button>
					)}
					{canSkip && !verified && closedNames && (
						<Text size="sm" c="dimmed" {...testId("two-step-stays-closed")}>
							<Plural
								value={closed.length}
								one={`${closedNames} stays closed until you set it up.`}
								other={`${closedNames} stay closed until you set it up.`}
							/>
						</Text>
					)}

					<Stack gap={6} align="center">
						{!canSkip &&
							others.slice(0, 3).map((o) => (
								<Anchor
									key={o.id}
									component="button"
									size="sm"
									onClick={() => onOpen(`/o/${o.id}/overview`)}
									{...testId("two-step-open-other")}
								>
									<Trans>Open {o.name}</Trans>
								</Anchor>
							))}
						<Group gap="lg" justify="center">
							<Anchor
								component="button"
								size="sm"
								onClick={() => onOpen("/settings")}
								{...testId("two-step-account")}
							>
								<Trans>Account settings</Trans>
							</Anchor>
							<Anchor
								component="button"
								size="sm"
								onClick={() => onOpen("/support")}
								{...testId("two-step-help")}
							>
								<Trans>Help</Trans>
							</Anchor>
							<Anchor
								component="button"
								size="sm"
								onClick={onLogOut}
								{...testId("two-step-log-out")}
							>
								<Trans>Log out</Trans>
							</Anchor>
						</Group>
					</Stack>
				</Stack>
			</main>
			<Toaster />
		</div>
	);
};
