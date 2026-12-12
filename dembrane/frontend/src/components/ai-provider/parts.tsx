import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Anchor, Box, Text } from "@mantine/core";
import { useQueryClient } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense, useState } from "react";
import googleCloudMark from "@/assets/google-cloud.svg";
import scalewayMark from "@/assets/scaleway.svg";
import { lightRoles } from "@/colors";
import {
	type AiProvider,
	formatDay,
	type OrgAiProviders,
	orgKey,
	providerName,
} from "./hooks";

// The official Scaleway and Google Cloud marks from simple-icons (CC0 1.0), drawn in their
// brand colours on a light tile so they read on a dark page too.
const MARKS: Record<AiProvider, string> = {
	google: googleCloudMark,
	scaleway: scalewayMark,
};

export const Mark = ({ provider }: { provider: AiProvider }) => (
	<Box
		aria-hidden
		w={32}
		h={32}
		style={{
			alignItems: "center",
			background: lightRoles.onFill,
			border: `var(--app-stroke) solid ${lightRoles.pressed}`,
			display: "flex",
			flexShrink: 0,
			justifyContent: "center",
		}}
	>
		<img src={MARKS[provider]} alt="" width={20} height={20} />
	</Box>
);

// The accounts screens' own form and catalog, loaded when someone asks.
const AskModal = lazy(() =>
	import("@/features/accounts/customer/AskModal").then((m) => ({
		default: m.AskModal,
	})),
);

/**
 * Asking dembrane about a provider the account may not use yet: the handler for the link and
 * the form it opens, which goes where the page puts it.
 */
export const useAskAbout = (
	orgId: string,
): { onAsk: (provider: AiProvider) => void; modal: ReactNode } => {
	const [asking, setAsking] = useState<AiProvider | null>(null);
	const queryClient = useQueryClient();
	const name = asking ? providerName(asking) : "";
	return {
		modal: asking && (
			<Suspense fallback={null}>
				<AskModal
					orgId={orgId}
					onClose={() => setAsking(null)}
					aiProvider={asking}
					onSent={() =>
						void queryClient.invalidateQueries({ queryKey: orgKey(orgId) })
					}
					prefill={{
						body: t`We would like to use ${name} for our organisation.`,
						subject: name,
					}}
				/>
			</Suspense>
		),
		onAsk: setAsking,
	};
};

/** "Ask about Google Cloud", or when the account last asked. */
export const AskLink = ({
	provider,
	data,
	onAsk,
}: {
	provider: AiProvider;
	data: OrgAiProviders;
	onAsk: (provider: AiProvider) => void;
}) => {
	const { i18n } = useLingui();
	const asked = data.asked?.[provider];
	const name = providerName(provider);
	if (asked) {
		const date = formatDay(asked, i18n.locale);
		return (
			<Text size="sm" component="span" data-testid={`asked-${provider}`}>
				<Trans>Asked on {date}</Trans>
			</Text>
		);
	}
	return (
		<Anchor
			component="button"
			type="button"
			size="sm"
			onClick={() => onAsk(provider)}
			data-testid={`ask-${provider}`}
		>
			<Trans>Ask about {name}</Trans>
		</Anchor>
	);
};
