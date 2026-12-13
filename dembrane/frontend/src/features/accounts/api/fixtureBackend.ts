import type { z } from "zod4";
import { API_BASE_URL } from "@/config";
import {
	type BillingAnswers,
	checkBilling,
	countryCodeOf,
	countryName,
} from "../contract/billing-rules.gen";
import type {
	AccountCard,
	AccountListItem,
	BillingDetails,
	DemoCheckT,
	DemoStatusT,
	DocumentDetailT,
	DocumentFieldInput,
	DocumentSummaryT,
	RouteName,
	TaskT,
	TicketT,
	TimelineEvent,
} from "../contract/contract.gen";
import { ROUTES } from "../contract/contract.gen";
import * as fx from "../contract/fixtures.gen";
import { planAccount } from "../customer/plan";
import { taskText } from "../format";
import { AccountsApiError, type Params, type RequestOf } from "./client";
import { pageCountOf, renderSigned, renderUnsigned } from "./fixturePdf";
import * as room from "./fixtureRoom";

export { setFixtureActor } from "./fixtureRoom";

/**
 * The accounts API answered in the page, for fixture mode. It starts from the Example Town
 * Council (sample) demo in fixtures.gen.ts and keeps one store per organisation, so the staff
 * card and the customer page see the same documents, tasks and questions, and every flow
 * (sign, unlock billing, push an offer, place fields, send) changes that store the way the
 * design says the backend does. Responses go through the contract schemas in client.ts.
 *
 * State lives in sessionStorage so a reload keeps it; `?fixtures=reset` starts over. Any
 * customer org id the dashboard routes to maps onto the demo store, which is what lets
 * the page run inside a real signed-in shell.
 */

type Out<S extends z.ZodType> = z.output<S>;
type Billing = Out<typeof BillingDetails>;
type Event = Out<typeof TimelineEvent>;
type FieldInput = z.input<typeof DocumentFieldInput>;

type StoredTask = TaskT;

interface Store {
	id: string;
	name: string;
	stage: "prospect" | "customer" | "churned" | null;
	created_at: string;
	docs: DocumentDetailT[];
	tasks: StoredTask[];
	tickets: TicketT[];
	billing: Billing;
	timeline: Event[];
	needs_form: Out<typeof AccountCard>["needs_form"];
	demo: unknown;
	members: Out<typeof AccountCard>["members"];
	needs_form_reference: string | null;
	/** Uploaded PDFs, base64. */
	uploads: Record<string, string>;
	/** Tasks given with a draft, created when it is sent. */
	pendingTasks: Record<string, { title: string; body: string | null }>;
	/** Signature images and confirmation texts, for stamping the signed PDF. */
	signatures: Record<string, { png: string; confirmation: string }>;
	/** The data room: who is in it and what they do (fixtureRoom.ts). */
	room?: room.RoomState;
	billingInvites?: Record<
		string,
		NonNullable<DocumentDetailT["billing_invitation"]>
	>;
}

/** The room of an organisation; stores saved before the room existed get the seed. */
const roomOf = (s: Store): room.RoomState => {
	s.room ??= room.seedRoom();
	return s.room;
};

/** What a room member reads of the account: the offer and the DPA, never a draft. */
const inRoom = (d: Pick<DocumentDetailT, "kind" | "status">) =>
	(d.kind === "offer" || d.kind === "dpa") &&
	d.status !== "draft" &&
	d.status !== "void";

/** The customer routes a room member reaches; every other account route answers 403. */
const ROOM_MEMBER_ROUTES = new Set<RouteName>([
	"accountPage",
	"readDocument",
	"viewDocument",
	"roomPage",
	"addRoomPerson",
	"removeRoomPerson",
	"answerRoomLabels",
]);

const KEY = "echo.accounts.fixtures.v3";
const DEMO = fx.accountPage.organisation.id;
const now = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const addDays = (iso: string, days: number) =>
	new Date(new Date(iso).getTime() + days * 86_400_000).toISOString();
const today = () => now().slice(0, 10);

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function demoStore(): Store {
	const offer = clone(fx.offerDetail);
	// The illustrative dates in the contract are fixed. Start a live demo with an open offer.
	offer.valid_until = addDays(now(), 14).slice(0, 10);
	const dpa = clone(fx.signedDpaDetail);
	const invoiceSummary = fx.accountPage.documents.find(
		(d) => d.kind === "invoice",
	);
	const invoice: DocumentDetailT = {
		...(clone(invoiceSummary) as DocumentSummaryT),
		access: "member",
		awaiting_signatures: [],
		body: null,
		confirmation: null,
		content: null,
		customer_email: null,
		customer_links: null,
		fields: [],
		legal: [],
		lines: null,
		page_count: 1,
		prefill: { address: null, organisation: null, po_number: null },
		sha256: null,
		signature: null,
		signatures: [],
		signing_note: null,
		staff_url: null,
	};
	const tasks: StoredTask[] = fx.accountPage.tasks.map((t) => clone(t));
	return {
		billing: clone(fx.accountPage.billing),
		created_at: fx.accountCard.organisation.created_at ?? now(),
		demo: clone(fx.accountCard.demo),
		docs: [offer, invoice, dpa],
		id: DEMO,
		members: clone(fx.accountCard.members),
		name: fx.accountPage.organisation.name,
		needs_form: clone(fx.accountCard.needs_form),
		needs_form_reference: fx.accountPage.needs_form_reference,
		pendingTasks: {},
		signatures: {},
		stage: fx.accountPage.organisation.account_stage,
		tasks,
		tickets: clone(fx.accountPage.tickets),
		timeline: clone(fx.accountCard.timeline),
		uploads: {},
	};
}

/** A few more rows so the staff list reads like a list; each opens its own card. */
function otherStores(): Store[] {
	const rows: [string, string, Store["stage"], string][] = [
		[
			"0199a2c0-0000-7000-8000-000000000001",
			"Example Water Board (sample)",
			"prospect",
			"2026-09-24T10:00:00.000Z",
		],
		[
			"0199a2c0-0000-7000-8000-000000000002",
			"Provincie Proefland",
			"customer",
			"2026-06-02T09:30:00.000Z",
		],
		[
			"0199a2c0-0000-7000-8000-000000000003",
			"Stichting Buurtkracht Demo",
			"churned",
			"2025-11-12T14:00:00.000Z",
		],
		// A free tier signup: an organisation with no account side yet.
		[
			"0199a2c0-0000-7000-8000-000000000004",
			"Stichting Vrije Proef",
			null,
			"2026-08-30T12:00:00.000Z",
		],
	];
	return rows.map(([id, name, stage, created]) => ({
		billing: { ...clone(fx.accountPage.billing), billing_email: null },
		created_at: created,
		demo: null,
		docs: [],
		id,
		members:
			stage === null
				? [
						{
							app_user_id: uuid(),
							email: "info@vrijeproef.example",
							name: "Joost",
							role: "owner",
							since: created,
						},
					]
				: [],
		name,
		needs_form: null,
		needs_form_reference: null,
		pendingTasks: {},
		signatures: {},
		stage,
		tasks: [],
		tickets: [],
		timeline: [
			{
				actor: "staff",
				actor_name: null,
				actor_user_id: null,
				created_at: created,
				detail: { stage },
				id: uuid(),
				subject_id: null,
				subject_type: null,
				type: "account.created",
			},
		],
		uploads: {},
	}));
}

let stores: Record<string, Store> | null = null;

function load(): Record<string, Store> {
	if (stores) return stores;
	try {
		if (
			new URLSearchParams(window.location.search).get("fixtures") === "reset"
		) {
			sessionStorage.removeItem(KEY);
		}
		const raw = sessionStorage.getItem(KEY);
		if (raw) stores = JSON.parse(raw) as Record<string, Store>;
	} catch {
		stores = null;
	}
	if (!stores) {
		stores = {};
		for (const s of [demoStore(), ...otherStores()]) stores[s.id] = s;
	}
	return stores;
}

function save() {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(stores));
		// Demos not loaded yet are left alone, so the earlier demo is seeded when they are.
		if (demos) sessionStorage.setItem(DEMOS_KEY, JSON.stringify(demos));
	} catch {
		// Private windows and full storage: the state then lasts until the next reload.
	}
}

// ── demos ──────────────────────────────────────────────────────────────

const DEMOS_KEY = "echo.accounts.fixtures.demos.v2";
/** `?fixtures_orgs=2` makes the signed-in customer an admin of two orgs with tasks. */
const ORGS_KEY = "echo.accounts.fixtures.orgs";
const STEP_MS = 1400;
const STEPS = [
	"fetch",
	"research",
	"author",
	"seed",
	"extract",
	"review",
] as const;

interface FixtureDemo extends DemoStatusT {
	/** A website URL with "fail" in it fails the author step once, to show a retry. */
	failOnce: boolean;
	offer: Record<string, unknown> | null;
}
let demos: Record<string, FixtureDemo> | null = null;

/**
 * A contact in five organisations with long names, to see the choice wrap on a phone:
 * kim@example-many.example. Built from the two-organisation answer's shapes; the last one
 * is the Water Board, a prospect, as the API puts prospects last.
 */
const CHECK_FIVE: DemoCheckT = {
	contact: {
		has_account: true,
		name: "Kim Example",
		organisations: [
			{
				account_stage: "customer",
				id: "0199a2c0-0000-7000-8000-0000000000f1",
				name: "Gemeente Súdwest-Fryslân, afdeling Participatie en Dienstverlening",
				role: "admin",
			},
			{
				account_stage: "customer",
				id: "0199a2c0-0000-7000-8000-0000000000f2",
				name: "Hoogheemraadschap van Schieland en de Krimpenerwaard",
				role: "member",
			},
			{
				account_stage: null,
				id: "0199a2c0-0000-7000-8000-0000000000f3",
				name: "Jongerenparticipatieadviesraad Westerkwartier",
				role: "owner",
			},
			{
				account_stage: null,
				id: "0199a2c0-0000-7000-8000-0000000000f4",
				name: "Stichting Samenwerkende Wijkcentra Zuidoost-Brabant en Omstreken",
				role: "billing",
			},
			...(fx.demoCheckTwoOrganisations.contact?.organisations ?? []).filter(
				(o) => o.account_stage === "prospect",
			),
		],
	},
	demos: [],
	organisations_named: [],
};

/** The check's answer per magic address (see the checkDemo handler). */
const CHECKS: [string, DemoCheckT][] = [
	["robin@example-town.example", fx.demoCheckCustomer],
	["jules@example-water.example", fx.demoCheckTwoOrganisations],
	["kim@example-many.example", CHECK_FIVE],
	// Robin's organisation again, under a 50-character address, to see one wrap on a phone.
	["wijkteam.participatie@example-town-council.example", fx.demoCheckCustomer],
	// Robin's organisation again, for demos whose publish is refused (PUBLISH_REFUSALS).
	["robin.left@example-town.example", fx.demoCheckCustomer],
	["robin.gone@example-town.example", fx.demoCheckCustomer],
];

/**
 * Publishing with the email on checks the organisation and the contact again on the
 * server. A demo placed in an organisation for one of these contacts is refused there, as
 * if the contact left the organisation or the organisation was deleted since the build.
 */
const PUBLISH_REFUSALS: Record<
	string,
	{ code: string; detail: string; demoId: string }
> = {
	"robin.gone@example-town.example": {
		code: "demo.organisation_deleted",
		demoId: "0199a2c0-0000-7000-8000-0000000000d2",
		detail:
			"The organisation chosen for this demo was deleted after the demo was built, so the demo was not published. Restore it and publish again, or publish with the email off.",
	},
	"robin.left@example-town.example": {
		code: "demo.contact_not_in_organisation",
		demoId: "0199a2c0-0000-7000-8000-0000000000d1",
		detail:
			"The contact is no longer a member of the organisation chosen for this demo, so the demo was not published. Add them back and publish again, or publish with the email off.",
	},
};

