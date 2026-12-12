import { staffFetch } from "@/lib/staffFetch";
import { AccountsApiError, apiUrl } from "../../api/client";

/**
 * The client sales data room API (OPTION-A contract, sections 3 and 4). Plain fetches with
 * the session cookie, as the shared-room card does: these routes are not in contract.gen.ts.
 */

export type ResourceType =
	| "legal"
	| "assessment"
	| "checklist"
	| "security"
	| "commercial"
	| "template";
export type ResourceVisibility =
	| "public"
	| "room_member"
	| "org_specific"
	| "staff_only";
export type ResourceLocale = "en" | "nl" | "de" | "fr";
export type RoomLabel =
	| "go_ahead"
	| "rollout"
	| "it_security"
	| "privacy_ai"
	| "contract_purchasing"
	| "staff_stakeholders";
export type Persona = RoomLabel | "all";

export interface SeenBy {
	email: string;
	name: string | null;
	labels: string[];
	last_opened_at: string;
	open_count: number;
}

export interface DataRoomResource {
	entry_kind: "ssot_resource" | "account_document" | "room_item";
	id: string;
	slug: string | null;
	resource_type: ResourceType;
	title: string;
	summary: string;
	visibility: ResourceVisibility;
	audiences: string[];
	pinned: boolean;
	position: number;
	status: string;
	version: string | null;
	version_id: string | null;
	effective_date: string | null;
	sha256: string | null;
	git_commit_sha: string | null;
	available_locales: ResourceLocale[];
	read_minutes: number | null;
	may_download: boolean;
	may_share_link: boolean;
	requires_signature: boolean;
	sign_url: string | null;
	external_url: string | null;
	staff_note: string | null;
	updated_at: string;
	seen_by: SeenBy[];
}

export interface DataRoomTask {
	id: string;
	title: string;
	kind: string;
	status: string;
	due_at: string | null;
	owner_side: "client" | "dembrane";
}

export interface DataRoomCompliance {
	framework: string;
	status: string;
	resource_slug: string | null;
	pinned_version: string | null;
	pinned_sha256: string | null;
	pinned_git_commit_sha: string | null;
	effective_at: string | null;
	expires_at: string | null;
}

export interface DataRoomPerson {
	id: string;
	name: string | null;
	email: string;
	labels: string[];
	status: "active" | "invited" | "pending";
	opened_count: number;
}

export interface DataRoom {
	org: {
		id: string;
		name: string;
		stage: string | null;
		deal_name: string | null;
		valid_until: string | null;
	};
	config: {
		headline: string | null;
		welcome_note: string | null;
		show_compliance_strip: boolean;
		account_lead_user_id: string | null;
		account_lead_name: string;
		account_lead_title: string | null;
		account_lead_email: string;
		account_lead_phone: string | null;
		account_lead_bio: string | null;
		booking_url: string | null;
	};
	viewer: {
		user_id: string;
		email: string;
		name: string;
		access: "account" | "room" | "member" | "staff";
		labels: string[];
		default_persona: string;
	};
	people: DataRoomPerson[];
	resources: DataRoomResource[];
	tasks: DataRoomTask[];
	compliance: DataRoomCompliance[];
	shared_workspace: {
		provisioned: boolean;
		workspace_id: string | null;
		workspace_name: string | null;
		project_count: number;
		conversation_count: number;
	};
	retention_notice_months: number;
}

/** One published, immutable version of a resource. */
export interface ResourceVersion {
	id: string;
	locale?: ResourceLocale;
	version: string;
	title: string;
	summary?: string;
	rendered_html?: string;
	sha256: string;
	effective_date: string | null;
	published_at: string;
	git_commit_sha: string | null;
	is_current?: boolean;
}

export interface ResourceDetail {
	resource: {
		id: string;
		slug: string;
		resource_type: ResourceType;
		title?: string;
		summary?: string;
	};
	version: ResourceVersion;
	versions: ResourceVersion[];
	seen_by: SeenBy[];
	may_download: boolean;
	may_share_link: boolean;
}

