import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	Box,
	Button,
	Group,
	Loader,
	Paper,
	Stack,
	Text,
	Transition,
} from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { ArrowLeftIcon } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useReducer,
	useRef,
	useState,
} from "react";
import {
	useLocation,
	useNavigate,
	useOutletContext,
	useParams,
} from "react-router";
import { toast } from "@/components/common/Toaster";
import { notifyError } from "@/components/error/notifyError";
import { useI18nNavigate } from "@/hooks/useI18nNavigate";
import {
	getReceipt,
	type ReceiptItemStatus,
	type ReceiptItemView,
	type ReceiptView,
} from "@/lib/api";
import { errorCode, readApiError } from "@/lib/errors/read";
import { testId } from "@/lib/testUtils";
import { AiUnavailableText, isAiUnavailableError } from "../AiUnavailable";
import type { AudioOutletContext } from "../conversation/audio/outletContext";
import {
	receiptQueryKey,
	useDecideReceiptItem,
	useEditReceiptItem,
	useGenerateReceiptBlock,
	useMarkReceiptSeen,
	useReceipt,
	useReviseReceiptItem,
	useStartReceipt,
	useUpgradeReceiptPopcorns,
} from "./hooks/receipt";
import { planEntryLabel, ReceiptItem, receiptItemLabel } from "./ReceiptItem";
import {
	allFailed,
	canStart,
	deckReducer,
	initialDeck,
	type PipState,
	railOf,
	reviseAllowed,
	rewritingIds,
	screenOf,
	toStamp,
} from "./receiptDeckState";
import type { ReceiptItemEdit, ReceiptItemNote } from "./receiptItemTypes";
import { finishUnlocked, newerView } from "./receiptRules";
import { VerifyArtefactError } from "./VerifyArtefactError";
import { ReceiptInstructions } from "./VerifyInstructions";

/** How long entering waits for the last seconds of audio to reach the server. */
const ENTER_LAND_MS = 15_000;
/** How long a rewrite waits for the flushed chunk. */
const REVISE_LAND_MS = 45_000;
/** How long Finish waits for rewrites still running. */
const FINISH_WAIT_MS = 10_000;
const SEEN_RETRY_MS = 3000;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long a flush may take before the deck goes on without the cut. */
const FLUSH_MS = 5000;

/** The flush, or null after FLUSH_MS; a late failure is dropped, not left unhandled. */
const flushWithin = (outlet: AudioOutletContext) => {
	const flush = Promise.resolve().then(() => outlet.flushAudio());
	flush.then(
		(cut) => cut?.landed.catch(() => {}),
		() => {},
	);
	return Promise.race([flush, sleep(FLUSH_MS).then(() => null)]);
};

const PIP_CLASS: Record<PipState, string> = {
	approved: "bg-[var(--app-success)]",
	current: "bg-[var(--app-action)]",
	dropped: "bg-[var(--app-muted)]",
	pending: "bg-[var(--app-rule-color)]",
	rewriting: "bg-[var(--app-action-tint)]",
};

/** One card at a time, faded in; no motion when the participant asks for less. */
const CardStage = ({ children }: { children: ReactNode }) => {
	const reducedMotion = useReducedMotion();
	const [mounted, setMounted] = useState(false);
	useEffect(() => setMounted(true), []);
	return (
		<Transition
			mounted={mounted}
			transition="fade"
			duration={reducedMotion ? 0 : 200}
		>
			{(style) => (
				<Box style={style} className="flex flex-grow flex-col">
					{children}
				</Box>
			)}
		</Transition>
	);
};

const FailedBlocks = ({
	labels,
	onRetry,
}: {
	labels: { id: string; label: string }[];
	onRetry: (id: string) => void;
}) => (
	<Stack gap="xs">
		{labels.map(({ id, label }) => (
			<Group key={id} gap="sm" {...testId(`portal-receipt-failed-${id}`)}>
				<Text size="sm" c="dimmed">
					<Trans id="participant.receipt.block.failed">
						{label} could not be written
					</Trans>
				</Text>
				<Button size="sm" variant="subtle" onClick={() => onRetry(id)}>
					<Trans id="participant.receipt.block.try_again">Try again</Trans>
				</Button>
			</Group>
		))}
	</Stack>
);

/**
 * Verify: the conversation's receipt, checked one card at a time while the recording runs.
 * The receipt lives on the server; this screen only decides which card is up (receiptDeckState.ts).
 */