/** A finished draft in Robin's organisation for each refusal, so the harness opens one. */
function refusedDrafts(): Record<string, FixtureDemo> {
	return Object.fromEntries(
		Object.entries(PUBLISH_REFUSALS).map(([email, { demoId }]) => [
			demoId,
			{
				...clone(fx.demoDraftInOrganisation),
				contact_email: email,
				failOnce: false,
				id: demoId,
				offer: null,
				org_id: fx.demoDraftInOrganisation.existing_organisation?.id ?? null,
				sign_in: true,
			},
		]),
	);
}

/** Jules's earlier demo, which the check names, so its "Open the demo" link opens a page. */
function earlierDemos(): Record<string, FixtureDemo> {
	const earlier = fx.demoCheckTwoOrganisations.demos[0];
	if (!earlier) return refusedDrafts();
	return {
		...refusedDrafts(),
		[earlier.id]: {
			...clone(fx.demoPublished),
			contact_email: earlier.contact_email,
			created_at: earlier.created_at,
			failOnce: false,
			id: earlier.id,
			offer: null,
			offer_document_id: null,
			org_id: "0199a2c0-0000-7000-8000-000000000001",
			organisation_name: earlier.organisation_name,
			slug: "example-water-board-sample",
		},
	};
}

function loadDemos(): Record<string, FixtureDemo> {
	if (demos) return demos;
	try {
		if (
			new URLSearchParams(window.location.search).get("fixtures") === "reset"
		) {
			sessionStorage.removeItem(DEMOS_KEY);
		}
		const stored = sessionStorage.getItem(DEMOS_KEY);
		demos = stored ? JSON.parse(stored) : earlierDemos();
	} catch {
		demos = earlierDemos();
	}
	return demos ?? {};
}

function twoOrgs(): boolean {
	try {
		const flag = new URLSearchParams(window.location.search).get(
			"fixtures_orgs",
		);
		if (flag) sessionStorage.setItem(ORGS_KEY, flag);
		return sessionStorage.getItem(ORGS_KEY) === "2";
	} catch {
		return false;
	}
}

/**
 * Moves a queued or running demo on by the time passed, one step every STEP_MS. The seed
 * step creates the organisation (a prospect with the contact as admin) and, when asked,
 * the offer as a draft, as the backend does.
 */
async function advance(d: FixtureDemo) {
	if (d.status !== "running" && d.status !== "queued") return;
	d.status = "running";
	const t = Date.now();
	for (const step of d.steps) {
		if (step.status === "done") continue;
		if (step.status === "failed") return;
		if (step.status === "pending") {
			step.status = "running";
			step.started_at = new Date(t).toISOString();
			return;
		}
		if (t - new Date(step.started_at ?? t).getTime() < STEP_MS) return;
		if (step.name === "author" && d.failOnce) {
			d.failOnce = false;
			step.status = "failed";
			step.error =
				fx.demoFailed.steps.find((x) => x.status === "failed")?.error ??
				"Failed";
			step.finished_at = new Date(t).toISOString();
			d.status = "failed";
			return;
		}
		step.status = "done";
		step.finished_at = new Date(t).toISOString();
		if (step.name === "author") d.conversations = 6;
		if (step.name === "research")
			d.research = (
				d.existing_organisation ? fx.demoDraftInOrganisation : fx.demoDraft
			).research;
		if (step.name === "seed") await seedOrg(d);
	}
	d.status = "draft";
	const shape = d.existing_organisation
		? fx.demoDraftInOrganisation
		: fx.demoDraft;
	d.links = {
		...shape.links,
		account: `/api/v2/admin/accounts/${d.org_id}`,
		continue_url: d.existing_organisation
			? shape.links.continue_url
			: `/login?next=${encodeURIComponent(`/o/${d.org_id}/account`)}`,
		projects: shape.links.projects.map((l) => ({
			...l,
			language: d.language,
		})),
		public: shape.links.public.map((l) => ({
			...l,
			language: d.language,
			live: false,
		})),
	};
}

async function seedOrg(d: FixtureDemo) {
	if (d.existing_organisation)
		return seedInOrganisation(d, d.existing_organisation);
	const org = uuid();
	const created = now();
	const base = otherStores()[0] as Store;
	const store: Store = {
		...base,
		created_at: created,
		demo: { slug: d.slug },
		id: org,
		members: [
			{
				app_user_id: uuid(),
				email: d.contact_email,
				name: null,
				role: "admin",
				since: created,
			},
		],
		name: d.organisation_name,
		stage: "prospect",
		timeline: [],
	};
	load()[org] = store;
	event(store, "account.created", "staff", {}, { stage: "prospect" });
	event(store, "demo.seeded", "staff", {}, { slug: d.slug });
	d.org_id = org;
	if (d.offer) {
		const res = (await handle(
			"pushOffer",
			{ orgId: org },
			{
				...d.offer,
				currency: "EUR",
				offer_name: d.organisation_name,
				send: false,
			},
		)) as { document: { id: string } };
		d.offer_document_id = res.document.id;
	}
}

/**
 * A demo in an organisation the contact already works in: no new organisation, stage or
 * tasks; the demo gets a workspace of its own there, hidden until it is published. The
 * long-named organisations of CHECK_FIVE get a store here, so their card opens.
 */
function seedInOrganisation(
	d: FixtureDemo,
	organisation: { id: string; name: string },
) {
	const stores = load();
	if (!stores[organisation.id]) {
		const ref = CHECKS.flatMap(([, c]) => c.contact?.organisations ?? []).find(
			(o) => o.id === organisation.id,
		);
		stores[organisation.id] = {
			...(otherStores()[0] as Store),
			id: organisation.id,
			name: organisation.name,
			stage: ref?.account_stage ?? null,
			timeline: [],
		};
	}
	event(
		stores[organisation.id] as Store,
		"demo.seeded",
		"staff",
		{},
		{ slug: d.slug },
	);
	d.org_id = organisation.id;
}

/** Unknown org ids are the signed-in customer's own org in the dev shell: the demo. */
const storeFor = (orgId: string): Store =>
	load()[orgId] ?? (load()[DEMO] as Store);

const notFound = () => new AccountsApiError(404, "Not found");
const invalid = (field: string, msg: string) =>
	new AccountsApiError(422, msg, { [field]: msg });

const customerBase = (orgId: string) => `/api/v2/orgs/${orgId}/account`;
const staffBase = (orgId: string) => `/api/v2/admin/accounts/${orgId}`;

function withUrls(
	doc: DocumentDetailT,
	base: string,
	access: DocumentDetailT["access"],
): DocumentDetailT {
	const orgId = base.split("/").pop() as string;
	const toTheCustomer =
		access === "staff" && doc.status === "sent" && awaitingSigner(doc);
	const origin = window.location.origin;
	const links = {
		document: `${origin}/o/${orgId}/account/documents/${doc.id}/sign`,
		sign_in: `${origin}/login?next=${encodeURIComponent(`/o/${orgId}/account`)}`,
	};
	return {
		...doc,
		access,
		...(access === "staff" &&
			doc.kind === "offer" &&
			doc.status === "draft" &&
			doc.sha256 && { draft_review_id: doc.sha256 }),
		...(access === "staff" &&
			!doc.signature &&
			["sent", "viewed"].includes(doc.status) &&
			expiredOffer(doc) && { signing_state: "expired" as const }),
		customer_email: toTheCustomer ? customerEmail(orgId, doc, links) : null,
		customer_links: toTheCustomer ? links : null,
		file_url: `${base}/documents/${doc.id}/file`,
		// The fixtures' person runs the account (or is staff), so may always save the PDF.
		may_download: true,
		// Naming who signs is an owner's or admin's, on the customer side (asActor): never
		// staff, the named signer or a room member, as the server's documentSummary.
		may_name_signer: false,
		signed_pdf_url:
			doc.status === "signed" ? `${base}/documents/${doc.id}/signed.pdf` : null,
		staff_url:
			access === "staff"
				? `${base.replace(/^\/api\/v2/, "")}/documents/${doc.id}`
				: null,
	};
}

/** The email the platform words for a sent offer, in the two languages the fixtures speak. */
function customerEmail(
	orgId: string,
	doc: DocumentDetailT,
	links: { document: string; sign_in: string },
): DocumentDetailT["customer_email"] {
	const contact = storeFor(orgId).members.find(
		(m) => m.email && ["owner", "admin", "billing"].includes(m.role),
	);
	if (!contact?.email) return null;
	const nl = doc.language === "nl";
	const offer = doc.reference
		? `"${doc.title}" (${doc.reference})`
		: `"${doc.title}"`;
	const until = doc.valid_until
		? new Intl.DateTimeFormat(nl ? "nl-NL" : "en-GB", {
				dateStyle: "long",
				timeZone: "UTC",
			}).format(new Date(`${doc.valid_until.slice(0, 10)}T12:00:00Z`))
		: null;
	const paragraphs = nl
		? [
				contact.name ? `Hallo ${contact.name},` : "Hallo,",
				doc.signer
					? `Open ${offer} om te zien wie kan ondertekenen.\n${links.document}`
					: `De offerte ${offer} staat klaar om te lezen en te ondertekenen:\n${links.document}`,
				`Je logt in met je e-mailadres en een eenmalige code. Log hier in:\n${links.sign_in}`,
				until ? `De offerte is geldig tot ${until}.` : null,
				"Met vriendelijke groet,\nSam",
			]
		: [
				contact.name ? `Hello ${contact.name},` : "Hello,",
				doc.signer
					? `Open ${offer} to see who can sign.\n${links.document}`
					: `The offer ${offer} is ready to review and sign:\n${links.document}`,
				`You sign in with your email address and a one-time code. Sign in here:\n${links.sign_in}`,
				until ? `The offer is valid until ${until}.` : null,
				"Kind regards,\nSam",
			];
	return {
		body: paragraphs.filter((p) => p !== null).join("\n\n"),
		subject: nl
			? `Je offerte van dembrane: ${doc.title}`
			: `Your offer from dembrane: ${doc.title}`,
		to: contact.email,
	};
}

function pendingDpa(s: Store, offerId: string) {
	const doc = dpaOf(s, offerId);
	return doc && awaitingSigner(doc) ? doc : null;
}

function signingState(
	d: DocumentDetailT,
	s: Store,
	accountEmail?: string,
): DocumentSummaryT["signing_state"] {
	if (!d.requires_signature || !["sent", "viewed"].includes(d.status))
		return undefined;
	if (expiredOffer(d)) return "expired";
	if (d.signature) return "waiting";
	if (d.signer)
		return d.signer.email.toLowerCase() ===
			(accountEmail?.toLowerCase() ?? room.actorEmail())
			? "ready"
			: "assigned";
	return accountEmail || room.roomAccess(roomOf(s)) === "account"
		? "ready"
		: "read_only";
}

/** A document as the fixture actor reads it: naming a signer is for owners and admins. */
function asActor(
	d: DocumentDetailT,
	s: Store,
	accountEmail?: string,
): DocumentDetailT {
	const linked = d.kind === "offer" ? pendingDpa(s, d.id) : null;
	return {
		...d,
		...(d.kind === "offer" && { pending_dpa_id: linked?.id ?? null }),
		may_name_signer: room.mayNameSigner(roomOf(s)) && awaitingSigner(d),
		signing_state: signingState(d, s, accountEmail),
	};
}

