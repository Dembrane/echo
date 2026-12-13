import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Badge,
	Box,
	Button,
	Group,
	Loader,
	NativeSelect,
	Stack,
	Text,
	TextInput,
} from "@mantine/core";
import { Plus } from "@phosphor-icons/react";
import { format } from "date-fns";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MemoryRouter, useInRouterContext } from "react-router";
import { SplitDrawer } from "../shell";
import { useStaffGrant } from "../shell/useStaffGrant";
import { type StaffColumnDef, StaffDataView } from "../views";
import {
	type AttendanceStatus,
	type SessionAttendee,
	type TrainingSession,
	useSaveSessionAttendance,
	useSessionAttendance,
} from "./api";

export interface SessionAttendanceDrawerProps {
	session: TrainingSession | null;
	opened: boolean;
	onClose: () => void;
	hasPrevious?: boolean;
	hasNext?: boolean;
	onPrevious?: () => void;
	onNext?: () => void;
}

interface DraftAttendee {
	key: string;
	id?: string;
	app_user_id: string | null;
	name: string;
	email: string | null;
	org_id: string | null;
	org_name: string | null;
	status: AttendanceStatus;
	certificate_code: string | null;
	notes: string | null;
}

function statusBadgeColor(
	status: AttendanceStatus,
): "green" | "primary" | "red" | "gray" {
	switch (status) {
		case "attended":
			return "green";
		case "no_show":
			return "red";
		case "excused":
			return "gray";
		default:
			return "primary";
	}
}

function toDraft(row: SessionAttendee, index: number): DraftAttendee {
	return {
		app_user_id: row.app_user_id,
		certificate_code: row.certificate_code,
		email: row.email,
		id: row.id || undefined,
		key: row.id || row.app_user_id || `att-${index}`,
		name: row.name,
		notes: row.notes,
		org_id: row.org_id,
		org_name: row.org_name,
		status: row.status,
	};
}

