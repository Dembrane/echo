import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { mapScreenPath as screenPath } from "../paths";
import { RoomFrame, RoomPosition } from "./roomFrame";

const HEARTBEAT = 2000;
const LEASE = 10_000;

const channelName = (nonce: string) => `dembrane-map-${nonce}`;
export type Status =
	| "opening"
	| "ready"
	| "checking"
	| "blank"
	| "lost"
	| "unavailable";
type ToScreen =
	| { type: "frame"; frame: RoomFrame | null; position?: RoomPosition | null }
	| { type: "position"; id: string; position: RoomPosition }
	| { type: "beat"; id: string | null }
	| { type: "end" };
type ToPresenter =
	| { type: "hello" }
	| { type: "ack"; id: string | null; status: "ready" | "checking" | "blank" }
	| { type: "gone" };

const connect = (nonce: string) => {
	try {
		return new BroadcastChannel(channelName(nonce));
	} catch {
		return null;
	}
};

/** The URL fragment is a random, short-lived rendezvous key within one
 * browser. It grants no access. Each window must pass the server checks. */
export function useProjector(frame: RoomFrame | null) {
	const [status, setStatus] = useState<Status | null>(null);
	const channel = useRef<BroadcastChannel | null>(null);
	const current = useRef(frame);
	const position = useRef<RoomPosition | null>(null);
	const interval = useRef<number | undefined>(undefined);
	const send = useCallback(
		(message: ToScreen) => channel.current?.postMessage(message),
		[],
	);
	const close = useCallback(() => {
		send({ type: "end" });
		channel.current?.close();
		channel.current = null;
		window.clearInterval(interval.current);
		setStatus(null);
	}, [send]);

	useLayoutEffect(() => {
		current.current = frame;
		position.current = null;
		if (!channel.current) return;
		setStatus(frame ? "checking" : "blank");
		send({ frame, type: "frame" });
	}, [frame, send]);

	// Browsing a chapter shouldn't re-fetch the artifact or tear down its stage.
	const move = useCallback(
		(value: RoomPosition) => {
			const parsed = RoomPosition.safeParse(value);
			if (!parsed.success || !current.current) return;
			if (JSON.stringify(parsed.data) === JSON.stringify(position.current))
				return;
			position.current = parsed.data;
			send({
				id: current.current.stepId,
				position: parsed.data,
				type: "position",
			});
		},
		[send],
	);

	useEffect(() => {
		window.addEventListener("pagehide", close);
		return () => {
			window.removeEventListener("pagehide", close);
			close();
		};
	}, [close]);

	const open = () => {
		if (!frame || channel.current) return;
		const nonce = crypto.randomUUID();
		const link = connect(nonce);
		if (!link) {
			setStatus("unavailable");
			return;
		}
		channel.current = link;
		let last = Date.now();
		link.onmessage = (event: MessageEvent<ToPresenter>) => {
			if (channel.current !== link) return;
			const data = event.data;
			if (data?.type === "gone") {
				close();
				return;
			}
			if (data?.type === "hello") {
				last = Date.now();
				send({
					frame: current.current,
					position: position.current,
					type: "frame",
				});
			}
			if (
				data?.type === "ack" &&
				data.id === (current.current?.stepId ?? null)
			) {
				last = Date.now();
				setStatus(data.status);
			}
		};
		setStatus("opening");
		interval.current = window.setInterval(() => {
			if (Date.now() - last >= LEASE) {
				close();
				setStatus("lost");
				return;
			}
			send({ id: current.current?.stepId ?? null, type: "beat" });
		}, HEARTBEAT);
		// With noopener, a successful open can also return null. Let the
		// acknowledgement decide whether the screen actually opened.
		try {
			window.open(`${screenPath}#${nonce}`, "_blank", "noopener,noreferrer");
		} catch {
			close();
			setStatus("unavailable");
		}
	};
	return {
		active: status !== null && status !== "lost" && status !== "unavailable",
		close,
		move,
		open,
		status,
	};
}

export function useScreenFrame(nonce: string) {
	const [frame, setFrame] = useState<RoomFrame | null>(null);
	const [position, setPosition] = useState<RoomPosition | null>(null);
	const channel = useRef<BroadcastChannel | null>(null);
	const lastReply = useRef<ToPresenter>({ type: "hello" });
	const send = useCallback((message: ToPresenter) => {
		lastReply.current = message;
		channel.current?.postMessage(message);
	}, []);
	useEffect(() => {
		if (!/^[a-f0-9-]{36}$/.test(nonce)) return;
		const link = connect(nonce);
		if (!link) return;
		channel.current = link;
		let last = Date.now();
		const clear = () => {
			setFrame(null);
			setPosition(null);
			lastReply.current = { type: "hello" };
		};
		const end = () => {
			if (channel.current !== link) return;
			clear();
			channel.current = null;
			link.close();
		};
		link.onmessage = (event: MessageEvent<ToScreen>) => {
			if (channel.current !== link) return;
			const message = event.data;
			if (message?.type === "end") {
				end();
				return;
			}
			if (message?.type === "beat") {
				last = Date.now();
				const reply = lastReply.current;
				if (reply.type === "ack" && reply.id === message.id) send(reply);
				else {
					clear();
					send({ type: "hello" });
				}
				return;
			}
			if (message?.type === "position") {
				if (
					lastReply.current.type !== "ack" ||
					message.id !== lastReply.current.id
				)
					return;
				const value = RoomPosition.safeParse(message.position);
				if (value.success) setPosition(value.data);
				return;
			}
			if (message?.type !== "frame") return;
			last = Date.now();
			const parsed = RoomFrame.safeParse(message.frame);
			const next = parsed.success ? parsed.data : null;
			setPosition(
				next ? (RoomPosition.safeParse(message.position).data ?? null) : null,
			);
			setFrame(next);
			send({
				id: next?.stepId ?? null,
				status: next ? "checking" : "blank",
				type: "ack",
			});
		};
		send({ type: "hello" });
		const check = window.setInterval(() => {
			if (Date.now() - last >= LEASE) end();
		}, HEARTBEAT);
		const leave = () => {
			send({ type: "gone" });
			end();
		};
		window.addEventListener("pagehide", leave);
		return () => {
			window.removeEventListener("pagehide", leave);
			window.clearInterval(check);
			// React may remount effects in development. Only an actual pagehide
			// announces departure, so a remount can pair with the same presenter.
			end();
		};
	}, [nonce, send]);
	const acknowledge = useCallback(
		(status: "ready" | "checking" | "blank") => {
			send({ id: frame?.stepId ?? null, status, type: "ack" });
		},
		[frame, send],
	);
	return { acknowledge, frame, position };
}