export interface ShareLink {
	id: string;
	token?: string;
	url?: string;
	resource_id?: string;
	resource_title?: string | null;
	recipient_hint_email?: string | null;
	expires_at: string | null;
	pinned_version_id?: string | null;
	view_count?: number;
	last_viewed_at?: string | null;
	created_at?: string;
	revoked_at?: string | null;
}

export interface PublicSharedResource {
	org_name: string;
	shared_by_email: string | null;
	recipient_hint_email: string | null;
	allow_download: boolean;
	expires_at: string | null;
	resource: ResourceDetail["resource"];
	version: ResourceVersion;
	versions: ResourceVersion[];
}

const orgPath = (orgId: string, rest = "") =>
	`/api/v2/orgs/${encodeURIComponent(orgId)}/data-room${rest}`;

const query = (params: Record<string, string | undefined>) => {
	const qs = new URLSearchParams(
		Object.entries(params).filter(
			(entry): entry is [string, string] => entry[1] !== undefined,
		),
	).toString();
	return qs ? `?${qs}` : "";
};

async function request<T>(
	path: string,
	init: {
		method?: string;
		body?: unknown;
		credentials?: RequestCredentials;
	} = {},
): Promise<T> {
	const res = await staffFetch(apiUrl(path), {
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
		credentials: init.credentials ?? "include",
		headers:
			init.body === undefined
				? undefined
				: { "Content-Type": "application/json" },
		method: init.method ?? "GET",
	});
	const raw: unknown = await res.json().catch(() => null);
	if (!res.ok)
		throw new AccountsApiError(res.status, `HTTP ${res.status}`, {}, raw);
	return raw as T;
}

export const fetchOrgDataRoom = (orgId: string, locale: ResourceLocale) =>
	request<DataRoom>(`${orgPath(orgId)}${query({ locale })}`);

export const fetchOrgDataRoomResource = (
	orgId: string,
	slug: string,
	locale: ResourceLocale,
	version?: string,
) =>
	request<ResourceDetail>(
		`${orgPath(orgId, `/resources/${encodeURIComponent(slug)}`)}${query({ locale, version })}`,
	);

export interface OpenBody {
	resource_id?: string;
	document_id?: string;
	version_id?: string;
	duration_seconds?: number;
}

/** Fire and forget, and survives the page closing (keepalive). */
export function recordDataRoomOpen(orgId: string, body: OpenBody): void {
	void fetch(apiUrl(orgPath(orgId, "/open")), {
		body: JSON.stringify(body),
		credentials: "include",
		headers: { "Content-Type": "application/json" },
		keepalive: true,
		method: "POST",
	}).catch(() => {});
}

export interface CreateShareLinkBody {
	resource_id: string;
	locale?: ResourceLocale;
	recipient_hint_email?: string;
	expires_in_days?: number;
	pin_current_version?: boolean;
}

export const createResourceShareLink = (
	orgId: string,
	body: CreateShareLinkBody,
) =>
	request<{ share_link: ShareLink }>(orgPath(orgId, "/share-links"), {
		body,
		method: "POST",
	});

export const listResourceShareLinks = (orgId: string) =>
	request<{ share_links: ShareLink[] }>(orgPath(orgId, "/share-links"));

export const revokeResourceShareLink = (orgId: string, id: string) =>
	request<{ ok: true }>(
		orgPath(orgId, `/share-links/${encodeURIComponent(id)}`),
		{ method: "DELETE" },
	);

export interface QuestionBody {
	subject: string;
	body: string;
	resource_slug?: string;
	resource_title?: string;
	document_id?: string;
}

export const submitDataRoomQuestion = (orgId: string, body: QuestionBody) =>
	request<{ ticket_id: string; subject: string; created_at: string }>(
		orgPath(orgId, "/questions"),
		{ body, method: "POST" },
	);

export const fetchPublicSharedResource = (token: string) =>
	request<PublicSharedResource>(`/api/v2/r/${encodeURIComponent(token)}`, {
		credentials: "omit",
	});

