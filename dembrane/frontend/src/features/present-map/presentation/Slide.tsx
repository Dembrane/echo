import { t } from "@lingui/core/macro";
import {
	ActionIcon,
	Button,
	Group,
	Modal,
	Text,
	UnstyledButton,
} from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import {
	ArrowDownIcon,
	ArrowRightIcon,
	ArrowUpIcon,
	CaretLeftIcon,
	CaretRightIcon,
	MagnifyingGlassIcon,
	QuotesIcon,
	XIcon,
} from "@phosphor-icons/react";
import {
	type CSSProperties,
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import classes from "./Slide.module.css";

export interface Citation {
	text: string;
	label: string;
	possible?: boolean;
	open?: () => void;
}
export interface Branch {
	id: string;
	name: string;
	tags?: string[];
	dashed?: boolean;
	color?: string;
	stroke?: number;
	reading?: ReactNode;
	citations?: Citation[];
	open?: () => void;
	action?: string;
}

export interface Subject {
	id: string;
	name: string;
	marker?: string;
	intro?: ReactNode;
	basis?: ReactNode;
	citations?: Citation[];
	branches: Branch[];
}

export function Citations({ citations }: { citations?: Citation[] }) {
	const [selected, setSelected] = useState<Citation | null>(null);
	const current =
		selected &&
		citations?.find(
			(c) => c.text === selected.text && c.label === selected.label,
		);
	if (!citations?.length) return null;
	return (
		<>
			<div className={`${classes.evidence} ph-no-capture`}>
				{citations.map((c) => (
					<UnstyledButton
						key={c.label + c.text}
						className={classes.snippet}
						onClick={() => setSelected(c)}
						aria-label={
							c.possible
								? t`Possible source · ${c.label}`
								: t`Read passage from ${c.label}`
						}
					>
						{c.possible ? (
							<MagnifyingGlassIcon size="1.12em" aria-hidden />
						) : (
							<QuotesIcon size="1.12em" weight="fill" aria-hidden />
						)}
						<span>{c.possible ? t`Possible source` : c.text}</span>
					</UnstyledButton>
				))}
			</div>
			{current && (
				<Modal
					opened
					centered
					classNames={{ content: "ph-no-capture" }}
					onClose={() => setSelected(null)}
					title={current.label}
					size="xl"
				>
					{current.possible && (
						<Text
							size="sm"
							mb="sm"
						>{t`This passage shares words with the phrase. Check whether it refers to the same thing.`}</Text>
					)}
					<blockquote className={classes.quote}>{current.text}</blockquote>
					{current.open && (
						<Button
							color="gray"
							variant="subtle"
							onClick={() => {
								setSelected(null);
								current.open?.();
							}}
							rightSection={<ArrowRightIcon aria-hidden />}
						>{t`See this conversation`}</Button>
					)}
				</Modal>
			)}
		</>
	);
}

/** Draw just the branch being read, back to its subject. The copy can wrap,
 * expand and scroll independently, so measure the two ends of the same line. */
function Connector({ active }: { active: Branch }) {
	const svg = useRef<SVGSVGElement>(null);
	useLayoutEffect(() => {
		const node = svg.current;
		const box = node?.parentElement;
		const line = node?.querySelector("path");
		const heading = box?.querySelector<HTMLElement>("[data-heading]");
		const branches = box?.querySelector<HTMLElement>("[data-branches]");
		const end = box?.querySelector<HTMLElement>(
			"[data-selected] [data-branch-line]",
		);
		if (!node || !box || !line || !heading || !branches || !end) return;
		const update = () => {
			const frame = box.getBoundingClientRect();
			const a = heading.getBoundingClientRect();
			const b = end.getBoundingClientRect();
			const limit = branches.getBoundingClientRect();
			if (
				frame.width === 0 ||
				b.top < limit.top ||
				b.top > limit.bottom ||
				a.right >= b.left
			) {
				line.removeAttribute("d");
				return;
			}
			const x = Math.round(b.left - frame.left) + 1;
			const y = b.top + b.height / 2 - frame.top;
			const gutter = Math.round((a.right + b.left) / 2 - frame.left);
			line.setAttribute(
				"d",
				`M ${x} ${y} H ${gutter} V ${a.bottom - frame.top} H ${a.left - frame.left}`,
			);
		};
		const resize = new ResizeObserver(update);
		for (const e of [box, heading, branches, ...branches.children])
			resize.observe(e);
		branches.addEventListener("scroll", update);
		box.addEventListener("scroll", update, true);
		update();
		return () => {
			resize.disconnect();
			branches.removeEventListener("scroll", update);
			box.removeEventListener("scroll", update, true);
		};
	}, []);
	return (
		<svg className={classes.connector} aria-hidden="true" ref={svg}>
			<path
				fill="none"
				stroke={active.color ?? "currentColor"}
				strokeWidth={active.stroke ?? 2}
				strokeDasharray={active.dashed ? "6 5" : undefined}
			/>
		</svg>
	);
}

function Details({
	subject,
	openId,
	opened,
	remoteBranch,
}: Pick<SlideProps, "subject" | "openId" | "opened" | "remoteBranch">) {
	const [active, setActive] = useState(openId ?? null);
	const branch = subject.branches.find(
		(n) => n.id === (remoteBranch === undefined ? active : remoteBranch),
	);
	const mouseTimer = useRef<number | null>(null);
	const groupId = useId();
	const clear = useCallback(() => {
		if (mouseTimer.current !== null) window.clearTimeout(mouseTimer.current);
		mouseTimer.current = null;
	}, []);
	useEffect(() => clear, [clear]);
	const choose = (b: Branch | null) => {
		clear();
		setActive(b?.id ?? null);
		opened?.(b);
	};
	const hover = (b: Branch | null, type: string) => {
		if (type !== "mouse" || remoteBranch !== undefined) return;
		clear();
		if ((b?.id ?? null) === active) return;
		mouseTimer.current = window.setTimeout(() => choose(b), 135);
	};
	return (
		<article
			className={classes.slide}
			aria-labelledby={groupId}
			data-empty={!subject.branches.length || undefined}
			data-testid="focus-slide"
			tabIndex={-1}
		>
			<header
				className={classes.subject}
				onPointerMove={(e) => hover(null, e.pointerType)}
				onPointerLeave={clear}
			>
				<h2
					id={groupId}
					data-heading
					data-length={
						subject.name.length < 35
							? "short"
							: subject.name.length < 120
								? "normal"
								: "long"
					}
				>
					{subject.marker ? (
						<span
							className={classes.mark}
							style={{ "--marker": subject.marker } as CSSProperties}
						>
							{subject.name}
						</span>
					) : (
						subject.name
					)}
				</h2>
				{subject.intro && <div className={classes.intro}>{subject.intro}</div>}
				{subject.basis && <div className={classes.basis}>{subject.basis}</div>}
				<Citations citations={subject.citations} />
			</header>
			{subject.branches.length > 0 && (
				<div className={classes.branches} data-branches>
					{subject.branches.map((b, i) => {
						const id = `${groupId}-${i}`;
						const open = branch === b;
						return (
							<section
								key={b.id}
								className={classes.branch}
								data-selected={open || undefined}
								style={
									{
										"--line-color": b.color ?? "var(--app-control-rule)",
										"--stroke-size": `${b.stroke ?? 2}px`,
									} as CSSProperties
								}
								onPointerMove={(e) => hover(b, e.pointerType)}
								onPointerLeave={clear}
							>
								<UnstyledButton
									className={classes.trigger}
									aria-expanded={open}
									aria-controls={id}
									onFocus={(e) => {
										if (e.currentTarget.matches(":focus-visible")) choose(b);
									}}
									onPointerDown={clear}
									onClick={() => {
										choose(open ? null : b);
									}}
								>
									<span>{b.name}</span>
									{!!b.tags?.length && (
										<span className={classes.tags}>
											{b.tags.map((tag) => (
												<span key={tag}>{tag}</span>
											))}
										</span>
									)}
								</UnstyledButton>
								<div
									data-branch-line
									className={classes.rule}
									data-dashed={b.dashed || undefined}
								/>
								<div
									id={id}
									className={classes.expand}
									aria-hidden={!open}
									inert={!open}
								>
									<div>
										<div className={classes.reading}>
											{b.reading}
											<Citations citations={b.citations} />
											{b.open && (
												<Button
													color="gray"
													variant="subtle"
													size="sm"
													onClick={b.open}
													rightSection={<ArrowRightIcon aria-hidden />}
												>
													{b.action ?? t`Open`}
												</Button>
											)}
										</div>
									</div>
								</div>
							</section>
						);
					})}
				</div>
			)}
			{branch && <Connector key={branch.id} active={branch} />}
		</article>
	);
}

interface SlideProps {
	settings?: ReactNode;
	neighbor?: (id: string) => Subject | null;
	overviewLabel?: string;
	overview?: (back: () => void) => ReactNode;
	remoteBranch?: string | null;
	subject: Subject;
	order: readonly string[];
	select: (id: string) => void;
	openId?: string | null;
	opened?: (branch: Branch | null) => void;
	exit?: () => void;
	actions?: ReactNode;
	navigation?: boolean;
}

/** Only mount the current slide and its immediate neighbours. The browser
 * owns the gesture and inertia. Selection commits when a slide settles. */
function Track({
	subject,
	openId,
	opened,
	remoteBranch,
	order,
	select,
	neighbor,
}: SlideProps) {
	const scroll = useRef<HTMLDivElement>(null);
	const current = order.indexOf(subject.id);
	const before = current > 0;
	const target = useRef({ order, select });
	useLayoutEffect(() => {
		target.current = { order, select };
	});
	useLayoutEffect(() => {
		const node = scroll.current;
		if (!node) return;
		const centre = () => {
			node.scrollLeft = before ? node.clientWidth : 0;
		};
		centre();
		const resize = new ResizeObserver(centre);
		resize.observe(node);
		let timer: number | undefined;
		const commit = () => {
			if (!node.clientWidth) return;
			const offset =
				Math.round(node.scrollLeft / node.clientWidth) - Number(before);
			const key = target.current.order[current + offset];
			if (offset && key) target.current.select(key);
		};
		const move = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(commit, 110);
		};
		node.addEventListener("scroll", move);
		return () => {
			window.clearTimeout(timer);
			resize.disconnect();
			node.removeEventListener("scroll", move);
		};
	}, [before, current]);
	return (
		<div className={classes.track} ref={scroll}>
			{[-1, 0, 1].map((offset) => {
				const id = offset === 0 ? subject.id : order[current + offset];
				if (!id) return null;
				const item = offset === 0 ? subject : neighbor?.(id);
				return (
					<div
						key={id}
						className={classes.slot}
						inert={offset !== 0}
						aria-hidden={offset !== 0 || undefined}
					>
						{offset === 0 ? (
							<Details
								key={openId ?? ""}
								subject={subject}
								openId={openId}
								opened={opened}
								remoteBranch={remoteBranch}
							/>
						) : (
							item && (
								<div className={classes.slide}>
									<div className={classes.subject}>
										<h2>
											{item.marker ? (
												<span
													className={classes.mark}
													style={{ "--marker": item.marker } as CSSProperties}
												>
													{item.name}
												</span>
											) : (
												item.name
											)}
										</h2>
										<div className={classes.intro}>{item.intro}</div>
									</div>
									<div className={classes.branches}>
										{item.branches.slice(0, 8).map((b) => (
											<div key={b.id} className={classes.trigger}>
												{b.name}
											</div>
										))}
									</div>
								</div>
							)
						)}
					</div>
				);
			})}
		</div>
	);
}

