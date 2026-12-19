import { API_BASE_URL } from "@/config";
import {
	getParticipantToken,
	participantTokenHeaders,
} from "@/lib/participantToken";

export type Visit =
	| {
			type: "explore";
			source: "host" | "ai";
			text: string;
			host_id?: string;
			feedback_disclosed?: boolean;
	  }
	| { type: "shown"; item_id: string; rev: number };
export type Reaction = "good" | "bad";
type Action =
	| Visit
	| { type: "rating"; visit: string; rating: Reaction }
	| { type: "left"; visit: string }
	| { type: "skipped"; item_id: string; rev: number };
type Saved = { body: string; pendingReply: boolean; memoryOnly?: boolean };
type Queue = {
	token: string;
	items: Saved[];
	writing?: Promise<void>;
	preparing?: Promise<void>;
};

const queues = new Map<string, Queue>();
const storageKey = (id: string) => `portal:visits:${id}`;
const limit = 256;

// A pending visit and any rating/exit must survive a refresh in this tab.
// Never copy a token or question text to the queue in session storage.
function pending(id: string): Saved[] {
	try {
		const saved = JSON.parse(sessionStorage.getItem(storageKey(id)) ?? "[]");
		if (Array.isArray(saved))
			return saved
				.filter((v) => typeof v?.body === "string" && v.body.length < 2048)
				.slice(-limit);
	} catch {
		/* A private tab can still use the in-memory queue. */
	}
	return [];
}

function remember(id: string, q: Queue) {
	try {
		const safe = q.items.filter((item) => !item.memoryOnly);
		if (safe.length)
			sessionStorage.setItem(storageKey(id), JSON.stringify(safe));
		else sessionStorage.removeItem(storageKey(id));
	} catch {
		/* Storage is optional. */
	}
}

async function makeEvent(
	data: Action,
	at: string,
	event_id: string,
): Promise<Saved> {
	const pendingReply = data.type === "explore" && data.source === "ai";
	if (data.type === "explore" && globalThis.crypto?.subtle) {
		try {
			const digest = await crypto.subtle.digest(
				"SHA-256",
				new TextEncoder().encode(data.text.trim()),
			);
			const fingerprint = Array.from(new Uint8Array(digest), (b) =>
				b.toString(16).padStart(2, "0"),
			).join("");
			return {
				body: JSON.stringify({
					at,
					data: {
						feedback_disclosed: data.feedback_disclosed,
						fingerprint,
						host_id: data.host_id,
						source: data.source,
						type: "explore",
					},
					event_id,
				}),
				pendingReply,
			};
		} catch {
			/* Send in memory only. */
		}
	}
	return {
		body: JSON.stringify({ at, data, event_id }),
		memoryOnly: data.type === "explore",
		pendingReply,
	};
}

// The server validates every card and deduplicates event ids. Wait for the
// visit before its rating, including when a streaming reply is still saving.
async function send(id: string, token: string, item: Saved) {
	for (let n = 0; n < 3; n++) {
		if (navigator.onLine === false) return false;
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 6000);
		try {
			const response = await fetch(
				`${API_BASE_URL}/verify/flow/${encodeURIComponent(id)}/events`,
				{
					body: item.body,
					headers: {
						"Content-Type": "application/json",
						...participantTokenHeaders(id, token),
					},
					keepalive: true,
					method: "POST",
					signal: controller.signal,
				},
			);
			const saving = response.status === 400 && item.pendingReply && n < 2;
			if (
				response.ok ||
				(!saving && response.status < 500 && response.status !== 429)
			)
				return true;
			if (response.status === 429) return false;
		} catch {
			/* A lost acknowledgement can be retried with the same id. */
		} finally {
			clearTimeout(timeout);
		}
		if (n < 2)
			await new Promise((resolve) => setTimeout(resolve, 300 * (n + 1)));
	}
	return false;
}

function drain(id: string, q: Queue) {
	if (q.writing) return q.writing;
	q.writing = Promise.resolve().then(async () => {
		try {
			while (q.items.length && queues.get(id) === q) {
				const first = q.items[0];
				if (!(await send(id, q.token, first))) return;
				if (queues.get(id) !== q) return;
				if (q.items[0] === first) q.items.shift();
				remember(id, q);
			}
		} finally {
			q.writing = undefined;
			if (!q.preparing && !q.items.length && queues.get(id) === q)
				queues.delete(id);
		}
	});
	return q.writing;
}

/** Let this recording's visits catch up without blocking Verify on all
 * network retries. A timeout does not cancel the underlying durable queue. */
export async function flushVisits(id: string): Promise<boolean> {
	const q = queues.get(id);
	if (!q) return true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const flush = async () => {
		await q.preparing;
		if (queues.get(id) === q) await drain(id, q);
		return !q.items.length && !q.preparing;
	};
	try {
		return await Promise.race([
			flush(),
			new Promise<boolean>((resolve) => {
				timer = setTimeout(() => resolve(false), 1800);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

function queue(id: string, token: string) {
	const current = queues.get(id);
	if (current?.token === token) return current;
	const q: Queue = { items: pending(id), token };
	queues.set(id, q);
	return q;
}

export function resumeVisits(id: string | undefined) {
	if (!id) return;
	const token = getParticipantToken(id);
	if (token) void drain(id, queue(id, token));
}

export function recordVisit(
	id: string | undefined,
	data: Action,
	at = new Date().toISOString(),
) {
	if (!id || !globalThis.crypto?.randomUUID) return null;
	const token = getParticipantToken(id);
	if (!token) return null;
	const event_id = crypto.randomUUID();
	const q = queue(id, token);
	const event = makeEvent(data, at, event_id);
	const preparation = (q.preparing ?? Promise.resolve()).then(async () => {
		const item = await event;
		if (queues.get(id) !== q) return;
		if (q.preparing === preparation) q.preparing = undefined;
		q.items.push(item);
		if (q.items.length > limit) q.items.shift();
		remember(id, q);
		void drain(id, q);
	});
	q.preparing = preparation;
	return event_id;
}
