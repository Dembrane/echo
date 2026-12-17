import { t } from "@lingui/core/macro";
import { Plural, Trans } from "@lingui/react/macro";
import {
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
	ArrowLeftIcon,
	MicrophoneIcon,
	SealCheckIcon,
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
import { recordVisit } from "@/portal/hooks/useCardVisit";
import { AiUnavailableText, isAiUnavailableError } from "../AiUnavailable";
import type { AudioOutletContext } from "../conversation/audio/outletContext";
import { dealOff } from "../frame/DeckCard";
import { DeckRail } from "../frame/DeckRail";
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
import {
	type Draft,
	draftOf,
	emptyDraft,
	ReceiptCard,
	reviseChangedNothing,
} from "./ReceiptCard";
import {
	CardActions,
	DecideDock,
	EditDock,
	ExplainerDock,
	FinishDock,
	StartDock,
} from "./ReceiptDock";
import { ReceiptOnboarding } from "./ReceiptOnboarding";
import {
	allFailed,
	canUndo,
	deckReducer,
	initialDeck,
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

class AudioPending extends Error {}

/** Entering can start from previously received audio. A rewrite must have
 * the correction before paying for a model call. */
const flushWithin = async (outlet: AudioOutletContext, required = false) => {
	const flush = Promise.resolve().then(() => outlet.flushAudio());
	flush.then(
		(cut) => cut?.landed.catch(() => {}),
		() => {},
	);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			flush,
			new Promise<null>((resolve, reject) => {
				timer = setTimeout(
					() => (required ? reject(new AudioPending()) : resolve(null)),
					FLUSH_MS,
				);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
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
	/** `finishing` for the rail's Finish and the Dock's, which may both be tapped. */
	const finishingNow = useRef(false);
	const [seenTick, setSeenTick] = useState(0);
	const [draft, setDraft] = useState<{
		id: string;
		value: Draft;
		rev: number;
	} | null>(null);
	const [saving, setSaving] = useState(false);
	const [waiting, setWaiting] = useState(0);
	/** Items whose Rewrite this note is gone: Edit or a decision came after it. */
	const [quiet, setQuiet] = useState<string[]>([]);
	const hush = (id: string) =>
		setQuiet((ids) => (ids.includes(id) ? ids : [...ids, id]));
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
		setWaiting((n) => n + 1);
		const settled = () => {
			if (writes.current.get(id) === run) writes.current.delete(id);
			setWaiting((n) => n - 1);
		};
		void run.then(settled, settled);
		return run;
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
					const audio = outletRef.current;
					const land = async () => {
						const pending =
							audio.stoppedAudio ??
							(await flushWithin(audio).catch(() => null))?.landed;
						if (!pending) return;
						let timer: ReturnType<typeof setTimeout> | undefined;
						try {
							await Promise.race([
								pending,
								new Promise<void>((resolve) => {
									timer = setTimeout(resolve, ENTER_LAND_MS);
								}),
							]);
						} catch {
							// The receipt can still use audio that has already arrived.
						} finally {
							clearTimeout(timer);
						}
					};
					// Setting up a receipt reads the plan, not the answers. Overlap that
					// round trip with the final upload, but never generate before it lands.
					if (audio.chunksLanded > 0) {
						[v] = await Promise.all([start.mutateAsync(), land()]);
					} else await land();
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
	const cardRef = useRef<HTMLDivElement>(null);
	// Set by Back and by a check that was not sent: the card that returns, and from which side.
	const returning = useRef<{ id: string; from: "left" | "right" } | null>(null);
	// The card on screen. The same card again (its wording changed) does not come in twice.
	// Set when the card mounts, not when the deck renders it: the stage can mount it a
	// frame later, and its entrance must be read before then.
	const shownId = useRef<string | null>(null);
	const onShown = (id: string) => {
		if (shownId.current !== id) returning.current = null;
		shownId.current = id;
	};
	useEffect(() => {
		if (!cardId) shownId.current = null;
	}, [cardId]);

	// The demo plays on the first card shown after "Start checking".
	useEffect(() => {
		if (demoCard === null && cardId) setDemoCard(cardId);
		// Another card is open: the demo has been shown.
		else if (demoCard && cardId && cardId !== demoCard) setDemoCard(undefined);
	}, [demoCard, cardId]);

	const backToRecording = () =>
		navigate(`/${projectId}/conversation/${conversationId}${location.search}`, {
			replace: true,
		});

	const restore = (id: string, from: "left" | "right") => {
		toast.error(t`Your check was not sent. The card is back.`);
		const m = moment();
		if (!m) return;
		returning.current = { from, id };
		dispatch({ id, type: "restore", ...m });
	};

	const onDecide = (item: ReceiptItemView, kind: "approved" | "dropped") => {
		const m = moment();
		if (!m) return;
		hush(item.id);
		dispatch({ id: item.id, kind, type: "decided", ...m });
		enqueue(item.id, () =>
			decide.mutateAsync({ itemId: item.id, rev: item.rev, status: kind }),
		).catch(() => restore(item.id, kind === "approved" ? "right" : "left"));
	};

	const onSkip = (item: ReceiptItemView) => {
		const m = moment();
		if (!m) return;
		hush(item.id);
		recordVisit(conversationId, {
			item_id: item.id,
			rev: item.rev,
			type: "skipped",
		});
		dispatch({ id: item.id, type: "skipped", ...m });
	};

	const onSave = async (item: ReceiptItemView) => {
		if (saving || !draft || draft.id !== item.id || emptyDraft(draft.value))
			return;
		const change = draft.value;
		setSaving(true);
		try {
			// Keep the editor mounted until this wording is accepted, including
			// when a slow redaction, a conflict or a lost connection interrupts Save.
			await enqueue(item.id, () =>
				edit.mutateAsync({
					approve: true,
					itemId: item.id,
					rev: item.rev,
					...change,
				}),
			);
			const m = moment();
			if (!m) return;
			setDraft(null);
			dealOff(cardRef.current, "right");
			dispatch({ id: item.id, kind: "approved", type: "decided", ...m });
		} catch {
			toast.error(t`Your change was not saved. Try again.`);
		} finally {
			setSaving(false);
		}
	};

	const onUndo = () => {
		const m = moment();
		const target = m && undoTarget(deck, m.view);
		if (!m || !target) return;
		dealOff(cardRef.current, "under");
		returning.current = {
			from: target.kind === "approved" ? "right" : "left",
			id: target.id,
		};
		setDraft(null);
		dispatch({ type: "undo", ...m });
		// A skip has no decision to undo. Otherwise reopen the item with the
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
		setQuiet((ids) => ids.filter((id) => id !== item.id));
		if (!sessionFlag.get(EXPLAINED_KEY)) {
			sessionFlag.set(EXPLAINED_KEY);
			setExplainer(item.id);
		}
		dispatch({ id: item.id, type: "reviseStarted", ...m });

		const run = (async () => {
			let note: ReceiptItemNote = "updated";
			try {
				const cut = await flushWithin(outletRef.current, true).catch(() => {
					throw new AudioPending();
				});
				if (cut) {
					let timer: ReturnType<typeof setTimeout> | undefined;
					try {
						await Promise.race([
							cut.landed,
							new Promise<never>((_, reject) => {
								timer = setTimeout(
									() => reject(new AudioPending()),
									REVISE_LAND_MS,
								);
							}),
						]);
					} catch {
						throw new AudioPending();
					} finally {
						clearTimeout(timer);
					}
				}
				const after = await revise.mutateAsync({
					card_shown_at: cardShownAt,
					itemId: item.id,
					rev,
					until: cut?.until ?? tappedAt,
				});
				const revised = after.items.find((i) => i.id === item.id);
				if (revised && reviseChangedNothing(revised)) note = "no_feedback";
			} catch (error) {
				note =
					error instanceof AudioPending
						? "audio_pending"
						: errorCode(error) === "verify.no_new_feedback"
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
		if (finishingNow.current || draft || writes.current.size) return;
		finishingNow.current = true;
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
			finishingNow.current = false;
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
	const rail = view && deck.phase === "deck" ? railOf(deck, view) : null;
	const undoable = !!view && canUndo(deck, view);
	/** Back undoes the last step: the last decision, or else coming to Verify. */
	const back = undoable ? onUndo : outlet.toTalk;

	/** The explainer goes on the tap only, so a rewrite landing never moves the Dock. */
	const dismissExplainer = () => {
		setExplainer(null);
		const m = moment();
		if (m) dispatch({ type: "reshown", ...m });
	};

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
	} else if (explainerItem) {
		body = (
			<CardStage key="explainer">
				<Stack gap="md" {...testId("portal-receipt-revise-explainer")}>
					{/* Named like the button that brought it here. */}
					<Text size="md" className="inline-flex items-center gap-2">
						<MicrophoneIcon
							size={20}
							weight="light"
							aria-hidden
							className="flex-none"
						/>
						<Trans id="participant.receipt.action.rewrite">Rewrite this</Trans>
					</Text>
					<Text size="xl">
						<Trans id="participant.receipt.explainer.heading">
							Rewriting {label} in the background
						</Trans>
					</Text>
					<Text size="lg">
						<Trans id="participant.receipt.explainer.card">
							Keep checking the next cards while dembrane updates it from what
							you said. It will come back for a quick check as soon as it is
							ready.
						</Trans>
					</Text>
				</Stack>
			</CardStage>
		);
		dock = <ExplainerDock onDismiss={dismissExplainer} />;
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
		const onEdit = () => {
			hush(item.id);
			setDraft({ id: item.id, rev: item.rev, value: draftOf(item) });
		};
		const moves = {
			onLeft: () => {
				dealOff(cardRef.current, "left");
				if (popcorn) onDecide(item, "dropped");
				else onSkip(item);
			},
			onRight: () => {
				dealOff(cardRef.current, "right");
				onDecide(item, "approved");
			},
		};
		body = (
			<CardStage key="card">
				<ReceiptCard
					conversationId={conversationId}
					key={`${item.id}-${item.rev}`}
					cardRef={cardRef}
					onShown={() => onShown(item.id)}
					item={item}
					kinds={view?.popcorn_kinds}
					note={quiet.includes(item.id) ? null : screen.note}
					draft={editing}
					onDraft={(value) => setDraft((d) => (d ? { ...d, value } : null))}
					saving={saving}
					startedOn={draft?.rev}
					canRevise={outlet.isRecording}
					reviseHint={hintFor === item.id}
					demo={demoCard === item.id}
					enter={
						shownId.current === item.id
							? undefined
							: returning.current?.id === item.id
								? returning.current.from
								: "next"
					}
					footer={
						<CardActions
							popcorn={popcorn}
							canRevise={outlet.isRecording}
							onLeft={moves.onLeft}
							onRevise={() => onRevise(item)}
							onEdit={onEdit}
						/>
					}
					moves={moves}
				/>
			</CardStage>
		);
		dock = editing ? (
			<EditDock
				empty={emptyDraft(editing)}
				saving={saving}
				onCancel={() => setDraft(null)}
				onSave={() => onSave(item)}
			/>
		) : (
			<DecideDock popcorn={popcorn} onRight={moves.onRight} onBack={back} />
		);
	} else if (screen?.kind === "done" && view && rail) {
		const n = skippedCount(deck, view);
		const ready = n === 0 && failedLabels.length === 0;
		body = (
			<CardStage key="done">
				<Stack
					gap="md"
					className="flex-1"
					justify="center"
					{...testId("portal-receipt-done")}
				>
					<Text
						size="md"
						className="inline-flex items-center gap-2"
						{...testId("portal-receipt-done-count")}
					>
						<SealCheckIcon
							size={20}
							weight="light"
							aria-hidden
							className="flex-none text-[var(--app-success)]"
						/>
						{rail.checked === rail.total ? (
							<Trans id="participant.receipt.done.all_checked">
								<Plural
									value={rail.total}
									one="# card checked"
									other="All # cards checked"
								/>
							</Trans>
						) : (
							// The rail's words, so the two never disagree.
							<Trans id="participant.receipt.rail.count">
								{rail.checked} of {rail.total} checked
							</Trans>
						)}
					</Text>
					<Text size="xl">
						{ready ? (
							<Trans id="participant.receipt.done.ready">
								Nice work, your receipt is ready
							</Trans>
						) : (
							<Trans id="participant.receipt.done.almost">Almost done</Trans>
						)}
					</Text>
					{n > 0 && (
						<Text size="md" c="dimmed">
							<Trans id="participant.receipt.done.skipped_back">
								{n} skipped. Tap Back to see the last one again.
							</Trans>
						</Text>
					)}
					<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
				</Stack>
			</CardStage>
		);
		dock = (
			<FinishDock
				loading={isFinishing}
				saving={waiting > 0}
				onFinish={onFinish}
				onBack={back}
			/>
		);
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
							<Trans id="participant.receipt.getting_next">
								Getting your next card ready...
							</Trans>
						)}
					</Waiting>
					<FailedBlocks labels={failedLabels} onRetry={retryBlock} />
				</Stack>
			</CardStage>
		);
	}

	const finishLink =
		!draft && !rail?.status && unlocked && screen?.kind !== "done";

	return (
		<>
			{rail && (
				<DeckRail
					pips={rail.pips}
					count={
						<Trans id="participant.receipt.rail.count">
							{rail.checked} of {rail.total} checked
						</Trans>
					}
					name={{
						count: "portal-receipt-count",
						rail: "portal-receipt-rail",
					}}
				>
					{/* A second line only while there is something to say or Finish to offer. */}
					<Group
						gap="sm"
						justify="space-between"
						wrap="nowrap"
						align="center"
						className={
							waiting || rail.status || finishLink ? "mt-1" : undefined
						}
					>
						<Text
							size="sm"
							aria-live="polite"
							{...testId("portal-receipt-status")}
						>
							{waiting > 0 ? (
								<Trans>Saving your changes…</Trans>
							) : rail.status?.kind === "rewriting" ? (
								<Trans id="participant.receipt.rail.rewriting">
									Rewriting {receiptItemLabel(rail.status.item)}
								</Trans>
							) : rail.status?.kind === "returned" ? (
								<Trans id="participant.receipt.rail.returned">
									{receiptItemLabel(rail.status.item)} updated, coming up next
								</Trans>
							) : null}
						</Text>
						{finishLink && (
							<Button
								variant="subtle"
								size="compact-sm"
								onClick={onFinish}
								loading={isFinishing}
								disabled={waiting > 0}
								{...testId("portal-receipt-finish-button")}
							>
								<Trans id="participant.receipt.finish">Finish recording</Trans>
							</Button>
						)}
					</Group>
				</DeckRail>
			)}
			<StageScroll>
				<Box
					className="flex min-h-full flex-col"
					{...testId("portal-receipt-deck")}
				>
					{body}
				</Box>
			</StageScroll>
			{dock}
		</>
	);
};