export function Slide(props: SlideProps) {
	const {
		subject,
		order,
		select,
		exit,
		actions,
		navigation = true,
		overviewLabel,
		overview,
	} = props;
	const i = order.indexOf(subject.id);
	const view = useRef<HTMLDivElement>(null);
	const tail = useRef<HTMLElement>(null);
	const reduced = useReducedMotion();
	const [below, setBelow] = useState(false);
	const move = (target: number) => {
		const id = order[target];
		if (id && id !== subject.id) select(id);
	};
	const jump = (down: boolean) => {
		const root = view.current;
		if (!root) return;
		root.scrollTo({
			behavior: reduced ? "instant" : "smooth",
			top: down ? root.clientHeight : 0,
		});
		const to = down
			? tail.current
			: root.querySelector<HTMLElement>("[data-testid=focus-slide]");
		to?.focus({ preventScroll: true });
	};
	useEffect(() => {
		const keyboard = (e: KeyboardEvent) => {
			if (
				e.defaultPrevented ||
				e.metaKey ||
				e.ctrlKey ||
				e.altKey ||
				e.shiftKey ||
				document.querySelector("[role=dialog]") ||
				(e.target as HTMLElement)?.closest?.(
					"input,textarea,select,[contenteditable=true],[role=menu],[role=slider],[data-project-ask]",
				)
			)
				return;
			if (below) {
				if (e.key !== "Escape") return;
				jump(false);
			} else if (e.key === "ArrowLeft") move(i - 1);
			else if (e.key === "ArrowRight") move(i + 1);
			else if (e.key === "Home") move(0);
			else if (e.key === "End") move(order.length - 1);
			else if (e.key === "Escape" && exit) exit();
			else return;
			e.preventDefault();
		};
		window.addEventListener("keydown", keyboard);
		return () => window.removeEventListener("keydown", keyboard);
	});
	const length = order.length;
	const first = Math.max(0, Math.min(length - 15, i - 7));
	return (
		<div
			className={classes.deck}
			ref={view}
			data-testid="focus-deck"
			data-below={below || undefined}
			onScroll={(e) =>
				setBelow(
					e.currentTarget.scrollTop > e.currentTarget.clientHeight * 0.42,
				)
			}
		>
			<div className={classes.frame}>
				{(exit || actions) && (
					<Group className={classes.actionRow} gap="xs" justify="flex-end">
						{actions}
						{exit && (
							<ActionIcon
								variant="subtle"
								color="gray"
								size="lg"
								aria-label={t`Close slides`}
								onClick={exit}
							>
								<XIcon aria-hidden />
							</ActionIcon>
						)}
					</Group>
				)}
				<Track {...props} />
				{order.length > 1 && (
					<div className={classes.dots}>
						{navigation && (
							<ActionIcon
								variant="subtle"
								color="gray"
								aria-label={t`Previous slide`}
								disabled={i <= 0}
								onClick={() => move(i - 1)}
							>
								<CaretLeftIcon aria-hidden />
							</ActionIcon>
						)}
						{order.slice(first, first + 15).map((id, j) => (
							<UnstyledButton
								key={id}
								onClick={() => move(first + j)}
								aria-current={i === first + j ? "step" : undefined}
								className={classes.dot}
								aria-label={t`Slide ${first + j + 1} of ${length}`}
							/>
						))}
						{navigation && (
							<ActionIcon
								variant="subtle"
								color="gray"
								aria-label={t`Next slide`}
								disabled={i >= length - 1}
								onClick={() => move(i + 1)}
							>
								<CaretRightIcon aria-hidden />
							</ActionIcon>
						)}
						{navigation && (
							<Text size="xs" c="dimmed" component="output">
								{i + 1} / {length}
							</Text>
						)}
					</div>
				)}
				{props.settings && (
					<div className={classes.settings}>{props.settings}</div>
				)}
				{overview && (
					<Button
						color="gray"
						size="compact-sm"
						variant="subtle"
						className={classes.down}
						onClick={() => jump(true)}
						rightSection={<ArrowDownIcon aria-hidden size={15} />}
					>
						{overviewLabel}
					</Button>
				)}
			</div>
			{overview && (
				<section
					aria-label={overviewLabel}
					className={classes.overview}
					ref={tail}
					tabIndex={-1}
				>
					<div className={classes.up}>
						<Button
							color="gray"
							size="sm"
							variant="subtle"
							onClick={() => jump(false)}
							leftSection={<ArrowUpIcon aria-hidden size={16} />}
						>{t`Return to slide`}</Button>
					</div>
					{overview(() => jump(false))}
				</section>
			)}
		</div>
	);
}
