import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Button,
	Drawer,
	Group,
	Loader,
	SegmentedControl,
	Select,
	SimpleGrid,
	Stack,
	Text,
	TypographyStylesProvider,
} from "@mantine/core";
import {
	ChatCircleTextIcon,
	LinkSimpleIcon,
	PrinterIcon,
} from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	type DataRoomResource,
	fetchOrgDataRoomResource,
	type ResourceLocale,
	type ResourceVersion,
	recordDataRoomOpen,
	resourcePrintUrl,
	safeHtml,
} from "./api";
import { formatDate } from "./personas";
import { SeenByStrip } from "./RoomResourceCard";

/** Version, effective date, SHA-256 and git commit: what a reviewer checks against. */
export function ProvenanceStrip({ version }: { version: ResourceVersion }) {
	const cells = [
		{ label: t`Version`, value: `v${version.version.replace(/^v/, "")}` },
		{
			label: t`Effective date`,
			value: version.effective_date
				? formatDate(version.effective_date)
				: t`Not set`,
		},
		{ label: "SHA-256", value: version.sha256 },
		{
			label: t`Git commit SHA`,
			value: version.git_commit_sha ?? t`Not mirrored`,
		},
	];
	return (
		<SimpleGrid
			cols={{ base: 2, sm: 4 }}
			spacing="md"
			py="sm"
			data-testid="provenance"
			style={{
				borderBottom: "var(--app-stroke) solid var(--app-quiet)",
				borderTop: "var(--app-stroke) solid var(--app-quiet)",
			}}
		>
			{cells.map((cell) => (
				<Stack key={cell.label} gap="xs" style={{ minWidth: 0 }}>
					<Text size="xs" c="dimmed">
						{cell.label}
					</Text>
					<Text
						size="xs"
						title={cell.value}
						style={{ fontFamily: "monospace", overflowWrap: "anywhere" }}
					>
						{cell.value}
					</Text>
				</Stack>
			))}
		</SimpleGrid>
	);
}

/** The document's prose at a comfortable reading measure. */
export function DocumentProse({ html }: { html: string }) {
	const clean = useMemo(() => safeHtml(html), [html]);
	return (
		<TypographyStylesProvider maw="68ch" p={0}>
			<Box
				// biome-ignore lint/security/noDangerouslySetInnerHtml: server-sanitised, cleaned again by safeHtml
				dangerouslySetInnerHTML={{ __html: clean }}
			/>
		</TypographyStylesProvider>
	);
}

export function ResourceReaderModal({
	orgId,
	resource,
	initialLocale,
	onClose,
	onShare,
	onAsk,
}: {
	orgId: string;
	resource: DataRoomResource | null;
	initialLocale: ResourceLocale;
	onClose: () => void;
	onShare: (resource: DataRoomResource) => void;
	onAsk: (resource: DataRoomResource) => void;
}) {
	return (
		<Drawer
			opened={resource !== null}
			onClose={onClose}
			position="right"
			size="min(960px, 100%)"
			title={resource?.title}
		>
			{resource?.slug && (
				<ReaderBody
					key={resource.id}
					orgId={orgId}
					resource={resource}
					slug={resource.slug}
					initialLocale={initialLocale}
					onShare={onShare}
					onAsk={onAsk}
				/>
			)}
		</Drawer>
	);
}

