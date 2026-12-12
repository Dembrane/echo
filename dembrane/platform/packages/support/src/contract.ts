import { safeHttpUrl } from "@dembrane/core";
import { z } from "zod";
import { canRecordSupportPath, PLACE_KINDS, safeSupportPage, THING_KINDS } from "./came-from";
import {
  INBOX_QUEUES,
  type InboxKey,
  MESSAGE_VISIBILITIES,
  TICKET_CATEGORIES,
  TICKET_KINDS,
  TICKET_SCOPES,
  TICKET_SOURCES,
  TICKET_STATUSES,
  type TicketKey,
} from "./model";

/** Support API: customer tickets and the staff inbox. Snake_case keys, ISO 8601 timestamps. */

// Multipart sends line breaks as CRLF; they are kept and counted as typed.
const text = (max: number) =>
  z
    .string()
    .transform((v) => v.replace(/\r\n?/g, "\n"))
    .pipe(z.string().trim().min(1).max(max));
const nullish = <T extends z.ZodType>(s: T) => s.nullish().transform((v) => v ?? null);
const IsoTime = z.iso.datetime({ offset: true });
const MAX_PAGE_URL = 2048;
export const Id = z.guid();
/** Made by the client, one per draft: a resend of the same draft answers the first call. */
const ClientId = Id.transform((v) => v.toLowerCase()).optional();
/** The ticket version a staff tab saw; a write naming an older one is refused. */
const Version = z.number().int().min(0).optional();
const Category = z.enum(TICKET_CATEGORIES);
// UTC to the microsecond, as the database keeps it.
const Stamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
/** A list's `next`, sent back as `before` for the page after; opaque to clients. */
const cursor = <T extends z.ZodType>(key: T) =>
  z
    .string()
    .max(256)
    .transform((s, ctx) => {
      try {
        return JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as unknown;
      } catch {
        ctx.addIssue({ code: "custom", message: "Not a page cursor" });
        return z.NEVER;
      }
    })
    .pipe(key);
const TicketCursor = cursor(z.tuple([z.boolean(), Stamp, Id]));
const InboxCursor = cursor(z.tuple([Stamp.nullable(), Stamp, Id]));
export const pageCursor = (key: TicketKey | InboxKey) =>
  Buffer.from(JSON.stringify(key)).toString("base64url");
const clientText = z.string().trim().min(1).max(120);
const kept = <T extends z.ZodType>(s: T) => s.optional().catch(undefined);

/** The browser a ticket was raised from; a bad value is dropped, unknown keys stripped. */
export const ClientContext = z.object({
  release: kept(clientText),
  browser: kept(clientText),
  locale: kept(clientText),
  viewport: kept(clientText),
  last_error: kept(z.object({ code: clientText, at: IsoTime })),
});

