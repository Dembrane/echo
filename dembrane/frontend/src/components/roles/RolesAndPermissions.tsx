import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Button, Skeleton } from "@mantine/core";
import { DownloadSimpleIcon } from "@phosphor-icons/react";
import { useMutation } from "@tanstack/react-query";
import { Section } from "@/components/common/SectionLayout";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { notifyError } from "@/components/error/notifyError";
import { downloadReportCsv, useAccessReport } from "./api";
import { organisationPermissions, permissionGroups } from "./permissions";
import { RoleMatrix } from "./RoleMatrix";

/** What every role may do, built-in and the organisation's own side by side. */
export const RolesAndPermissions = ({ orgId }: { orgId: string }) => {
	const { i18n } = useLingui();
	const { data, isLoading, error, refetch } = useAccessReport(orgId);
	const download = useMutation({
		mutationFn: () => downloadReportCsv(orgId, "permissions", i18n.locale),
		onError: (e: Error) => void notifyError(e),
	});
	const plans = new Map(
		data?.matrix.permissions.map((p) => [p.key, p.needs_plan]),
	);

	return (
		<Section
			wide
			title={<Trans>Roles and permissions</Trans>}
			action={
				<Button
					leftSection={<DownloadSimpleIcon size={16} />}
					loading={download.isPending}
					disabled={!data}
					onClick={() => download.mutate()}
				>
					<Trans>Download CSV</Trans>
				</Button>
			}
		>
			{isLoading && <Skeleton height={240} />}
			{error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
			{data && (
				<>
					<RoleMatrix
						testId="access-matrix"
						groups={permissionGroups()}
						roles={data.matrix.roles.filter((r) => r.kind !== "organisation")}
						plans={plans}
					/>
					<RoleMatrix
						testId="organisation-matrix"
						groups={[organisationPermissions()]}
						roles={data.matrix.roles.filter((r) => r.kind === "organisation")}
						plans={plans}
					/>
				</>
			)}
		</Section>
	);
};