/** A document as a room member reads it: nothing to fill in or confirm, no billing details. */
function asRoom(d: DocumentDetailT, s: Store): DocumentDetailT {
	return {
		...asActor(d, s),
		access: "room",
		confirmation: null,
		fields: [],
		may_download: d.signed_pdf_url !== null,
		may_name_signer: false,
		prefill: { address: null, organisation: null, po_number: null },
		signature: d.signature && {
			...d.signature,
			address: null,
			values: {},
			vat_number: null,
		},
	};
}

function summary(doc: DocumentDetailT): DocumentSummaryT {
	const {
		body: _b,
		content: _c,
		lines: _l,
		sha256: _s,
		page_count: _p,
		fields: _f,
		legal: _lg,
		signing_note: _n,
		confirmation: _cf,
		signature: _sg,
		access: _a,
		staff_url: _su,
		customer_email: _ce,
		customer_links: _cl,
		...rest
	} = doc;
	return rest;
}

type OfferItems = NonNullable<DocumentDetailT["content"]>["items"];

/** An offer's lines with their totals, as the API prices them. */
function priced(raw: unknown) {
	const items = raw as OfferItems;
	const lines = items.map((it) => {
		// A quantity may be 1.5: counted in hundredths, rounded to the cent half up.
		const net = Math.round(
			(Math.round(it.quantity * 100) * it.unit_price_cents) / 100,
		);
		const vat = Math.round((net * it.vat_rate_bps) / 10_000);
		return { ...it, net_cents: net, total_cents: net + vat, vat_cents: vat };
	});
	// Optional and included lines are shown, never counted.
	const counted = lines.filter((l) => !l.kind);
	return {
		items,
		lines,
		subtotal: counted.reduce((a, l) => a + l.net_cents, 0),
		vat: counted.reduce((a, l) => a + l.vat_cents, 0),
	};
}

type OfferContentT = NonNullable<DocumentDetailT["content"]>;

/** The VAT treatment, amendments, processing terms, reference, payer and invoice plan an offer request carries. */
function offerTerms(body: Record<string, unknown>): Partial<OfferContentT> {
	const amendments = (body.amendments ?? []) as OfferContentT["amendments"];
	return {
		vat_treatment:
			(body.vat_treatment as OfferContentT["vat_treatment"]) ?? "standard",
		...(amendments?.length && { amendments }),
		...(typeof body.processing_terms === "string" &&
			body.processing_terms && { processing_terms: body.processing_terms }),
		...(typeof body.customer_reference === "string" &&
			body.customer_reference && {
				customer_reference: body.customer_reference,
			}),
		...(body.bill_to && typeof body.bill_to === "object"
			? { bill_to: body.bill_to as OfferContentT["bill_to"] }
			: {}),
		...(body.invoice_plan && typeof body.invoice_plan === "object"
			? { invoice_plan: body.invoice_plan as OfferContentT["invoice_plan"] }
			: {}),
		...(body.no_charge === true && { no_charge: true as const }),
		...(body.dembrane_signs_offer === true && {
			dembrane_signs_offer: true as const,
		}),
		...(body.dembrane_signer && typeof body.dembrane_signer === "object"
			? {
					dembrane_signer:
						body.dembrane_signer as OfferContentT["dembrane_signer"],
				}
			: {}),
	};
}

/** The locked billing details step that comes with a sent offer, named after it. */
function billingStepFor(s: Store, d: DocumentDetailT) {
	// Another party pays, or nobody does: nobody asks the customer for billing details.
	if (d.content?.bill_to || d.content?.no_charge) return;
	const billing = s.tasks.find(
		(x) => x.kind === "billing_details" && x.status === "locked",
	);
	if (billing) {
		billing.locked_until_document_id = d.id;
		billing.locked_until_title = d.title;
	} else if (!s.tasks.some((x) => x.kind === "billing_details")) {
		openTask(s, {
			body:
				d.language === "nl"
					? "Aan wie we factureren. Deze stap opent zodra de offerte is ondertekend."
					: "Who we invoice. This step opens once the offer is signed.",
			code: "billing_details",
			document_id: null,
			due_on: null,
			kind: "billing_details",
			locked: true,
			locked_until: d.id,
			reminder_interval_days: null,
			status: "locked",
			title: d.language === "nl" ? "Factuurgegevens" : "Billing details",
		});
	}
}

const TASK_ORDER: Record<TaskT["status"], number> = {
	changes_requested: 1,
	done: 4,
	locked: 2,
	open: 0,
	submitted: 3,
	withdrawn: 5,
};

const publicTask = (t: StoredTask): TaskT => t;

const event = (
	s: Store,
	type: string,
	actor: Event["actor"],
	subject: { type?: string; id?: string } = {},
	detail: unknown = null,
) => {
	s.timeline.unshift({
		actor,
		actor_name: actor === "staff" ? "Pauline" : null,
		actor_user_id: null,
		created_at: now(),
		detail,
		id: uuid(),
		subject_id: subject.id ?? null,
		subject_type: subject.type ?? null,
		type,
	});
};

/** The demo's reading of the deal stage, as the backend derives it from the same facts. */
function dealStageOf(s: Store): Out<typeof AccountListItem>["deal_stage"] {
	const offer = s.docs.find((d) => d.kind === "offer" && d.status !== "void");
	if (!offer) return s.stage === null ? null : "in_progress";
	if (offer.status === "draft") return "offer_drafted";
	if (offer.status === "declined") return "lost";
	const waiting = s.docs.some(
		(d) => d.kind === "dpa" && (d.status === "sent" || d.status === "viewed"),
	);
	if (offer.status !== "signed" || !s.billing.billing_email || waiting)
		return "offer_sent";
	const invoices = s.docs.filter((d) => d.kind === "invoice" && d.invoice);
	if (!invoices.length) return "offer_accepted";
	return invoices.every((d) => d.invoice?.status === "paid")
		? "paid"
		: "invoice_sent";
}

/** The dates behind the demo's stage, as the backend reads them from the same facts. */
function milestonesOf(s: Store): Out<typeof AccountListItem>["milestones"] {
	const offer = s.docs.find((d) => d.kind === "offer" && d.status !== "void");
	const signed = offer?.status === "signed" ? offer.signed_at : null;
	const dpas = s.docs.filter((d) => d.kind === "dpa" && d.status !== "void");
	const invoice = s.docs.find((d) => d.kind === "invoice" && d.invoice);
	return {
		billing_details: s.billing.billing_email ? s.created_at : null,
		documents_signed:
			signed && dpas.every((d) => d.status === "signed")
				? ([signed, ...dpas.map((d) => d.signed_at)].sort().at(-1) ?? null)
				: null,
		invoice_sent: signed && invoice ? (invoice.sent_at ?? null) : null,
		offer_drafted: offer ? (offer.sent_at ?? s.created_at) : null,
		offer_sent: offer && offer.status !== "draft" ? offer.sent_at : null,
		signed,
	};
}

function listItem(s: Store): Out<typeof AccountListItem> {
	return {
		created_at: s.created_at,
		deal_stage: dealStageOf(s),
		id: s.id,
		milestones: milestonesOf(s),
		name: s.name,
		open_tasks: s.tasks.filter(
			(t) => t.status === "open" || t.status === "changes_requested",
		).length,
		open_tickets: s.tickets.filter((t) => t.status !== "resolved").length,
		overdue_invoices: s.docs.filter((d) => d.invoice?.status === "overdue")
			.length,
		stage: s.stage,
		unsigned_documents: s.docs.filter(
			(d) =>
				d.requires_signature && (d.status === "sent" || d.status === "viewed"),
		).length,
		waiting_on_us: s.tasks.filter((t) => t.status === "submitted").length,
	};
}

function card(s: Store) {
	const base = staffBase(s.id);
	return {
		account_manager: null,
		billing: s.billing,
		dembrane_signer: clone(fx.accountCard.dembrane_signer),
		demo: s.demo,
		documents: s.docs.map((d) => summary(withUrls(d, base, "staff"))),
		// The fixture account asks for no invoice, so nothing waits.
		invoice_waits: [],
		members: s.members,
		needs_form: s.needs_form,
		open_tickets: s.tickets.filter((t) => t.status !== "resolved").length,
		organisation: {
			account_stage: s.stage,
			created_at: s.created_at,
			deal_stage: dealStageOf(s),
			id: s.id,
			milestones: milestonesOf(s),
			name: s.name,
		},
		pending_invites: [],
		tasks: s.tasks.map(publicTask),
		tickets: s.tickets.map((t) => ({
			...t,
			messages: [],
			summary_only: true as const,
		})),
		timeline: s.timeline,
		total_tickets: s.tickets.length,
		usage: {
			projects: s.id === DEMO ? 2 : 0,
			workspaces: s.id === DEMO ? 1 : 0,
		},
	};
}

const OFFER_LABELS = {
	en: [
		"Name",
		"Organisation",
		"Address",
		"VAT number",
		"Role",
		"Date of signing",
		"Signature",
	],
	nl: [
		"Naam",
		"Organisatie",
		"Adres",
		"Btw-nummer",
		"Functie",
		"Datum van ondertekening",
		"Handtekening",
	],
};

function offerFields(language: "en" | "nl") {
	const kinds = [
		"name",
		"text",
		"text",
		"text",
		"role",
		"date",
		"signature",
	] as const;
	const keys = [
		null,
		"organisation",
		"address",
		"vat_number",
		null,
		null,
		null,
	];
	return kinds.map((kind, i) => ({
		height: kind === "signature" ? 0.06 : 0.022,
		id: uuid(),
		key: keys[i] ?? null,
		kind,
		label: OFFER_LABELS[language][i] as string,
		page: 2,
		required: keys[i] !== "vat_number",
		signer_role: "signer" as const,
		sort: i,
		width: kind === "signature" ? 0.3 : 0.45,
		x: 0.36,
		y: [0.412, 0.438, 0.464, 0.49, 0.516, 0.542, 0.568][i] as number,
	}));
}

const randomHex = () =>
	Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
	return Array.from(new Uint8Array(digest), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
}

/**
 * The confirmation sentence as the server builds it: {role} only when the document has a
 * role field, {organisation} only when a text field is keyed "organisation" (otherwise the
 * organisation's own name is written in), {name} always.
 */
function confirmationFor(
	language: "en" | "nl",
	title: string,
	reference: string,
	sha: string,
	withDpa: boolean,
	fields: readonly { kind: string; key: string | null }[],
	orgName: string,
) {
	const role = fields.some((f) => f.kind === "role") ? ", {role}" : "";
	const org = fields.some((f) => f.kind === "text" && f.key === "organisation")
		? "{organisation}"
		: orgName;
	if (language === "nl") {
		const base = `Ik, {name}${role}, bevestig dat ik namens ${org} mag tekenen, en ik onderteken "${title}" (${reference}) zoals aan mij getoond, SHA-256 ${sha}.`;
		return withDpa
			? {
					dpa_authorised: `${base} Ik ben ook bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan.`,
					dpa_not_authorised: `${base} Ik ben niet bevoegd om namens deze organisatie verwerkingsafspraken aan te gaan; de verwerkersovereenkomst wordt apart ondertekend.`,
				}
			: { dpa_authorised: base, dpa_not_authorised: null };
	}
	const base = `I, {name}${role}, confirm that I may sign on behalf of ${org}, and I sign "${title}" (${reference}) as shown to me, SHA-256 ${sha}.`;
	return withDpa
		? {
				dpa_authorised: `${base} I am also authorised to agree to data processing on behalf of this organisation.`,
				dpa_not_authorised: `${base} I am not authorised to agree to data processing on behalf of this organisation; the data processing agreement will be signed separately.`,
			}
		: { dpa_authorised: base, dpa_not_authorised: null };
}

