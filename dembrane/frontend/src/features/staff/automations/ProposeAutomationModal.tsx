import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Anchor,
	Box,
	Button,
	Group,
	Modal,
	Select,
	Stack,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { useState } from "react";
import { I18nLink } from "@/components/common/i18nLink";
import {
	type AutomationDefinitionDto,
	domainLabel,
	type ProposalTicketResponse,
	type ProposeChangeType,
	stepKindLabel,
	useProposeAutomationChange,
	useProposeNewAutomation,
	WORKFLOW_DOMAINS,
	type WorkflowDomain,
} from "./api";

export type ProposeAutomationModalProps = {
	readonly opened: boolean;
	readonly onClose: () => void;
} & (
	| {
			readonly mode: "change";
			readonly automation: Pick<
				AutomationDefinitionDto,
				"slug" | "name" | "source_file" | "steps" | "workflow_domain"
			>;
			readonly runId?: string;
			readonly stepKey?: string;
	  }
	| {
			readonly mode: "new";
			readonly domain?: WorkflowDomain;
	  }
);

function changeTypeOptions(): Array<{
	label: string;
	value: ProposeChangeType;
}> {
	return [
		{ label: t`Change the logic`, value: "modify_logic" },
		{ label: t`Change the schedule`, value: "change_schedule" },
		{ label: t`Fix a failure`, value: "fix_failure" },
		{ label: t`Turn off or retire`, value: "disable_or_retire" },
	];
}

export function ProposeAutomationModal(props: ProposeAutomationModalProps) {
	const { opened, onClose } = props;
	const change = useProposeAutomationChange();
	const create = useProposeNewAutomation();
	const isChange = props.mode === "change";
	const [title, setTitle] = useState(
		isChange ? t`Automation change: ${props.automation.name}` : "",
	);
	const [description, setDescription] = useState("");
	const [changeType, setChangeType] = useState<ProposeChangeType>(
		isChange && props.runId ? "fix_failure" : "modify_logic",
	);
	const [domain, setDomain] = useState<WorkflowDomain>(
		props.mode === "new" ? (props.domain ?? "support") : "support",
	);
	const [trigger, setTrigger] = useState("");
	const [targets, setTargets] = useState("");
	const [ticket, setTicket] = useState<ProposalTicketResponse | null>(null);

	const pending = change.isPending || create.isPending;
	const failed = change.isError || create.isError;
	const canSubmit =
		title.trim().length > 0 &&
		description.trim().length > 0 &&
		(isChange || trigger.trim().length > 0);

	const submit = () => {
		if (props.mode === "change") {
			change.mutate(
				{
					change_type: changeType,
					description: description.trim(),
					run_id: props.runId,
					slug: props.automation.slug,
					step_key: props.stepKey,
					title: title.trim(),
				},
				{ onSuccess: setTicket },
			);
			return;
		}
		const target_objects = targets
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		create.mutate(
			{
				desired_outcome: description.trim(),
				target_objects: target_objects.length > 0 ? target_objects : undefined,
				title: title.trim(),
				trigger_description: trigger.trim(),
				workflow_domain: domain,
			},
			{ onSuccess: setTicket },
		);
	};

	return (
		<Modal
			opened={opened}
			onClose={onClose}
			size="lg"
			title={isChange ? t`Propose change` : t`Propose new automation`}
		>
			{ticket ? (
				<Stack gap="md" data-testid="proposal-created">
					<Text size="sm">
						<Trans>
							Internal ticket <b>#{ticket.ticket_number}</b> is open for
							engineering.
						</Trans>
					</Text>
					<Group gap="xs" justify="flex-start">
						<Anchor
							component={I18nLink}
							to={`/staff/support/${ticket.ticket_id}`}
							size="sm"
						>
							<Trans>Open ticket #{ticket.ticket_number}</Trans>
						</Anchor>
						<Button variant="subtle" size="xs" onClick={onClose}>
							<Trans>Close</Trans>
						</Button>
					</Group>
				</Stack>
			) : (
				<Stack gap="md">
					{props.mode === "change" ? (
						<Box
							py="sm"
							style={{
								borderBottom: "var(--app-stroke) solid var(--app-quiet)",
								borderTop: "var(--app-stroke) solid var(--app-quiet)",
							}}
							data-testid="proposal-context"
						>
							<Text size="xs" c="dimmed">
								<Trans>Sent with the ticket</Trans>
							</Text>
							<Text size="sm" ff="monospace">
								{props.automation.slug}
							</Text>
							<Text size="xs" c="dimmed" ff="monospace">
								{props.automation.source_file}
							</Text>
							<Text size="xs" c="dimmed">
								{props.automation.steps
									.map(
										(s, i) => `${i + 1}. ${s.label} (${stepKindLabel(s.kind)})`,
									)
									.join(" · ")}
							</Text>
							{props.runId ? (
								<Text size="xs" c="dimmed" ff="monospace">
									{t`Run`} {props.runId}
									{props.stepKey ? ` · ${props.stepKey}` : ""}
								</Text>
							) : null}
						</Box>
					) : (
						<Select
							label={t`Workflow`}
							data={WORKFLOW_DOMAINS.map((d) => ({
								label: domainLabel(d),
								value: d,
							}))}
							value={domain}
							onChange={(v) => v && setDomain(v as WorkflowDomain)}
							allowDeselect={false}
						/>
					)}

					{isChange ? (
						<Select
							label={t`Kind of change`}
							data={changeTypeOptions()}
							value={changeType}
							onChange={(v) => v && setChangeType(v as ProposeChangeType)}
							allowDeselect={false}
						/>
					) : null}

					<TextInput
						label={t`Title`}
						required
						value={title}
						onChange={(e) => setTitle(e.currentTarget.value)}
					/>

					{isChange ? null : (
						<Textarea
							label={t`When should it run`}
							description={t`A schedule, an event or a manual start.`}
							required
							autosize
							minRows={2}
							value={trigger}
							onChange={(e) => setTrigger(e.currentTarget.value)}
						/>
					)}

					<Textarea
						label={isChange ? t`What should change` : t`What should happen`}
						required
						autosize
						minRows={4}
						value={description}
						onChange={(e) => setDescription(e.currentTarget.value)}
					/>

					{isChange ? null : (
						<TextInput
							label={t`Records it touches`}
							description={t`Optional, separated by commas: organisations, invoices, tickets.`}
							value={targets}
							onChange={(e) => setTargets(e.currentTarget.value)}
						/>
					)}

					{failed ? (
						<Alert color="red">
							<Trans>Could not create the ticket. Try again.</Trans>
						</Alert>
					) : null}

					<Group gap="xs" justify="flex-start">
						<Button
							variant="filled"
							onClick={submit}
							loading={pending}
							disabled={!canSubmit}
						>
							<Trans>Create ticket</Trans>
						</Button>
						<Button variant="subtle" onClick={onClose}>
							<Trans>Cancel</Trans>
						</Button>
					</Group>
				</Stack>
			)}
		</Modal>
	);
}
