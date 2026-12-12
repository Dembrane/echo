import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Button,
	Collapse,
	Group,
	Loader,
	Stack,
	Text,
	Title,
	UnstyledButton,
} from "@mantine/core";
import { useDocumentTitle } from "@mantine/hooks";
import { CaretDownIcon, PrinterIcon } from "@phosphor-icons/react";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { AccountsI18n } from "../../i18n";
import {
	fetchPublicSharedResource,
	type PublicSharedResource,
	publicSharePrintUrl,
} from "./api";
import { formatDate, initials } from "./personas";
import { DocumentProse, ProvenanceStrip } from "./ResourceReaderModal";
import { Monogram } from "./RoomHeroBanner";

/**
 * /r/:shareToken: one document forwarded from a data room, readable by anyone with the
 * link, without an account and without the dashboard around it.
 */
export const PublicShareResourcePage = () => {
	const { shareToken = "" } = useParams<{ shareToken: string }>();
	const query = useQuery({
		enabled: Boolean(shareToken),
		queryFn: () => fetchPublicSharedResource(shareToken),
		queryKey: ["data-room", "public-share", shareToken] as const,
		refetchOnWindowFocus: false,
		retry: false,
		staleTime: 5 * 60_000,
	});
	return (
		<AccountsI18n>
			<PublicShareResource shareToken={shareToken} query={query} />
		</AccountsI18n>
	);
};

function PublicShareResource({
	shareToken,
	query,
}: {
	shareToken: string;
	query: UseQueryResult<PublicSharedResource>;
}) {
	const [historyOpen, setHistoryOpen] = useState(false);
	const { data, isLoading, error } = query;
	const title = data?.version.title ?? data?.resource.title ?? "";
	useDocumentTitle(title ? `${title} | dembrane` : "dembrane");

	return (
		<Box
			mih="100vh"
			px={{ base: "md", sm: "xl" }}
			py="xl"
			style={{ background: "var(--app-background)" }}
		>
			<Stack gap="lg" maw={860} mx="auto">
				{isLoading ? (
					<Group justify="center" pt="15vh">
						<Loader />
					</Group>
				) : error || !data ? (
					<Alert color="gray" mt="15vh">
						<Trans>
							This link has expired or was revoked. Ask the person who shared it
							for a new one.
						</Trans>
					</Alert>
				) : (
					<>
						<Group
							justify="space-between"
							py="sm"
							style={{
								borderBottom: "var(--app-stroke) solid var(--app-quiet)",
								borderTop: "var(--app-stroke) solid var(--app-quiet)",
							}}
						>
							<Group gap="sm" wrap="nowrap">
								<Text size="sm">dembrane</Text>
								<Text size="sm" c="dimmed">
									×
								</Text>
								<Monogram
									label={initials(data.org_name)}
									size={28}
									tint="var(--app-quiet)"
									color="var(--app-text)"
								/>
								<Text size="sm">{data.org_name}</Text>
							</Group>
							{data.allow_download && (
								<Button
									variant="filled"
									component="a"
									href={publicSharePrintUrl(shareToken)}
									target="_blank"
									rel="noopener noreferrer"
									leftSection={<PrinterIcon size={16} weight="light" />}
								>
									<Trans>Print / Save as PDF</Trans>
								</Button>
							)}
						</Group>

						<Stack gap="xs">
							<Title order={2}>{title}</Title>
							{data.shared_by_email && (
								<Text size="sm" c="dimmed">
									<Trans>Shared by {data.shared_by_email}</Trans>
									{data.expires_at &&
										` · ${t`link works until ${formatDate(data.expires_at)}`}`}
								</Text>
							)}
						</Stack>

						<ProvenanceStrip version={data.version} />
						<DocumentProse html={data.version.rendered_html ?? ""} />

						{data.versions.length > 1 && (
							<Box
								style={{
									borderTop: "var(--app-stroke) solid var(--app-quiet)",
								}}
								pt="sm"
							>
								<UnstyledButton
									onClick={() => setHistoryOpen((open) => !open)}
									aria-expanded={historyOpen}
								>
									<Group gap="sm">
										<Text size="sm">
											<Trans>Version history</Trans>
										</Text>
										<CaretDownIcon
											size={16}
											weight="light"
											style={{
												transform: historyOpen ? "rotate(180deg)" : undefined,
											}}
										/>
									</Group>
								</UnstyledButton>
								<Collapse in={historyOpen}>
									<Stack gap={0} pt="xs">
										{data.versions.map((v) => (
											<Group
												key={v.id}
												justify="space-between"
												py="xs"
												style={{
													borderBottom:
														"var(--app-stroke) solid var(--app-quiet)",
												}}
											>
												<Text size="sm">
													v{v.version.replace(/^v/, "")}
													{v.id === data.version.id && (
														<Text span size="xs" c="var(--app-action)">
															{" · "}
															<Trans>this version</Trans>
														</Text>
													)}
												</Text>
												<Text size="xs" c="dimmed">
													{formatDate(v.effective_date ?? v.published_at)}
												</Text>
											</Group>
										))}
									</Stack>
								</Collapse>
							</Box>
						)}
					</>
				)}
			</Stack>
		</Box>
	);
}
