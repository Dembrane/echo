import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Code,
	Group,
	Loader,
	Modal,
	ScrollArea,
	Stack,
	Text,
} from "@mantine/core";
import { useMemo } from "react";
import { MemoryRouter, useInRouterContext } from "react-router";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import { usePublicManifest } from "./api";
import { formatDate } from "./labels";

const text = (v: unknown) =>
	typeof v === "string" || typeof v === "number" ? String(v) : "";

type LocaleEntry = Record<string, unknown>;

interface ManifestRow {
	id: string;
	slug: string;
	title: string;
	visibility: string;
	version: string;
	locales: string;
}

function localeEntriesOf(entry: Record<string, unknown>): LocaleEntry[] {
	const raw = entry.locales;
	if (Array.isArray(raw)) {
		return raw.filter(
			(item): item is LocaleEntry =>
				Boolean(item) && typeof item === "object" && !Array.isArray(item),
		);
	}
	if (raw && typeof raw === "object") {
		return Object.entries(raw as Record<string, unknown>)
			.filter(
				(pair): pair is [string, LocaleEntry] =>
					Boolean(pair[1]) &&
					typeof pair[1] === "object" &&
					!Array.isArray(pair[1]),
			)
			.map(([code, val]) => ({ locale: code, ...val }));
	}
	return [];
}

function resolveManifestRow(
	entry: Record<string, unknown>,
	index: number,
): ManifestRow {
	const locales = localeEntriesOf(entry);
	const primary =
		locales.find((l) => text(l.locale).toLowerCase() === "en") ?? locales[0];
	const title =
		text(primary?.title) || text(entry.title) || text(entry.slug) || "";
	const rawVersion =
		text(primary?.version) ||
		text(entry.version) ||
		text(entry.current_version);
	const version = rawVersion ? `v${rawVersion.replace(/^v/i, "")}` : "";
	const localeCodes = locales
		.map((l) => text(l.locale).toUpperCase())
		.filter(Boolean);
	const slug = text(entry.slug);
	return {
		id: slug || `entry-${index}`,
		locales: localeCodes.join(", "),
		slug,
		title,
		version,
		visibility: text(entry.visibility) || "public",
	};
}

/** Shows GET /api/v2/public/resources/index.json exactly as dembrane-site receives it. */
export function PublicManifestModal({
	opened,
	onClose,
}: {
	opened: boolean;
	onClose: () => void;
}) {
	const inRouter = useInRouterContext();
	const query = usePublicManifest(opened);
	const manifest = query.data;
	const entries = manifest?.resources ?? [];
	// Anything not public here is a leak: the endpoint must only export public resources.
	const leaked = entries.filter(
		(e) => "visibility" in e && e.visibility !== "public",
	);

	const manifestRows = useMemo(
		() => entries.map((e, i) => resolveManifestRow(e, i)),
		[entries],
	);

	const columns = useMemo<StaffColumnDef<ManifestRow>[]>(
		() => [
			{
				accessor: (row) => row.slug,
				id: "slug",
				isPrimary: true,
				kind: "text",
				label: t`Slug`,
				render: (row) => (
					<Text size="sm" style={{ fontFamily: "monospace" }}>
						{row.slug}
					</Text>
				),
				width: 200,
			},
			{
				accessor: (row) => row.title,
				id: "title",
				kind: "text",
				label: t`Title`,
				width: 240,
			},
			{
				accessor: (row) => row.visibility,
				id: "visibility",
				kind: "text",
				label: t`Visibility`,
				width: 110,
			},
			{
				accessor: (row) => row.version,
				id: "version",
				kind: "text",
				label: t`Version`,
				width: 100,
			},
			{
				accessor: (row) => row.locales,
				id: "locales",
				kind: "text",
				label: t`Locales`,
				render: (row) => (
					<Text size="xs" c="dimmed">
						{row.locales || "-"}
					</Text>
				),
				width: 120,
			},
		],
		[],
	);

	const dataView = (
		<StaffDataView
			objectKey="public_manifest_resources"
			urlNamespace="public_manifest"
			rows={manifestRows}
			columns={columns}
			getRowId={(row) => row.id}
			enableRemoteViews={false}
			enableCsvExport
			searchPlaceholder={t`Search slug, title, version...`}
			emptyTitle={t`No exported resources`}
			emptyDescription={t`Public resources included in the manifest will appear here.`}
		/>
	);

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			title={t`Public manifest`}
			size="xl"
		>
			{query.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Loading the public manifest...</Trans>
					</Text>
				</Group>
			) : query.isError || !manifest ? (
				<Alert color="red">
					<Trans>Could not load the public manifest.</Trans>
				</Alert>
			) : (
				<Stack gap="md">
					<Text size="sm" c="dimmed">
						<Trans>
							Generated {formatDate(manifest.generated_at)} from{" "}
							{manifest.source}. {entries.length} resources are exported to
							dembrane-site.
						</Trans>
					</Text>
					{leaked.length > 0 ? (
						<Alert color="red">
							<Trans>
								{leaked.length} exported resources are not public. Fix their
								visibility before the next publish.
							</Trans>
						</Alert>
					) : (
						<Alert color="green">
							<Trans>
								Only public resources are exported. Room, organisation and staff
								resources are left out.
							</Trans>
						</Alert>
					)}
					{inRouter ? dataView : <MemoryRouter>{dataView}</MemoryRouter>}
					<ScrollArea.Autosize mah={320}>
						<Code block>{JSON.stringify(manifest, null, 2)}</Code>
					</ScrollArea.Autosize>
				</Stack>
			)}
		</Modal>
	);
}
