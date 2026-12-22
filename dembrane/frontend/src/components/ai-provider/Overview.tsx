import { Trans } from "@lingui/react/macro";
import { Anchor, Box, Group, Stack, Text, Title } from "@mantine/core";
import { I18nLink } from "@/components/common/i18nLink";
import {
	AI_JOBS,
	AI_SLOTS,
	type AiChoice,
	type AiPart,
	type AiProvider,
	aiPartPath,
	isPaidSeparately,
	jobName,
	modelName,
	modelsFor,
	type OrgAiProviders,
	providerFacts,
	providerName,
	savedChoice,
	slotName,
} from "./hooks";
import classes from "./Overview.module.css";
import { AskLink, Mark, useAskAbout } from "./parts";

/** One job in use: its provider, the model when the job has one, and the way to change it. */
const UseLine = ({
	orgId,
	data,
	name,
	part,
	choice,
}: {
	orgId: string;
	data: OrgAiProviders;
	name: string;
	part: AiPart;
	choice: AiChoice;
}) => (
	<div className={classes.line}>
		<Text size="sm" className={classes.job}>
			{name}
		</Text>
		<Group gap="sm" wrap="nowrap" className={classes.value}>
			<Mark provider={choice.provider} />
			<Text size="sm">{providerName(choice.provider)}</Text>
		</Group>
		{data.can_change && (
			<Anchor
				component={I18nLink}
				to={aiPartPath(orgId, part)}
				size="sm"
				className={classes.change}
				data-testid={`change-${part}`}
			>
				<Trans>Change</Trans>
			</Anchor>
		)}
	</div>
);

/** What each model runs on, and which providers the account has turned on. */
export const Overview = ({
	orgId,
	data,
}: {
	orgId: string;
	data: OrgAiProviders;
}) => {
	const { onAsk, modal } = useAskAbout(orgId);
	const inUse = (p: AiProvider) =>
		AI_JOBS.some((job) => data.defaults[job] === p);
	const turnedOn = (p: AiProvider) =>
		AI_JOBS.some((job) => data.enabled[job].includes(p));
	return (
		<Stack gap="xl" maw={880} data-testid="org-ai-provider">
			<Stack gap="xs">
				<Title order={4}>
					<Trans>AI models</Trans>
				</Title>
				<Text size="sm">
					<Trans>
						The provider decides where your data goes. The model does the work.
					</Trans>
				</Text>
			</Stack>
			<Stack gap="xs">
				<Title order={5}>
					<Trans>In use</Trans>
				</Title>
				<ul className={classes.list} data-testid="ai-in-use">
					<li className={classes.group} data-testid="in-use-transcription">
						<UseLine
							orgId={orgId}
							data={data}
							name={slotName("transcription")}
							part="transcription"
							choice={savedChoice(data, "transcription")}
						/>
						<ul className={classes.tiers}>
							<li
								className={classes.tier}
								data-testid="in-use-transcription-model"
							>
								<Text size="sm" className={classes.tierName}>
									<Trans>Model</Trans>
								</Text>
								<Text size="sm" className={classes.model}>
									{savedChoice(data, "transcription").model
										? modelName(
												savedChoice(data, "transcription").model as string,
											)
										: ""}
								</Text>
							</li>
						</ul>
					</li>
					<li className={classes.group} data-testid="in-use-analysis">
						<UseLine
							orgId={orgId}
							data={data}
							name={jobName("analysis")}
							part="analysis"
							choice={savedChoice(data, "fast")}
						/>
						<ul className={classes.tiers}>
							{(["fast", "smart"] as const).map((slot) => {
								const { model } = savedChoice(data, slot);
								return (
									<li
										key={slot}
										className={classes.tier}
										data-testid={`in-use-${slot}`}
									>
										<Text size="sm" className={classes.tierName}>
											{slotName(slot)}
										</Text>
										<Text size="sm" className={classes.model}>
											{model ? modelName(model) : ""}
										</Text>
									</li>
								);
							})}
						</ul>
					</li>
				</ul>
			</Stack>
			<Stack gap="xs">
				<Title order={5}>
					<Trans>Providers</Trans>
				</Title>
				<ul className={classes.list}>
					{data.available.map((p) => {
						const models = [
							...new Set(
								AI_SLOTS.flatMap((slot) => modelsFor(data.models, p, slot)).map(
									modelName,
								),
							),
						].join(", ");
						return (
							<li
								key={p}
								className={classes.provider}
								data-testid={`ai-provider-${p}`}
							>
								<Mark provider={p} />
								<Box className={classes.facts}>
									<Text size="sm">{providerName(p)}</Text>
									<Text size="sm" c="dimmed">
										{providerFacts(p)}
									</Text>
									<Text size="sm" c="dimmed">
										<Trans>Models: {models}</Trans>
									</Text>
									<Text size="sm" c="dimmed">
										{isPaidSeparately(p) ? (
											<Trans>Paid separately</Trans>
										) : (
											<Trans>Included in your plan</Trans>
										)}
									</Text>
								</Box>
								<Box className={classes.status}>
									{inUse(p) ? (
										<Text size="sm" c="var(--app-action)" component="span">
											<Trans>In use</Trans>
										</Text>
									) : turnedOn(p) ? (
										<Text size="sm" component="span">
											<Trans>Turned on</Trans>
										</Text>
									) : (
										<>
											<Text size="sm" component="span" c="dimmed">
												<Trans>Not turned on</Trans>
											</Text>
											{data.can_change && (
												<AskLink provider={p} data={data} onAsk={onAsk} />
											)}
										</>
									)}
								</Box>
							</li>
						);
					})}
				</ul>
			</Stack>
			{modal}
		</Stack>
	);
};
