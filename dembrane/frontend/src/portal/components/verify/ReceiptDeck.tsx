import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import {
	ActionIcon,
	Box,
	Button,
	Group,
	Loader,
	Stack,
	Text,
	Transition,
} from "@mantine/core";
import { useLocalStorage, useReducedMotion } from "@mantine/hooks";
import {
	ArrowCounterClockwiseIcon,
	ArrowLeftIcon,
} from "@phosphor-icons/react";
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
import { getReceipt, type ReceiptItemView, type ReceiptView } from "@/lib/api";
import { errorCode, readApiError } from "@/lib/errors/read";
import { testId } from "@/lib/testUtils";
import { AiUnavailableText, isAiUnavailableError } from "../AiUnavailable";
import type { AudioOutletContext } from "../conversation/audio/outletContext";
import { StageScroll } from "../frame/PortalFrame";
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
import { type Draft, draftOf, emptyDraft, ReceiptCard } from "./ReceiptCard";
import { CompassDock, EditDock, FinishDock, StartDock } from "./ReceiptDock";
import { ReceiptOnboarding } from "./ReceiptOnboarding";
import {
	allFailed,
	canUndo,
	deckReducer,
	initialDeck,
	type PipState,
	railOf,
	reviseAllowed,
	rewritingIds,
	screenOf,
	skippedCount,
	toStamp,
	undoTarget,
} from "./receiptDeckState";
import type { ReceiptItemNote } from "./receiptItemTypes";
import { planEntryLabel, receiptItemLabel } from "./receiptLabels";
import { finishUnlocked, newerView } from "./receiptRules";
import { useStageFits } from "./useCardGestures";
import { VerifyArtefactError } from "./VerifyArtefactError";

/** How long entering waits for the last seconds of audio to reach the server. */
const ENTER_LAND_MS = 15_000;
/** How long a rewrite waits for the flushed chunk. */
const REVISE_LAND_MS = 45_000;
/** How long Finish waits for rewrites still running. */
const FINISH_WAIT_MS = 10_000;
const SEEN_RETRY_MS = 3000;
/** While no audio is on the server: how often entering is tried again. */
const NEEDS_AUDIO_RETRY_MS = 8000;
const ONBOARDED_KEY = "portal_verify_onboarded";
const EXPLAINED_KEY = "portal_verify_revise_explained";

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

const isNoChunks = (error: unknown) => errorCode(error) === "verify.no_chunks";

/** Offline, a gateway hiccup or the rate limit: worth trying again later. */
const isTransient = (error: unknown) => {
	const { network, status } = readApiError(error);
	return network || status === 429 || (status ?? 0) >= 500;
};

/** Session storage that may be blocked: a read gives false, a write does nothing. */
const sessionFlag = {
	get: (key: string) => {
		try {
			return sessionStorage.getItem(key) !== null;
		} catch {
			return false;
		}
	},
	set: (key: string) => {
		try {
			sessionStorage.setItem(key, "1");
		} catch {}
	},
};

const PIP_CLASS: Record<PipState, string> = {
	approved: "bg-[var(--app-success)]",
	current: "bg-[var(--app-action)]",
	dropped: "bg-[var(--app-muted)]",
	pending: "bg-[var(--app-rule-color)]",
	rewriting: "bg-[var(--app-action-tint)]",
	skipped: "bg-[var(--app-muted)] opacity-40",
};

/** One screen at a time, faded in; no motion when the participant asks for less. */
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
				<Box style={style} className="flex flex-1 flex-col">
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
			<Group
				key={id}
				gap="sm"
				align="center"
				{...testId(`portal-receipt-failed-${id}`)}
			>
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

/** A loader beside one line: the waiting card and the wait for the first audio. */
const Waiting = ({ children }: { children: ReactNode }) => (
	<Group gap="sm" wrap="nowrap" align="center">
		<Loader size="sm" />
		<Text size="lg">{children}</Text>
	</Group>
);