const fillConfirmation = (
	template: string,
	doc: DocumentDetailT,
	values: Record<string, string | boolean>,
) => {
	const byKind = (kind: string, key?: string) => {
		const f = doc.fields.find(
			(x) => x.kind === kind && (key === undefined || x.key === key),
		);
		const v = f ? values[f.id] : undefined;
		return typeof v === "string" ? v : "";
	};
	return template
		.split("{name}")
		.join(byKind("name"))
		.split("{role}")
		.join(byKind("role"))
		.split("{organisation}")
		.join(byKind("text", "organisation"));
};

function openTask(
	s: Store,
	t: Omit<
		StoredTask,
		| "code"
		| "params"
		| "locked_until_document_id"
		| "locked_until_title"
		| "id"
		| "opened_at"
		| "next_reminder_at"
		| "reminders_sent"
		| "response_text"
		| "response_file_name"
		| "submitted_at"
		| "review_note"
		| "reviewed_at"
	> & {
		locked_until: string | null;
		/** Tasks echo makes itself carry a code and params instead of text. */
		code?: TaskT["code"];
		params?: Record<string, string> | null;
	},
): StoredTask {
	const opened = t.locked ? null : now();
	const { locked_until, code = null, params = null, ...rest } = t;
	const task: StoredTask = {
		...rest,
		body: code ? null : rest.body,
		code,
		id: uuid(),
		locked_until_document_id: t.locked ? locked_until : null,
		locked_until_title: t.locked
			? (s.docs.find((d) => d.id === locked_until)?.title ?? null)
			: null,
		next_reminder_at: opened
			? addDays(opened, t.reminder_interval_days ?? 7)
			: null,
		opened_at: opened,
		params,
		reminders_sent: 0,
		response_file_name: null,
		response_text: null,
		review_note: null,
		reviewed_at: null,
		submitted_at: null,
		title: code ? null : rest.title,
	};
	s.tasks.push(task);
	return task;
}

/** How echo's coded tasks name an offer: by its kind and number. */
function offerParams(doc: DocumentDetailT): Record<string, string> {
	return {
		document_title: doc.title,
		...(doc.kind === "offer" && doc.content
			? { offer_template: doc.content.template }
			: {}),
		...(doc.kind === "offer" && doc.reference
			? { offer_reference: doc.reference }
			: {}),
	};
}

function signTaskFor(
	s: Store,
	doc: DocumentDetailT,
	title: string,
	body: string | null,
) {
	// Offers and DPAs get the coded task echo makes; other documents keep the staff text.
	const code =
		doc.kind === "offer"
			? "sign_offer"
			: doc.kind === "dpa"
				? "sign_dpa"
				: null;
	return openTask(s, {
		body,
		code,
		document_id: doc.id,
		due_on: null,
		kind: "sign",
		locked: false,
		locked_until: null,
		params: code ? offerParams(doc) : null,
		reminder_interval_days: null,
		status: "open",
		title,
	});
}

/**
 * The DPA as a document of its own, for someone who may agree to data processing: made
 * once per offer, when the signer may not or the customer said so up front.
 */
function separateDpaFor(s: Store, d: DocumentDetailT, signedAt: string) {
	const made = dpaOf(s, d.id);
	if (made) return made;
	const dpa: DocumentDetailT = {
		...clone(fx.signedDpaDetail),
		declined_at: null,
		fields: fx.signedDpaDetail.fields.map((f) => ({
			...f,
			id: uuid(),
		})),
		id: uuid(),
		sent_at: signedAt,
		sha256: randomHex(),
		signature: null,
		signed_at: null,
		signer: null,
		status: "sent",
		viewed_at: null,
	};
	dpa.confirmation = confirmationFor(
		dpa.language,
		dpa.title,
		dpa.reference ?? "",
		dpa.sha256 ?? "",
		false,
		dpa.fields,
		s.name,
	);
	s.docs.unshift(dpa);
	const t = signTaskFor(
		s,
		dpa,
		d.language === "nl" ? "De DPA laten tekenen" : "Have the DPA signed",
		d.language === "nl"
			? "Iemand die namens jullie verwerkingsafspraken mag aangaan, tekent de DPA. Wijs diegene aan op het document."
			: "Someone who may agree to data processing for your organisation signs the DPA. Name them on the document.",
	);
	t.params = { ...(t.params ?? {}), offer_id: d.id };
	return dpa;
}

/** The first task on a sent offer: who signs it, and its DPA. */
function whoSignsFor(s: Store, d: DocumentDetailT) {
	return openTask(s, {
		body: null,
		code: "who_signs",
		document_id: d.id,
		due_on: null,
		kind: "generic",
		locked: false,
		locked_until: null,
		params: offerParams(d),
		reminder_interval_days: null,
		status: "open",
		title: null,
	});
}

/** The separate DPA made for an offer, if there is one. */
function dpaOf(s: Store, offerId: string) {
	const t = s.tasks.find(
		(x) => x.code === "sign_dpa" && x.params?.offer_id === offerId,
	);
	return t ? (s.docs.find((x) => x.id === t.document_id) ?? null) : null;
}

/** A document ready to sign gets its confirmation from the fields it was sent with. */
function seal(s: Store, d: DocumentDetailT) {
	d.confirmation = confirmationFor(
		d.language,
		d.title,
		d.reference ?? d.id.slice(0, 8),
		d.sha256 ?? "",
		false,
		d.fields,
		s.name,
	);
	d.signing_note ??=
		d.language === "nl"
			? "Met je handtekening wordt dit document deel van de overeenkomst."
			: "Your signature makes this document part of the agreement.";
}

const publicDemo = ({
	failOnce: _f,
	offer: _o,
	...d
}: FixtureDemo): DemoStatusT => d;

type Body = Record<string, unknown>;

/** Someone named to sign, as staff and customers give them (a draft's may lack a name). */
type Named = {
	email: string;
	name: string | null;
	role: string | null;
	expected_named_at?: string | null;
};

const expiredOffer = (d: DocumentDetailT) =>
	d.kind === "offer" && d.valid_until !== null && d.valid_until < today();
const awaitingSigner = (d: DocumentDetailT) =>
	d.requires_signature &&
	["sent", "viewed"].includes(d.status) &&
	!d.signature &&
	!expiredOffer(d);

function outsideGrant(s: Store, d: DocumentDetailT) {
	const email = d.signer?.email;
	if (
		!email ||
		!awaitingSigner(d) ||
		roomOf(s).members.some((m) => m.email === email)
	)
		return;
	const grant = s.billingInvites?.[email];
	return grant && Date.parse(grant.expires_at) > Date.now() ? grant : undefined;
}

function endAssignment(s: Store, d: DocumentDetailT, email = d.signer?.email) {
	if (!email) return;
	const r = roomOf(s);
	if (
		(d.kind === "offer" || d.kind === "dpa") &&
		r.signers[d.kind]?.document_id === d.id &&
		r.signers[d.kind]?.email === email
	)
		r.signers[d.kind] = null;
	if (
		s.billingInvites &&
		!s.docs.some((doc) => doc.signer?.email === email && awaitingSigner(doc))
	)
		delete s.billingInvites[email];
}

/** Deterministic for the synthetic harness only. Production links are signed on the server. */
export function fixtureSignerToken(id: string, namedAt: string | null) {
	return namedAt
		? `${id.replace(/-/g, "")}${Date.parse(namedAt).toString(36)}`
		: null;
}

/**
 * Names who signs a document, or changes who it is, as the server's setSigner does for
 * every path: the customer's route, their answer to "who signs", the staff route and an
 * offer sent with its signer. One signer per document; the room's list follows.
 */
function nameSignerIn(
	s: Store,
	d: DocumentDetailT,
	p: Named,
	actor: "customer" | "staff",
) {
	if (!awaitingSigner(d))
		throw new AccountsApiError(409, "This document is not open for signing.");
	const previous = d.signer;
	const email = p.email.trim().toLowerCase();
	if (
		p.expected_named_at !== undefined &&
		p.expected_named_at !== (previous?.named_at ?? null) &&
		!(
			previous?.email === email &&
			previous.name === p.name &&
			previous.role === p.role
		)
	)
		throw new AccountsApiError(409, "The assigned signer changed.");
	if (previous?.email === email && previous.named_at) {
		previous.name = p.name;
		previous.role = p.role;
		if (d.kind === "offer" || d.kind === "dpa")
			room.nameRoomSigner(roomOf(s), d.kind, {
				document_id: d.id,
				email,
				name: p.name,
			});
		return { signer: previous };
	}
	d.signer = {
		email,
		name: p.name,
		named_at: previous?.named_at
			? new Date(
					Math.max(Date.now(), Date.parse(previous.named_at) + 1),
				).toISOString()
			: now(),
		reminded_at: null,
		role: p.role ?? null,
	};
	if (d.kind === "offer" || d.kind === "dpa")
		room.nameRoomSigner(roomOf(s), d.kind, {
			document_id: d.id,
			email,
			name: p.name,
		});
	const replaced = previous && previous.email !== email;
	if (replaced) endAssignment(s, d, previous.email);
	if (
		!roomOf(s).members.some((m) => m.email === email) &&
		!outsideGrant(s, d)
	) {
		s.billingInvites ??= {};
		s.billingInvites[email] = { expires_at: addDays(now(), 30), id: uuid() };
	}
	event(
		s,
		replaced ? "document.signer_replaced" : "document.signer_named",
		actor,
		{ id: d.id, type: "document" },
		replaced ? { email, previous_email: previous.email } : { email },
	);
	return { signer: d.signer };
}

/** Takes a naming off, as the server's unsetSigner does: whoever runs the account signs. */
function unnameSignerIn(
	s: Store,
	d: DocumentDetailT,
	actor: "customer" | "staff",
) {
	const previous = d.signer;
	if (!previous) return;
	d.signer = null;
	endAssignment(s, d, previous.email);
	event(
		s,
		"document.signer_removed",
		actor,
		{ id: d.id, type: "document" },
		{ previous_email: previous.email, previous_name: previous.name },
	);
}

/** The customer's signer as a draft keeps it: named, not invited until it is sent. */
const draftSigner = (p: Named | null | undefined): DocumentDetailT["signer"] =>
	p
		? {
				email: p.email.trim().toLowerCase(),
				name: p.name,
				named_at: null,
				reminded_at: null,
				role: p.role ?? null,
			}
		: null;

