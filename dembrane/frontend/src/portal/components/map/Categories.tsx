import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Group, NativeSelect, Stack, Text, Title } from "@mantine/core";
import { MapPinIcon } from "@phosphor-icons/react";
import { useState } from "react";
import type { ReceiptKind } from "@/lib/api";
import { kindDescription, kindLabel } from "@/lib/receiptKind";
import { testId } from "@/lib/testUtils";
import { popcornIcon } from "@/portal/components/verify/receiptLabels";
import classes from "./PopcornMap.module.css";
import type { PopcornMapNode } from "./types";

/** An accessible list of the same visible cards, with no second data request.
 * Counts are cards per category, not votes or counts of participants. */
export function Categories({
	nodes,
	own,
	formatDate,
	onSelect,
}: {
	nodes: PopcornMapNode[];
	own: boolean;
	formatDate: (date: string) => string | null;
	onSelect: (id: string) => void;
}) {
	const [category, setCategory] = useState("");
	const groups = new Map<ReceiptKind, PopcornMapNode[]>();
	for (const node of nodes) {
		const entries = groups.get(node.kind) ?? [];
		entries.push(node);
		groups.set(node.kind, entries);
	}
	const kinds = Array.from(groups.keys());
	const active = kinds.find((kind) => kind === category);
	return (
		<div
			className="absolute inset-0 flex flex-col gap-3 px-4 pb-2"
			{...testId("portal-map-categories")}
		>
			{groups.size > 1 && (
				<NativeSelect
					aria-label={t`Categories`}
					size="md"
					value={active ?? ""}
					data={[
						{ label: t`All categories`, value: "" },
						...kinds.map((kind) => ({
							label: `${kindLabel(kind)} (${groups.get(kind)?.length})`,
							value: kind,
						})),
					]}
					onChange={(event) => setCategory(event.currentTarget.value)}
				/>
			)}
			<div
				className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4"
				key={active ?? ""}
			>
				<Stack gap="xl">
					{Array.from(groups, ([kind, entries]) => {
						if (active && active !== kind) return null;
						const Icon = popcornIcon(kind);
						const description = kindDescription(kind);
						return (
							<section key={kind}>
								<Group gap="xs" align="center">
									<Icon aria-hidden size={22} weight="light" />
									<Title order={3}>
										{kindLabel(kind)} ({entries.length})
									</Title>
								</Group>
								{description && (
									<Text size="sm" c="dimmed" mb="sm">
										{description}
									</Text>
								)}
								<div className={classes.grid}>
									{entries
										.sort((a, b) => Number(b.mine) - Number(a.mine))
										.map((node) => (
											<button
												type="button"
												className={classes.entry}
												key={node.id}
												data-mine={node.mine || undefined}
												onClick={() => onSelect(node.id)}
												{...testId("portal-map-category-card")}
											>
												{node.mine && (
													<Text
														component="span"
														size="sm"
														fw={500}
														c="var(--app-action)"
													>
														{own ? (
															<Trans>Yours</Trans>
														) : (
															<Trans>This receipt</Trans>
														)}
													</Text>
												)}
												<Text component="span" size="md">
													{node.phrase}
												</Text>
												{node.quote && (
													<Text component="span" size="sm" c="dimmed">
														“{node.quote}”
													</Text>
												)}
												<Group
													component="span"
													gap="xs"
													justify="space-between"
													mt="auto"
												>
													<Text component="span" size="xs" c="dimmed">
														{node.date && formatDate(node.date)}
													</Text>
													<Text
														component="span"
														size="sm"
														className="inline-flex items-center gap-1"
														c="var(--app-action)"
													>
														<MapPinIcon size={16} aria-hidden />
														<Trans>Show on map</Trans>
													</Text>
												</Group>
											</button>
										))}
								</div>
							</section>
						);
					})}
				</Stack>
			</div>
		</div>
	);
}