export function SessionAttendanceDrawer({
	session,
	opened,
	onClose,
	hasPrevious,
	hasNext,
	onPrevious,
	onNext,
}: SessionAttendanceDrawerProps) {
	const inRouter = useInRouterContext();
	const attendanceQuery = useSessionAttendance(session?.id ?? null, opened);
	const saveMutation = useSaveSessionAttendance();

	const { write: manage } = useStaffGrant("staff:training");
	const [drafts, setDrafts] = useState<DraftAttendee[]>([]);
	const [newName, setNewName] = useState("");
	const [newEmail, setNewEmail] = useState("");

	const attendanceOptions = useMemo<
		Array<{ label: string; value: AttendanceStatus }>
	>(
		() => [
			{ label: t`Registered`, value: "registered" },
			{ label: t`Attended`, value: "attended" },
			{ label: t`No-show`, value: "no_show" },
			{ label: t`Excused`, value: "excused" },
		],
		[],
	);

	useEffect(() => {
		if (!opened || !session) {
			setDrafts([]);
			return;
		}
		if (attendanceQuery.data) {
			setDrafts(attendanceQuery.data.map(toDraft));
		}
	}, [opened, session, attendanceQuery.data]);

	const counts = useMemo(() => {
		let attended = 0;
		let registered = 0;
		let noShow = 0;
		let excused = 0;
		for (const item of drafts) {
			if (item.status === "attended") attended += 1;
			else if (item.status === "no_show") noShow += 1;
			else if (item.status === "excused") excused += 1;
			else registered += 1;
		}
		return { attended, excused, noShow, registered };
	}, [drafts]);

	const handleStatusChange = useCallback(
		(key: string, nextStatus: AttendanceStatus) => {
			setDrafts((prev) =>
				prev.map((row) =>
					row.key === key ? { ...row, status: nextStatus } : row,
				),
			);
		},
		[],
	);

	const attendanceColumns = useMemo<StaffColumnDef<DraftAttendee>[]>(
		() => [
			{
				accessor: (row) => row.name,
				id: "participant",
				isPrimary: true,
				kind: "text",
				label: t`Participant`,
				render: (row) => (
					<Text size="sm">
						<b>{row.name}</b>
					</Text>
				),
				width: 180,
			},
			{
				accessor: (row) => row.email ?? "",
				id: "email",
				kind: "text",
				label: t`Email`,
				render: (row) => (
					<Text size="xs" c="dimmed">
						{row.email ?? "-"}
					</Text>
				),
				width: 200,
			},
			{
				accessor: (row) => row.org_name ?? "",
				id: "organisation",
				kind: "text",
				label: t`Organisation`,
				render: (row) => (
					<Text size="sm" c={row.org_name ? undefined : "dimmed"}>
						{row.org_name ?? "-"}
					</Text>
				),
				width: 170,
			},
			{
				accessor: (row) => row.status,
				id: "attendance",
				kind: "select",
				label: t`Attendance`,
				options: attendanceOptions.map((o) => ({
					color: statusBadgeColor(o.value),
					label: o.label,
					value: o.value,
				})),
				render: (row) => (
					<NativeSelect
						disabled={!manage}
						size="xs"
						aria-label={t`Attendance status for ${row.name}`}
						value={row.status}
						onChange={(e) =>
							handleStatusChange(
								row.key,
								e.currentTarget.value as AttendanceStatus,
							)
						}
						data={attendanceOptions}
					/>
				),
				width: 140,
			},
			{
				accessor: (row) => row.status,
				id: "status_badge",
				kind: "text",
				label: t`Status`,
				render: (row) => (
					<Badge
						size="xs"
						color={statusBadgeColor(row.status)}
						variant="outline"
					>
						{attendanceOptions.find((o) => o.value === row.status)?.label ??
							row.status}
					</Badge>
				),
				width: 110,
			},
			{
				accessor: (row) => row.certificate_code ?? "",
				id: "certificate",
				kind: "text",
				label: t`Certificate`,
				render: (row) =>
					row.certificate_code ? (
						<Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
							{row.certificate_code}
						</Text>
					) : (
						<Text size="xs" c="dimmed">
							{row.status === "attended" ? t`Will issue` : "-"}
						</Text>
					),
				width: 130,
			},
		],
		[attendanceOptions, handleStatusChange, manage],
	);

	const handleAddWalkIn = () => {
		const trimmedName = newName.trim();
		const trimmedEmail = newEmail.trim();
		if (!trimmedName && !trimmedEmail) return;
		const key = `new-${Date.now()}-${drafts.length}`;
		setDrafts((prev) => [
			...prev,
			{
				app_user_id: null,
				certificate_code: null,
				email: trimmedEmail || null,
				key,
				name: trimmedName || trimmedEmail,
				notes: null,
				org_id: session?.org_id ?? null,
				org_name: session?.org_name ?? null,
				status: "attended",
			},
		]);
		setNewName("");
		setNewEmail("");
	};

	const handleSave = (issueCertificates: boolean) => {
		if (!session) return;
		saveMutation.mutate(
			{
				attendees: drafts.map((d) => ({
					app_user_id: d.app_user_id,
					email: d.email,
					id: d.id,
					name: d.name,
					notes: d.notes,
					org_id: d.org_id,
					status: d.status,
				})),
				issue_certificates: issueCertificates,
				sessionId: session.id,
			},
			{
				onSuccess: () => {
					if (issueCertificates) onClose();
				},
			},
		);
	};

	const formattedStart = session?.starts_at
		? (() => {
				const d = new Date(session.starts_at);
				return Number.isNaN(d.getTime())
					? session.starts_at
					: format(d, "d MMM yyyy, HH:mm");
			})()
		: "";

	const subtitleParts = [
		formattedStart,
		session?.trainer_name ? t`Trainer: ${session.trainer_name}` : null,
		session?.location ?? null,
	].filter(Boolean);

	return (
		<SplitDrawer
			opened={opened && session !== null}
			onClose={onClose}
			title={session?.title ?? t`Attendance sheet`}
			subtitle={subtitleParts.join(" · ")}
			size="xl"
			hasPrevious={hasPrevious}
			hasNext={hasNext}
			onPrevious={onPrevious}
			onNext={onNext}
		>
			{session && (
				<Stack gap="lg">
					<Group gap="md" wrap="wrap">
						<Badge color="green" variant="outline">
							{t`Attended: ${counts.attended}`}
						</Badge>
						<Badge color="primary" variant="outline">
							{t`Registered: ${counts.registered}`}
						</Badge>
						<Badge color="red" variant="outline">
							{t`No-show: ${counts.noShow}`}
						</Badge>
						<Badge color="gray" variant="outline">
							{t`Excused: ${counts.excused}`}
						</Badge>
						{session.meeting_url && (
							<Text
								component="a"
								href={session.meeting_url}
								target="_blank"
								rel="noreferrer"
								size="xs"
								c="primary"
							>
								<Trans>Open video link</Trans>
							</Text>
						)}
					</Group>

					{attendanceQuery.isLoading ? (
						<Group justify="center" py="lg" gap="sm">
							<Loader size="sm" />
							<Text size="sm" c="dimmed">
								<Trans>Loading attendance sheet...</Trans>
							</Text>
						</Group>
					) : drafts.length === 0 ? (
						<Box
							p="md"
							style={{
								border: "1px solid var(--border-subtle)",
							}}
						>
							<Text size="sm" c="dimmed">
								<Trans>
									No participants registered yet. Add a participant below to
									record attendance.
								</Trans>
							</Text>
						</Box>
					) : (
						(() => {
							const dataView = (
								<StaffDataView
									objectKey="training_session_attendance"
									urlNamespace="session_attendance"
									rows={drafts}
									columns={attendanceColumns}
									getRowId={(row) => row.key}
									enableRemoteViews={false}
									enableCsvExport={false}
									searchPlaceholder={t`Search participants...`}
									emptyTitle={t`No participants`}
									emptyDescription={t`Registered participants will appear here.`}
								/>
							);
							return inRouter ? (
								dataView
							) : (
								<MemoryRouter>{dataView}</MemoryRouter>
							);
						})()
					)}

					{manage && (
						<>
							<Box
								pt="md"
								style={{
									borderTop: "1px solid var(--border-subtle)",
								}}
							>
								<Stack gap="sm">
									<Text size="xs" c="dimmed">
										<Trans>Add walk-in participant</Trans>
									</Text>
									<Group gap="sm" align="flex-end" wrap="wrap">
										<TextInput
											size="xs"
											placeholder={t`Full name`}
											aria-label={t`Participant name`}
											value={newName}
											onChange={(e) => setNewName(e.currentTarget.value)}
											style={{ flex: 1, minWidth: 140 }}
										/>
										<TextInput
											size="xs"
											placeholder={t`Email address`}
											aria-label={t`Participant email`}
											type="email"
											value={newEmail}
											onChange={(e) => setNewEmail(e.currentTarget.value)}
											style={{ flex: 1, minWidth: 160 }}
										/>
										<Button
											size="xs"
											variant="outline"
											leftSection={<Plus size={16} weight="light" />}
											onClick={handleAddWalkIn}
											disabled={!newName.trim() && !newEmail.trim()}
										>
											<Trans>Add</Trans>
										</Button>
									</Group>
								</Stack>
							</Box>

							<Group
								justify="flex-start"
								gap="sm"
								pt="md"
								style={{
									borderTop: "1px solid var(--border-subtle)",
								}}
							>
								<Button
									variant="filled"
									onClick={() => handleSave(true)}
									loading={saveMutation.isPending}
									disabled={drafts.length === 0}
								>
									<Trans>Save & issue certificates to attended</Trans>
								</Button>
								<Button
									variant="outline"
									onClick={() => handleSave(false)}
									loading={saveMutation.isPending}
									disabled={drafts.length === 0}
								>
									<Trans>Save attendance</Trans>
								</Button>
								<Button variant="subtle" color="gray" onClick={onClose}>
									<Trans>Cancel</Trans>
								</Button>
							</Group>
						</>
					)}
				</Stack>
			)}
		</SplitDrawer>
	);
}
