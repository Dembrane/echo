import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Alert,
	Box,
	Button,
	Group,
	NumberInput,
	Select,
	Stack,
	Switch,
	Text,
	Textarea,
	TextInput,
} from "@mantine/core";
import { type CSSProperties, useState } from "react";
import { useStaffPermissions } from "@/features/staff/shell/useStaffGrant";
import { hasOwn } from "@/lib/hasOwn";
import {
	type AutomationDefinitionDto,
	type AutomationRunDto,
	type DryRunResponse,
	isForbidden,
	useDryRunAutomation,
	useRunAutomation,
} from "./api";

export interface SchemaField {
	name: string;
	type: "string" | "number" | "integer" | "boolean" | "enum" | "json";
	label: string;
	description?: string;
	required: boolean;
	options?: string[];
	minimum?: number;
	maximum?: number;
	defaultValue?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);

/** Reads the top-level properties of a JSON Schema object into form fields. */
export function schemaFields(schema: Record<string, unknown>): SchemaField[] {
	const props = isRecord(schema.properties) ? schema.properties : {};
	const required = new Set(
		Array.isArray(schema.required) ? schema.required.map(String) : [],
	);
	return Object.entries(props).map(([name, raw]) => {
		const p = isRecord(raw) ? raw : {};
		const enumValues = Array.isArray(p.enum) ? p.enum.map(String) : null;
		const type = enumValues
			? "enum"
			: p.type === "string" ||
					p.type === "number" ||
					p.type === "integer" ||
					p.type === "boolean"
				? p.type
				: "json";
		return {
			defaultValue: p.default,
			description:
				typeof p.description === "string" ? p.description : undefined,
			label: typeof p.title === "string" ? p.title : name,
			maximum: typeof p.maximum === "number" ? p.maximum : undefined,
			minimum: typeof p.minimum === "number" ? p.minimum : undefined,
			name,
			options: enumValues ?? undefined,
			required: required.has(name),
			type,
		};
	});
}

/** Turns form values into the run input, parsing JSON fields. Throws on bad JSON. */
export function buildInput(
	fields: readonly SchemaField[],
	values: Record<string, unknown>,
): Record<string, unknown> {
	const input: Record<string, unknown> = Object.create(null);
	for (const field of fields) {
		const value = hasOwn(values, field.name) ? values[field.name] : undefined;
		if (value === undefined || value === "" || value === null) continue;
		input[field.name] =
			field.type === "json" && typeof value === "string"
				? JSON.parse(value)
				: value;
	}
	return input;
}

function initialValues(
	fields: readonly SchemaField[],
): Record<string, unknown> {
	const values: Record<string, unknown> = Object.create(null);
	for (const f of fields) {
		if (f.defaultValue === undefined) continue;
		values[f.name] =
			f.type === "json" ? JSON.stringify(f.defaultValue) : f.defaultValue;
	}
	return values;
}

export interface AutomationRunFormProps {
	readonly automation: AutomationDefinitionDto;
	/** Called with a dry run or live run once it exists, to open its trace. */
	readonly onRunCreated?: (run: AutomationRunDto) => void;
}

const TABULAR: CSSProperties = { fontVariantNumeric: "tabular-nums" };
const HAIRLINE_BOX: CSSProperties = {
	borderBottom: "var(--app-stroke) solid var(--app-quiet)",
	borderTop: "var(--app-stroke) solid var(--app-quiet)",
};