export const resourcePrintUrl = (
	orgId: string,
	slug: string,
	locale: ResourceLocale,
	version?: string,
) =>
	apiUrl(
		`${orgPath(orgId, `/resources/${encodeURIComponent(slug)}/print`)}${query({ locale, version })}`,
	);

export const buyerPackUrl = (
	orgId: string,
	persona: Persona,
	locale: ResourceLocale,
) => apiUrl(`${orgPath(orgId, "/buyer-pack")}${query({ locale, persona })}`);

export const publicSharePrintUrl = (token: string) =>
	apiUrl(`/api/v2/r/${encodeURIComponent(token)}/print`);

export const shareLinkUrl = (token: string) =>
	`${window.location.origin}/r/${token}`;

const HTML_NS = "http://www.w3.org/1999/xhtml";

const ALLOWED_TAGS = new Set([
	"p",
	"br",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"ul",
	"ol",
	"li",
	"blockquote",
	"pre",
	"code",
	"strong",
	"b",
	"em",
	"i",
	"a",
	"table",
	"thead",
	"tbody",
	"tr",
	"th",
	"td",
	"hr",
	"span",
	"div",
	"dl",
	"dt",
	"dd",
]);

const STRIPPED_TAGS = new Set([
	"script",
	"style",
	"noscript",
	"svg",
	"math",
	"iframe",
	"object",
	"embed",
	"form",
	"template",
	"textarea",
	"title",
	"xmp",
	"link",
	"meta",
	"base",
]);

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of ASCII control characters for URL scheme validation
const CONTROL_AND_SPACE_RE = /[\u0000-\u0020\u007f]+/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional stripping of ASCII control characters from href values
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]+/g;
const SAFE_HREF_SCHEME_RE = /^(?:https?:\/\/|mailto:)/i;

function sanitizeHref(
	raw: string | null,
): { href: string; external: boolean } | null {
	if (!raw) return null;
	const normalized = raw.replace(CONTROL_AND_SPACE_RE, "");
	if (!SAFE_HREF_SCHEME_RE.test(normalized)) return null;
	const cleaned = raw.replace(CONTROL_CHARS_RE, "").trim();
	if (!SAFE_HREF_SCHEME_RE.test(cleaned)) return null;
	return {
		external: /^https?:\/\//i.test(cleaned),
		href: cleaned,
	};
}

function appendSanitizedChildren(
	source: Node,
	target: Node,
	outDoc: Document,
): void {
	for (const child of Array.from(source.childNodes)) {
		if (child.nodeType === Node.TEXT_NODE) {
			target.appendChild(outDoc.createTextNode(child.textContent ?? ""));
			continue;
		}
		if (child.nodeType !== Node.ELEMENT_NODE) {
			continue;
		}
		const el = child as Element;
		const tag = el.localName.toLowerCase();
		if (el.namespaceURI !== HTML_NS || STRIPPED_TAGS.has(tag)) {
			continue;
		}
		if (!ALLOWED_TAGS.has(tag)) {
			appendSanitizedChildren(el, target, outDoc);
			continue;
		}
		const cleanEl = outDoc.createElement(tag);
		if (tag === "a") {
			const safe = sanitizeHref(el.getAttribute("href"));
			if (safe) {
				cleanEl.setAttribute("href", safe.href);
				if (safe.external) {
					cleanEl.setAttribute("target", "_blank");
					cleanEl.setAttribute("rel", "noopener noreferrer");
				}
			}
		}
		appendSanitizedChildren(el, cleanEl, outDoc);
		target.appendChild(cleanEl);
	}
}

/**
 * Strict allowlist HTML sanitizer over an inert DOMParser tree. Reconstructs only safe
 * semantic prose nodes and validated http/https/mailto links so untrusted HTML, mXSS
 * containers (noscript/svg/math), event handlers, and inline styles can never execute.
 */
export function safeHtml(html: string): string {
	const parsed = new DOMParser().parseFromString(html, "text/html");
	const outDoc = document.implementation.createHTMLDocument("");
	const container = outDoc.createElement("div");
	appendSanitizedChildren(parsed.body, container, outDoc);
	return container.innerHTML;
}