/** One handler per contract route; the client parses whatever this returns. */
export async function handle(
	name: RouteName,
	params: Params,
	rawBody: unknown,
	query?: Record<string, string | number | undefined>,
	fileName?: string,
): Promise<unknown> {
	// A beat of latency so loading states are seen, as they will be against the API.
	await new Promise((r) => setTimeout(r, 120));
	const body = (rawBody ?? {}) as Body;
	const orgId = params.orgId ?? DEMO;
	const s = storeFor(orgId);
	const doc = () => {
		const d = s.docs.find((x) => x.id === params.docId);
		if (!d) throw notFound();
		return d;
	};
	const task = () => {
		const t = s.tasks.find((x) => x.id === params.taskId);
		if (!t) throw notFound();
		return t;
	};
	const ticket = () => {
		const t = s.tickets.find((x) => x.id === params.ticketId);
		if (!t) throw notFound();
		return t;
	};
	const cBase = customerBase(orgId);
	const sBase = staffBase(s.id);
	// The fixture actor's access, as the server checks it: a plain member reaches nothing of
	// the account, a room member only the room, the account page and the offer and the DPA.
	const route = ROUTES[name] as { permission?: string; signer?: boolean };
	const permission = route.permission;
	// The named signer reads and signs their document whatever their access to the
	// account, a room member included, as the server's documentFor does.
	const namedSigner = () => {
		if (!route.signer || !params.docId) return false;
		const d = s.docs.find((x) => x.id === params.docId);
		return (
			d !== undefined &&
			d.signer?.email.toLowerCase() === room.actorEmail() &&
			(awaitingSigner(d) ||
				(d.status === "signed" &&
					d.signature?.email.toLowerCase() === room.actorEmail()))
		);
	};
	const via = !permission?.startsWith("account:")
		? null
		: room.roomAccess(roomOf(s)) !== "account" && namedSigner()
			? ("signer" as const)
			: room.requireRoom(roomOf(s));
	if (via === "room") {
		if (!ROOM_MEMBER_ROUTES.has(name)) throw room.forbidden();
		if ((name === "readDocument" || name === "viewDocument") && !inRoom(doc()))
			throw room.forbidden();
	}
	const result = await (async (): Promise<unknown> => {
		switch (name) {
			case "checkDemo": {
				// The contact is keyed on the email typed:
				// robin@example-town.example: in one organisation, a customer.
				// jules@example-water.example: in two (a customer and a prospect), with an
				//   earlier demo.
				// kim@example-many.example: in five, with long names (CHECK_FIVE).
				// wijkteam.participatie@example-town-council.example: as Robin, with a long
				//   address.
				// robin.left@ and robin.gone@example-town.example: as Robin; publishing a
				//   demo for them with the email on is refused (PUBLISH_REFUSALS).
				// Any other address, such as new@example-harbour.example: no account.
				// Any address with "check-fails" in it: the check answers 503.
				// Earlier demos and organisations of the same name are looked up in the
				// fixture's own stores, as the API does: "Example Water Board (sample)" has
				// Jules's earlier demo and an organisation, "Stichting Vrije Proef" an
				// organisation.
				const email = String(body.contact_email ?? "").toLowerCase();
				if (email.includes("check-fails"))
					throw new AccountsApiError(503, "The check is unavailable.");
				const contact = !email
					? null
					: (CHECKS.find(([address]) => address === email)?.[1].contact ??
						fx.demoCheckNewContact.contact);
				const name = String(body.organisation_name ?? "")
					.trim()
					.toLowerCase();
				const theirs = new Set(contact?.organisations.map((o) => o.id));
				return {
					contact,
					demos: Object.values(loadDemos())
						.map((d) => ({
							contact_email: d.contact_email,
							created_at: d.created_at,
							id: d.id,
							organisation_name: d.organisation_name,
							same_contact:
								email !== "" && d.contact_email.toLowerCase() === email,
							same_organisation:
								name !== "" && d.organisation_name.toLowerCase() === name,
							status: d.status,
						}))
						.filter((d) => d.same_contact || d.same_organisation)
						.sort((a, b) => b.created_at.localeCompare(a.created_at))
						.slice(0, 5),
					organisations_named: name
						? Object.values(load())
								.filter(
									(o) => o.name.toLowerCase() === name && !theirs.has(o.id),
								)
								.map((o) => ({
									account_stage: o.stage,
									id: o.id,
									name: o.name,
								}))
						: [],
				};
			}
			case "createDemo": {
				const created = now();
				const chosen = body.org_id
					? CHECKS.flatMap(([, c]) => c.contact?.organisations ?? []).find(
							(o) => o.id === body.org_id,
						)
					: undefined;
				if (body.org_id && !chosen)
					throw new AccountsApiError(422, "Validation failed", {
						org_id: "The contact is not a member of this organisation.",
					});
				const d: FixtureDemo = {
					contact_email: String(body.contact_email),
					conversations: null,
					created_at: created,
					existing_organisation: chosen
						? { id: chosen.id, name: chosen.name }
						: null,
					failOnce: String(body.website_url).includes("fail"),
					id: uuid(),
					invited_at: null,
					language: body.language as "en" | "nl",
					links: {
						account: null,
						continue_url: null,
						projects: [],
						public: [],
					},
					offer: (body.offer as Record<string, unknown> | null) ?? null,
					offer_document_id: null,
					org_id: chosen?.id ?? null,
					organisation_name: String(body.organisation_name),
					published_at: null,
					research: null,
					sign_in: body.sign_in === true,
					slug: String(body.organisation_name)
						.toLowerCase()
						.replace(/[^a-z0-9]+/g, "-"),
					status: "queued",
					steps: STEPS.map((name) => ({
						error: null,
						finished_at: null,
						name,
						started_at: null,
						status: "pending" as const,
					})),
					updated_at: created,
					website_url: String(body.website_url),
				};
				loadDemos()[d.id] = d;
				await advance(d);
				return publicDemo(d);
			}
			case "listDemos": {
				for (const d of Object.values(loadDemos())) await advance(d);
				return {
					demos: Object.values(loadDemos())
						.sort((a, b) => b.created_at.localeCompare(a.created_at))
						.map(publicDemo),
				};
			}
			case "demoStatus":
			case "retryDemo":
			case "publishDemo":
			case "unpublishDemo": {
				const d = loadDemos()[params.demoId ?? ""];
				if (!d) throw notFound();
				if (name === "retryDemo") {
					const step = d.steps.find((x) => x.status === "failed");
					if (!step) throw new AccountsApiError(409, "No step failed.");
					step.status = "running";
					step.error = null;
					step.started_at = now();
					step.finished_at = null;
					d.status = "running";
				}
				await advance(d);
				if (name === "publishDemo") {
					if (d.status !== "draft")
						throw new AccountsApiError(409, "The draft is not ready yet.");
					const signIn =
						typeof body.sign_in === "boolean" ? body.sign_in : d.sign_in;
					const refusal = PUBLISH_REFUSALS[d.contact_email.toLowerCase()];
					if (signIn && d.existing_organisation && refusal)
						throw new AccountsApiError(
							409,
							refusal.detail,
							{},
							{
								action: "none",
								code: refusal.code,
								detail: refusal.detail,
								params: {},
							},
						);
					// The invitation goes out once, as on the server.
					const invite = signIn && !d.invited_at;
					d.sign_in = signIn;
					d.status = "published";
					d.published_at = now();
					if (invite) d.invited_at = now();
					d.links.public = d.links.public.map((l) => ({ ...l, live: true }));
					const target = load()[d.org_id ?? ""];
					if (target)
						event(target, "demo.published", "staff", {}, { invited: invite });
				}
				if (name === "unpublishDemo" && d.status === "published") {
					d.status = "draft";
					d.published_at = null;
					d.links.public = d.links.public.map((l) => ({ ...l, live: false }));
					const target = load()[d.org_id ?? ""];
					if (target) event(target, "demo.unpublished", "staff");
				}
				d.updated_at = now();
				return publicDemo(d);
			}
			case "enableAccount": {
				s.stage = (body.stage as Store["stage"]) ?? "customer";
				if (!s.tasks.some((x) => x.kind === "billing_details")) {
					openTask(s, {
						body:
							body.language === "en"
								? "Who we invoice."
								: "Aan wie we factureren.",
						code: "billing_details",
						document_id: null,
						due_on: null,
						kind: "billing_details",
						locked: false,
						locked_until: null,
						reminder_interval_days: null,
						status: "open",
						title:
							body.language === "en" ? "Billing details" : "Factuurgegevens",
					});
				}
				event(s, "account.enabled", "staff", {}, { stage: s.stage });
				return card(s);
			}
			case "tasksSummary": {
				// The customer's own org (whatever id the dev shell gives it) carries the demo's tasks.
				const me = await fetch(`${API_BASE_URL}/v2/me`, {
					credentials: "include",
				})
					.then((r) => (r.ok ? r.json() : null))
					.catch(() => null);
				const own = (me?.orgs?.[0] ?? null) as {
					id: string;
					name: string;
				} | null;
				const summarise = (id: string, name: string, x: Store) => {
					const live = x.tasks.filter((t) => t.status !== "withdrawn");
					const { toDo } = planAccount(
						live,
						x.docs.map((d) => asActor(d, x)),
						new Date().toISOString().slice(0, 10),
					);
					const next = live.find((t) => toDo.includes(t));
					return {
						access: "account" as const,
						account_stage: x.stage,
						logo_url: null,
						name,
						next_task_code: next?.code ?? null,
						next_task_document_id: next?.document_id ?? null,
						next_task_document_kind:
							x.docs.find((d) => d.id === next?.document_id)?.kind ?? null,
						next_task_params: next?.params ?? null,
						next_task_title: next && !next.code ? next.title : null,
						org_id: id,
						tasks_done: live.filter((t) => t.status === "done").length,
						tasks_total: live.length,
						tasks_waiting: toDo.length,
					};
				};
				// As the server does, for each organisation: those who run the account see it
				// whole; a room member sees it as room access, counting what they read, with
				// nothing waiting on them; anyone else does not see it.
				const listed = (id: string, name: string, x: Store) => {
					const access = room.roomAccess(roomOf(x));
					if (access === "account") return [summarise(id, name, x)];
					if (access !== "room") return [];
					const docs = x.docs.filter(inRoom);
					const seen = x.tasks.filter(
						(t) =>
							t.status !== "withdrawn" &&
							t.kind !== "billing_details" &&
							docs.some((d) => d.id === t.document_id),
					);
					return [
						{
							...summarise(id, name, x),
							access: "room" as const,
							next_task_code: null,
							next_task_document_id: null,
							next_task_document_kind: null,
							next_task_params: null,
							next_task_title: null,
							tasks_done: seen.filter((t) => t.status === "done").length,
							tasks_total: seen.length,
							tasks_waiting: 0,
						},
					];
				};
				const rows = [];
				const home = load()[DEMO] as Store;
				if (own) rows.push(...listed(own.id, own.name, home));
				if (twoOrgs()) {
					const second = load()[
						"0199a2c0-0000-7000-8000-000000000001"
					] as Store;
					if (!second.tasks.length) {
						openTask(second, {
							body: null,
							document_id: null,
							due_on: null,
							kind: "generic",
							locked: false,
							locked_until: null,
							reminder_interval_days: null,
							status: "open",
							title: "Stuur ons de datum van de bewonersavond",
						});
						const done = openTask(second, {
							body: null,
							document_id: null,
							due_on: null,
							kind: "generic",
							locked: false,
							locked_until: null,
							reminder_interval_days: null,
							status: "open",
							title: "Plan een kennismaking",
						});
						done.status = "done";
					}
					rows.push(...listed(second.id, second.name, second));
				}
				return rows;
			}
			case "accountPage":
				if (via === "room") {
					// A room member: the offer and the DPA, the tasks on them (billing details
					// never), and nothing about paying or questions.
					const docs = s.docs.filter(inRoom);
					return {
						access: "room",
						billing: Object.fromEntries(
							Object.keys(s.billing).map((k) => [k, null]),
						),
						documents: docs
							.filter((d) => d.status !== "void")
							.map((d) => summary(asRoom(withUrls(d, cBase, "member"), s))),
						needs_form_reference: null,
						organisation: { account_stage: s.stage, id: orgId, name: s.name },
						tasks: s.tasks
							.filter(
								(t) =>
									t.status !== "withdrawn" &&
									t.kind !== "billing_details" &&
									docs.some((d) => d.id === t.document_id),
							)
							.sort((a, b) => TASK_ORDER[a.status] - TASK_ORDER[b.status])
							.map(publicTask),
						tickets: [],
					};
				}
				return {
					// The fixtures' person runs the account, so sees all of it.
					access: "account",
					billing: s.billing,
					documents: s.docs
						.filter((d) => d.status !== "draft" && d.status !== "void")
						.map((d) => summary(asActor(withUrls(d, cBase, "member"), s))),
					needs_form_reference: s.needs_form_reference,
					organisation: { account_stage: s.stage, id: orgId, name: s.name },
					tasks: s.tasks
						.filter((t) => t.status !== "withdrawn")
						.sort((a, b) => TASK_ORDER[a.status] - TASK_ORDER[b.status])
						.map(publicTask),
					tickets: s.tickets,
				};
			case "readDocument":
				return via === "room"
					? asRoom(withUrls(doc(), cBase, "member"), s)
					: via === "signer"
						? {
								...withUrls(doc(), cBase, "signer"),
								billing_invitation: outsideGrant(s, doc()),
								prefill: {
									address: null,
									organisation: s.name,
									po_number: doc().prefill.po_number,
								},
								signing_state: signingState(doc(), s),
							}
						: asActor(withUrls(doc(), cBase, "member"), s);
			case "staffReadDocument":
				return withUrls(doc(), sBase, "staff");
			case "viewDocument": {
				const d = doc();
				if (d.status === "sent") {
					d.status = "viewed";
					d.viewed_at = now();
					event(s, "document.viewed", "customer", {
						id: d.id,
						type: "document",
					});
				}
				return { status: d.status };
			}
			case "signDocument": {
				const d = doc();
				if (d.signer && d.signer.email.toLowerCase() !== room.actorEmail())
					throw room.forbidden();
				if (
					body.accept_billing_invite &&
					body.accept_billing_invite !== outsideGrant(s, d)?.id
				)
					throw new AccountsApiError(409, "The invitation changed.");
				if (!awaitingSigner(d)) {
					throw new AccountsApiError(
						409,
						"This document is not open for signing.",
					);
				}
				if (body.sha256 !== d.sha256) {
					throw new AccountsApiError(
						409,
						"The document changed since you opened it. Reload and sign again.",
					);
				}
				const values = body.values as Record<string, string | boolean>;
				for (const f of d.fields) {
					if (!f.required || f.kind === "signature" || f.kind === "initials")
						continue;
					const v = values[f.id];
					if (v === undefined || v === "" || v === false)
						throw invalid(`values.${f.id}`, `${f.label} is required`);
				}
				const dpaAuthorised = body.dpa_authorised === true;
				const template =
					dpaAuthorised || !d.confirmation?.dpa_not_authorised
						? d.confirmation?.dpa_authorised
						: d.confirmation.dpa_not_authorised;
				const expected = template
					? fillConfirmation(template, d, values)
					: null;
				if (expected && expected !== body.confirmation_text) {
					throw invalid(
						"confirmation_text",
						"The confirmation text does not match the document.",
					);
				}
				const sig = body.signature as {
					png_base64: string;
					method: "drawn" | "typed" | "uploaded";
				};
				const pick = (kind: string, key?: string) => {
					const f = d.fields.find(
						(x) => x.kind === kind && (key === undefined || x.key === key),
					);
					const v = f ? values[f.id] : undefined;
					return typeof v === "string" && v ? v : null;
				};
				const signedAt = now();
				if (body.accept_billing_invite)
					room.joinBilling(roomOf(s), d.signer?.name || room.actorEmail());
				d.status = "signed";
				endAssignment(s, d);
				d.signed_at = signedAt;
				const signature = {
					address: pick("text", "address"),
					dpa_authorised: dpaAuthorised,
					email: room.actorEmail(),
					id: uuid(),
					image_sha256: await sha256Hex(
						Uint8Array.from(atob(sig.png_base64), (c) => c.charCodeAt(0)),
					),
					method: sig.method,
					name: pick("name") ?? "",
					organisation: pick("text", "organisation") ?? s.name,
					outside: null,
					role: pick("role") ?? "",
					sha256: d.sha256 ?? "",
					signed_at: signedAt,
					values,
					vat_number: pick("text", "vat_number"),
				};
				d.signature = signature;
				s.signatures[d.id] = {
					confirmation: String(body.confirmation_text),
					png: sig.png_base64,
				};
				for (const t of s.tasks) {
					// Signing without saying who signs first answers that too.
					if (
						t.document_id === d.id &&
						(t.kind === "sign" || t.code === "who_signs") &&
						t.status !== "withdrawn"
					) {
						t.status = "done";
						t.next_reminder_at = null;
					}
					if (t.locked_until_document_id === d.id && t.locked) {
						t.locked = false;
						t.locked_until_document_id = null;
						t.locked_until_title = null;
						t.status = "open";
						t.opened_at = signedAt;
						t.next_reminder_at = addDays(
							signedAt,
							t.reminder_interval_days ?? 7,
						);
					}
				}
				event(
					s,
					"document.signed",
					"customer",
					{ id: d.id, type: "document" },
					{ dpa_authorised: dpaAuthorised },
				);
				if (d.kind === "offer" && !dpaAuthorised)
					separateDpaFor(s, d, signedAt);
				return {
					confirmation_text: body.confirmation_text,
					signature_id: signature.id,
					signed_at: signedAt,
				};
			}
			case "declineDocument": {
				const d = doc();
				d.status = "declined";
				endAssignment(s, d);
				d.declined_at = now();
				event(
					s,
					"document.declined",
					"customer",
					{ id: d.id, type: "document" },
					{ reason: body.reason },
				);
				return { status: "declined" };
			}
			case "nameSigner": {
				if (!room.mayNameSigner(roomOf(s))) throw room.nameSignerRefused();
				return nameSignerIn(s, doc(), body as unknown as Named, "customer");
			}
			case "staffNameSigner": {
				const d = doc();
				if (d.status === "draft") throw notFound();
				if (!d.requires_signature || !["sent", "viewed"].includes(d.status))
					throw new AccountsApiError(
						409,
						"This document is not waiting for a signature",
					);
				return nameSignerIn(s, d, body as unknown as Named, "staff");
			}
			case "remindSigner": {
				const d = doc();
				if (!d.signer)
					throw new AccountsApiError(
						409,
						"This document is not waiting for a signature",
					);
				const last = d.signer.reminded_at;
				if (last && Date.now() - Date.parse(last) < 864e5)
					throw new AccountsApiError(429, "Try again tomorrow.");
				d.signer.reminded_at = now();
				event(
					s,
					"document.signer_reminded",
					"customer",
					{ id: d.id, type: "document" },
					{ email: d.signer.email },
				);
				return { signer: d.signer };
			}
			case "readBilling":
				return s.billing;
			case "updateBilling": {
				// The server's own rules, so a fixture run refuses what the API would.
				const country = countryCodeOf(
					(body.country_code ?? body.country) as string | null,
				);
				const { problems, clean } = checkBilling({
					...(body as BillingAnswers),
					country_code: country,
				});
				const first = problems[0];
				if (first) throw invalid(first.field, "Check this field.");
				// Like the server: another way, newly written, opens the customer's question.
				const wrote =
					body.invoice_delivery === "other" ? clean.invoice_portal : null;
				if (
					wrote &&
					!(
						s.billing.invoice_delivery === "other" &&
						s.billing.invoice_portal === wrote
					)
				) {
					const t: TicketT = {
						created_at: now(),
						id: uuid(),
						messages: [
							{
								author_name: null,
								body: wrote,
								created_at: now(),
								from: "customer",
								id: uuid(),
							},
						],
						resolved_at: null,
						status: "waiting_on_dembrane",
						subject: "How we receive invoices",
						updated_at: now(),
					};
					s.tickets.unshift(t);
					event(s, "ticket.opened", "customer", { id: t.id, type: "ticket" });
				}
				s.billing = {
					...s.billing,
					...(body as Partial<Billing>),
					...clean,
					country: country ? countryName(country) : null,
					country_code: country,
				};
				// Like the server: saving without a typed Peppol id looks the numbers up.
				const kvk = String(body.kvk_number ?? "").replace(/\D/g, "");
				s.billing.peppol_match =
					!body.peppol_id && kvk.length === 8
						? { name: s.billing.legal_name, participant_id: `0106:${kvk}` }
						: null;
				for (const t of s.tasks) {
					if (
						t.kind === "billing_details" &&
						(t.status === "open" || t.status === "changes_requested")
					) {
						// Saving the details completes the task: no staff review (CTO decision).
						t.status = "done";
						t.submitted_at = now();
						t.next_reminder_at = null;
					}
				}
				event(s, "billing_details.updated", "customer");
				return s.billing;
			}
			case "answerWhoSigns": {
				const t = task();
				if (t.code !== "who_signs") throw notFound();
				if (t.status !== "open" && t.status !== "changes_requested")
					throw new AccountsApiError(409, "This task is not waiting on you.");
				const offer = s.docs.find((x) => x.id === t.document_id);
				if (!offer) throw notFound();
				const offerSigner = body.offer_signer as Named | null;
				const dpaSigner =
					body.dpa_same === true
						? offerSigner
						: (body.dpa_signer as Named | null);
				const dpa = pendingDpa(s, offer.id);
				const expected = (rawBody as RequestOf<"answerWhoSigns">).expected;
				if (
					!awaitingSigner(offer) ||
					(expected &&
						(expected.offer_named_at !== (offer.signer?.named_at ?? null) ||
							expected.dpa?.document_id !== dpa?.id ||
							(expected.dpa?.named_at ?? null) !==
								(dpa?.signer?.named_at ?? null)))
				)
					throw new AccountsApiError(
						409,
						"The document changed. Reload the page and check who signs.",
					);
				// The answer is made true, as the server's answerWhoSigns does: someone else is
				// named, or "I sign" takes someone else's naming off. Changing who signs is for
				// owners and admins; keeping the person named is not a change.
				const me = room.actorEmail().toLowerCase();
				const isNamed = (d: DocumentDetailT, email: string) =>
					d.signer?.email.toLowerCase() === email.trim().toLowerCase();
				const names = (d: DocumentDetailT | null, p: Named | null) =>
					p !== null && !(d && isNamed(d, p.email));
				const unnames = (d: DocumentDetailT | null, p: Named | null) =>
					p === null && d !== null && d.signer !== null && !isNamed(d, me);
				if (
					(names(offer, offerSigner) ||
						(dpa ? names(dpa, dpaSigner) : Boolean(body.dpa_signer)) ||
						unnames(offer, offerSigner) ||
						unnames(dpa, dpaSigner)) &&
					!room.mayNameSigner(roomOf(s))
				)
					throw room.nameSignerRefused();
				if (!dpa && body.dpa_signer)
					throw new AccountsApiError(
						409,
						"This DPA no longer needs a signature.",
					);
				for (const [d, p] of [
					[offer, offerSigner],
					[dpa, dpaSigner],
				] as const) {
					if (!d) continue;
					if (p && names(d, p)) nameSignerIn(s, d, p, "customer");
					else if (unnames(d, p)) unnameSignerIn(s, d, "customer");
				}
				t.status = "done";
				t.submitted_at = now();
				t.next_reminder_at = null;
				t.params = {
					...(t.params ?? {}),
					...(dpa && { dpa_same: String(body.dpa_same === true) }),
					dpia: String(body.dpia === true),
				};
				event(s, "task.submitted", "customer", { id: t.id, type: "task" });
				return publicTask(t);
			}
			case "lookupPeppol": {
				// The fixtures know every Dutch KvK number; the real directory may not.
				const kvk = String(body.kvk_number ?? "").replace(/\D/g, "");
				return {
					match:
						kvk.length === 8
							? { name: s.billing.legal_name, participant_id: `0106:${kvk}` }
							: null,
				};
			}
			case "submitTask": {
				const t = task();
				t.status = "submitted";
				t.response_text = (body.response_text as string | null) ?? null;
				t.response_file_name = fileName ?? t.response_file_name;
				t.submitted_at = now();
				t.next_reminder_at = null;
				event(s, "task.submitted", "customer", { id: t.id, type: "task" });
				return publicTask(t);
			}
			case "staffReadTicket":
				return ticket();
			case "openTicket":
			case "staffOpenTicket": {
				const from = name === "openTicket" ? "customer" : "dembrane";
				const t: TicketT = {
					created_at: now(),
					id: uuid(),
					messages: [
						{
							author_name: null,
							body: String(body.body),
							created_at: now(),
							from,
							id: uuid(),
						},
					],
					resolved_at: null,
					status:
						from === "customer" ? "waiting_on_dembrane" : "waiting_on_customer",
					subject: String(body.subject),
					updated_at: now(),
				};
				s.tickets.unshift(t);
				event(s, "ticket.opened", from === "customer" ? "customer" : "staff", {
					id: t.id,
					type: "ticket",
				});
				return t;
			}
			case "replyTicket":
			case "staffReplyTicket": {
				const t = ticket();
				const from = name === "replyTicket" ? "customer" : "dembrane";
				t.messages.push({
					author_name: null,
					body: String(body.body),
					created_at: now(),
					from,
					id: uuid(),
				});
				t.updated_at = now();
				t.status =
					from === "customer" ? "waiting_on_dembrane" : "waiting_on_customer";
				if (body.close === true) {
					t.status = "resolved";
					t.resolved_at = now();
				}
				return t;
			}
			case "closeTicket": {
				const t = ticket();
				t.status = "resolved";
				t.resolved_at = now();
				return t;
			}
			case "recordBooking":
				event(s, "booking.recorded", "customer", {}, body);
				return { recorded: true };
			case "tutorialOpened":
				for (const t of s.tasks)
					if (t.code === "watch_tutorial" && t.status === "open")
						t.status = "done";
				return { recorded: true };
			case "signerInvite":
			case "acceptSignerInvite": {
				const d = doc();
				const token = name === "signerInvite" ? query?.invite : body.invite;
				if (
					!d.signer?.named_at ||
					fixtureSignerToken(d.id, d.signer.named_at) !== token
				)
					throw notFound();
				const mine = d.signer.email.toLowerCase() === room.actorEmail();
				if (name === "acceptSignerInvite") {
					if (!mine) throw room.forbidden();
					if (!awaitingSigner(d))
						throw new AccountsApiError(
							409,
							"This document is not open for signing.",
						);
					return { document_id: d.id, org_id: orgId };
				}
				if (d.status === "signed" || d.signature) return { status: "signed" };
				if (!awaitingSigner(d))
					return {
						status:
							expiredOffer(d) && ["sent", "viewed"].includes(d.status)
								? "expired"
								: "closed",
					};
				const [first = "", ...rest] = (d.signer.name ?? "").split(" ");
				const named = s.timeline.find(
					(e) =>
						e.subject_id === d.id &&
						(e.type === "document.signer_named" ||
							e.type === "document.signer_replaced"),
				);
				return {
					document: { kind: d.kind, reference: d.reference, title: d.title },
					for_viewer: mine,
					has_account: roomOf(s).members.some(
						(m) => m.email === d.signer?.email,
					),
					inviter: named?.actor === "staff" ? null : { name: "Robin Example" },
					organisation: { name: s.name },
					signer: {
						email: d.signer.email,
						first_name: first,
						last_name: rest.join(" "),
						role: d.signer.role,
					},
					status: "open",
				};
			}
			case "signingRequests":
				return s.docs
					.filter(
						(d) =>
							d.signer?.email.toLowerCase() === room.actorEmail() &&
							awaitingSigner(d),
					)
					.map((d) => ({
						document: summary(withUrls(d, cBase, "signer")),
						organisation: { id: orgId, name: s.name },
					}));
			case "roomPage":
				return room.roomPage(roomOf(s));
			case "addRoomPerson": {
				const request = ROUTES.addRoomPerson.request.parse(rawBody);
				if (!request.signing) return room.addRoomPerson(roomOf(s), request);
				if (!room.mayNameSigner(roomOf(s))) throw room.nameSignerRefused();
				// Commit the synthetic store only if the whole request succeeds.
				const draft = clone(s);
				for (const target of request.signing.documents) {
					const d = draft.docs.find((x) => x.id === target.document_id);
					if (!d) throw notFound();
					if (d.kind !== target.kind)
						throw new AccountsApiError(409, "The document changed.");
					nameSignerIn(
						draft,
						d,
						{
							email: request.email,
							expected_named_at: target.named_at,
							name: request.name,
							role: request.signing.role,
						},
						"customer",
					);
				}
				const added = room.addRoomPerson(roomOf(draft), request);
				Object.assign(s, draft);
				return added;
			}
			case "removeRoomPerson":
				return room.removeRoomPerson(roomOf(s), params.personId as string);
			case "answerRoomLabels":
				return room.answerRoomLabels(
					roomOf(s),
					body as Parameters<typeof room.answerRoomLabels>[1],
				);
			case "dismissRoomHint":
				return room.dismissRoomHint(roomOf(s), params.label as string);
			case "roomInvite":
				return room.roomInvite(roomOf(s), s.name, String(query?.invite ?? ""));
			case "acceptRoomInvite":
				return room.acceptRoomInvite(
					roomOf(s),
					orgId,
					body as Parameters<typeof room.acceptRoomInvite>[2],
				);
			case "staffRoomPage":
				return room.staffRoomPage(roomOf(s));
			case "listAccounts": {
				const all = Object.values(load());
				const stage = query?.stage === "none" ? null : query?.stage;
				// PROVISIONAL: `q` matches the name or a member's email, as the backend will.
				const q = String(query?.q ?? "")
					.trim()
					.toLowerCase();
				const deal = query?.deal_stage;
				const rows = all
					.filter((x) => stage === undefined || x.stage === stage)
					.filter((x) => !deal || dealStageOf(x) === deal)
					.filter(
						(x) =>
							!q ||
							x.name.toLowerCase().includes(q) ||
							x.members.some((m) => (m.email ?? "").toLowerCase().includes(q)),
					)
					.map(listItem);
				return {
					accounts: rows,
					limit: Number(query?.limit ?? 50),
					offset: Number(query?.offset ?? 0),
				};
			}
			case "createAccount":
				return fx.createAccountResponse;
			case "accountCard":
				return card(s);
			case "updateAccount":
				if (body.invoice_delivery !== undefined) {
					s.billing.invoice_delivery =
						body.invoice_delivery as Billing["invoice_delivery"];
					s.billing.invoice_portal = null;
				}
				if (body.account_stage) {
					s.stage = body.account_stage as Store["stage"];
					event(s, "account.stage_set", "staff", {}, { stage: s.stage });
				}
				return card(s);
			case "updateOffer": {
				const d = doc();
				if (d.kind !== "offer" || !d.content) throw notFound();
				if (d.status !== "draft")
					throw new AccountsApiError(409, "Only a draft can be changed.");
				if (body.expected_draft && body.expected_draft !== d.sha256)
					throw new AccountsApiError(
						409,
						"The offer changed. Review it again.",
					);
				const language = body.language as "en" | "nl";
				const { items, lines, subtotal, vat } = priced(body.items);
				const date = (body.date as string | null) ?? d.content.date;
				const reference =
					(body.reference as string | null) ?? d.content.reference;
				d.title =
					(body.title as string | null) ?? `${body.offer_name} x dembrane`;
				d.content = {
					...d.content,
					attention: (body.attention as string | null) ?? null,
					date,
					items,
					language,
					offer_name: String(body.offer_name),
					person_name: (body.person_name as string | null) ?? null,
					reference,
					template: body.template as "subscription" | "event",
					...offerTerms(body),
				};
				// Absent keeps the draft's currency and signer, as the API does; null drops the signer.
				d.currency = (body.currency as string | undefined) ?? d.currency;
				if (body.customer_signer !== undefined)
					d.signer = draftSigner(body.customer_signer as Named | null);
				d.language = language;
				d.reference = reference;
				d.lines = lines;
				d.subtotal_cents = subtotal;
				d.vat_cents = vat;
				d.total_cents = subtotal + vat;
				d.valid_until = new Date(new Date(date).getTime() + 14 * 86_400_000)
					.toISOString()
					.slice(0, 10);
				d.sha256 = randomHex();
				d.fields = offerFields(language);
				d.confirmation = confirmationFor(
					language,
					d.title,
					reference,
					d.sha256,
					true,
					d.fields,
					s.name,
				);
				event(
					s,
					"document.updated",
					"staff",
					{ id: d.id, type: "document" },
					{ kind: "offer", total_cents: d.total_cents },
				);
				return withUrls(d, sBase, "staff");
			}
			case "pushOffer": {
				const language = body.language as "en" | "nl";
				const { items, lines, subtotal, vat } = priced(body.items);
				const date = (body.date as string | null) ?? today();
				const reference =
					(body.reference as string | null) ??
					`DMB-${Math.floor(Math.random() * 9000 + 1000)}`;
				const title =
					(body.title as string | null) ?? `${body.offer_name} x dembrane`;
				const sha = randomHex();
				// A draft revision leaves the sent offer with the customer until it is sent.
				if (body.supersedes_id && body.send !== false) {
					const old = s.docs.find((x) => x.id === body.supersedes_id);
					if (old && old.status !== "signed") {
						old.status = "void";
						endAssignment(s, old);
						old.voided_at = now();
					}
				}
				const d: DocumentDetailT = {
					...clone(fx.offerDetail),
					confirmation: confirmationFor(
						language,
						title,
						reference,
						sha,
						true,
						offerFields(language),
						s.name,
					),
					content: {
						...clone(
							fx.offerDetail.content as NonNullable<DocumentDetailT["content"]>,
						),
						attention: (body.attention as string | null) ?? null,
						date,
						items,
						language,
						offer_name: String(body.offer_name),
						person_name: (body.person_name as string | null) ?? null,
						reference,
						template: body.template as "subscription" | "event",
						...offerTerms(body),
					},
					currency: (body.currency as string) ?? "EUR",
					fields: offerFields(language),
					id: uuid(),
					language,
					lines,
					reference,
					sent_at: body.send === false ? null : now(),
					sha256: sha,
					signature: null,
					signed_at: null,
					// Kept on a draft; the send names them, as the API does.
					signer: draftSigner(body.customer_signer as Named | null | undefined),
					signing_note:
						language === "nl"
							? "Met je handtekening is de overeenkomst compleet: wij kunnen factureren, en je voorwaarden, SLA en DPA gelden."
							: "Signing makes the agreement complete, so we can invoice and your terms, SLA and data processing are in force.",
					status: body.send === false ? "draft" : "sent",
					subtotal_cents: subtotal,
					title,
					total_cents: subtotal + vat,
					valid_until: new Date(new Date(date).getTime() + 14 * 86_400_000)
						.toISOString()
						.slice(0, 10),
					vat_cents: vat,
					viewed_at: null,
				};
				// The DPA goes out with it as its own document, listed after the offer.
				if (body.send !== false) separateDpaFor(s, d, now());
				s.docs.unshift(d);
				// Who signs comes first; a draft offer gets its tasks when it is sent.
				if (body.send !== false) whoSignsFor(s, d);
				const t =
					body.send === false
						? null
						: signTaskFor(
								s,
								d,
								language === "nl"
									? "Offerte bekijken en ondertekenen"
									: "Review and sign the offer",
								language === "nl"
									? "Lees de offerte en onderteken hem hier."
									: "Read the offer and sign it here.",
							);
				// A draft adds nothing to the customer's account; the billing step comes with the send.
				if (body.send !== false) billingStepFor(s, d);
				event(
					s,
					body.send === false ? "document.drafted" : "document.sent",
					"staff",
					{ id: d.id, type: "document" },
					{ kind: "offer", total_cents: d.total_cents },
				);
				if (body.send !== false && d.signer)
					nameSignerIn(s, d, d.signer, "staff");
				return {
					document: withUrls(d, sBase, "staff"),
					task: t ? publicTask(t) : null,
				};
			}
			case "pushDocument": {
				const pdf = body.pdf_base64 as string | null;
				const bytes = pdf
					? Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))
					: null;
				const fields = (body.fields as FieldInput[] | null) ?? null;
				const requires = body.requires_signature === true;
				const sendNow =
					body.send !== false && (!requires || (fields?.length ?? 0) > 0);
				const d: DocumentDetailT = {
					accepted_outside: null,
					access: "staff",
					awaiting_signatures: [],
					body: (body.body as string | null) ?? null,
					confirmation: null,
					content: null,
					currency: null,
					customer_email: null,
					customer_links: null,
					declined_at: null,
					fields: [],
					file_url: null,
					id: uuid(),
					invoice: undefined,
					kind: body.kind as "dpa" | "other",
					language: (body.language as "en" | "nl") ?? "en",
					legal: [],
					lines: null,
					may_download: true,
					may_name_signer: false,
					page_count: bytes ? await pageCountOf(bytes) : 1,
					prefill: { address: null, organisation: null, po_number: null },
					reference: (body.reference as string | null) ?? null,
					requires_signature: requires,
					sent_at: sendNow ? now() : null,
					sha256: bytes ? await sha256Hex(bytes) : randomHex(),
					signature: null,
					signatures: [],
					signed_at: null,
					signed_pdf_url: null,
					signer: null,
					signing_note: null,
					staff_url: null,
					status: sendNow ? "sent" : "draft",
					subtotal_cents: null,
					title: (body.title as string | null) ?? "Document",
					total_cents: null,
					valid_until: null,
					vat_cents: null,
					version: 1,
					viewed_at: null,
					voided_at: null,
				};
				if (fields)
					d.fields = fields.map((f, i) => ({
						...f,
						id: uuid(),
						key: f.key ?? null,
						required: f.required ?? true,
						signer_role: "signer",
						sort: i,
					}));
				if (pdf) s.uploads[d.id] = pdf;
				s.docs.unshift(d);
				const taskSpec = body.task as {
					title: string;
					body: string | null;
				} | null;
				if (taskSpec && !sendNow) s.pendingTasks[d.id] = taskSpec;
				if (sendNow && requires) seal(s, d);
				const t =
					taskSpec && sendNow
						? requires
							? signTaskFor(s, d, taskSpec.title, taskSpec.body)
							: openTask(s, {
									body: taskSpec.body,
									document_id: d.id,
									due_on: null,
									kind: "generic",
									locked: false,
									locked_until: null,
									reminder_interval_days: null,
									status: "open",
									title: taskSpec.title,
								})
						: null;
				event(
					s,
					sendNow ? "document.sent" : "document.drafted",
					"staff",
					{ id: d.id, type: "document" },
					{ kind: d.kind },
				);
				return {
					document: withUrls(d, sBase, "staff"),
					task: t ? publicTask(t) : null,
				};
			}
			case "staffDocumentFields": {
				const d = doc();
				return {
					document_id: d.id,
					fields: d.fields,
					page_count: d.page_count,
					status: d.status,
				};
			}
			case "setDocumentFields": {
				const d = doc();
				if (d.status !== "draft")
					throw new AccountsApiError(
						409,
						"A sent document's fields are fixed.",
					);
				const fields = body.fields as FieldInput[];
				d.fields = fields
					.map((f) => ({
						...f,
						id: uuid(),
						key: f.key ?? null,
						required: f.required ?? true,
						signer_role: "signer" as const,
						sort: 0,
					}))
					.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x)
					.map((f, i) => ({ ...f, sort: i }));
				return {
					document_id: d.id,
					fields: d.fields,
					page_count: d.page_count,
					status: d.status,
				};
			}
			case "sendDocument": {
				const d = doc();
				if (d.status !== "draft")
					throw new AccountsApiError(409, "Only a draft can be sent.");
				if (body.expected_draft && body.expected_draft !== d.sha256)
					throw new AccountsApiError(
						409,
						"The offer changed. Review it again.",
					);
				if (
					d.requires_signature &&
					!(
						d.fields.some((f) => f.kind === "signature") &&
						d.fields.some((f) => f.kind === "name")
					)
				) {
					throw new AccountsApiError(
						422,
						"A document to sign needs a name field and a signature field.",
					);
				}
				d.status = "sent";
				d.sent_at = now();
				if (d.kind === "offer") {
					separateDpaFor(s, d, now());
					whoSignsFor(s, d);
					billingStepFor(s, d);
				}
				// An offer keeps the confirmation its template gave it; other documents get
				// theirs from the fields they were sent with.
				if (d.requires_signature && d.kind !== "offer") seal(s, d);
				const offerTask =
					d.kind === "offer"
						? d.language === "nl"
							? {
									body: "Lees de offerte en onderteken hem hier.",
									title: "Offerte bekijken en ondertekenen",
								}
							: {
									body: "Read the offer and sign it here.",
									title: "Review and sign the offer",
								}
						: null;
				const taskSpec =
					(body.task as { title: string; body: string | null } | null) ??
					s.pendingTasks[d.id] ??
					offerTask;
				delete s.pendingTasks[d.id];
				if (
					!s.tasks.some((t) => t.document_id === d.id && t.code !== "who_signs")
				) {
					if (d.requires_signature) {
						signTaskFor(
							s,
							d,
							taskSpec?.title ?? `Sign: ${d.title}`,
							taskSpec?.body ?? null,
						);
					} else if (taskSpec) {
						openTask(s, {
							body: taskSpec.body,
							document_id: d.id,
							due_on: null,
							kind: "generic",
							locked: false,
							locked_until: null,
							reminder_interval_days: null,
							status: "open",
							title: taskSpec.title,
						});
					}
				}
				event(
					s,
					"document.sent",
					"staff",
					{ id: d.id, type: "document" },
					{ kind: d.kind },
				);
				if (d.kind === "offer" && d.signer && !d.signer.named_at)
					nameSignerIn(s, d, d.signer, "staff");
				return withUrls(d, sBase, "staff");
			}
			case "voidDocument": {
				const d = doc();
				d.status = "void";
				endAssignment(s, d);
				d.voided_at = now();
				for (const t of s.tasks) {
					if (t.document_id === d.id && t.status !== "done")
						t.status = "withdrawn";
				}
				event(
					s,
					"document.voided",
					"staff",
					{ id: d.id, type: "document" },
					{ reason: body.reason },
				);
				return withUrls(d, sBase, "staff");
			}
			case "sendMessage": {
				// The demo draws a plain English stand-in; the API renders echo's templates.
				const subjectId = String(body.document_id ?? body.task_id ?? "");
				const task =
					body.kind === "task_reminder"
						? s.tasks.find((t) => t.id === subjectId)
						: null;
				const document =
					body.kind === "document_withdrawn"
						? s.docs.find((d) => d.id === subjectId)
						: null;
				if (!task && !document) throw notFound();
				if (document && document.status !== "void")
					throw new AccountsApiError(
						409,
						"The document has not been withdrawn.",
					);
				if (task && !["open", "changes_requested"].includes(task.status))
					throw new AccountsApiError(
						409,
						"The task is not waiting on the customer.",
					);
				const title = task ? taskText(task).title : document?.title;
				const [subject, lead] =
					body.kind === "task_reminder"
						? [
								"A task is waiting for you in dembrane",
								`A step is still waiting for you: ${title}`,
							]
						: ["A document has been withdrawn", `We withdrew ${title}.`];
				const note = typeof body.note === "string" ? body.note : null;
				const text = [lead, note].filter(Boolean).join("\n\n");
				const messages = s.members
					.filter((m) => {
						if (!m.email || !["owner", "admin", "billing"].includes(m.role))
							return false;
						if (!task) return true;
						return planAccount(
							s.tasks,
							s.docs.map((d) => asActor(d, s, m.email ?? undefined)),
							new Date().toISOString().slice(0, 10),
						).toDo.includes(task);
					})
					.map((m) => ({
						html: `<p>${text}</p>`,
						language: "en",
						subject,
						text,
						to: m.email as string,
					}));
				const preview_id = await sha256Hex(
					new TextEncoder().encode(
						JSON.stringify([orgId, subjectId, messages]),
					),
				);
				if (
					body.dry_run ||
					!messages.length ||
					(body.preview_id && preview_id !== body.preview_id)
				)
					return { messages, preview_id, queued: 0 };
				event(s, "message.sent", "staff", {
					id: subjectId,
					type: body.kind === "task_reminder" ? "task" : "document",
				});
				return { messages, queued: messages.length };
			}
			case "upsertInvoice":
				throw new AccountsApiError(501, "Invoices come from sam in the demo.");
			case "createTask": {
				const lockDoc = body.locked_until_document_id
					? s.docs.find((d) => d.id === body.locked_until_document_id)
					: null;
				const locked = Boolean(lockDoc && lockDoc.status !== "signed");
				const t = openTask(s, {
					body: (body.body as string | null) ?? null,
					document_id: (body.document_id as string | null) ?? null,
					due_on: (body.due_on as string | null) ?? null,
					kind: (body.kind as TaskT["kind"]) ?? "generic",
					locked,
					locked_until: lockDoc?.id ?? null,
					reminder_interval_days:
						(body.reminder_interval_days as number | null) ?? null,
					status: locked ? "locked" : "open",
					title: String(body.title),
				});
				event(s, "task.created", "staff", { id: t.id, type: "task" });
				return publicTask(t);
			}
			case "reviewTask": {
				const t = task();
				const decision = body.decision as "approve" | "send_back" | "withdraw";
				if (decision === "send_back" && !body.note)
					throw invalid("note", "Say what to change.");
				t.status =
					decision === "approve"
						? "done"
						: decision === "send_back"
							? "changes_requested"
							: "withdrawn";
				t.review_note = (body.note as string | null) ?? null;
				t.reviewed_at = now();
				t.next_reminder_at =
					decision === "send_back"
						? addDays(now(), t.reminder_interval_days ?? 7)
						: null;
				event(s, `task.${decision}`, "staff", { id: t.id, type: "task" });
				return publicTask(t);
			}
		}
		throw notFound();
	})();
	save();
	return result;
}

