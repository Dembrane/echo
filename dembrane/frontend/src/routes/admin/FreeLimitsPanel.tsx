import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import {
	Button,
	Group,
	NumberInput,
	Skeleton,
	Stack,
	Switch,
	Text,
	Title,
} from "@mantine/core";
import {
	type ReactNode,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { toast } from "@/components/common/Toaster";
import { ErrorNotice } from "@/components/error/ErrorNotice";
import { type StaffColumnDef, StaffDataView } from "@/features/staff/views";
import {
	eurosToMicro,
	formatMicroEur,
	MAX_AI_BUDGET_MICRO_EUR,
	MICRO_PER_EUR,
	microToEuros,
	numberFromInput,
} from "@/hooks/useAiCosts";
import {
	type FreeLimit,
	type FreeLimitKey,
	useFreeLimits,
	useSetFreeLimit,
} from "@/hooks/useFreeLimits";

const MAX_STORED: Record<FreeLimitKey, number> = {
	ai_budget_enforce: 1,
	ai_budget_micro_eur: MAX_AI_BUDGET_MICRO_EUR,
	audio_seconds_conversation: 10_000_000,
	audio_seconds_month: 10_000_000,
	popcorn_cadence_minutes: 10_000_000,
	projects: 10_000_000,
};

// Audio is stored in seconds and edited in minutes; cadence is stored in minutes;
// the AI budget is stored in micro-euros and edited in euros.
type Unit = "audio" | "minutes" | "count" | "euros" | "switch";

const unitOf = (key: FreeLimitKey): Unit => {
	if (key === "ai_budget_micro_eur") return "euros";
	if (key === "ai_budget_enforce") return "switch";
	if (key.startsWith("audio_seconds_")) return "audio";
	if (key.startsWith("popcorn_") && key.endsWith("_minutes")) return "minutes";
	return "count";
};

const round2 = (n: number) => Math.round(n * 100) / 100;

// Stored value to the unit staff edit in.
const toDisplay = (key: FreeLimitKey, stored: number): number => {
	const unit = unitOf(key);
	if (unit === "audio") return round2(stored / 60);
	if (unit === "euros") return microToEuros(stored);
	return stored;
};

const toStored = (key: FreeLimitKey, display: number): number => {
	const unit = unitOf(key);
	if (unit === "audio") return Math.round(display * 60);
	if (unit === "euros") return eurosToMicro(display);
	return Math.round(display);
};

// The largest display value whose stored value stays within MAX_STORED.
const maxDisplay = (key: FreeLimitKey): number => {
	const unit = unitOf(key);
	if (unit === "audio") return Math.floor((MAX_STORED[key] / 60) * 100) / 100;
	if (unit === "euros") return MAX_STORED[key] / MICRO_PER_EUR;
	return MAX_STORED[key];
};

const formatAudio = (seconds: number): string => {
	const h = Math.floor(seconds / 3600);
	const m = round2((seconds % 3600) / 60);
	if (h && m) return t`${h} h ${m} min`;
	if (h) return t`${h} h`;
	return t`${m} min`;
};

const formatValue = (key: FreeLimitKey, stored: number): string => {
	const unit = unitOf(key);
	if (unit === "audio") return formatAudio(stored);
	if (unit === "minutes") return t`${stored} min`;
	if (unit === "euros") return formatMicroEur(stored);
	if (unit === "switch")
		return stored ? t`On` : t`Off: costs are recorded, nobody is blocked`;
	return String(stored);
};

const labelOf = (key: FreeLimitKey): string => {
	switch (key) {
		case "audio_seconds_month":
			return t`Audio per month`;
		case "audio_seconds_conversation":
			return t`Audio per conversation`;
		case "projects":
			return t`Projects`;
		case "popcorn_cadence_minutes":
			return t`Minimum popcorn interval`;
		case "ai_budget_micro_eur":
			return t`AI budget per month`;
		case "ai_budget_enforce":
			return t`AI budget enforced`;
	}
};

const formatWhen = (iso: string, locale: string): string => {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString(locale, {
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		month: "short",
		year: "numeric",
	});
};

function LimitRowMarker({
	limitKey,
	children,
}: {
	limitKey: FreeLimitKey;
	children: ReactNode;
}) {
	const spanRef = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const tr = spanRef.current?.closest("tr");
		if (!tr) return;
		const testId = `free-limit-row-${limitKey}`;
		tr.setAttribute("data-testid", testId);
		return () => {
			if (tr.getAttribute("data-testid") === testId) {
				tr.removeAttribute("data-testid");
			}
		};
	}, [limitKey]);
	return <span ref={spanRef}>{children}</span>;
}

