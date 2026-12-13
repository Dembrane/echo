import type { Clock, TicketEvent, TicketStatus } from "./model";
import { TICKET_STATUSES } from "./model";

const LEGACY = new Map<string, TicketStatus>([
  ["open", "waiting_on_dembrane"],
  ["closed", "resolved"],
]);

export function normalizeStatus(stored: string): TicketStatus {
  const known = TICKET_STATUSES.find((s) => s === stored) ?? LEGACY.get(stored);
  if (!known) throw new Error(`Unknown ticket status: ${stored}`);
  return known;
}

/** Every stored value that reads as `s`, legacy ones included. */
export const storedAs = (s: TicketStatus): string[] => [
  s,
  ...[...LEGACY].filter(([, to]) => to === s).map(([from]) => from),
];

type Ctx = { now: string; requesterHasWritten: boolean };
type Events = { [E in TicketEvent as E["type"]]: E };
type Handlers = { [K in keyof Events]: (c: Clock, x: Ctx, ev: Events[K]) => Clock };

const fresh: Clock = { status: "waiting_on_dembrane", firstResponseAt: null, resolvedAt: null };

const table: Handlers = {
  // What staff open for a customer waits for the customer's answer. An internal ticket has no
  // customer to wait for: it waits on dembrane, so it shows in the inbox and in Triage.
  opened: (_c, _x, ev) =>
    ev.by === "staff" && !ev.internal ? { ...fresh, status: "waiting_on_customer" } : { ...fresh },
  staff_replied: (c, x) => ({
    status: "waiting_on_customer",
    firstResponseAt: c.firstResponseAt ?? (x.requesterHasWritten ? x.now : null),
    resolvedAt: null,
  }),
  requester_replied: (c) => ({ ...c, status: "waiting_on_dembrane", resolvedAt: null }),
  resolved: (c, x) =>
    c.status === "resolved" ? c : { ...c, status: "resolved", resolvedAt: x.now },
  internal_note: (c) => c,
};

export function next<K extends keyof Events>(
  clock: Clock | null,
  ev: Events[K] & { type: K },
  now: string,
  requesterHasWritten: boolean,
): Clock {
  return table[ev.type](clock ?? fresh, { now, requesterHasWritten }, ev);
}
