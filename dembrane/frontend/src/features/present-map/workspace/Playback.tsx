import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Button, Group, Menu, Text } from "@mantine/core";
import {
	CaretLeftIcon,
	CaretRightIcon,
	PauseIcon,
	PlayIcon,
	TimerIcon,
	XIcon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { testId } from "@/lib/testUtils";
import type { MapLayers } from "../viewer/PilotViewer";
import { Tool } from "./Tools";
import classes from "./workspace.module.css";

export function Playback({ map }: { map: MapLayers }) {
	const { current, order, step, play } = map;
	const [seconds, setSeconds] = useState(12);
	const [playing, setPlaying] = useState(false);
	const tick = useRef(step);
	useEffect(() => {
		tick.current = step;
	}, [step]);
	const bar = useRef<HTMLElement>(null);
	const at = current ? order.indexOf(current) : -1;
	const last = at >= order.length - 1;
	useEffect(() => {
		if (!playing || last) return;
		const advance = window.setTimeout(() => {
			// A facilitator may be reading a quote, a link or the list below.
			if (
				document.querySelector("[role=dialog]") ||
				bar.current?.parentElement?.querySelector(
					"[data-below],[data-branches] [data-selected]",
				)
			) {
				setPlaying(false);
				return;
			}
			tick.current(at + 1);
		}, seconds * 1000);
		const pause = () => {
			if (document.hidden) setPlaying(false);
		};
		document.addEventListener("visibilitychange", pause);
		return () => {
			window.clearTimeout(advance);
			document.removeEventListener("visibilitychange", pause);
		};
	}, [at, playing, last, seconds]);
	return (
		<footer ref={bar} className={classes.playback}>
			<Group gap="xs" wrap="nowrap">
				<Tool
					icon={CaretLeftIcon}
					label={t`Previous`}
					disabled={at <= 0}
					action={() => step(at - 1)}
				/>
				<Text
					size="sm"
					component="output"
					className="whitespace-nowrap tabular-nums"
					{...testId("present-map-position")}
				>
					{at + 1} / {order.length}
				</Text>
				<Tool
					icon={CaretRightIcon}
					label={t`Next`}
					disabled={last}
					action={() => step(at + 1)}
				/>
			</Group>
			<Group gap={0} wrap="nowrap">
				<Tool
					icon={playing && !last ? PauseIcon : PlayIcon}
					label={
						playing && !last
							? t`Pause`
							: last
								? t`Play from start`
								: t`Play automatically`
					}
					action={() => {
						if (last) step(0);
						setPlaying(last || !playing);
					}}
					disabled={order.length <= 1}
				/>
				<Menu position="top">
					<Menu.Target>
						<Button
							size="sm"
							variant="subtle"
							color="gray"
							aria-label={t`Playback speed`}
							leftSection={<TimerIcon size={16} aria-hidden />}
						>
							{seconds}s
						</Button>
					</Menu.Target>
					<Menu.Dropdown>
						{[6, 12, 20, 30].map((n) => (
							<Menu.Item
								key={n}
								onClick={() => setSeconds(n)}
							>{t`${n} seconds`}</Menu.Item>
						))}
					</Menu.Dropdown>
				</Menu>
			</Group>
			<Button
				size="sm"
				color="gray"
				variant="subtle"
				onClick={() => play(false)}
				leftSection={<XIcon aria-hidden size={16} />}
			>
				<Trans>Stop</Trans>
			</Button>
		</footer>
	);
}
