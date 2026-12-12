import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Badge,
	Box,
	Button,
	Group,
	Loader,
	SimpleGrid,
	Stack,
	Text,
	Title,
} from "@mantine/core";
import {
	ArrowSquareOut,
	Buildings,
	Certificate,
	Check,
	Copy,
	IdentificationCard,
	Lifebuoy,
} from "@phosphor-icons/react";
import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { useParams } from "react-router";
import { I18nLink } from "@/components/common/i18nLink";
import { StatStrip, type StatStripItem } from "../charts";
import { CrmNotesSection } from "../org360";
import { RecordPage, type RecordPageTab } from "../shell";
import {
	type CustomFieldDef,
	CustomFieldsSection,
	type CustomFieldValueRecord,
	type StaffColumnDef,
	StaffDataView,
} from "../views";
import {
	dealStageBadgeColor,
	formatEurCents,
	formatRoleLabel,
	formatShortDate,
	formatStatusText,
	isActiveLicense,
	licenseStatusBadgeColor,
	type Person360,
	type PersonAttendanceDetail,
	type PersonDealDetail,
	type PersonLicenseDetail,
	type PersonOrganisationDetail,
	type PersonResponseFeedbackDetail,
	type PersonSignatureDetail,
	type PersonSupportTicketDetail,
	type PersonTaskDetail,
	type PersonWorkspaceDetail,
	personKindBadgeColor,
	personKindLabel,
	resolvePersonCustomFieldEntityId,
	roleBadgeColor,
	ticketStatusBadgeColor,
	usePerson360,
} from "./api";

export interface Person360PageProps {
	readonly personId?: string;
	readonly data?: Person360;
	readonly customFields?: readonly CustomFieldDef[];
	readonly customFieldValues?: readonly CustomFieldValueRecord[];
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };

interface TimelineItem {
	readonly id: string;
	readonly dateIso: string;
	readonly timestampMs: number;
	readonly categoryLabel: string;
	readonly categoryColor: "primary" | "gray" | "green" | "red" | "limeYellow";
	readonly title: ReactNode;
	readonly detail: string;
	readonly href?: string;
}

function parseTimestamp(iso: string | null | undefined): number | null {
	if (!iso) return null;
	const ms = new Date(iso).getTime();
	return Number.isFinite(ms) ? ms : null;
}

