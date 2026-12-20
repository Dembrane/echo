import { Trans } from "@lingui/react/macro";
import { Accordion, Skeleton } from "@mantine/core";
import { GridFourIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { bff } from "@/lib/bff";
import { pilotPath, usePilotAccess } from "./api";
import { usePilotCatalog } from "./i18n";
import { type StakeholderData, StakeholderViews } from "./stakeholders";

export function StakeholderResults({
	projectId,
	expanded,
}: {
	projectId: string;
	expanded: boolean;
}) {
	const access = usePilotAccess(projectId);
	if (access.isError || access.data?.enabled !== true) return null;
	return (
		<PrivateResults key={projectId} projectId={projectId} expanded={expanded} />
	);
}

function PrivateResults({
	projectId,
	expanded,
}: {
	projectId: string;
	expanded: boolean;
}) {
	const [opened, setOpened] = useState<string | null>(
		expanded ? "pairs" : null,
	);
	const ready = usePilotCatalog();
	const path = `${pilotPath(projectId)}/stakeholders`;
	// A visit to the results list alone should not fetch the passages.
	const availability = useQuery({
		enabled: !expanded,
		queryFn: () => bff.get<{ available: boolean }>(path, { availability: 1 }),
		queryKey: ["project", projectId, "map-pilot", "stakeholders", "available"],
		retry: false,
	});
	const result = useQuery({
		enabled: !!opened,
		gcTime: 0,
		networkMode: "always",
		queryFn: () => bff.get<StakeholderData>(path),
		queryKey: ["project", projectId, "map-pilot", "stakeholders", opened],
		refetchInterval: opened ? 15_000 : false,
		refetchOnWindowFocus: "always",
		retry: false,
	});
	if (
		!ready ||
		result.isError ||
		(!expanded && (availability.isError || !availability.data?.available)) ||
		(expanded && opened && result.isPending) ||
		(result.data && result.data.stakeholders.length < 2)
	)
		return null;
	return (
		<Accordion value={opened} onChange={setOpened}>
			<Accordion.Item value="pairs">
				<Accordion.Control icon={<GridFourIcon aria-hidden size={18} />}>
					<Trans>Stakeholder relationships</Trans>
				</Accordion.Control>
				<Accordion.Panel>
					{opened &&
						(result.data ? (
							<StakeholderViews data={result.data} />
						) : (
							<Skeleton height={120} />
						))}
				</Accordion.Panel>
			</Accordion.Item>
		</Accordion>
	);
}