export const ReceiptDeck = () => {
	const { projectId, conversationId = "" } = useParams();
	const location = useLocation();
	const routerNavigate = useNavigate();
	const navigate = useI18nNavigate();
	const outlet = useOutletContext<AudioOutletContext>();
	const queryClient = useQueryClient();
	const queryKey = receiptQueryKey(conversationId);

	const [deck, dispatch] = useReducer(deckReducer, initialDeck);
	const [entered, setEntered] = useState(false);
	const [entryError, setEntryError] = useState<unknown>(null);
	const [aiUnavailable, setAiUnavailable] = useState(false);
	const [hintFor, setHintFor] = useState<string | null>(null);
	const [finishing, setFinishing] = useState(false);
	const [seenTick, setSeenTick] = useState(0);

	// The query waits for entry, so the screen does not read a receipt before `start`.
	const receiptQuery = useReceipt(conversationId, entered);
	const view = entered ? (receiptQuery.data ?? null) : null;

	const start = useStartReceipt(conversationId);
	const generate = useGenerateReceiptBlock(conversationId);
	const upgrade = useUpgradeReceiptPopcorns(conversationId);
	const markSeen = useMarkReceiptSeen(conversationId);
	const decide = useDecideReceiptItem(conversationId);
	const edit = useEditReceiptItem(conversationId);
	const revise = useReviseReceiptItem(conversationId);

	const fresh = useRef(
		(location.state as { fresh?: boolean } | null)?.fresh === true,
	);
	const enteredOnce = useRef(false);
	const seenInFlight = useRef(false);
	const upgradedAt = useRef(-1);
	const rewrites = useRef(new Set<Promise<void>>());

	const outletRef = useRef(outlet);
	outletRef.current = outlet;
	const speech = () => outletRef.current.speechMs?.() ?? null;

	/** The newest view, for callbacks that settle after a render. */
	const latest = useCallback(
		() => queryClient.getQueryData<ReceiptView | null>(queryKey) ?? null,
		[queryClient, queryKey],
	);
	const moment = () => {
		const v = latest();
		return v ? { at: Date.now(), speech: speech(), view: v } : null;
	};

	const writeBlock = useCallback(
		(id: string) => {
			generate
				.mutateAsync(id)
				.then(() => dispatch({ ids: [id], type: "settled" }))
				.catch((error) => {
					if (isAiUnavailableError(error)) setAiUnavailable(true);
					dispatch({ id, type: "failed" });
				});
		},
		[generate.mutateAsync],
	);

	const enter = useCallback(async () => {
		try {
			let v: ReceiptView | null = null;
			if (fresh.current) {
				const cut = await flushWithin(outletRef.current).catch(() => null);
				if (cut)
					await Promise.race([cut.landed, sleep(ENTER_LAND_MS)]).catch(
						() => {},
					);
			} else {
				v = await getReceipt(conversationId).catch((error) => {
					if (readApiError(error).status === 404) return null;
					throw error;
				});
				if (v) {
					const read = v;
					queryClient.setQueryData<ReceiptView | null>(queryKey, (cached) =>
						newerView(cached, read),
					);
				}
			}
			if (!v) v = await start.mutateAsync();
			const written = fresh.current ? [] : v.blocks;
			dispatch({ ids: written, type: "settled" });
			setEntered(true);
			for (const entry of v.plan)
				if (!written.includes(entry.id)) writeBlock(entry.id);
		} catch (error) {
			if (isAiUnavailableError(error)) setAiUnavailable(true);
			else setEntryError(error);
		}
	}, [conversationId, queryClient, queryKey, start.mutateAsync, writeBlock]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: entering runs once per visit
	useEffect(() => {
		if (enteredOnce.current) return;
		enteredOnce.current = true;
		// The fresh mark is for this arrival only: a reload must not flush and refresh again.
		if (fresh.current)
			routerNavigate(`${location.pathname}${location.search}`, {
				replace: true,
				state: null,
			});
		void enter();
	}, []);

	// The host's preview opens on the first card, past "Start checking".
	const skipInstructions =
		outlet.skipInstructions === true &&
		deck.phase === "instructions" &&
		!!view &&
		canStart(deck, view);
	useEffect(() => {
		if (!skipInstructions) return;
		const v = latest();
		if (v)
			dispatch({
				at: Date.now(),
				speech: outletRef.current.speechMs?.() ?? null,
				type: "start",
				view: v,
			});
	}, [skipInstructions, latest]);

	// The view changed or a block settled: fill the waiting card, note a card's stamp.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a settled block changes the next card; speech() reads a ref
	useEffect(() => {
		if (view)
			dispatch({ at: Date.now(), speech: speech(), type: "sync", view });
	}, [view, deck.settled]);

	// Ask the server to stamp the current card and the one after it, one request at a time.
	const stamps = view ? toStamp(deck, view) : [];
	const stampKey = stamps.join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the ids to stamp
	useEffect(() => {
		if (!stampKey || seenInFlight.current) return;
		seenInFlight.current = true;
		markSeen
			.mutateAsync(stampKey.split(",").slice(0, 3))
			.then(() => {
				seenInFlight.current = false;
				setSeenTick((n) => n + 1);
			})
			.catch(() =>
				sleep(SEEN_RETRY_MS).then(() => {
					seenInFlight.current = false;
					setSeenTick((n) => n + 1);
				}),
			);
	}, [stampKey, seenTick]);

	// The stronger popcorn pass, once for each view that says it is due. The deck never waits.
	useEffect(() => {
		if (!view?.upgrade.due || upgradedAt.current >= view.seq) return;
		upgradedAt.current = view.seq;
		upgrade.mutate();
	}, [view?.seq, view?.upgrade.due, upgrade.mutate]);

	const backToRecording = () =>
		navigate(`/${projectId}/conversation/${conversationId}`, { replace: true });

	const restore = (id: string) => {
		toast.error(t`Your check was not sent. The card is back.`);
		const m = moment();
		if (m) dispatch({ id, type: "restore", ...m });
	};

	const onDecide = (item: ReceiptItemView, status: ReceiptItemStatus) => {
		const m = moment();
		if (!m) return;
		dispatch({ id: item.id, type: "decided", ...m });
		decide
			.mutateAsync({ itemId: item.id, rev: item.rev, status })
			.catch(() => restore(item.id));
	};

	const onSave = (item: ReceiptItemView, change: ReceiptItemEdit) => {
		const m = moment();
		if (!m) return;
		dispatch({ id: item.id, type: "decided", ...m });
		edit
			.mutateAsync({ approve: true, itemId: item.id, rev: item.rev, ...change })
			.catch(() => restore(item.id));
	};

	const onRevise = (item: ReceiptItemView) => {
		const m = moment();
		if (!m || deck.shownAt === null) return;
		if (!reviseAllowed(deck, m.at, m.speech)) {
			setHintFor(item.id);
			return;
		}
		// Read before the card leaves: advancing resets the shown time.
		const cardShownAt = new Date(deck.shownAt).toISOString();
		const tappedAt = new Date(m.at).toISOString();
		const rev = item.rev;
		setHintFor(null);
		dispatch({ id: item.id, type: "reviseStarted", ...m });

		const run = (async () => {
			let note: ReceiptItemNote = "updated";
			try {
				const cut = await flushWithin(outletRef.current);
				if (cut) await Promise.race([cut.landed, sleep(REVISE_LAND_MS)]);
				await revise.mutateAsync({
					card_shown_at: cardShownAt,
					itemId: item.id,
					rev,
					until: cut?.until ?? tappedAt,
				});
			} catch (error) {
				note =
					errorCode(error) === "verify.no_new_feedback"
						? "no_feedback"
						: "error";
				// The server cleared revising_at; take that before the card comes back.
				await queryClient.invalidateQueries({ queryKey }).catch(() => {});
			}
			const done = moment();
			if (done) dispatch({ id: item.id, note, type: "reviseLanded", ...done });
		})();
		rewrites.current.add(run);
		void run.finally(() => rewrites.current.delete(run));
	};

	const retryBlock = (id: string) => {
		dispatch({ id, type: "retry" });
		writeBlock(id);
	};

	const onFinish = async () => {
		setFinishing(true);
		await Promise.race([
			Promise.allSettled([...rewrites.current]),
			sleep(FINISH_WAIT_MS),
		]);
		try {
			await outletRef.current.finishRecording();
		} catch (error) {
			void notifyError(error);
		} finally {
			// Leaving is the recording screen's; if it stays, so does the deck.
			setFinishing(false);
		}
	};

	if (aiUnavailable && !view?.items.length) {
		return (
			<Stack justify="center" gap="md" className="h-full px-4">
				<AiUnavailableText size="md" />
				<Group gap="sm">
					<Button
						variant="subtle"
						color="gray"
						leftSection={<ArrowLeftIcon size={20} weight="light" />}
						onClick={backToRecording}
					>
						<Trans id="participant.receipt.back">Back</Trans>
					</Button>
				</Group>
			</Stack>
		);
	}

	if (entryError || (view && allFailed(deck, view))) {
		return (
			<VerifyArtefactError
				isReloading={start.isPending || generate.isPending}
				onGoBack={backToRecording}
				onReload={() => {
					if (entryError) {
						setEntryError(null);
						void enter();
					} else if (view) for (const p of view.plan) retryBlock(p.id);
				}}
			/>
		);
	}

	const failedLabels = view
		? view.plan
				.filter((p) => deck.failed.includes(p.id))
				.map((p) => ({ id: p.id, label: planEntryLabel(p) }))
		: [];

	if (!view || deck.phase === "instructions") {
		return (
			<ReceiptInstructions
				canStart={!!view && canStart(deck, view)}
				onStart={() => {
					const m = moment();
					if (m) dispatch({ type: "start", ...m });
				}}
			/>
		);
	}

	const screen = screenOf(deck, view);
	const rail = railOf(deck, view);
	const unlocked = finishUnlocked(view);
	const unsettled = view.plan.some((p) => !deck.settled.includes(p.id));
	const rewriting = rewritingIds(deck, view)
		.map((id) => view.items.find((i) => i.id === id))
		.find((i) => i);
	const isFinishing = finishing || outlet.isFinishing;

	const finishButton = (
		<Button
			variant="filled"
			onClick={onFinish}
			loading={isFinishing}
			disabled={isFinishing}
			{...testId("portal-receipt-finish-button")}
		>
			<Trans id="participant.receipt.finish">Finish recording</Trans>
		</Button>
	);

	return (
		<Stack
			gap="lg"
			pt="md"
			className="h-full"
			{...testId("portal-receipt-deck")}
		>
			<Stack gap="xs" {...testId("portal-receipt-rail")}>
				<Group gap="xs" wrap="nowrap" aria-hidden>
					{rail.pips.map((pip) => (
						<Box
							key={pip.id}
							className={`h-1 flex-1 ${PIP_CLASS[pip.state]}`}
							data-state={pip.state}
						/>
					))}
				</Group>
				<Group gap="sm" justify="space-between" wrap="nowrap">
					<Text size="sm" c="dimmed" {...testId("portal-receipt-count")}>
						<Trans id="participant.receipt.rail.count">
							{rail.checked} of {rail.total} checked
						</Trans>
					</Text>
					{unlocked && screen.kind !== "done" && finishButton}
				</Group>
				{unlocked && rail.total > rail.checked && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.rail.keep_going">
							Keep going: {rail.total - rail.checked} more to check
						</Trans>
					</Text>
				)}
				<Text size="sm" aria-live="polite" {...testId("portal-receipt-status")}>
					{rail.status?.kind === "rewriting" ? (
						<Trans id="participant.receipt.rail.rewriting">
							Rewriting {receiptItemLabel(rail.status.item)}
						</Trans>
					) : rail.status?.kind === "returned" ? (
						<Trans id="participant.receipt.rail.returned">
							{receiptItemLabel(rail.status.item)} updated, coming up next
						</Trans>
					) : null}
				</Text>
				{outlet.connectionHealthy === false && (
					<Text size="sm" c="dimmed">
						<Trans id="participant.receipt.rail.offline">
							Offline. Your checks are sent when you are back.
						</Trans>
					</Text>
				)}
			</Stack>

			{screen.kind === "card" ? (
				<CardStage key={`card-${screen.item.id}-${screen.item.rev}`}>
					<ReceiptItem
						item={screen.item}
						variant="deck"
						note={screen.note}
						canRevise={outlet.isRecording}
						reviseHint={hintFor === screen.item.id}
						onDecide={(status) => onDecide(screen.item, status)}
						onSave={(change) => onSave(screen.item, change)}
						onRevise={() => onRevise(screen.item)}
					/>
				</CardStage>
			) : screen.kind === "done" ? (
				<CardStage key="done">
					<Paper withBorder p="lg" {...testId("portal-receipt-done")}>
						<Stack gap="md">
							<Text size="lg">
								<Trans id="participant.receipt.done">
									That is every card for now.
								</Trans>
							</Text>
							<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
							<Group gap="sm">{finishButton}</Group>
						</Stack>
					</Paper>
				</CardStage>
			) : (
				<CardStage key="wait">
					<Paper withBorder p="lg" {...testId("portal-receipt-wait")}>
						<Stack gap="md">
							<Group gap="sm" wrap="nowrap">
								<Loader size="sm" />
								<Text size="lg">
									{rewriting && !unsettled ? (
										<Trans id="participant.receipt.wait.rewriting">
											Rewriting {receiptItemLabel(rewriting)}
										</Trans>
									) : (
										<Trans id="participant.receipt.wait.writing">
											Writing the next one
										</Trans>
									)}
								</Text>
							</Group>
							<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
						</Stack>
					</Paper>
				</CardStage>
			)}
		</Stack>
	);
};