/** A dashboard path: no origin, query or hash. */
const AppPath = z
  .string()
  .max(MAX_PAGE_URL)
  .regex(/^\/(?!\/)[^?#\s\\]*$/)
  .refine(canRecordSupportPath);
const dropped = <T extends z.ZodType>(s: T) =>
  s
    .nullish()
    .catch(null)
    .transform((v) => v ?? null);

export const TRAIL_PAGES = 10;
export const TRAIL_ERRORS = 3;
/** Pages the person visited and errors they were shown before raising, oldest first. */
export const Trail = z.object({
  pages: z.array(z.object({ path: AppPath, at: IsoTime })).max(TRAIL_PAGES),
  errors: z
    .array(z.object({ code: clientText, at: IsoTime, path: AppPath }))
    .max(TRAIL_ERRORS)
    .default([]),
});
// A bad trail is dropped whole, never refused; an empty one is none.
const TrailField = dropped(Trail).transform((v) =>
  v && (v.pages.length || v.errors.length) ? v : null,
);
export const About = z.object({
  kind: z.enum(THING_KINDS),
  id: z.string(),
  path: AppPath,
  /** Chosen in the picker; false when the suggested one was kept. */
  picked: z.boolean().default(false),
});

// Only the path is kept, so no customer-chosen origin reaches staff or sam.
const PageUrl = z
  .string()
  .nullish()
  .transform((v) => {
    const url = v && v.length <= MAX_PAGE_URL ? safeHttpUrl(v) : null;
    return url ? safeSupportPage(new URL(url).pathname) : null;
  });
const Client = ClientContext.nullish()
  .catch(null)
  .transform((v) => v ?? null);

export const RaiseRequest = z.object({
  id: ClientId,
  workspace_id: nullish(Id),
  kind: z.enum(["request", "feedback"]),
  subject: text(255),
  body: text(8000),
  suggested_category: nullish(Category),
  page_url: PageUrl,
  client: Client,
  trail: TrailField,
  /** The page the person says it is about; dropped unless they can open it. */
  about_path: dropped(AppPath),
  about_picked: z.boolean().catch(false).default(false),
  /** Lets dembrane staff join the workspace for 24 hours from the ticket. */
  offer_access: z.boolean().catch(false).default(false),
});

const PageId = Id.nullish()
  .catch(null)
  .transform((v) => v ?? null);

export const FeedbackReport = z.object({
  id: ClientId,
  message: text(5000),
  suggested_category: z.enum(["problem", "idea"]).default("problem"),
  workspace_id: PageId,
  project_id: PageId,
  page_url: PageUrl,
  client: Client,
  trail: TrailField,
});
export const FeedbackReported = z.object({ ticket_id: Id, number: z.number().int() });
export const ReplyRequest = z.object({ id: ClientId, body: text(8000) });

export const TicketListQuery = z.object({ before: nullish(TicketCursor) });
export const InboxQuery = z.object({
  queue: z.enum(INBOX_QUEUES).default("all"),
  q: nullish(z.string().max(255)),
  /** One organisation's tickets, open and resolved. */
  org: nullish(Id),
  /** A staff category, or "none" for not set. */
  category: nullish(z.enum([...TICKET_CATEGORIES, "none"])),
  before: nullish(InboxCursor),
});
export const StaffOpenRequest = z.object({
  id: ClientId,
  internal: z.boolean().default(false),
  requester_email: nullish(z.string().trim().max(255)),
  workspace_id: nullish(Id),
  subject: text(255),
  body: text(8000),
});
/** A note never resolves: resolving tells the customer, and a note is not theirs to see. */
export const StaffMessageRequest = z
  .object({
    id: ClientId,
    body: text(8000),
    note: z.boolean().default(false),
    resolve: z.boolean().default(false),
    version: Version,
  })
  .refine((b) => !(b.note && b.resolve), { path: ["resolve"], message: "A note cannot resolve" });
export const ResolveRequest = z.object({ version: Version });
/** "me" is the staff member calling; any other assignee is an active staff member's user id. */
export const StaffUpdateRequest = z.union([
  z.strictObject({ assignee: z.union([z.literal("me"), Id]).nullable(), version: Version }),
  z.strictObject({ category: Category.nullable(), version: Version }),
]);
export const PlaceRequest = z.object({ workspace_id: Id, version: Version });
/** Dashboard paths to name, as the trail holds them. */
export const PlacesRequest = z.object({
  paths: z.array(z.string().max(MAX_PAGE_URL)).max(TRAIL_PAGES),
});
export const PeopleQuery = z.object({ q: z.string().trim().min(2).max(255) });
export const UserParam = z.object({ userId: Id });

const From = z.enum(["customer", "dembrane"]);
const Named = z.object({ id: Id, name: z.string() });

/** An image on a message; `url` is an API path that redirects to it for a few minutes. */
export const Attachment = z.object({
  id: z.number().int(),
  filename: z.string(),
  content_type: z.string(),
  size: z.number().int(),
  url: z.string(),
});

export const CustomerMessage = z.object({
  id: Id,
  body: z.string(),
  from: From,
  /** The viewer wrote it. */
  mine: z.boolean(),
  /** Customer view: null on own and dembrane's messages. Staff view: any author, null once gone. */
  author_name: z.string().nullable(),
  created_at: IsoTime,
  attachments: z.array(Attachment),
});
/** Customer view: no notes, no triage. */
export const CustomerTicket = z.object({
  id: Id,
  number: z.number().int(),
  subject: z.string(),
  status: z.enum(TICKET_STATUSES),
  kind: z.enum(TICKET_KINDS),
  scope: z.enum(TICKET_SCOPES),
  source: z.enum(TICKET_SOURCES),
  mine: z.boolean(),
  /** Null on the viewer's own ticket and once the requester is gone. */
  requester_name: z.string().nullable(),
  workspace: Named.nullable(),
  org: Named.nullable(),
  suggested_category: Category.nullable(),
  created_at: IsoTime,
  updated_at: IsoTime,
  resolved_at: IsoTime.nullable(),
  /** The viewer raised it and has not opened it since dembrane's newest public message. */
  unread: z.boolean(),
  messages: z.array(CustomerMessage),
});
/** Pass `next` as `?before=` for the next page; null on the last. */
const Page = { more: z.boolean(), next: z.string().nullable() };
export const CustomerTicketList = z.object({
  /** 100 a page, open ones first, then by update. */
  tickets: z.array(CustomerTicket),
  ...Page,
});
/** Tickets the viewer raised (never internal): waiting on their answer, and with a dembrane message they have not opened. */
export const SupportSummary = z.object({
  waiting_on_you: z.number().int(),
  unread: z.number().int(),
});

/** The viewer's own tickets (never internal), newest first, at most 200. */
export const OwnSubjects = z.object({
  tickets: z.array(
    z.object({
      id: Id,
      number: z.number().int(),
      subject: z.string(),
      status: z.enum(TICKET_STATUSES),
    }),
  ),
});

export const InboxRow = z.object({
  id: Id,
  number: z.number().int(),
  subject: z.string(),
  status: z.enum(TICKET_STATUSES),
  kind: z.enum(TICKET_KINDS),
  scope: z.enum(TICKET_SCOPES),
  source: z.enum(TICKET_SOURCES),
  org_id: Id.nullable(),
  org_name: z.string().nullable(),
  workspace_id: Id.nullable(),
  workspace_name: z.string().nullable(),
  requester_user_id: Id.nullable(),
  requester_email: z.string().nullable(),
  /** Null once the requester is gone. */
  requester_name: z.string().nullable(),
  opened_by: Id.nullable(),
  assignee_user_id: Id.nullable(),
  assignee_name: z.string().nullable(),
  /** The assignee's avatar file id, served at /api/assets/:id. */
  assignee_avatar: Id.nullable(),
  category: Category.nullable(),
  suggested_category: Category.nullable(),
  created_at: IsoTime,
  updated_at: IsoTime,
  first_response_at: IsoTime.nullable(),
  resolved_at: IsoTime.nullable(),
  /** While it waits on dembrane and is not internal: the requester's latest public message, else the opening. */
  waiting_since: IsoTime.nullable(),
});
export const InboxListRow = InboxRow.extend({
  /** The newest message, notes included, cut to 200 characters. */
  last_message: z.object({ body: z.string(), visibility: z.enum(MESSAGE_VISIBILITIES) }).nullable(),
});
export const InboxList = z.object({
  /** 200 a page. */
  tickets: z.array(InboxListRow),
  /** The organisation filtered on; null without a filter or when it does not exist. */
  org: z.object({ id: Id, name: z.string() }).nullable(),
  ...Page,
});

const Crumb = z.object({ kind: z.enum(PLACE_KINDS), name: z.string(), path: z.string() });
/** Staff side: false when the staff member viewing cannot open that page, so it is not a link. */
const StaffCrumb = Crumb.extend({ open: z.boolean() });
/** Thing pages the caller can open, named; any other path asked for is left out. */
export const OpenPlaces = z.object({
  places: z.array(
    z.object({
      /** As asked. */
      path: z.string(),
      kind: z.enum(THING_KINDS),
      id: z.string(),
      name: z.string(),
      crumbs: z.array(Crumb),
    }),
  ),
});

export const StaffMessage = CustomerMessage.extend({
  visibility: z.enum(MESSAGE_VISIBILITIES),
  /** The author's avatar file id. */
  author_avatar: Id.nullable(),
});
export const StaffTicket = InboxRow.extend({
  /** Moves on every write; send it back to have a stale write refused. */
  version: z.number().int(),
  /** The page the customer opened Support from. */
  page_url: z.string().nullable(),
  /** That page as named places, empty when unknown. */
  came_from: z.array(StaffCrumb),
  client: ClientContext.nullable(),
  /** What the customer said it is about, named now; crumbs empty once it is gone. */
  about: About.extend({ crumbs: z.array(StaffCrumb) }).nullable(),
  /** Pages visited before raising, oldest first, each named now; errors by the page shown on. */
  trail: z
    .object({
      pages: z.array(z.object({ path: z.string(), at: IsoTime, crumbs: z.array(StaffCrumb) })),
      errors: Trail.shape.errors,
    })
    .nullable(),
  /** The assistant's note on what the host was doing. */
  page_context: z.string().nullable(),
  mcp_client: z.string().nullable(),
  /** Until when the customer's offer lets staff join the workspace; null if none. */
  support_access_until: IsoTime.nullable(),
  messages: z.array(StaffMessage),
});

export const MetricsQuery = z.object({
  months: z.coerce.number().int().min(1).max(24).default(6),
});
const Minutes = z.number().int().nullable();
/** Newest-first UTC months; medians in minutes, null if none. */
export const SupportMetrics = z.object({
  months: z.array(
    z.object({
      month: z.string(),
      opened: z.number().int(),
      resolved: z.number().int(),
      median_first_response_minutes: Minutes,
      median_resolve_minutes: Minutes,
      /** Staff category, null when not set; at most five. */
      top_categories: z.array(z.object({ category: Category.nullable(), count: z.number().int() })),
    }),
  ),
  /** Open tickets now, as each inbox queue lists them. */
  open: z.object({
    unassigned: z.number().int(),
    mine: z.number().int(),
    waiting_on_dembrane: z.number().int(),
    answered: z.number().int(),
    all: z.number().int(),
    /** The longest wait on dembrane now, internal tickets left out. */
    oldest_waiting_since: IsoTime.nullable(),
  }),
  /** Per staff member, internal tickets left out; a null id is the unassigned tickets. At most 50. */
  by_staff: z.array(
    z.object({
      staff_user_id: z.string().nullable(),
      staff_name: z.string(),
      /** Resolved in the months asked for. */
      resolved_count: z.number().int(),
      /** Open now. */
      open_count: z.number().int(),
      avg_first_reply_minutes: Minutes,
    }),
  ),
  /** The 15 organisations with the most open tickets; a null id is tickets of no organisation. */
  by_org: z.array(
    z.object({
      org_id: z.string().nullable(),
      org_name: z.string(),
      total_tickets: z.number().int(),
      open_tickets: z.number().int(),
      /** Requests whose first reply took, or is taking, more than 24 hours. */
      breached_sla: z.number().int(),
    }),
  ),
  /** The 24-hour first-reply deadline per UTC month, oldest month first. */
  sla_trend: z.array(
    z.object({
      month: z.string(),
      met: z.number().int(),
      breached: z.number().int(),
      opened: z.number().int(),
      resolved: z.number().int(),
    }),
  ),
});

/** Active staff, by name: who a ticket can be assigned to. */
export const StaffList = z.object({
  staff: z.array(Named.extend({ avatar: Id.nullable() })),
});

export const WorkspaceChoice = z.object({ id: Id, name: z.string(), org_name: z.string() });
export const PersonWorkspaces = z.object({ workspaces: z.array(WorkspaceChoice) });
export const PersonMatch = z.object({
  user_id: Id,
  email: z.string().nullable(),
  name: z.string().nullable(),
  orgs: z.array(
    z.object({
      id: Id,
      name: z.string(),
      workspaces: z.array(z.object({ id: Id, name: z.string() })),
    }),
  ),
});
/** At most ten people; `more` when others match too. */
export const PeopleFound = z.object({ people: z.array(PersonMatch), more: z.boolean() });
/** What an open-only caller gets back: never the thread. */
export const TicketPointer = z.object({ id: Id, number: z.number().int(), link: z.string() });

export type Attachment = z.infer<typeof Attachment>;
export type About = z.infer<typeof About>;
export type ClientContext = z.infer<typeof ClientContext>;
export type OpenPlaces = z.infer<typeof OpenPlaces>;
export type Trail = z.infer<typeof Trail>;
export type CustomerTicket = z.infer<typeof CustomerTicket>;
export type CustomerTicketList = z.infer<typeof CustomerTicketList>;
export type SupportSummary = z.infer<typeof SupportSummary>;
export type OwnSubjects = z.infer<typeof OwnSubjects>;
export type FeedbackReported = z.infer<typeof FeedbackReported>;
export type InboxRow = z.infer<typeof InboxRow>;
export type InboxListRow = z.infer<typeof InboxListRow>;
export type StaffList = z.infer<typeof StaffList>;
export type InboxList = z.infer<typeof InboxList>;
export type StaffTicket = z.infer<typeof StaffTicket>;
export type SupportMetrics = z.infer<typeof SupportMetrics>;
export type WorkspaceChoice = z.infer<typeof WorkspaceChoice>;
export type PersonMatch = z.infer<typeof PersonMatch>;
export type PeopleFound = z.infer<typeof PeopleFound>;
export type TicketPointer = z.infer<typeof TicketPointer>;