function ReaderBody({
	orgId,
	resource,
	slug,
	initialLocale,
	onShare,
	onAsk,
}: {
	orgId: string;
	resource: DataRoomResource;
	slug: string;
	initialLocale: ResourceLocale;
	onShare: (resource: DataRoomResource) => void;
	onAsk: (resource: DataRoomResource) => void;
}) {
	const [locale, setLocale] = useState<ResourceLocale>(initialLocale);
	const [version, setVersion] = useState<string | null>(null);
	const [currentByLocale, setCurrentByLocale] = useState<
		Partial<Record<ResourceLocale, string>>
	>({});
	const { data, isLoading, error } = useQuery({
		queryFn: () =>
			fetchOrgDataRoomResource(orgId, slug, locale, version ?? undefined),
		queryKey: [
			"accounts",
			"data-room",
			orgId,
			"resource",
			slug,
			locale,
			version,
		],
		refetchOnWindowFocus: false,
		staleTime: 5 * 60_000,
	});

	useEffect(() => {
		if (data?.version.is_current) {
			const verLocale = data.version.locale ?? locale;
			setCurrentByLocale((prev) =>
				prev[verLocale] === data.version.id
					? prev
					: { ...prev, [verLocale]: data.version.id },
			);
		}
	}, [
		data?.version.id,
		data?.version.is_current,
		data?.version.locale,
		locale,
	]);

	// Dwell time: the GET above counts the open; closing the reader adds how long it was read.
	const versionId = data?.version.id;
	const lastVersionId = useRef(versionId);
	lastVersionId.current = versionId;
	useEffect(() => {
		const opened = Date.now();
		return () => {
			recordDataRoomOpen(orgId, {
				duration_seconds: Math.round((Date.now() - opened) / 1000),
				resource_id: resource.id,
				version_id: lastVersionId.current,
			});
		};
	}, [orgId, resource.id]);

	const localeChoices = (["en", "nl"] as const).filter(
		(l) =>
			resource.available_locales.length === 0 ||
			resource.available_locales.includes(l),
	);
	const matchingVersions = (data?.versions ?? []).filter(
		(v) => !v.locale || v.locale === locale,
	);
	const currentVersionId =
		matchingVersions.find((v) => v.is_current)?.id ??
		currentByLocale[locale] ??
		(data?.version.is_current ? data.version.id : null) ??
		(resource.version_id &&
		matchingVersions.some((v) => v.id === resource.version_id)
			? resource.version_id
			: null);
	const versionOptions = matchingVersions.map((v) => {
		const isCurrent = v.is_current || v.id === currentVersionId;
		return {
			label: isCurrent
				? t`v${v.version.replace(/^v/, "")} (current)`
				: `v${v.version.replace(/^v/, "")} · ${formatDate(v.published_at)}`,
			value: v.id,
		};
	});
	const activeVersionValue = version ?? data?.version.id ?? null;
	const mayDownload = data?.may_download ?? resource.may_download;
	const mayShare = data?.may_share_link ?? resource.may_share_link;

	return (
		<Stack gap="md">
			<Group justify="space-between" gap="sm">
				<Group gap="sm">
					{localeChoices.length > 1 && (
						<SegmentedControl
							size="xs"
							value={locale}
							onChange={(value) => {
								setLocale(value === "nl" ? "nl" : "en");
								setVersion(null);
							}}
							data={localeChoices.map((l) => ({
								label: l.toUpperCase(),
								value: l,
							}))}
							aria-label={t`Document language`}
						/>
					)}
					{versionOptions.length > 1 && (
						<Select
							size="xs"
							w={220}
							aria-label={t`Version`}
							data={versionOptions}
							value={activeVersionValue}
							onChange={(value) =>
								setVersion(value && value !== currentVersionId ? value : null)
							}
							allowDeselect={false}
						/>
					)}
				</Group>
				<Group gap="xs">
					{mayDownload ? (
						<Button
							size="xs"
							component="a"
							href={resourcePrintUrl(orgId, slug, locale, version ?? undefined)}
							target="_blank"
							rel="noopener noreferrer"
							leftSection={<PrinterIcon size={16} weight="light" />}
						>
							<Trans>Print / Save as PDF</Trans>
						</Button>
					) : (
						<Text size="xs" c="dimmed">
							<Trans>Download available once signed</Trans>
						</Text>
					)}
					{mayShare && (
						<Button
							size="xs"
							variant="subtle"
							onClick={() => onShare(resource)}
							leftSection={<LinkSimpleIcon size={16} weight="light" />}
						>
							<Trans>Share link</Trans>
						</Button>
					)}
				</Group>
			</Group>

			{isLoading ? (
				<Group justify="center" py="xl">
					<Loader />
				</Group>
			) : error || !data ? (
				<Alert color="red">
					<Trans>
						This document could not be loaded. Try again in a moment.
					</Trans>
				</Alert>
			) : (
				<>
					<ProvenanceStrip version={data.version} />
					<SeenByStrip seenBy={data.seen_by} />
					<DocumentProse html={data.version.rendered_html ?? ""} />
				</>
			)}

			<Box
				pt="md"
				style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
			>
				<Button
					variant="subtle"
					onClick={() => onAsk(resource)}
					leftSection={<ChatCircleTextIcon size={16} weight="light" />}
				>
					<Trans>Ask a question about this document</Trans>
				</Button>
			</Box>
		</Stack>
	);
}