/** The PDF behind a file_url or signed_pdf_url, built on first use. */
export async function pdfFor(url: string): Promise<Uint8Array> {
	// `?fixtures_missing=1` makes unsigned files answer 404, to walk the missing-file state.
	try {
		const flag = new URLSearchParams(window.location.search).get(
			"fixtures_missing",
		);
		if (flag !== null)
			sessionStorage.setItem("echo.accounts.fixtures.missing", flag);
		if (
			sessionStorage.getItem("echo.accounts.fixtures.missing") === "1" &&
			url.endsWith("/file")
		) {
			throw new AccountsApiError(404, "Not found");
		}
	} catch (e) {
		if (e instanceof AccountsApiError) throw e;
	}
	const match = url.match(/documents\/([0-9a-f-]{36})\/(file|signed\.pdf)/);
	if (!match) throw notFound();
	const [, id, which] = match;
	for (const s of Object.values(load())) {
		const d = s.docs.find((x) => x.id === id);
		if (!d) continue;
		const upload = s.uploads[d.id];
		const unsigned = upload
			? Uint8Array.from(atob(upload), (c) => c.charCodeAt(0))
			: await renderUnsigned(d);
		if (which === "file") return unsigned;
		const signed = s.signatures[d.id];
		return renderSigned(
			unsigned,
			d,
			signed?.png ?? null,
			signed?.confirmation ?? null,
		);
	}
	throw notFound();
}

/** For tests: drop the in-memory copy. */
export function resetFixtures() {
	stores = null;
	demos = null;
	room.setFixtureActor("admin");
	try {
		sessionStorage.removeItem(KEY);
		sessionStorage.removeItem(DEMOS_KEY);
	} catch {}
}
