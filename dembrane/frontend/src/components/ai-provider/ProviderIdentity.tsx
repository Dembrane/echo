import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Box, Group, Stack, Text } from "@mantine/core";
import { CheckCircleIcon } from "@phosphor-icons/react";
import googleCloudMark from "@/assets/google-cloud.svg";
import scalewayMark from "@/assets/scaleway.svg";
import { lightRoles } from "@/colors";
import { type AiProvider, providerName } from "./hooks";

// The marks are the official Scaleway and Google Cloud logos from simple-icons (CC0 1.0),
// drawn in their brand colours on a light tile so they read on a dark page too.
const MARKS: Record<AiProvider, string> = {
	google: googleCloudMark,
	scaleway: scalewayMark,
};

// Friendly names for the model ids the deployment's config names; an id not listed shows as itself.
const MODEL_NAMES: [prefix: string, name: string][] = [
	["whisper", "Whisper"],
	["glm-5.3", "GLM 5.3"],
	["gemini", "Gemini"],
];

export const modelName = (id: string): string =>
	MODEL_NAMES.find(([prefix]) => id.toLowerCase().startsWith(prefix))?.[1] ??
	id;

/** The distinct friendly names of the model ids, in the order the config lists them. */
export const modelNames = (ids: readonly string[] | undefined): string[] => [
	...new Set((ids ?? []).map(modelName)),
];

/** The models a provider is named by: Google is Gemini, whichever ids the deployment uses. */
const shownModels = (
	provider: AiProvider,
	ids: readonly string[] | undefined,
) => (provider === "google" ? ["Gemini"] : modelNames(ids));

/** Where the provider runs. */
const place = (p: AiProvider) => (p === "google" ? t`EU` : t`Paris`);

/** "Scaleway, Paris" */
export const providerPlace = (p: AiProvider) =>
	`${providerName(p)}, ${place(p)}`;

/** What a choice says about a provider's models. */
export const modelNote = (
	provider: AiProvider,
	ids: readonly string[] | undefined,
): string | null => {
	if (provider === "google")
		return t`Closed model: Gemini, slightly better quality`;
	const names = modelNames(ids);
	if (!names.length) return null;
	const list = names.join(", ");
	return names.length > 1 ? t`Open models: ${list}` : t`Open model: ${list}`;
};

export const ProviderLogo = ({
	provider,
	size = 36,
}: {
	provider: AiProvider;
	size?: number;
}) => (
	<Box
		aria-hidden
		data-testid={`provider-logo-${provider}`}
		style={{
			alignItems: "center",
			// Always light: the marks are drawn for a white ground, and the purple one
			// loses its contrast on the dark surface.
			background: lightRoles.onFill,
			border: `var(--app-stroke) solid ${lightRoles.pressed}`,
			display: "flex",
			flexShrink: 0,
			height: size,
			justifyContent: "center",
			width: size,
		}}
	>
		<img
			src={MARKS[provider]}
			alt=""
			width={size * 0.6}
			height={size * 0.6}
			style={{ display: "block" }}
		/>
	</Box>
);

/** The mark of the provider doing a job now. Only that one carries it. */
export const InUse = () => (
	<Group
		gap={4}
		wrap="nowrap"
		px="sm"
		py="xs"
		w="fit-content"
		data-testid="in-use"
		style={{
			background: "var(--app-action-tint)",
			border: "var(--app-stroke) solid var(--app-action)",
			color: "var(--app-action)",
		}}
	>
		<CheckCircleIcon size={16} aria-hidden />
		<Text size="xs" c="inherit">
			<Trans>In use</Trans>
		</Text>
	</Group>
);

/** A provider's logo, name, region and model: "Scaleway, Paris · Whisper". */
export const ProviderIdentity = ({
	provider,
	models,
	inUse,
}: {
	provider: AiProvider;
	models?: readonly string[] | undefined;
	inUse?: boolean;
}) => {
	const names = shownModels(provider, models).join(", ");
	return (
		<Group gap="sm" wrap="nowrap" align="flex-start">
			<ProviderLogo provider={provider} />
			<Stack gap="xs" style={{ minWidth: 0 }}>
				<Text size="sm">
					{providerPlace(provider)}
					{names && `\u00a0· ${names}`}
				</Text>
				{inUse && <InUse />}
			</Stack>
		</Group>
	);
};
