import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Button,
	Group,
	NativeSelect,
	Skeleton,
	Stack,
	Text,
} from "@mantine/core";
import { ArrowSquareOutIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useV2Me } from "@/hooks/useV2Me";
import {
	AccountsApiError,
	apiUrl,
	call,
	fillPath,
	type ResponseOf,
} from "../api/client";
import { ROUTES } from "../contract/contract.gen";
import { documentKindLabel } from "../format";
import { useAccountsCatalog } from "../i18n";
import { PageSection, Row, Rows } from "./PageSection";

type Props = { orgId: string; workspaceId?: string; empty?: ReactNode };
type Archived = ResponseOf<"listArchive">["documents"][number];

export function DocumentArchive({ orgId, workspaceId, empty = null }: Props) {
	const ready = useAccountsCatalog();
	const { data: viewer } = useV2Me();
	const allowed =
		!!viewer?.id &&
		!!viewer.orgs?.some(
			(org) =>
				org.id === orgId && ["owner", "admin", "billing"].includes(org.role),
		);
	const history = useQuery({
		enabled: allowed,
		gcTime: 0,
		queryFn: ({ signal }) =>
			call("listArchive", {
				params: { orgId },
				query: { workspace_id: workspaceId },
				signal,
			}),
		queryKey: ["accounts", "archive", viewer?.id, orgId, workspaceId ?? null],
		refetchInterval: 60_000,
		refetchOnMount: "always",
		refetchOnWindowFocus: "always",
		retry: false,
	});
	if (viewer && !allowed) return empty;
	if (!viewer || !ready || history.isPending)
		return empty ? <Skeleton height={52} aria-busy="true" /> : null;
	if (history.isError) {
		if (
			history.error instanceof AccountsApiError &&
			[401, 403, 404].includes(history.error.status)
		)
			return empty;
		return (
			<Alert color="orange">
				<Group justify="space-between">
					<Trans>Earlier documents could not be loaded.</Trans>
					<Button
						size="xs"
						variant="default"
						loading={history.isFetching}
						onClick={() => void history.refetch()}
					>
						<Trans>Try again</Trans>
					</Button>
				</Group>
			</Alert>
		);
	}
	if (!history.data.documents.length) return empty;
	return (
		<ArchiveRows
			key={JSON.stringify([viewer.id, orgId, workspaceId])}
			documents={history.data.documents}
			orgId={orgId}
			workspaceId={workspaceId}
		/>
	);
}

function ArchiveRows({
	documents,
	orgId,
	workspaceId,
}: Props & { documents: Archived[] }) {
	const { i18n } = useLingui();
	const [year, setYear] = useState("");
	const years = Array.from(
		new Set(documents.map((d) => d.document_date.slice(0, 4))),
	);
	const canFilter = documents.length > 10 && years.length > 1;
	const filter = canFilter && years.includes(year) ? year : "";
	const visible = filter
		? documents.filter((d) => d.document_date.startsWith(filter))
		: documents;
	const label = {
		agreement: t`Agreement`,
		annex: t`Annex`,
		credit_note: t`Credit note`,
		dpa: documentKindLabel("dpa"),
		invoice: documentKindLabel("invoice"),
		order: t`Purchase order`,
	};
	const dateFormat = new Intl.DateTimeFormat(i18n.locale, {
		dateStyle: "medium",
		timeZone: "UTC",
	});
	return (
		<PageSection
			title={<Trans>Earlier documents</Trans>}
			count={visible.length}
			testId="document-archive"
			action={
				canFilter ? (
					<NativeSelect
						size="xs"
						aria-label={t`Document year`}
						data={[
							{ label: t`All years`, value: "" },
							...years.map((value) => ({ label: value, value })),
						]}
						value={filter}
						onChange={(event) => setYear(event.currentTarget.value)}
					/>
				) : null
			}
		>
			<Text size="sm" c="dimmed" pt="sm">
				<Trans>
					Original PDFs from before the move to echo. Invoice copies do not show
					your current balance.
				</Trans>
			</Text>
			<Rows>
				{visible.map((doc) => {
					const url = fillPath(ROUTES.archiveFile.path, {
						fileId: doc.id,
						orgId,
					});
					const href =
						apiUrl(url) +
						(workspaceId
							? `?workspace_id=${encodeURIComponent(workspaceId)}`
							: "");
					const date = dateFormat.format(new Date(doc.document_date));
					const type =
						doc.kind === "dpa" && /^DPA(?:[._/-]|$)/.test(doc.reference)
							? ""
							: label[doc.kind];
					const name = type ? `${type} ${doc.reference}` : doc.reference;
					return (
						<Row key={doc.id}>
							<Group align="center" justify="space-between" gap="xs">
								<Stack
									gap={2}
									style={{
										flex: "1 1 16rem",
										minWidth: 0,
										overflowWrap: "anywhere",
									}}
								>
									<Text size="sm" fw={500}>
										{type && `${type} `}
										<span style={{ display: "inline-block", maxWidth: "100%" }}>
											{doc.reference}
										</span>
									</Text>
									<Text size="xs" c="dimmed">
										{doc.kind === "invoice" || doc.kind === "credit_note" ? (
											<Trans>Issued {date}</Trans>
										) : (
											<Trans>Signed {date}</Trans>
										)}
										{workspaceId && (
											<>
												{" "}
												·{" "}
												{doc.scope === "organisation" ? (
													<Trans>Organisation</Trans>
												) : (
													<Trans>Workspace</Trans>
												)}
											</>
										)}
									</Text>
								</Stack>
								<Anchor
									href={href}
									style={{
										alignItems: "center",
										display: "inline-flex",
										minHeight: 44,
									}}
									target="_blank"
									rel="noopener noreferrer"
									size="sm"
									aria-label={t`Open PDF for ${name} in a new tab`}
								>
									<Group gap={5} wrap="nowrap">
										<Trans>Open PDF</Trans>
										<ArrowSquareOutIcon aria-hidden size={16} />
									</Group>
								</Anchor>
							</Group>
						</Row>
					);
				})}
			</Rows>
		</PageSection>
	);
}
