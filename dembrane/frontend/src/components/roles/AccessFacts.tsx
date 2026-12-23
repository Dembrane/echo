import { Plural, Trans } from "@lingui/react/macro";
import { Facts } from "@/components/common/Facts";
import type { accessSummary } from "./people";

export const AccessFacts = ({
	summary,
	oneRow,
}: {
	summary: ReturnType<typeof accessSummary>;
	oneRow?: boolean;
}) => (
	<Facts
		oneRow={oneRow}
		items={[
			{
				key: "people",
				label: <Trans>People</Trans>,
				value: summary.people.length,
			},
			{
				key: "workspaces",
				label: <Trans>Workspaces</Trans>,
				value: summary.workspaces,
			},
			{
				key: "external",
				label: <Trans>External</Trans>,
				value: summary.external.length,
			},
			{
				key: "support",
				label: (
					<Plural
						value={summary.support.length}
						one="dembrane support visit"
						other="dembrane support visits"
					/>
				),
				value: summary.support.length,
			},
		]}
	/>
);