/**
 * Verify: the conversation's receipt, checked one card at a time while the recording runs.
 * The receipt lives on the server; this screen only decides which card is up
 * (receiptDeckState.ts). It renders a stage of the recording screen's PortalFrame: its
 * rail, a StageScroll and its Dock row.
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
	const [needsAudio, setNeedsAudio] = useState(false);
	/** `needsAudio` for `enter`, which is memoised without it. */
	const waitingForAudio = useRef(false);
	waitingForAudio.current = needsAudio;
	const [hintFor, setHintFor] = useState<string | null>(null);
	const [finishing, setFinishing] = useState(false);
	const [seenTick, setSeenTick] = useState(0);
	const [draft, setDraft] = useState<{ id: string; value: Draft } | null>(null);
	/** The item whose rewrite the explainer names. */
	const [explainer, setExplainer] = useState<string | null>(null);
	/** undefined: no demo; null: the next card plays it; an id: that card plays it. */
	const [demoCard, setDemoCard] = useState<string | null | undefined>();
	const [onboarded, setOnboarded] = useLocalStorage({
		defaultValue: false,
		getInitialValueInEffect: false,
		key: ONBOARDED_KEY,
	});
	const onboarding = !onboarded && outlet.skipInstructions !== true;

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
	const entering = useRef(false);
	const flushed = useRef(false);
	/** Blocks asked for, or written, in this visit: a retry never asks for them again. */
	const asked = useRef(new Set<string>());
	const seenInFlight = useRef(false);
	const upgradedAt = useRef(-1);
	const rewrites = useRef(new Set<Promise<void>>());
	/** One queue of decide and edit calls per item: a later call never overtakes. */
	const writes = useRef(new Map<string, Promise<unknown>>());
	const [stageBody, setStageBody] = useState<HTMLDivElement | null>(null);
	const stageFits = useStageFits(stageBody);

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

	const enqueue = <T,>(id: string, fn: () => Promise<T>) => {
		const run = (writes.current.get(id) ?? Promise.resolve())
			.catch(() => {})
			.then(fn);
		writes.current.set(id, run);
		return run;
	};
	/**
	 * The rev a decision sends: the one on screen, or, after an earlier write of this
	 * visit for the item (a Save, an Undo), the newest once that write has answered.
	 */
	const revFor = (item: ReceiptItemView) => {
		const queued = writes.current.has(item.id);
		return () =>
			(queued && latest()?.items.find((i) => i.id === item.id)?.rev) ||
			item.rev;
	};

	const writeBlock = useCallback(
		(id: string) => {
			asked.current.add(id);
			generate
				.mutateAsync(id)
				.then(() => {
					setNeedsAudio(false);
					dispatch({ ids: [id], type: "settled" });
				})
				.catch((error) => {
					// No audio on the server yet: not a failure, entering tries again.
					if (isNoChunks(error)) {
						asked.current.delete(id);
						setNeedsAudio(true);
						return;
					}
					setNeedsAudio(false);
					if (isAiUnavailableError(error)) setAiUnavailable(true);
					dispatch({ id, type: "failed" });
				});
		},
		[generate.mutateAsync],
	);

	/**
	 * Safe to repeat while the first audio is awaited: `start` returns the receipt it
	 * already made, and only blocks not asked for in this visit are asked for. Only the
	 * first run flushes.
	 */
	const enter = useCallback(async () => {
		if (entering.current) return;
		entering.current = true;
		try {
			let v: ReceiptView | null = null;
			if (fresh.current) {
				if (!flushed.current) {
					flushed.current = true;
					const cut = await flushWithin(outletRef.current).catch(() => null);
					if (cut)
						await Promise.race([cut.landed, sleep(ENTER_LAND_MS)]).catch(
							() => {},
						);
				}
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
			// The receipt is there: "Keep talking" clears even when every block is written.
			setNeedsAudio(false);
			const written = fresh.current ? [] : v.blocks;
			dispatch({ ids: written, type: "settled" });
			setEntered(true);
			for (const entry of v.plan)
				if (!written.includes(entry.id) && !asked.current.has(entry.id))
					writeBlock(entry.id);
		} catch (error) {
			const noChunks = isNoChunks(error);
			// While waiting for the first audio, a dropped connection is not a failure:
			// keep waiting, and the next landed chunk or 8 s retry tries again.
			if (!noChunks && waitingForAudio.current && isTransient(error)) return;
			setNeedsAudio(noChunks);
			if (noChunks) return;
			if (isAiUnavailableError(error)) setAiUnavailable(true);
			else setEntryError(error);
		} finally {
			entering.current = false;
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

	// Waiting for the first audio: try again when a chunk lands, and every 8 s while recording.
	// Through a ref: `enter` changes on every render, and the timer must not restart.
	const enterRef = useRef(enter);
	enterRef.current = enter;
	// biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the landed count
	useEffect(() => {
		if (needsAudio) void enterRef.current();
	}, [outlet.chunksLanded]);
	useEffect(() => {
		if (!needsAudio || !outlet.isRecording) return;
		const timer = setInterval(
			() => void enterRef.current(),
			NEEDS_AUDIO_RETRY_MS,
		);
		return () => clearInterval(timer);
	}, [needsAudio, outlet.isRecording]);

	// The deck starts once there is a view: at once, or after the onboarding card's button.
	// biome-ignore lint/correctness/useExhaustiveDependencies: speech() reads a ref
	useEffect(() => {
		if (onboarding || deck.phase !== "instructions" || !view) return;
		dispatch({ at: Date.now(), speech: speech(), type: "start", view });
	}, [onboarding, deck.phase, view]);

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

	const screen = view && deck.phase === "deck" ? screenOf(deck, view) : null;
	const cardId = screen?.kind === "card" ? screen.item.id : null;

	// The demo plays on the first card shown after "Start checking".
	useEffect(() => {
		if (demoCard === null && cardId) setDemoCard(cardId);
	}, [demoCard, cardId]);

	const backToRecording = () =>
		navigate(`/${projectId}/conversation/${conversationId}${location.search}`, {
			replace: true,
		});

	const restore = (id: string) => {
		toast.error(t`Your check was not sent. The card is back.`);
		const m = moment();
		if (m) dispatch({ id, type: "restore", ...m });
	};

	const onDecide = (item: ReceiptItemView, kind: "approved" | "dropped") => {
		const m = moment();
		if (!m) return;
		const rev = revFor(item);
		dispatch({ id: item.id, kind, type: "decided", ...m });
		enqueue(item.id, () =>
			decide.mutateAsync({ itemId: item.id, rev: rev(), status: kind }),
		).catch(() => restore(item.id));
	};

	const onSkip = (item: ReceiptItemView) => {
		const m = moment();
		if (m) dispatch({ id: item.id, type: "skipped", ...m });
	};

	const onSave = (item: ReceiptItemView) => {
		const m = moment();
		if (!m || !draft || emptyDraft(draft.value)) return;
		const change = draft.value;
		const rev = revFor(item);
		setDraft(null);
		dispatch({ id: item.id, kind: "approved", type: "decided", ...m });
		enqueue(item.id, () =>
			edit.mutateAsync({
				approve: true,
				itemId: item.id,
				rev: rev(),
				...change,
			}),
		).catch(() => restore(item.id));
	};

	const onUndo = () => {
		const m = moment();
		const target = m && undoTarget(deck, m.view);
		if (!m || !target) return;
		setDraft(null);
		dispatch({ type: "undo", ...m });
		// A skip was never sent. Otherwise reset the decision, not the wording, with the
		// rev the item has once the writes before this one have answered.
		if (target.kind === "skipped") return;
		enqueue(target.id, async () => {
			const item = latest()?.items.find((i) => i.id === target.id);
			if (!item || item.status === "pending") return;
			await decide.mutateAsync({
				itemId: item.id,
				rev: item.rev,
				status: "pending",
			});
		}).catch(() => {
			toast.error(
				t({
					id: "participant.receipt.undo_failed",
					message: "Undo was not saved. Try again.",
				}),
			);
			void queryClient.invalidateQueries({ queryKey });
		});
	};

	const onRevise = (item: ReceiptItemView) => {
		const m = moment();
		if (!m || deck.shownAt === null || !outlet.isRecording) return;
		if (!reviseAllowed(deck, m.at, m.speech)) {
			setHintFor(item.id);
			return;
		}
		// Read before the card leaves: advancing resets the shown time.
		const cardShownAt = new Date(deck.shownAt).toISOString();
		const tappedAt = new Date(m.at).toISOString();
		const rev = item.rev;
		setHintFor(null);
		setDraft(null);
		if (!sessionFlag.get(EXPLAINED_KEY)) {
			sessionFlag.set(EXPLAINED_KEY);
			setExplainer(item.id);
		}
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
			setExplainer((shown) => (shown === item.id ? null : shown));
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
			<StageScroll>
				<Stack justify="center" gap="md" className="h-full">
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
			</StageScroll>
		);
	}

	if (entryError || (view && allFailed(deck, view))) {
		return (
			<StageScroll>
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
			</StageScroll>
		);
	}

	const failedLabels = view
		? view.plan
				.filter((p) => deck.failed.includes(p.id))
				.map((p) => ({ id: p.id, label: planEntryLabel(p) }))
		: [];
	const isFinishing = finishing || outlet.isFinishing;
	const unlocked = finishUnlocked(view);
	const explainerItem =
		explainer && view?.items.find((i) => i.id === explainer);
	const label = explainerItem ? receiptItemLabel(explainerItem) : "";

	let body: ReactNode;
	let dock: ReactNode = null;
	if (onboarding) {
		body = <ReceiptOnboarding />;
		dock = (
			<StartDock
				onStart={() => {
					setOnboarded(true);
					setDemoCard(null);
				}}
			/>
		);
	} else if (needsAudio && screen?.kind !== "card") {
		body = (
			<Box {...testId("portal-receipt-needs-audio")}>
				<Waiting>
					<Trans id="participant.receipt.needs_audio">
						Keep talking a little longer. Your first card will appear
						automatically.
					</Trans>
				</Waiting>
			</Box>
		);
	} else if (screen?.kind === "card") {
		const item = screen.item;
		const popcorn = item.block === "popcorn";
		const editing = draft?.id === item.id ? draft.value : null;
		const moves = {
			onDown: () => setDraft({ id: item.id, value: draftOf(item) }),
			onLeft: () => (popcorn ? onDecide(item, "dropped") : onSkip(item)),
			onRight: () => onDecide(item, "approved"),
			onUp: () => onRevise(item),
		};
		body = (
			<CardStage key={`card-${item.id}-${item.rev}`}>
				<ReceiptCard
					item={item}
					note={screen.note}
					draft={editing}
					onDraft={(value) => setDraft({ id: item.id, value })}
					canRevise={outlet.isRecording}
					reviseHint={hintFor === item.id}
					canVertical={stageFits}
					demo={demoCard === item.id}
					moves={moves}
				/>
			</CardStage>
		);
		dock = editing ? (
			<EditDock
				empty={emptyDraft(editing)}
				onCancel={() => setDraft(null)}
				onSave={() => onSave(item)}
			/>
		) : (
			<CompassDock
				popcorn={popcorn}
				canRevise={outlet.isRecording}
				onLeft={moves.onLeft}
				onRevise={moves.onUp}
				onEdit={moves.onDown}
				onRight={moves.onRight}
			/>
		);
	} else if (screen?.kind === "done" && view) {
		const n = skippedCount(deck, view);
		body = (
			<CardStage key="done">
				<Stack
					gap="md"
					className="flex-1"
					justify="center"
					{...testId("portal-receipt-done")}
				>
					<Text size="xl">
						<Trans id="participant.receipt.done">
							That is every card for now.
						</Trans>
					</Text>
					{n > 0 && (
						<Text size="md" c="dimmed">
							<Trans id="participant.receipt.done.skipped">
								{n} skipped. Tap Undo to go back to the last one.
							</Trans>
						</Text>
					)}
					<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
				</Stack>
			</CardStage>
		);
		dock = <FinishDock loading={isFinishing} onFinish={onFinish} />;
	} else {
		const unsettled =
			!view || view.plan.some((p) => !deck.settled.includes(p.id));
		const rewriting =
			view &&
			rewritingIds(deck, view)
				.map((id) => view.items.find((i) => i.id === id))
				.find((i) => i);
		body = (
			<CardStage key="wait">
				<Stack
					gap="md"
					className="flex-1"
					justify="center"
					{...testId("portal-receipt-wait")}
				>
					<Waiting>
						{rewriting && !unsettled ? (
							<Trans id="participant.receipt.wait.rewriting">
								Rewriting {receiptItemLabel(rewriting)}
							</Trans>
						) : (
							<Trans id="participant.receipt.wait.writing">
								Writing the next one
							</Trans>
						)}
					</Waiting>
					<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
				</Stack>
			</CardStage>
		);
	}

	const rail = view && deck.phase === "deck" ? railOf(deck, view) : null;
	const undoable = !!view && canUndo(deck, view);

	return (
		<>
			{rail && (
				<Box
					px="md"
					py="sm"
					className="grid flex-none grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 border-b"
					style={{ borderColor: "var(--app-rule-color)" }}
					{...testId("portal-receipt-rail")}
				>
					<ActionIcon
						variant="default"
						aria-label={t({
							id: "participant.receipt.action.undo",
							message: "Undo",
						})}
						disabled={!undoable}
						onClick={onUndo}
						{...testId("portal-receipt-undo-button")}
					>
						<ArrowCounterClockwiseIcon size={20} weight="light" />
					</ActionIcon>
					<Group gap="xs" wrap="nowrap" aria-hidden>
						{rail.pips.map((pip) => (
							<Box
								key={pip.id}
								className={`h-1 flex-1 ${PIP_CLASS[pip.state]}`}
								data-state={pip.state}
							/>
						))}
					</Group>
					{/* Row 2 lines up with the pips. */}
					<span />
					<Group gap="sm" justify="space-between" wrap="nowrap" align="center">
						<Text size="sm" c="dimmed" {...testId("portal-receipt-count")}>
							<Trans id="participant.receipt.rail.count">
								{rail.checked} of {rail.total} checked
							</Trans>
						</Text>
						<Text
							size="sm"
							aria-live="polite"
							{...testId("portal-receipt-status")}
						>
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
						{!rail.status && unlocked && screen?.kind !== "done" && (
							<Button
								variant="subtle"
								size="compact-sm"
								onClick={onFinish}
								loading={isFinishing}
								{...testId("portal-receipt-finish-button")}
							>
								<Trans id="participant.receipt.finish">Finish recording</Trans>
							</Button>
						)}
					</Group>
				</Box>
			)}
			<StageScroll>
				<Box
					ref={setStageBody}
					className="flex min-h-full flex-col gap-4"
					{...testId("portal-receipt-deck")}
				>
					{explainerItem && (
						<Group
							gap="sm"
							wrap="nowrap"
							align="center"
							justify="space-between"
							px="sm"
							py="xs"
							className="border-y bg-[var(--app-action-tint)]"
							style={{ borderColor: "var(--app-action)" }}
							{...testId("portal-receipt-revise-explainer")}
						>
							<Text size="sm">
								<Trans id="participant.receipt.explainer.body">
									Rewriting {label} in the background. Keep checking the next
									card while we work.
								</Trans>
							</Text>
							<Button
								variant="subtle"
								size="compact-sm"
								onClick={() => setExplainer(null)}
							>
								<Trans id="participant.receipt.explainer.dismiss">Got it</Trans>
							</Button>
						</Group>
					)}
					{body}
				</Box>
			</StageScroll>
			{dock}
		</>
	);
};