function FreeLimitValueEditor({ limit }: { limit: FreeLimit }) {
	const mutation = useSetFreeLimit();
	const unit = unitOf(limit.key);
	const current = toDisplay(limit.key, limit.value);
	const [draft, setDraft] = useState<string | number>(current);
	const [seen, setSeen] = useState(limit.value);
	// A saved or refetched value replaces the draft.
	if (seen !== limit.value) {
		setSeen(limit.value);
		setDraft(current);
	}

	const draftNumber = numberFromInput(draft);
	const nextStored = Number.isFinite(draftNumber)
		? toStored(limit.key, draftNumber)
		: null;
	// An unedited draft never saves, so a value off the display grid stays as stored.
	const canSave =
		nextStored !== null &&
		draftNumber !== current &&
		draftNumber <= maxDisplay(limit.key) &&
		nextStored >= 0 &&
		nextStored <= MAX_STORED[limit.key] &&
		nextStored !== limit.value;

	const saveValue = (value: number) =>
		mutation.mutate(
			{ key: limit.key, value },
			{ onSuccess: () => toast.success(t`Limit saved`) },
		);
	const save = () => {
		if (nextStored !== null) saveValue(nextStored);
	};

	return (
		<Stack gap="xs">
			{unit === "switch" ? (
				<Switch
					checked={limit.value === 1}
					disabled={mutation.isPending}
					onChange={(e) => saveValue(e.currentTarget.checked ? 1 : 0)}
					aria-label={labelOf(limit.key)}
				/>
			) : (
				<Group gap="lg" wrap="nowrap">
					<NumberInput
						size="xs"
						w={110}
						min={0}
						max={maxDisplay(limit.key)}
						allowNegative={false}
						allowDecimal={unit === "audio" || unit === "euros"}
						decimalScale={unit === "audio" || unit === "euros" ? 2 : 0}
						fixedDecimalScale={unit === "euros"}
						value={draft}
						onChange={setDraft}
						aria-label={labelOf(limit.key)}
						prefix={unit === "euros" ? "€" : undefined}
						suffix={
							unit === "audio" || unit === "minutes" ? ` ${t`min`}` : undefined
						}
					/>
					<Button
						size="xs"
						disabled={!canSave}
						loading={mutation.isPending}
						onClick={save}
					>
						<Trans>Save</Trans>
					</Button>
				</Group>
			)}
			{mutation.isError && <ErrorNotice error={mutation.error} />}
		</Stack>
	);
}

export function FreeLimitsPanel() {
	const { i18n } = useLingui();
	const { data, error, isLoading, refetch } = useFreeLimits();

	const columns = useMemo<readonly StaffColumnDef<FreeLimit>[]>(
		() => [
			{
				accessor: (limit) => labelOf(limit.key),
				id: "limit",
				isPrimary: true,
				kind: "text",
				label: t`Limit`,
				minWidth: 200,
				render: (limit) => (
					<LimitRowMarker limitKey={limit.key}>
						<Text size="sm">{labelOf(limit.key)}</Text>
					</LimitRowMarker>
				),
				width: 220,
			},
			{
				accessor: (limit) => formatValue(limit.key, limit.value),
				id: "current",
				kind: "text",
				label: t`Current`,
				minWidth: 120,
				render: (limit) => (
					<Text size="sm" data-testid="free-limit-current">
						{formatValue(limit.key, limit.value)}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (limit) => formatValue(limit.key, limit.default),
				id: "default",
				kind: "text",
				label: t`Default`,
				minWidth: 120,
				render: (limit) => (
					<Text size="sm" c="dimmed">
						{formatValue(limit.key, limit.default)}
					</Text>
				),
				width: 150,
			},
			{
				accessor: (limit) =>
					limit.updated_at
						? (limit.updated_by_name ?? limit.updated_by ?? "")
						: t`Never changed`,
				id: "updated_by",
				kind: "text",
				label: t`Changed by`,
				minWidth: 180,
				render: (limit) =>
					limit.updated_at ? (
						<Text size="xs">
							{limit.updated_by_name ?? limit.updated_by ?? ""}
						</Text>
					) : (
						<Text size="xs" c="dimmed">
							<Trans>Never changed</Trans>
						</Text>
					),
				width: 200,
			},
			{
				accessor: (limit) => limit.updated_at ?? "",
				id: "updated_at",
				kind: "date",
				label: t`Changed at`,
				minWidth: 150,
				render: (limit) =>
					limit.updated_at ? (
						<Text size="xs" c="dimmed">
							{formatWhen(limit.updated_at, i18n.locale)}
						</Text>
					) : (
						<Text size="xs" c="dimmed">
							-
						</Text>
					),
				width: 170,
			},
			{
				accessor: (limit) => limit.value,
				filterable: false,
				id: "new_value",
				kind: "text",
				label: t`New value`,
				minWidth: 220,
				render: (limit) => <FreeLimitValueEditor limit={limit} />,
				sortable: false,
				width: 240,
			},
		],
		[i18n.locale],
	);

	return (
		<Stack gap="sm">
			<Title order={4}>
				<Trans>Free plan limits</Trans>
			</Title>
			<Text size="xs" c="dimmed">
				<Trans>
					These limits apply to every free account. Changes take effect within
					about a minute.
				</Trans>
			</Text>
			{isLoading ? (
				<Skeleton h={320} />
			) : !data ? (
				<ErrorNotice
					error={error ?? new Error("free limits unavailable")}
					onRetry={() => void refetch()}
					title={t`Could not load the free plan limits.`}
				/>
			) : (
				<StaffDataView<FreeLimit>
					objectKey="free_limits"
					urlNamespace="free_limits"
					enableRemoteViews={false}
					enableCsvExport={false}
					rows={data}
					columns={columns}
					getRowId={(limit) => limit.key}
					searchPlaceholder={t`Search limits`}
					emptyTitle={t`No free plan limits`}
					emptyDescription={t`Free plan limits will appear here once configured.`}
				/>
			)}
		</Stack>
	);
}