function decodePersonParam(raw: string | undefined): string {
	if (!raw) return "";
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

export function Person360Page({
	personId: propPersonId,
	data: providedData,
	customFields,
	customFieldValues,
}: Person360PageProps = {}) {
	const params = useParams<{
		personId?: string;
		person_id?: string;
		id?: string;
	}>();
	const rawParam =
		propPersonId ?? params.personId ?? params.person_id ?? params.id ?? "";
	const resolvedPersonId = decodePersonParam(rawParam);

	const detailQuery = usePerson360(
		resolvedPersonId,
		providedData === undefined && resolvedPersonId.length > 0,
	);
	const [copiedEmail, setCopiedEmail] = useState(false);

	const detail = providedData ?? detailQuery.data;
	const person = detail?.person;
	const organisations = detail?.organisations ?? [];
	const workspaces = detail?.workspaces ?? [];
	const licenses = detail?.certifications.licenses ?? [];
	const attendances = detail?.certifications.attendances ?? [];
	const deals = detail?.deals_and_documents.deals ?? [];
	const signatures = detail?.deals_and_documents.signatures ?? [];
	const tasks = detail?.deals_and_documents.tasks ?? [];
	const supportTickets = detail?.support_tickets ?? [];
	const responseFeedback = detail?.response_feedback ?? [];

	const activeLicensesCount = useMemo(
		() => licenses.filter((lic) => isActiveLicense(lic)).length,
		[licenses],
	);

	const openTicketsCount = useMemo(
		() =>
			supportTickets.filter((ticket) => {
				const lower = ticket.status.toLowerCase();
				return lower !== "resolved" && lower !== "closed";
			}).length,
		[supportTickets],
	);

	const openTasksCount = useMemo(
		() =>
			tasks.filter((task) => {
				const lower = task.status.toLowerCase();
				return (
					lower !== "done" &&
					lower !== "completed" &&
					lower !== "cancelled" &&
					lower !== "submitted"
				);
			}).length,
		[tasks],
	);

	const statItems = useMemo<StatStripItem[]>(() => {
		if (!person) return [];
		const dealsAndSignaturesTotal = deals.length + signatures.length;
		return [
			{
				id: "organisations",
				label: t`Organisations`,
				value: organisations.length.toLocaleString("en-GB"),
			},
			{
				id: "workspaces",
				label: t`Workspaces`,
				value: workspaces.length.toLocaleString("en-GB"),
			},
			{
				id: "active-certifications",
				label: t`Active certificates`,
				tone: activeLicensesCount > 0 ? "positive" : "default",
				value: activeLicensesCount.toLocaleString("en-GB"),
			},
			{
				hint:
					openTasksCount > 0
						? t`${openTasksCount} open tasks`
						: tasks.length > 0
							? t`${tasks.length} tasks`
							: undefined,
				id: "deals-and-signatures",
				label: t`Deals & signatures`,
				tone: deals.length > 0 ? "primary" : "default",
				value: dealsAndSignaturesTotal.toLocaleString("en-GB"),
			},
			{
				hint: openTicketsCount > 0 ? t`${openTicketsCount} open` : undefined,
				id: "support-tickets",
				label: t`Support tickets`,
				tone: openTicketsCount > 0 ? "danger" : "default",
				value: supportTickets.length.toLocaleString("en-GB"),
			},
		];
	}, [
		person,
		organisations.length,
		workspaces.length,
		activeLicensesCount,
		deals.length,
		signatures.length,
		openTasksCount,
		tasks.length,
		openTicketsCount,
		supportTickets.length,
	]);

	const primaryOrg = useMemo(
		() => organisations.find((org) => org.org_id.length > 0),
		[organisations],
	);

	const timelineItems = useMemo<TimelineItem[]>(() => {
		const items: TimelineItem[] = [];
		const fallbackOrgHref = primaryOrg
			? `/staff/accounts/${primaryOrg.org_id}`
			: undefined;

		for (const org of organisations) {
			const dateIso = org.access_granted_at ?? org.created_at;
			const ts = parseTimestamp(dateIso);
			if (ts !== null && dateIso) {
				items.push({
					categoryColor: "primary",
					categoryLabel: t`Organisation`,
					dateIso,
					detail: `${formatRoleLabel(org.role)} (${org.source === "room_person" ? t`Data room contact` : t`Organisation member`})`,
					href: org.org_id ? `/staff/accounts/${org.org_id}` : undefined,
					id: `org-${org.org_id}-${org.source}`,
					timestampMs: ts,
					title: org.org_name,
				});
			}
		}

		for (const ws of workspaces) {
			const ts = parseTimestamp(ws.created_at);
			if (ts !== null && ws.created_at) {
				items.push({
					categoryColor: "primary",
					categoryLabel: t`Workspace`,
					dateIso: ws.created_at,
					detail: `${t`Joined workspace`} · ${formatRoleLabel(ws.role)} · ${ws.org_name}`,
					href: ws.org_id ? `/staff/accounts/${ws.org_id}` : fallbackOrgHref,
					id: `ws-${ws.workspace_id}`,
					timestampMs: ts,
					title: ws.workspace_name,
				});
			}
		}

		for (const lic of licenses) {
			const orgHref = lic.org_id
				? `/staff/accounts/${lic.org_id}`
				: fallbackOrgHref;
			const completedTs = parseTimestamp(lic.completed_at);
			const issuedTs = parseTimestamp(lic.created_at);

			if (completedTs !== null && lic.completed_at) {
				items.push({
					categoryColor: isActiveLicense(lic) ? "green" : "gray",
					categoryLabel: t`Certificate`,
					dateIso: lic.completed_at,
					detail: `${formatStatusText(lic.status ?? "active")}${lic.org_name ? ` · ${lic.org_name}` : ""}`,
					href: orgHref,
					id: `lic-completed-${lic.id}`,
					timestampMs: completedTs,
					title: lic.certificate_code
						? t`Certificate completed (${lic.certificate_code})`
						: t`Host certificate completed`,
				});
			}

			if (issuedTs !== null && lic.created_at && issuedTs !== completedTs) {
				items.push({
					categoryColor: licenseStatusBadgeColor(lic.status),
					categoryLabel: t`Certificate`,
					dateIso: lic.created_at,
					detail: `${formatStatusText(lic.status ?? "active")}${lic.org_name ? ` · ${lic.org_name}` : ""}`,
					href: orgHref,
					id: `lic-issued-${lic.id}`,
					timestampMs: issuedTs,
					title: lic.certificate_code
						? t`Certificate issued (${lic.certificate_code})`
						: t`Host certificate issued`,
				});
			}
		}

		for (const att of attendances) {
			const dateIso = att.attended_at ?? att.starts_at;
			const ts = parseTimestamp(dateIso);
			if (ts !== null && dateIso) {
				items.push({
					categoryColor:
						att.status === "attended" || att.status === "completed"
							? "green"
							: att.status === "absent" || att.status === "no_show"
								? "red"
								: "primary",
					categoryLabel: t`Training`,
					dateIso,
					detail: `${formatStatusText(att.status)}${att.org_name ? ` · ${att.org_name}` : ""}`,
					href: att.org_id ? `/staff/accounts/${att.org_id}` : fallbackOrgHref,
					id: `att-${att.id}`,
					timestampMs: ts,
					title: att.session_title || t`Training session`,
				});
			}
		}

		for (const deal of deals) {
			const dateIso = deal.created_at || deal.updated_at;
			const ts = parseTimestamp(dateIso);
			if (ts !== null && dateIso) {
				items.push({
					categoryColor: dealStageBadgeColor(deal.stage),
					categoryLabel: t`Deal`,
					dateIso,
					detail: `${deal.org_name} · ${formatStatusText(deal.stage)}${deal.expected_value_cents != null ? ` · ${formatEurCents(deal.expected_value_cents)}` : ""}`,
					href: `/staff/deals/${deal.id}`,
					id: `deal-${deal.id}`,
					timestampMs: ts,
					title: deal.name,
				});
			}
		}

		for (const sig of signatures) {
			const ts = parseTimestamp(sig.signed_at);
			if (ts !== null && sig.signed_at) {
				items.push({
					categoryColor: "green",
					categoryLabel: t`Signature`,
					dateIso: sig.signed_at,
					detail: `${t`Signed as ${sig.typed_name}`}${sig.typed_role ? ` (${sig.typed_role})` : ""}${sig.org_name ? ` · ${sig.org_name}` : ""}`,
					href: sig.org_id ? `/staff/accounts/${sig.org_id}` : fallbackOrgHref,
					id: `sig-${sig.id}`,
					timestampMs: ts,
					title:
						sig.document_title ||
						formatStatusText(sig.document_kind ?? "Document"),
				});
			}
		}

		for (const task of tasks) {
			const baseTitle = task.title || task.code || t`Account task`;
			const taskHref = task.org_id
				? `/staff/accounts/${task.org_id}`
				: fallbackOrgHref;
			const submittedTs = parseTimestamp(task.submitted_at);
			const createdTs = parseTimestamp(task.created_at);

			if (submittedTs !== null && task.submitted_at) {
				items.push({
					categoryColor: "green",
					categoryLabel: t`Task`,
					dateIso: task.submitted_at,
					detail: `${t`Submitted`} · ${formatStatusText(task.kind)}${task.org_name ? ` · ${task.org_name}` : ""}`,
					href: taskHref,
					id: `task-submitted-${task.id}`,
					timestampMs: submittedTs,
					title:
						createdTs !== null && createdTs !== submittedTs
							? t`Submitted ${baseTitle}`
							: baseTitle,
				});
			}

			if (createdTs !== null && task.created_at && createdTs !== submittedTs) {
				items.push({
					categoryColor:
						task.status === "done" || task.status === "submitted"
							? "green"
							: "limeYellow",
					categoryLabel: t`Task`,
					dateIso: task.created_at,
					detail: `${formatStatusText(task.kind)} · ${formatStatusText(task.status)}${task.org_name ? ` · ${task.org_name}` : ""}`,
					href: taskHref,
					id: `task-created-${task.id}`,
					timestampMs: createdTs,
					title: baseTitle,
				});
			}
		}

		for (const ticket of supportTickets) {
			const ticketLabel = `${ticket.number != null ? `#${ticket.number} ` : ""}${ticket.subject}`;
			const ticketHref = `/staff/support/${ticket.id}`;
			const resolvedTs = parseTimestamp(ticket.resolved_at);
			const openedTs = parseTimestamp(ticket.created_at);

			if (resolvedTs !== null && ticket.resolved_at) {
				items.push({
					categoryColor: "green",
					categoryLabel: t`Support`,
					dateIso: ticket.resolved_at,
					detail: `${t`Resolved`}${ticket.org_name ? ` · ${ticket.org_name}` : ""}`,
					href: ticketHref,
					id: `ticket-resolved-${ticket.id}`,
					timestampMs: resolvedTs,
					title: t`Resolved ${ticketLabel}`,
				});
			}

			if (openedTs !== null && ticket.created_at && openedTs !== resolvedTs) {
				items.push({
					categoryColor: ticketStatusBadgeColor(ticket.status),
					categoryLabel: t`Support`,
					dateIso: ticket.created_at,
					detail: `${t`Opened`} · ${formatStatusText(ticket.status)}${ticket.org_name ? ` · ${ticket.org_name}` : ""}`,
					href: ticketHref,
					id: `ticket-opened-${ticket.id}`,
					timestampMs: openedTs,
					title: ticketLabel,
				});
			}
		}

		for (const fb of responseFeedback) {
			const ts = parseTimestamp(fb.date_created);
			if (ts !== null && fb.date_created) {
				items.push({
					categoryColor:
						fb.rating === "up" || fb.rating === "positive"
							? "green"
							: fb.rating === "down" || fb.rating === "negative"
								? "red"
								: "gray",
					categoryLabel: t`Feedback`,
					dateIso: fb.date_created,
					detail: `${t`Feedback submitted`} · ${formatStatusText(fb.rating)} · ${fb.chat_mode ? formatStatusText(fb.chat_mode) : formatStatusText(fb.target_type)}`,
					href: fb.linked_ticket_id
						? `/staff/support/${fb.linked_ticket_id}`
						: fallbackOrgHref,
					id: `feedback-${fb.id}`,
					timestampMs: ts,
					title:
						fb.comment ||
						(fb.reason ? formatStatusText(fb.reason) : t`AI response feedback`),
				});
			}
		}

		return items.sort(
			(a, b) => b.timestampMs - a.timestampMs || a.id.localeCompare(b.id),
		);
	}, [
		attendances,
		deals,
		licenses,
		organisations,
		primaryOrg,
		responseFeedback,
		signatures,
		supportTickets,
		tasks,
		workspaces,
	]);

	const handleCopyEmail = async (email: string) => {
		try {
			if (navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(email);
			}
			setCopiedEmail(true);
			window.setTimeout(() => setCopiedEmail(false), 2000);
		} catch {
			setCopiedEmail(false);
		}
	};

	const organisationColumns = useMemo<
		StaffColumnDef<PersonOrganisationDetail>[]
	>(
		() => [
			{
				accessor: (org) => org.org_name,
				id: "organisation",
				isPrimary: true,
				kind: "text",
				label: t`Organisation`,
				render: (org) => (
					<I18nLink
						to={`/staff/accounts/${org.org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>
							<b>{org.org_name}</b>
						</span>
						<ArrowSquareOut size={16} weight="light" aria-hidden="true" />
					</I18nLink>
				),
				width: 240,
			},
			{
				accessor: (org) => org.role,
				id: "role",
				kind: "text",
				label: t`Role`,
				render: (org) => (
					<Badge color={roleBadgeColor(org.role)} size="xs">
						{formatRoleLabel(org.role)}
					</Badge>
				),
				width: 130,
			},
			{
				accessor: (org) =>
					org.source === "room_person" ? t`Data room` : t`Organisation member`,
				id: "source",
				kind: "text",
				label: t`Source`,
				render: (org) => (
					<Text size="sm" c="dimmed">
						{org.source === "room_person" ? (
							<Trans>Data room</Trans>
						) : (
							<Trans>Organisation member</Trans>
						)}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (org) => org.account_stage ?? "",
				id: "stage",
				kind: "text",
				label: t`Stage`,
				render: (org) =>
					org.account_stage ? (
						<Badge color="gray" size="xs" variant="outline">
							{formatStatusText(org.account_stage)}
						</Badge>
					) : (
						<Text size="xs" c="dimmed">
							<Trans>Standard</Trans>
						</Text>
					),
				width: 130,
			},
			{
				accessor: (org) => org.labels,
				id: "labels",
				kind: "multiselect",
				label: t`Labels`,
				render: (org) =>
					org.labels.length > 0 ? (
						<Group gap="xs" wrap="wrap">
							{org.labels.map((label) => (
								<Badge
									key={label}
									color="limeYellow"
									size="xs"
									variant="outline"
								>
									{formatRoleLabel(label)}
								</Badge>
							))}
						</Group>
					) : (
						<Text size="xs" c="dimmed">
							-
						</Text>
					),
				width: 180,
			},
			{
				accessor: (org) => org.created_at ?? org.access_granted_at ?? null,
				id: "added",
				kind: "date",
				label: t`Added`,
				render: (org) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(org.created_at ?? org.access_granted_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const workspaceColumns = useMemo<StaffColumnDef<PersonWorkspaceDetail>[]>(
		() => [
			{
				accessor: (ws) => ws.workspace_name,
				id: "workspace",
				isPrimary: true,
				kind: "text",
				label: t`Workspace`,
				render: (ws) => (
					<Text size="sm">
						<b>{ws.workspace_name}</b>
					</Text>
				),
				width: 240,
			},
			{
				accessor: (ws) => ws.role,
				id: "role",
				kind: "text",
				label: t`Role`,
				render: (ws) => (
					<Badge color={roleBadgeColor(ws.role)} size="xs">
						{formatRoleLabel(ws.role)}
					</Badge>
				),
				width: 130,
			},
			{
				accessor: (ws) => ws.org_name,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (ws) => (
					<I18nLink
						to={`/staff/accounts/${ws.org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>{ws.org_name}</span>
					</I18nLink>
				),
				width: 220,
			},
			{
				accessor: (ws) => ws.created_at ?? null,
				id: "created",
				kind: "date",
				label: t`Created`,
				render: (ws) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(ws.created_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const dealColumns = useMemo<StaffColumnDef<PersonDealDetail>[]>(
		() => [
			{
				accessor: (deal) => deal.name,
				id: "deal",
				isPrimary: true,
				kind: "text",
				label: t`Deal`,
				render: (deal) => (
					<I18nLink
						to={`/staff/deals/${deal.id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>
							<b>{deal.name}</b>
						</span>
					</I18nLink>
				),
				width: 240,
			},
			{
				accessor: (deal) => deal.org_name,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (deal) => (
					<I18nLink
						to={`/staff/accounts/${deal.org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>{deal.org_name}</span>
					</I18nLink>
				),
				width: 200,
			},
			{
				accessor: (deal) => deal.stage,
				id: "stage",
				kind: "text",
				label: t`Stage`,
				render: (deal) => (
					<Badge color={dealStageBadgeColor(deal.stage)} size="xs">
						{formatStatusText(deal.stage)}
					</Badge>
				),
				width: 130,
			},
			{
				accessor: (deal) => deal.expected_value_cents ?? 0,
				align: "right",
				id: "expected_value",
				kind: "number",
				label: t`Expected value`,
				render: (deal) => (
					<Text size="sm" style={TABULAR}>
						{formatEurCents(deal.expected_value_cents)}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (deal) => deal.expected_close_date ?? null,
				id: "expected_close",
				kind: "date",
				label: t`Expected close`,
				render: (deal) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(deal.expected_close_date)}
					</Text>
				),
				width: 140,
			},
		],
		[],
	);

	const signatureColumns = useMemo<StaffColumnDef<PersonSignatureDetail>[]>(
		() => [
			{
				accessor: (sig) =>
					sig.document_title ||
					formatStatusText(sig.document_kind ?? t`Document`),
				id: "document",
				isPrimary: true,
				kind: "text",
				label: t`Document`,
				render: (sig) => (
					<Text size="sm">
						<b>
							{sig.document_title ||
								formatStatusText(sig.document_kind ?? t`Document`)}
						</b>
					</Text>
				),
				width: 220,
			},
			{
				accessor: (sig) => sig.document_kind ?? "",
				id: "document_kind",
				kind: "text",
				label: t`Document kind`,
				render: (sig) => (
					<Text size="xs" c="dimmed">
						{sig.document_kind ? formatStatusText(sig.document_kind) : "-"}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (sig) => sig.org_name || sig.org_id,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (sig) => (
					<I18nLink
						to={`/staff/accounts/${sig.org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>{sig.org_name || sig.org_id}</span>
					</I18nLink>
				),
				width: 190,
			},
			{
				accessor: (sig) => sig.typed_name,
				id: "signer",
				kind: "text",
				label: t`Signer`,
				render: (sig) => <Text size="sm">{sig.typed_name}</Text>,
				width: 170,
			},
			{
				accessor: (sig) => sig.typed_role ?? "",
				id: "signer_role",
				kind: "text",
				label: t`Signer role`,
				render: (sig) => (
					<Text size="xs" c="dimmed">
						{sig.typed_role ?? "-"}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (sig) => sig.method,
				id: "method",
				kind: "text",
				label: t`Method`,
				render: (sig) => (
					<Badge color="green" size="xs" variant="outline">
						{formatStatusText(sig.method)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (sig) => sig.signed_at,
				id: "signed_on",
				kind: "date",
				label: t`Signed on`,
				render: (sig) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(sig.signed_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const taskColumns = useMemo<StaffColumnDef<PersonTaskDetail>[]>(
		() => [
			{
				accessor: (task) => task.title || task.code || t`Account task`,
				id: "task",
				isPrimary: true,
				kind: "text",
				label: t`Task`,
				render: (task) => (
					<Text size="sm">
						<b>{task.title || task.code || t`Account task`}</b>
					</Text>
				),
				width: 240,
			},
			{
				accessor: (task) => task.kind,
				id: "kind",
				kind: "text",
				label: t`Kind`,
				render: (task) => (
					<Text size="xs" c="dimmed">
						{formatStatusText(task.kind)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (task) => task.org_name || task.org_id,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (task) => (
					<I18nLink
						to={`/staff/accounts/${task.org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>{task.org_name || task.org_id}</span>
					</I18nLink>
				),
				width: 190,
			},
			{
				accessor: (task) => task.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (task) => (
					<Badge
						color={
							task.status === "done" || task.status === "submitted"
								? "green"
								: "limeYellow"
						}
						size="xs"
					>
						{formatStatusText(task.status)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (task) => task.due_on ?? null,
				id: "due_date",
				kind: "date",
				label: t`Due date`,
				render: (task) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(task.due_on)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (task) => task.submitted_at ?? null,
				id: "submitted",
				kind: "date",
				label: t`Submitted`,
				render: (task) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(task.submitted_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const licenseColumns = useMemo<StaffColumnDef<PersonLicenseDetail>[]>(
		() => [
			{
				accessor: (lic) => lic.certificate_code || t`Pending code`,
				id: "certificate_code",
				isPrimary: true,
				kind: "text",
				label: t`Certificate code`,
				render: (lic) => (
					<Text size="sm" style={TABULAR}>
						<b>{lic.certificate_code || t`Pending code`}</b>
					</Text>
				),
				width: 180,
			},
			{
				accessor: (lic) => lic.status ?? "active",
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (lic) => (
					<Badge color={licenseStatusBadgeColor(lic.status)} size="xs">
						{formatStatusText(lic.status ?? "active")}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (lic) => lic.org_name || lic.org_id || t`Portable`,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (lic) =>
					lic.org_id ? (
						<I18nLink
							to={`/staff/accounts/${lic.org_id}`}
							className="inline-flex items-center gap-1 text-sm hover:underline"
							style={{ color: "var(--mantine-color-primary-filled)" }}
						>
							<span>{lic.org_name || lic.org_id}</span>
						</I18nLink>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>Portable</Trans>
						</Text>
					),
				width: 200,
			},
			{
				accessor: (lic) => lic.completed_at ?? null,
				id: "completed",
				kind: "date",
				label: t`Completed`,
				render: (lic) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(lic.completed_at)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (lic) => lic.expires_at ?? null,
				id: "expires",
				kind: "date",
				label: t`Expires`,
				render: (lic) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{lic.expires_at ? formatShortDate(lic.expires_at) : t`No expiry`}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const attendanceColumns = useMemo<StaffColumnDef<PersonAttendanceDetail>[]>(
		() => [
			{
				accessor: (att) => att.session_title || t`Training session`,
				id: "session",
				isPrimary: true,
				kind: "text",
				label: t`Session`,
				render: (att) => (
					<Text size="sm">
						<b>{att.session_title || t`Training session`}</b>
					</Text>
				),
				width: 220,
			},
			{
				accessor: (att) => att.notes ?? "",
				id: "notes",
				kind: "text",
				label: t`Notes`,
				render: (att) => (
					<Text size="xs" c="dimmed">
						{att.notes ?? "-"}
					</Text>
				),
				width: 180,
			},
			{
				accessor: (att) => att.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (att) => (
					<Badge
						color={
							att.status === "attended" || att.status === "completed"
								? "green"
								: att.status === "absent" || att.status === "no_show"
									? "red"
									: "primary"
						}
						size="xs"
					>
						{formatStatusText(att.status)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (att) => att.org_name || att.org_id || t`Open cohort`,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (att) =>
					att.org_id ? (
						<I18nLink
							to={`/staff/accounts/${att.org_id}`}
							className="inline-flex items-center gap-1 text-sm hover:underline"
							style={{ color: "var(--mantine-color-primary-filled)" }}
						>
							<span>{att.org_name || att.org_id}</span>
						</I18nLink>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>Open cohort</Trans>
						</Text>
					),
				width: 190,
			},
			{
				accessor: (att) => att.starts_at ?? null,
				id: "scheduled",
				kind: "date",
				label: t`Scheduled`,
				render: (att) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(att.starts_at)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (att) => att.attended_at ?? null,
				id: "attended",
				kind: "date",
				label: t`Attended`,
				render: (att) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(att.attended_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const ticketColumns = useMemo<StaffColumnDef<PersonSupportTicketDetail>[]>(
		() => [
			{
				accessor: (ticket) =>
					`${ticket.number != null ? `#${ticket.number} ` : ""}${ticket.subject}`,
				id: "ticket",
				isPrimary: true,
				kind: "text",
				label: t`Ticket`,
				render: (ticket) => (
					<I18nLink
						to={`/staff/support/${ticket.id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<span>
							<b>
								{ticket.number != null ? `#${ticket.number} ` : ""}
								{ticket.subject}
							</b>
						</span>
						<ArrowSquareOut size={16} weight="light" aria-hidden="true" />
					</I18nLink>
				),
				width: 260,
			},
			{
				accessor: (ticket) => ticket.status,
				id: "status",
				kind: "text",
				label: t`Status`,
				render: (ticket) => (
					<Badge color={ticketStatusBadgeColor(ticket.status)} size="xs">
						{formatStatusText(ticket.status)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (ticket) => ticket.category ?? "",
				id: "category",
				kind: "text",
				label: t`Category`,
				render: (ticket) => (
					<Text size="sm" c="dimmed">
						{ticket.category ? formatStatusText(ticket.category) : "-"}
					</Text>
				),
				width: 140,
			},
			{
				accessor: (ticket) => ticket.priority,
				id: "priority",
				kind: "text",
				label: t`Priority`,
				render: (ticket) => (
					<Text size="sm" c="dimmed">
						{formatStatusText(ticket.priority)}
					</Text>
				),
				width: 110,
			},
			{
				accessor: (ticket) => ticket.org_name || ticket.org_id || t`Unplaced`,
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (ticket) =>
					ticket.org_id ? (
						<I18nLink
							to={`/staff/accounts/${ticket.org_id}`}
							className="inline-flex items-center gap-1 text-sm hover:underline"
							style={{ color: "var(--mantine-color-primary-filled)" }}
						>
							<span>{ticket.org_name || ticket.org_id}</span>
						</I18nLink>
					) : (
						<Text size="sm" c="dimmed">
							<Trans>Unplaced</Trans>
						</Text>
					),
				width: 190,
			},
			{
				accessor: (ticket) => ticket.updated_at || ticket.created_at,
				id: "updated",
				kind: "date",
				label: t`Updated`,
				render: (ticket) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(ticket.updated_at || ticket.created_at)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	const feedbackColumns = useMemo<
		StaffColumnDef<PersonResponseFeedbackDetail>[]
	>(
		() => [
			{
				accessor: (fb) => fb.rating,
				id: "rating",
				isPrimary: true,
				kind: "text",
				label: t`Rating`,
				render: (fb) => (
					<Badge
						color={
							fb.rating === "up" || fb.rating === "positive"
								? "green"
								: fb.rating === "down" || fb.rating === "negative"
									? "red"
									: "gray"
						}
						size="xs"
					>
						{formatStatusText(fb.rating)}
					</Badge>
				),
				width: 110,
			},
			{
				accessor: (fb) => fb.comment ?? "",
				id: "comment",
				kind: "text",
				label: t`Comment`,
				render: (fb) => <Text size="sm">{fb.comment || t`No comment`}</Text>,
				width: 260,
			},
			{
				accessor: (fb) => fb.reason ?? "",
				id: "reason",
				kind: "text",
				label: t`Reason`,
				render: (fb) => (
					<Text size="xs" c="dimmed">
						{fb.reason ? formatStatusText(fb.reason) : "-"}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (fb) => fb.chat_mode ?? fb.target_type,
				id: "mode",
				kind: "text",
				label: t`Mode`,
				render: (fb) => (
					<Text size="sm" c="dimmed">
						{fb.chat_mode
							? formatStatusText(fb.chat_mode)
							: formatStatusText(fb.target_type)}
					</Text>
				),
				width: 130,
			},
			{
				accessor: (fb) => fb.triage_status,
				id: "triage",
				kind: "text",
				label: t`Triage`,
				render: (fb) => (
					<Badge color="gray" size="xs" variant="outline">
						{formatStatusText(fb.triage_status)}
					</Badge>
				),
				width: 120,
			},
			{
				accessor: (fb) => fb.linked_ticket_id ?? "",
				id: "linked_ticket",
				kind: "text",
				label: t`Linked ticket`,
				render: (fb) =>
					fb.linked_ticket_id ? (
						<I18nLink
							to={`/staff/support/${fb.linked_ticket_id}`}
							className="inline-flex items-center gap-1 text-sm hover:underline"
							style={{ color: "var(--mantine-color-primary-filled)" }}
						>
							<Lifebuoy size={16} weight="light" aria-hidden="true" />
							<span>
								<Trans>Ticket</Trans>
							</span>
						</I18nLink>
					) : (
						<Text size="xs" c="dimmed">
							-
						</Text>
					),
				width: 120,
			},
			{
				accessor: (fb) => fb.date_created ?? null,
				id: "submitted",
				kind: "date",
				label: t`Submitted`,
				render: (fb) => (
					<Text size="sm" c="dimmed" style={TABULAR}>
						{formatShortDate(fb.date_created)}
					</Text>
				),
				width: 130,
			},
		],
		[],
	);

	if (detailQuery.isLoading && providedData === undefined) {
		return (
			<Group justify="center" py="xl">
				<Loader size="sm" />
				<Text size="sm" c="dimmed">
					<Trans>Loading person profile...</Trans>
				</Text>
			</Group>
		);
	}

	if ((detailQuery.error && providedData === undefined) || !person) {
		return (
			<RecordPage
				title={t`Person profile`}
				breadcrumbs={[
					{ label: t`People`, to: "/staff/people" },
					{ label: resolvedPersonId || t`Unknown` },
				]}
			>
				<Alert color="red" title={t`Could not load person profile`}>
					{detailQuery.error instanceof Error
						? detailQuery.error.message
						: t`Person profile could not be found.`}
				</Alert>
			</RecordPage>
		);
	}

	const displayTitle = person.display_name || person.email;
	const customFieldEntityId = resolvePersonCustomFieldEntityId(person);

	const subtitleParts = [
		person.email,
		person.created_at
			? t`First seen ${formatShortDate(person.created_at)}`
			: null,
	].filter((part): part is string => Boolean(part));

	const tabs: RecordPageTab[] = [
		{
			label: t`Overview`,
			panel: (
				<Stack gap="lg">
					<Box
						pb="md"
						style={{
							borderBottom: "1px solid var(--border-subtle)",
						}}
					>
						<Title order={5} mb="sm">
							<Trans>Stakeholder snapshot</Trans>
						</Title>
						<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<Trans>Affiliated organisations</Trans>
								</Text>
								{organisations.length > 0 ? (
									<Group gap="xs" wrap="wrap">
										{organisations.map((org) => (
											<I18nLink
												key={`${org.org_id}-${org.source}`}
												to={`/staff/accounts/${org.org_id}`}
												className="inline-flex items-center gap-1 text-sm hover:underline"
												style={{ color: "var(--mantine-color-primary-filled)" }}
											>
												<span>
													{org.org_name} ({formatRoleLabel(org.role)})
												</span>
											</I18nLink>
										))}
									</Group>
								) : (
									<Text size="sm" c="dimmed">
										<Trans>No organisation memberships recorded</Trans>
									</Text>
								)}
							</Stack>

							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<Trans>Certified host standing</Trans>
								</Text>
								<Group gap="xs" wrap="wrap">
									{activeLicensesCount > 0 ? (
										<Badge color="green" size="xs">
											<Group gap="xs" wrap="nowrap">
												<Certificate
													size={16}
													weight="light"
													aria-hidden="true"
												/>
												<span>
													{activeLicensesCount === 1 ? (
														<Trans>
															{activeLicensesCount} active certificate
														</Trans>
													) : (
														<Trans>
															{activeLicensesCount} active certificates
														</Trans>
													)}
												</span>
											</Group>
										</Badge>
									) : (
										<Text size="sm" c="dimmed">
											<Trans>No active host certificate</Trans>
										</Text>
									)}
									{attendances.length > 0 ? (
										<Badge color="gray" size="xs" variant="outline">
											{attendances.length === 1 ? (
												<Trans>{attendances.length} training session</Trans>
											) : (
												<Trans>{attendances.length} training sessions</Trans>
											)}
										</Badge>
									) : null}
								</Group>
							</Stack>

							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<Trans>Commercial &amp; signing status</Trans>
								</Text>
								<Text size="sm" style={TABULAR}>
									{deals.length} {deals.length === 1 ? t`deal` : t`deals`} ·{" "}
									{signatures.length}{" "}
									{signatures.length === 1 ? t`signature` : t`signatures`} ·{" "}
									{openTasksCount}{" "}
									{openTasksCount === 1 ? t`open task` : t`open tasks`}
								</Text>
							</Stack>

							<Stack gap="xs">
								<Text size="xs" c="dimmed">
									<Trans>Support &amp; product feedback</Trans>
								</Text>
								<Text size="sm" style={TABULAR}>
									{supportTickets.length}{" "}
									{supportTickets.length === 1 ? t`ticket` : t`tickets`} (
									<Trans>{openTicketsCount} open</Trans>) ·{" "}
									{responseFeedback.length}{" "}
									{responseFeedback.length === 1
										? t`AI feedback item`
										: t`AI feedback items`}
								</Text>
							</Stack>
						</SimpleGrid>
					</Box>

					<Box data-testid="person-activity-timeline">
						<Title order={5} mb="sm">
							<Trans>Activity timeline</Trans>
						</Title>
						{timelineItems.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>
									No affiliations, workspaces, certificates, commercial events,
									support tickets, or feedback recorded yet.
								</Trans>
							</Text>
						) : (
							<Stack gap={0}>
								{timelineItems.map((item) => (
									<Box
										key={item.id}
										data-testid="activity-timeline-item"
										py="sm"
										style={{
											borderTop: "1px solid var(--border-subtle)",
										}}
									>
										<Group justify="space-between" align="flex-start" gap="md">
											<Stack gap={4}>
												<Group gap="xs" wrap="wrap">
													<Badge
														color={item.categoryColor}
														size="xs"
														variant="outline"
													>
														{item.categoryLabel}
													</Badge>
													{item.href ? (
														<I18nLink
															to={item.href}
															className="inline-flex items-center gap-1 text-sm hover:underline"
															style={{
																color: "var(--mantine-color-primary-filled)",
															}}
														>
															<Text span size="sm" c="primary">
																<b>{item.title}</b>
															</Text>
															<ArrowSquareOut
																size={16}
																weight="light"
																aria-hidden="true"
															/>
														</I18nLink>
													) : (
														<Text size="sm">
															<b>{item.title}</b>
														</Text>
													)}
												</Group>
												<Text size="xs" c="dimmed">
													{item.detail}
												</Text>
											</Stack>
											<Text size="xs" c="dimmed" style={TABULAR}>
												{formatShortDate(item.dateIso)}
											</Text>
										</Group>
									</Box>
								))}
							</Stack>
						)}
					</Box>

					{primaryOrg && providedData === undefined ? (
						<CrmNotesSection orgId={primaryOrg.org_id} />
					) : null}
				</Stack>
			),
			value: "overview",
		},
		{
			count: organisations.length + workspaces.length,
			label: t`Organisations & workspaces`,
			panel: (
				<Stack gap="lg">
					<Box>
						<Title order={5} mb="sm">
							<Trans>Organisations</Trans>
						</Title>
						{organisations.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>Not affiliated with any organisation yet.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_organisations"
								urlNamespace="p360_orgs"
								rows={organisations}
								columns={organisationColumns}
								getRowId={(org) => `${org.org_id}-${org.source}`}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search organisations, roles...`}
								emptyTitle={t`No organisations`}
								emptyDescription={t`Affiliated organisations will appear here.`}
							/>
						)}
					</Box>

					<Box>
						<Title order={5} mb="sm">
							<Trans>Workspaces</Trans>
						</Title>
						{workspaces.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>Not a member of any workspace yet.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_workspaces"
								urlNamespace="p360_workspaces"
								rows={workspaces}
								columns={workspaceColumns}
								getRowId={(ws) => ws.workspace_id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search workspaces...`}
								emptyTitle={t`No workspaces`}
								emptyDescription={t`Workspace memberships will appear here.`}
							/>
						)}
					</Box>
				</Stack>
			),
			value: "organisations",
		},
		{
			count: deals.length + signatures.length + tasks.length,
			label: t`Deals & signatures`,
			panel: (
				<Stack gap="lg">
					<Box>
						<Title order={5} mb="sm">
							<Trans>Deals at affiliated organisations</Trans>
						</Title>
						{deals.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>
									No deals found for this person&apos;s organisations.
								</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_deals"
								urlNamespace="p360_deals"
								rows={deals}
								columns={dealColumns}
								getRowId={(deal) => deal.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search deals...`}
								emptyTitle={t`No deals`}
								emptyDescription={t`Deals at affiliated organisations will appear here.`}
							/>
						)}
					</Box>

					<Box>
						<Title order={5} mb="sm">
							<Trans>Electronic signatures</Trans>
						</Title>
						{signatures.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No signed documents recorded for this person.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_signatures"
								urlNamespace="p360_signatures"
								rows={signatures}
								columns={signatureColumns}
								getRowId={(sig) => sig.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search signed documents...`}
								emptyTitle={t`No signatures`}
								emptyDescription={t`Electronic signatures will appear here.`}
							/>
						)}
					</Box>

					<Box>
						<Title order={5} mb="sm">
							<Trans>Signing &amp; account tasks</Trans>
						</Title>
						{tasks.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>
									No signing or onboarding tasks assigned to this person.
								</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_tasks"
								urlNamespace="p360_tasks"
								rows={tasks}
								columns={taskColumns}
								getRowId={(task) => task.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search tasks...`}
								emptyTitle={t`No tasks`}
								emptyDescription={t`Assigned signing and onboarding tasks will appear here.`}
							/>
						)}
					</Box>
				</Stack>
			),
			value: "deals",
		},
		{
			count: licenses.length + attendances.length,
			label: t`Certificates & training`,
			panel: (
				<Stack gap="lg">
					<Box>
						<Title order={5} mb="sm">
							<Trans>Host certificates</Trans>
						</Title>
						{licenses.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No host certificates issued yet.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_licenses"
								urlNamespace="p360_licenses"
								rows={licenses}
								columns={licenseColumns}
								getRowId={(lic) => lic.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search certificates...`}
								emptyTitle={t`No certificates`}
								emptyDescription={t`Host certificates will appear here.`}
							/>
						)}
					</Box>

					<Box>
						<Title order={5} mb="sm">
							<Trans>Session attendance history</Trans>
						</Title>
						{attendances.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No training session attendance recorded.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_attendances"
								urlNamespace="p360_attendances"
								rows={attendances}
								columns={attendanceColumns}
								getRowId={(att) => att.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search sessions...`}
								emptyTitle={t`No attendance records`}
								emptyDescription={t`Session attendance history will appear here.`}
							/>
						)}
					</Box>
				</Stack>
			),
			value: "certifications",
		},
		{
			count: supportTickets.length + responseFeedback.length,
			label: t`Support & feedback`,
			panel: (
				<Stack gap="lg">
					<Box>
						<Title order={5} mb="sm">
							<Trans>Support tickets</Trans>
						</Title>
						{supportTickets.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No support tickets opened by this person.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_tickets"
								urlNamespace="p360_tickets"
								rows={supportTickets}
								columns={ticketColumns}
								getRowId={(ticket) => ticket.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search tickets...`}
								emptyTitle={t`No support tickets`}
								emptyDescription={t`Support tickets opened by this person will appear here.`}
							/>
						)}
					</Box>

					<Box>
						<Title order={5} mb="sm">
							<Trans>AI response feedback</Trans>
						</Title>
						{responseFeedback.length === 0 ? (
							<Text size="sm" c="dimmed">
								<Trans>No AI response feedback submitted by this person.</Trans>
							</Text>
						) : (
							<StaffDataView
								objectKey="person_feedback"
								urlNamespace="p360_feedback"
								rows={responseFeedback}
								columns={feedbackColumns}
								getRowId={(fb) => fb.id}
								enableRemoteViews={false}
								enableCsvExport
								searchPlaceholder={t`Search feedback...`}
								emptyTitle={t`No feedback`}
								emptyDescription={t`AI response feedback submitted by this person will appear here.`}
							/>
						)}
					</Box>
				</Stack>
			),
			value: "support",
		},
	];

	const rightRail = (
		<Stack gap="md">
			<Stack
				gap="xs"
				pb="md"
				style={{
					borderBottom: "1px solid var(--border-subtle)",
				}}
			>
				<Group gap="xs">
					<IdentificationCard size={16} weight="light" aria-hidden="true" />
					<Text size="sm">
						<b>
							<Trans>Contact identity</Trans>
						</b>
					</Text>
				</Group>

				<Stack gap={0}>
					<Text size="xs" c="dimmed">
						<Trans>Email</Trans>
					</Text>
					<Text size="sm">{person.email}</Text>
				</Stack>

				<Stack gap={0}>
					<Text size="xs" c="dimmed">
						<Trans>Profile type</Trans>
					</Text>
					<Text size="sm">{personKindLabel(person.kind)}</Text>
				</Stack>

				{person.app_user_id && person.app_user_id !== person.person_id ? (
					<Stack gap={0}>
						<Text size="xs" c="dimmed">
							<Trans>App user ID</Trans>
						</Text>
						<Text size="xs" c="dimmed" style={TABULAR}>
							{person.app_user_id}
						</Text>
					</Stack>
				) : null}

				<Stack gap={0}>
					<Text size="xs" c="dimmed">
						<Trans>First seen</Trans>
					</Text>
					<Text size="sm" style={TABULAR}>
						{formatShortDate(person.created_at)}
					</Text>
				</Stack>

				{organisations[0] ? (
					<I18nLink
						to={`/staff/accounts/${organisations[0].org_id}`}
						className="inline-flex items-center gap-1 text-sm hover:underline"
						style={{ color: "var(--mantine-color-primary-filled)" }}
					>
						<Buildings size={16} weight="light" aria-hidden="true" />
						<span>
							<Trans>Open {organisations[0].org_name}</Trans>
						</span>
					</I18nLink>
				) : null}
			</Stack>

			{customFieldEntityId ? (
				<CustomFieldsSection
					objectKey="person"
					entityId={customFieldEntityId}
					title={t`Custom properties`}
					fields={customFields}
					values={customFieldValues}
				/>
			) : (
				<Stack gap="xs" data-testid="room-contact-custom-fields-note" pt="xs">
					<Text size="sm">
						<b>
							<Trans>Custom properties</Trans>
						</b>
					</Text>
					<Text size="xs" c="dimmed">
						<Trans>
							This person is currently a data room contact without a registered
							dembrane account ID. Custom properties attach automatically once
							they create an app account.
						</Trans>
					</Text>
				</Stack>
			)}
		</Stack>
	);

	return (
		<RecordPage
			title={displayTitle}
			subtitle={
				subtitleParts.length > 0 ? subtitleParts.join(" · ") : undefined
			}
			breadcrumbs={[
				{ label: t`People`, to: "/staff/people" },
				{ label: displayTitle },
			]}
			badges={
				<Badge color={personKindBadgeColor(person.kind)} size="xs">
					{personKindLabel(person.kind)}
				</Badge>
			}
			statusBadges={
				activeLicensesCount > 0 ? (
					<Badge color="green" size="xs" variant="outline">
						<Trans>Certified practitioner</Trans>
					</Badge>
				) : undefined
			}
			primaryAction={
				<Button
					component={I18nLink}
					to={`/staff/support?q=${encodeURIComponent(person.email)}`}
					variant="filled"
					size="xs"
					leftSection={<Lifebuoy size={16} weight="light" aria-hidden="true" />}
				>
					<Trans>Open support ticket for person</Trans>
				</Button>
			}
			secondaryActions={
				<>
					{primaryOrg ? (
						<Button
							component={I18nLink}
							to={`/staff/accounts/${primaryOrg.org_id}`}
							variant="outline"
							size="xs"
							leftSection={
								<Buildings size={16} weight="light" aria-hidden="true" />
							}
						>
							<Trans>View primary organisation</Trans>
						</Button>
					) : null}
					<Button
						variant="outline"
						size="xs"
						leftSection={
							copiedEmail ? (
								<Check size={16} weight="light" aria-hidden="true" />
							) : (
								<Copy size={16} weight="light" aria-hidden="true" />
							)
						}
						onClick={() => void handleCopyEmail(person.email)}
					>
						{copiedEmail ? (
							<Trans>Copied email</Trans>
						) : (
							<Trans>Copy email</Trans>
						)}
					</Button>
				</>
			}
			healthStrip={
				<StatStrip items={statItems} ariaLabel={t`Person summary metrics`} />
			}
			tabs={tabs}
			defaultTab="overview"
			aside={rightRail}
			asideTitle={t`Person context`}
		/>
	);
}