export function AutomationRunForm({
	automation,
	onRunCreated,
}: AutomationRunFormProps) {
	const fields = schemaFields(automation.input_schema);
	const [values, setValues] = useState(() => initialValues(fields));
	const [inputError, setInputError] = useState<string | null>(null);
	const [dryResult, setDryResult] = useState<{
		input: Record<string, unknown>;
		response: DryRunResponse;
	} | null>(null);
	const { write } = useStaffPermissions();
	const dry = write("staff:automations");
	const live = write("staff:automations_run");
	const dryRun = useDryRunAutomation();
	const liveRun = useRunAutomation();

	const set = (name: string, value: unknown) => {
		setValues((current) => ({ ...current, [name]: value }));
		setDryResult(null);
	};

	const readInput = (): Record<string, unknown> | null => {
		try {
			setInputError(null);
			return buildInput(fields, values);
		} catch {
			setInputError(t`One of the JSON fields is not valid JSON.`);
			return null;
		}
	};

	const startDryRun = () => {
		const input = readInput();
		if (!input) return;
		dryRun.mutate(
			{ input, slug: automation.slug },
			{ onSuccess: (response) => setDryResult({ input, response }) },
		);
	};

	const startLiveRun = (input: Record<string, unknown> | null) => {
		if (!input) return;
		liveRun.mutate(
			{ idempotency_key: crypto.randomUUID(), input, slug: automation.slug },
			{ onSuccess: (run) => onRunCreated?.(run) },
		);
	};

	return (
		<Stack gap="md" data-testid="automation-run-form">
			{fields.length === 0 ? (
				<Text size="sm" c="dimmed">
					<Trans>This automation takes no input.</Trans>
				</Text>
			) : (
				<Stack gap="sm">
					{fields.map((field) => {
						const common = {
							description: field.description,
							label: field.label,
							required: field.required,
						};
						const value = hasOwn(values, field.name)
							? values[field.name]
							: undefined;
						switch (field.type) {
							case "boolean":
								return (
									<Switch
										key={field.name}
										label={field.label}
										description={field.description}
										checked={value === true}
										onChange={(e) => set(field.name, e.currentTarget.checked)}
									/>
								);
							case "enum":
								return (
									<Select
										key={field.name}
										{...common}
										data={field.options ?? []}
										value={typeof value === "string" ? value : null}
										onChange={(v) => set(field.name, v ?? undefined)}
										clearable={!field.required}
									/>
								);
							case "number":
							case "integer":
								return (
									<NumberInput
										key={field.name}
										{...common}
										min={field.minimum}
										max={field.maximum}
										allowDecimal={field.type === "number"}
										value={typeof value === "number" ? value : ""}
										onChange={(v) =>
											set(field.name, typeof v === "number" ? v : undefined)
										}
									/>
								);
							case "json":
								return (
									<Textarea
										key={field.name}
										{...common}
										autosize
										minRows={2}
										ff="monospace"
										value={typeof value === "string" ? value : ""}
										onChange={(e) => set(field.name, e.currentTarget.value)}
									/>
								);
							default:
								return (
									<TextInput
										key={field.name}
										{...common}
										value={typeof value === "string" ? value : ""}
										onChange={(e) => set(field.name, e.currentTarget.value)}
									/>
								);
						}
					})}
				</Stack>
			)}

			<Group gap="xs" justify="flex-start">
				<Button
					variant="filled"
					size="xs"
					disabled={!dry}
					loading={dryRun.isPending}
					onClick={startDryRun}
				>
					<Trans>Dry run</Trans>
				</Button>
				<Button
					variant="default"
					size="xs"
					disabled={!live}
					loading={liveRun.isPending}
					onClick={() => startLiveRun(readInput())}
				>
					<Trans>Run now</Trans>
				</Button>
			</Group>
			<Text size="xs" c="dimmed">
				<Trans>
					A dry run changes nothing. It shows what a live run would touch.
				</Trans>
			</Text>

			{inputError ? <Alert color="red">{inputError}</Alert> : null}
			{dryRun.isError ? (
				<Alert color="red">
					<Trans>The dry run failed. Try again.</Trans>
				</Alert>
			) : null}
			{liveRun.isError ? (
				<Alert color="red" data-testid="live-run-error">
					{isForbidden(liveRun.error)
						? t`Live runs need the staff:automations_run policy. Ask a staff admin to grant it.`
						: t`The live run could not start. Try again.`}
				</Alert>
			) : null}
			{liveRun.isSuccess ? (
				<Alert color="green">
					<Trans>Live run started.</Trans>
				</Alert>
			) : null}

			{dryResult ? (
				<Stack
					gap="sm"
					py="sm"
					style={HAIRLINE_BOX}
					data-testid="dry-run-impact"
				>
					<Text size="sm">
						<b>{dryResult.response.impact.summary}</b>
					</Text>
					<Text size="xs" c="dimmed" style={TABULAR}>
						<Trans>Records affected:</Trans>{" "}
						{dryResult.response.impact.affected_count.toLocaleString()}
					</Text>
					{dryResult.response.impact.items.map((item, i) => (
						<Box
							key={`${item.entity_id ?? item.label}-${i}`}
							pt="xs"
							style={{ borderTop: "var(--app-stroke) solid var(--app-quiet)" }}
						>
							<Group gap="sm" wrap="nowrap" justify="space-between">
								<Text size="sm" truncate>
									{item.label}
								</Text>
								<Text size="xs" c="dimmed">
									{item.action}
								</Text>
							</Group>
							{item.detail ? (
								<Text size="xs" c="dimmed">
									{item.detail}
								</Text>
							) : null}
						</Box>
					))}
					<Group gap="xs" justify="flex-start">
						<Button
							variant="default"
							size="xs"
							disabled={!live}
							loading={liveRun.isPending}
							onClick={() => startLiveRun(dryResult.input)}
						>
							<Trans>Promote to live run</Trans>
						</Button>
						<Button
							variant="subtle"
							size="xs"
							onClick={() => onRunCreated?.(dryResult.response.run)}
						>
							<Trans>Inspect dry run trace</Trans>
						</Button>
					</Group>
				</Stack>
			) : null}
		</Stack>
	);
}
