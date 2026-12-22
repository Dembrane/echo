import { plural } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useDisclosure } from "@mantine/hooks";
import {
	ChatCircle,
	Lifebuoy,
	Note,
	Pulse,
	Question,
	Sparkle,
} from "@phosphor-icons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	Fragment,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";
import { useParams } from "react-router";
import { roles } from "@/colors";
import { ReleaseVideoModal } from "@/components/release/ReleaseVideoModal";
import { getDocumentationUrl } from "@/config";
import { useUnreadReplies } from "@/features/support/api";
import { useOpenSupport } from "@/features/support/origin";
import { cn } from "@/lib/utils";
import { useHelpModals } from "../hooks/useHelpModals";
import { NavButton } from "../primitives/NavButton";
import { SectionLabel } from "../primitives/SectionLabel";
import { RAIL_ITEM_CLASS, RailDot, RailTip, useInRail } from "../shell/rail";

export const HelpBlock = () => {
	const { language } = useParams();
	const { openFeedback } = useHelpModals();
	const openSupport = useOpenSupport();
	const { data: unread = 0 } = useUnreadReplies();
	// The release modal lives here so the button that reopens it can hold its
	// own state. It also shows itself once per release without being asked.
	const [releaseRequested, release] = useDisclosure(false);
	const docUrl = getDocumentationUrl(language);
	const inRail = useInRail();
	const [bubbled, setBubbled] = useState(false);
	const reduced = useReducedMotion();
	const helpButton = useRef<HTMLButtonElement>(null);
	const group = useRef<HTMLDivElement>(null);
	const groupId = useId();
	// Opened from the keyboard, the icons appear in place and focus goes to the
	// first, above the question mark; its name then shows beside it, not mid-flight.
	const [byKeys, setByKeys] = useState(false);
	const still = reduced || byKeys;
	useEffect(() => {
		if (bubbled && byKeys)
			group.current
				?.querySelector<HTMLElement>("button:not(:disabled)")
				?.focus();
	}, [bubbled, byKeys]);
	const releaseModal = (
		<ReleaseVideoModal
			requested={releaseRequested}
			onRequestedClose={release.close}
		/>
	);

	const items: { key: string; node: ReactNode }[] = [
		{
			key: "support",
			node: (
				<NavButton
					testId="nav-support-button"
					label={<Trans>Support</Trans>}
					icon={Lifebuoy}
					badge={unread > 0 ? unread : undefined}
					badgeTone="notification"
					onClick={() => {
						setBubbled(false);
						openSupport();
					}}
				/>
			),
		},
		{
			key: "feedback",
			node: (
				<NavButton
					testId="nav-give-feedback-button"
					label={<Trans>Give feedback</Trans>}
					icon={ChatCircle}
					iconColor={roles.action}
					labelColor={roles.action}
					onClick={openFeedback}
				/>
			),
		},
		{
			key: "whats-new",
			node: (
				<NavButton
					testId="nav-whats-new-button"
					label={<Trans>What's new</Trans>}
					icon={Sparkle}
					onClick={release.open}
				/>
			),
		},
		{
			key: "docs",
			node: (
				<NavButton
					testId="nav-documentation-button"
					label={<Trans>Documentation</Trans>}
					icon={Note}
					external
					onClick={() => window.open(docUrl, "_blank", "noopener,noreferrer")}
				/>
			),
		},
		{
			key: "status",
			node: (
				<NavButton
					testId="nav-system-status-button"
					label={<Trans>System status</Trans>}
					icon={Pulse}
					onClick={() => undefined}
					badge={<Trans>Planned</Trans>}
					disabled
				/>
			),
		},
	];

	// The question mark fans the icons out; a second click or Escape tucks them in.
	// The release modal stays mounted so it still shows itself once per release.
	if (inRail) {
		const n = items.length;
		return (
			<>
				{/* biome-ignore lint/a11y/noStaticElementInteractions: Escape from any bubbled icon closes the group */}
				<div
					className="flex flex-col items-center"
					onKeyDown={(e) => {
						if (e.key === "Escape" && bubbled) {
							setBubbled(false);
							helpButton.current?.focus();
						}
					}}
				>
					<div ref={group} id={groupId} className="flex flex-col items-center">
						<AnimatePresence initial={false}>
							{bubbled &&
								items.map((item, i) => {
									// Distance back down to the question mark, in rows.
									const fromMark = (n - i) * 42;
									return (
										<motion.div
											key={item.key}
											className="flex pb-0.5"
											initial={
												still
													? { opacity: 0 }
													: { opacity: 0, scale: 0.3, y: fromMark }
											}
											animate={{ opacity: 1, scale: 1, y: 0 }}
											exit={
												still
													? { opacity: 0 }
													: { opacity: 0, scale: 0.3, y: fromMark }
											}
											transition={
												still
													? { duration: 0.1 }
													: {
															damping: 26,
															delay: (n - 1 - i) * 0.045,
															stiffness: 520,
															type: "spring",
														}
											}
										>
											{item.node}
										</motion.div>
									);
								})}
						</AnimatePresence>
					</div>
					<RailTip label={<Trans>Help</Trans>}>
						<button
							data-testid="help-block-help-button"
							ref={helpButton}
							type="button"
							aria-expanded={bubbled}
							aria-controls={groupId}
							onClick={(e) => {
								// A keyboard press clicks with no pointer detail.
								setByKeys(!bubbled && e.detail === 0);
								setBubbled(!bubbled);
							}}
							className={cn(
								RAIL_ITEM_CLASS,
								"hover:bg-[var(--app-quiet)]",
								bubbled && "bg-[var(--app-quiet)]",
							)}
							style={{ color: roles.text }}
						>
							<Question size={20} aria-hidden="true" />
							{/* The dot is hidden from screen readers, so the name says what waits. */}
							{unread > 0 && !bubbled ? (
								<>
									<RailDot />
									<span className="sr-only">
										{plural(unread, {
											one: "Help, # unread reply",
											other: "Help, # unread replies",
										})}
									</span>
								</>
							) : (
								<span className="sr-only">
									<Trans>Help</Trans>
								</span>
							)}
						</button>
					</RailTip>
				</div>
				{releaseModal}
			</>
		);
	}

	return (
		<>
			<div className="flex flex-col gap-0.5">
				<SectionLabel>
					<Trans>Help</Trans>
				</SectionLabel>
				{items.map((item) => (
					<Fragment key={item.key}>{item.node}</Fragment>
				))}
			</div>
			{releaseModal}
		</>
	);
};
