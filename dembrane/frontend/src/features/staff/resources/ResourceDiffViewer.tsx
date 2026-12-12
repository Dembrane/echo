import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Group,
	Loader,
	ScrollArea,
	Select,
	Stack,
	Text,
} from "@mantine/core";
import { useState } from "react";
import { roles } from "@/colors";
import {
	type AdminResourceDetail,
	RESOURCE_LOCALES,
	type ResourceDiffLine,
	type ResourceLocale,
	useResourceDiff,
} from "./api";

const MONO = {
	fontFamily: "monospace",
	fontVariantNumeric: "tabular-nums",
} as const;

function lineStyle(type: ResourceDiffLine["type"]) {
	if (type === "add") return { background: roles.successTint };
	if (type === "remove") return { background: roles.dangerTint };
	return undefined;
}

const SIGN = { add: "+", context: " ", remove: "-" } as const;

/** Compares two published versions, or a version against the draft, as the server's unified diff. */
export function ResourceDiffViewer({
	resource,
}: {
	resource: AdminResourceDetail;
}) {
	const locales = RESOURCE_LOCALES.filter(
		(l) => resource.versions.some((v) => v.locale === l) || resource.drafts[l],
	);
	const [locale, setLocale] = useState<ResourceLocale>(locales[0] ?? "en");

	const versions = resource.versions
		.filter((v) => v.locale === locale)
		.sort((a, b) => b.published_at.localeCompare(a.published_at));
	const hasDraft = Boolean(resource.drafts[locale]);
	const versionOptions = versions.map((v) => ({
		label: `v${v.version}${v.is_current ? ` (${t`current`})` : ""}`,
		value: v.id,
	}));
	const toOptions = hasDraft
		? [{ label: t`Current draft`, value: "draft" }, ...versionOptions]
		: versionOptions;

	const [from, setFrom] = useState<string | null>(null);
	const [to, setTo] = useState<string | null>(null);
	// Default: the current version against the draft, or the two newest versions.
	const fromId = from ?? (hasDraft ? versions[0]?.id : versions[1]?.id) ?? null;
	const toId = to ?? (hasDraft ? "draft" : versions[0]?.id) ?? null;

	const diff = useResourceDiff(resource.id, locale, fromId, toId);

	return (
		<Stack gap="md">
			<Group gap="sm" align="flex-end" wrap="wrap">
				<Select
					label={t`Language`}
					data={locales.map((l) => ({ label: l.toUpperCase(), value: l }))}
					value={locale}
					allowDeselect={false}
					onChange={(v) => {
						const next = RESOURCE_LOCALES.find((x) => x === v);
						if (next) {
							setLocale(next);
							setFrom(null);
							setTo(null);
						}
					}}
					w={120}
				/>
				<Select
					label={t`From`}
					data={versionOptions}
					value={fromId}
					onChange={setFrom}
					w={200}
				/>
				<Select
					label={t`To`}
					data={toOptions}
					value={toId}
					onChange={setTo}
					w={200}
				/>
				{diff.data && (
					<Text size="sm" style={MONO}>
						<Text span c="green">
							+{diff.data.added_lines}
						</Text>{" "}
						<Text span c="red">
							-{diff.data.removed_lines}
						</Text>
					</Text>
				)}
			</Group>

			{!fromId || !toId ? (
				<Text size="sm" c="dimmed">
					<Trans>Publish a version first, then compare it here.</Trans>
				</Text>
			) : fromId === toId ? (
				<Text size="sm" c="dimmed">
					<Trans>Pick two different versions.</Trans>
				</Text>
			) : diff.isLoading ? (
				<Group gap="sm">
					<Loader size="xs" />
					<Text size="sm" c="dimmed">
						<Trans>Comparing...</Trans>
					</Text>
				</Group>
			) : diff.isError || !diff.data ? (
				<Alert color="red">
					<Trans>Could not load the comparison.</Trans>
				</Alert>
			) : (
				<Stack gap="xs">
					<Text size="xs" c="dimmed">
						{diff.data.from_label} → {diff.data.to_label}
					</Text>
					<ScrollArea.Autosize
						mah={560}
						style={{ border: "1px solid var(--app-quiet)" }}
					>
						<Box
							component="table"
							style={{ ...MONO, borderCollapse: "collapse", width: "100%" }}
						>
							<tbody>
								{diff.data.lines.map((line, i) => (
									<tr
										key={`${line.old_line ?? "n"}-${line.new_line ?? "n"}-${i}`}
										style={lineStyle(line.type)}
									>
										<Text
											component="td"
											size="xs"
											c="dimmed"
											px="xs"
											ta="right"
											w={48}
										>
											{line.old_line ?? ""}
										</Text>
										<Text
											component="td"
											size="xs"
											c="dimmed"
											px="xs"
											ta="right"
											w={48}
										>
											{line.new_line ?? ""}
										</Text>
										<Text
											component="td"
											size="xs"
											px="xs"
											style={{
												whiteSpace: "pre-wrap",
												wordBreak: "break-word",
											}}
										>
											{SIGN[line.type]} {line.text}
										</Text>
									</tr>
								))}
							</tbody>
						</Box>
					</ScrollArea.Autosize>
				</Stack>
			)}
		</Stack>
	);
}
