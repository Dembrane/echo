#!/usr/bin/env bun
/**
 * bun run seed:staff-demo: populates a non-production database with realistic fake data
 * across every domain of the overhauled staff dashboard (Overview, Triage, Sales CRM,
 * Deals, Quotes, Shared Workspaces & Data Rooms, People 360, Multilingual Support with
 * cached & live translation, Response Feedback, Billing & Invoices, Training Cohorts &
 * Portable Certifications, Partnerships, and Compliance/Governance/Custom Fields).
 *
 * Safe to run repeatedly: every record uses a deterministic UUID derived from its slug.
 */
import { createHash } from "node:crypto";
import {
  administratorRole,
  DEMO_IDS,
  ensureUser,
  ORG_NAME,
  seedAccountsDemoFromEnv,
} from "../packages/accounts/src";
import { DEAL_WON_EVENT } from "../packages/accounts/src/crm-deals-storage";
import { sharedWorkspacesStorage } from "../packages/accounts/src/shared-workspaces-storage";
import { createDb, schema } from "../packages/db/src";
import { demoIdentity } from "../packages/popcorn/src";
import { staffViewsStorage } from "../packages/staff/src";
import { LEGACY_MOULD_FIELDS } from "../packages/staff/src/views-storage";
import {
  computeDefaultSlaDueAt,
  supportStaffParityStorage,
} from "../packages/support/src/staff-parity-storage";

const SEED_NS = "staff-dashboard-demo-v1";
const uid = (key: string) => demoIdentity(SEED_NS, key);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

const DEFAULT_LOCAL_PASSWORD = "dembrane-demo-2026";
const EASY_STAFF_EMAIL = "staff@dembrane.test";
const SECOND_STAFF_EMAIL = "noor@dembrane.test";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const appEnv = process.env.APP_ENV ?? "local";
if (appEnv === "prod") {
  throw new Error("seed:staff-demo refuses to run on APP_ENV=prod.");
}

const password = process.env.DEMO_PASSWORD ?? DEFAULT_LOCAL_PASSWORD;
if (password.length < 12) {
  throw new Error("DEMO_PASSWORD must be at least 12 characters");
}

const now = new Date();
const nowIso = now.toISOString();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
const daysFromNow = (d: number) => new Date(now.getTime() + d * 86_400_000);
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const hoursFromNow = (h: number) => new Date(now.getTime() + h * 3_600_000);

const database = createDb({ url, poolMax: 4 });
const db = database.db;

try {
  // 1. Run base accounts demo seed (Example Town Council, synthetic demo project & conversations, PDF offer, tasks)
  const baseSummary = await seedAccountsDemoFromEnv(db, {
    password,
    language: "en",
    demosDir: new URL("../demos", import.meta.url).pathname,
    env: process.env,
  });

  const passwordHash = await Bun.password.hash(password, { algorithm: "argon2id" });
  const adminRoleId = await administratorRole(db);

  // 2. Staff users + realistic customer/partner/facilitator people
  const staffPrimary = await db.transaction((tx) =>
    ensureUser(tx, {
      email: EASY_STAFF_EMAIL,
      name: "Jorim Staff (Demo)",
      passwordHash,
      nowIso,
      directusRoleId: adminRoleId,
    }),
  );
  const staffSecondary = await db.transaction((tx) =>
    ensureUser(tx, {
      email: SECOND_STAFF_EMAIL,
      name: "Noor van Dijk",
      passwordHash,
      nowIso,
      directusRoleId: adminRoleId,
    }),
  );

  // Customer & facilitator contacts
  const utrechtAdmin = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "m.vermeer@utrecht.test",
      name: "Marloes Vermeer",
      passwordHash,
      nowIso,
    }),
  );
  const pzhLead = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "l.devries@pzh.test",
      name: "Lars de Vries",
      passwordHash,
      nowIso,
    }),
  );
  const aachenLead = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "k.weber@aachen.test",
      name: "Katrin Weber",
      passwordHash,
      nowIso,
    }),
  );
  const lyonLead = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "c.moreau@metropole-lyon.test",
      name: "Claire Moreau",
      passwordHash,
      nowIso,
    }),
  );
  const kpmgLead = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "p.janssen@kpmg-advisory.test",
      name: "Pieter Janssen",
      passwordHash,
      nowIso,
    }),
  );
  const berenschotLead = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "e.hendriks@berenschot.test",
      name: "Eva Hendriks",
      passwordHash,
      nowIso,
    }),
  );
  // Portable certified facilitator across orgs
  const portableFacilitator = await db.transaction((tx) =>
    ensureUser(tx, {
      email: "sanne.bakker@facilitator.test",
      name: "Sanne Bakker",
      passwordHash,
      nowIso,
    }),
  );

  // Sync display names on auth_user + directus_users + app_user
  for (const [u, fullName] of [
    [staffPrimary, "Jorim Staff (Demo)"],
    [staffSecondary, "Noor van Dijk"],
    [utrechtAdmin, "Marloes Vermeer"],
    [pzhLead, "Lars de Vries"],
    [aachenLead, "Katrin Weber"],
    [lyonLead, "Claire Moreau"],
    [kpmgLead, "Pieter Janssen"],
    [berenschotLead, "Eva Hendriks"],
    [portableFacilitator, "Sanne Bakker"],
  ] as const) {
    const [first, ...rest] = fullName.split(" ");
    const firstName = first ?? null;
    const lastName = rest.join(" ") || null;
    await database.client`UPDATE auth_user SET name = ${fullName} WHERE id = ${u.userId}::uuid`;
    await database.client`UPDATE directus_users SET first_name = ${firstName}, last_name = ${lastName}, status = 'active' WHERE id = ${u.userId}::uuid`;
    await database.client`
      UPDATE app_user
      SET display_name = ${fullName},
          onboarding_answer_json = '{"version":"26-nov-26","data":[],"skipped":true}'::json,
          updated_at = ${nowIso}
      WHERE id = ${u.appUserId}::uuid
    `;
  }
  await database.client`
    UPDATE app_user
    SET onboarding_answer_json = '{"version":"26-nov-26","data":[],"skipped":true}'::json
    WHERE email IN (${baseSummary.staff_email}, ${baseSummary.customer_email})
  `;

  // 3. Organisations & Billing Accounts (spread across past 5 months for sign-up trend chart)
  const ORGS = {
    utrecht: {
      id: uid("org-utrecht"),
      name: "Gemeente Utrecht",
      stage: "customer",
      isPartner: false,
      ownerAppUserId: staffPrimary.appUserId,
      createdAt: daysAgo(135).toISOString(),
      tier: "changemaker",
      paymentMode: "offline",
      billingPeriod: "annual",
      typeDiscount: null,
      status: "active",
      seats: 15,
      kvk: "30280353",
      vat: "NL001902847B01",
      peppol: "0106:30280353",
      delivery: "peppol",
      city: "Utrecht",
      country: "Netherlands",
      countryCode: "NL",
    },
    pzh: {
      id: uid("org-pzh"),
      name: "Provincie Zuid-Holland",
      stage: "prospect",
      isPartner: false,
      ownerAppUserId: staffPrimary.appUserId,
      createdAt: daysAgo(92).toISOString(),
      tier: "changemaker",
      paymentMode: "none",
      billingPeriod: "annual",
      typeDiscount: "trial",
      status: "trialing",
      seats: 8,
      kvk: "27375169",
      vat: "NL001598231B01",
      peppol: "0106:27375169",
      delivery: "peppol",
      city: "Den Haag",
      country: "Netherlands",
      countryCode: "NL",
    },
    aachen: {
      id: uid("org-aachen"),
      name: "Stadt Aachen",
      stage: "prospect",
      isPartner: false,
      ownerAppUserId: staffSecondary.appUserId,
      createdAt: daysAgo(58).toISOString(),
      tier: "innovator",
      paymentMode: "mollie",
      billingPeriod: "monthly",
      typeDiscount: null,
      status: "active",
      seats: 5,
      kvk: null,
      vat: "DE121689855",
      peppol: "0204:053340002000",
      delivery: "email",
      city: "Aachen",
      country: "Germany",
      countryCode: "DE",
    },
    lyon: {
      id: uid("org-lyon"),
      name: "Métropole de Lyon",
      stage: "customer",
      isPartner: false,
      ownerAppUserId: staffSecondary.appUserId,
      createdAt: daysAgo(24).toISOString(),
      tier: "changemaker",
      paymentMode: "offline",
      billingPeriod: "annual",
      typeDiscount: null,
      status: "active",
      seats: 12,
      kvk: null,
      vat: "FR38200046977",
      peppol: null,
      delivery: "email",
      city: "Lyon",
      country: "France",
      countryCode: "FR",
    },
    kpmg: {
      id: uid("org-kpmg"),
      name: "KPMG Public Advisory NL",
      stage: "customer",
      isPartner: true,
      ownerAppUserId: staffPrimary.appUserId,
      createdAt: daysAgo(160).toISOString(),
      tier: "guardian",
      paymentMode: "offline",
      billingPeriod: "annual",
      typeDiscount: null,
      status: "active",
      seats: 25,
      kvk: "33263682",
      vat: "NL804651932B01",
      peppol: "0106:33263682",
      delivery: "peppol",
      city: "Amstelveen",
      country: "Netherlands",
      countryCode: "NL",
    },
    berenschot: {
      id: uid("org-berenschot"),
      name: "Berenschot Participatie",
      stage: "customer",
      isPartner: true,
      ownerAppUserId: staffSecondary.appUserId,
      createdAt: daysAgo(75).toISOString(),
      tier: "changemaker",
      paymentMode: "offline",
      billingPeriod: "annual",
      typeDiscount: null,
      status: "active",
      seats: 10,
      kvk: "30096605",
      vat: "NL008412763B01",
      peppol: "0106:30096605",
      delivery: "email",
      city: "Utrecht",
      country: "Netherlands",
      countryCode: "NL",
    },
    waterschap: {
      id: uid("org-waterschap"),
      name: "Waterschap Rivierenland",
      stage: "prospect",
      isPartner: false,
      ownerAppUserId: staffPrimary.appUserId,
      createdAt: daysAgo(12).toISOString(),
      tier: "free",
      paymentMode: "none",
      billingPeriod: null,
      typeDiscount: null,
      status: "none",
      seats: 3,
      kvk: "09214620",
      vat: null,
      peppol: null,
      delivery: null,
      city: "Tiel",
      country: "Netherlands",
      countryCode: "NL",
    },
  } as const;

  for (const [slug, o] of Object.entries(ORGS)) {
    const billingId = uid(`billing-${slug}`);
    await db
      .insert(schema.org)
      .values({
        id: o.id,
        name: o.name,
        account_stage: o.stage,
        is_partner: o.isPartner,
        created_by: o.ownerAppUserId,
        created_at: o.createdAt,
        updated_at: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.org.id,
        set: {
          name: o.name,
          account_stage: o.stage,
          is_partner: o.isPartner,
          created_by: o.ownerAppUserId,
          updated_at: nowIso,
        },
      });

    await db
      .insert(schema.billing_account)
      .values({
        id: billingId,
        org_id: o.id,
        account_manager_id: o.ownerAppUserId,
        label: `${o.name} Billing`,
        tier: o.tier,
        status: o.status,
        payment_mode: o.paymentMode,
        billing_period: o.billingPeriod,
        type_discount: o.typeDiscount,
        provisioned_seats: o.seats,
        tier_expires_at:
          o.typeDiscount === "trial"
            ? daysFromNow(14).toISOString()
            : o.tier !== "free"
              ? daysFromNow(240).toISOString()
              : null,
        mollie_customer_id: o.paymentMode === "mollie" ? `cst_demo_${slug}` : null,
        mollie_subscription_id: o.paymentMode === "mollie" ? `sub_demo_${slug}` : null,
        kvk_number: o.kvk,
        billing_vat_id: o.vat,
        peppol_id: o.peppol,
        peppol_name: o.peppol ? o.name : null,
        invoice_delivery: o.delivery,
        billing_legal_name: o.name,
        billing_city: o.city,
        billing_country: o.country,
        billing_country_code: o.countryCode,
        billing_email: `financien@${slug}.test`,
        created_at: o.createdAt,
        updated_at: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.billing_account.id,
        set: {
          account_manager_id: o.ownerAppUserId,
          tier: o.tier,
          status: o.status,
          payment_mode: o.paymentMode,
          billing_period: o.billingPeriod,
          type_discount: o.typeDiscount,
          tier_expires_at:
            o.typeDiscount === "trial"
              ? daysFromNow(14).toISOString()
              : o.tier !== "free"
                ? daysFromNow(240).toISOString()
                : null,
          provisioned_seats: o.seats,
          peppol_id: o.peppol,
          invoice_delivery: o.delivery,
          updated_at: nowIso,
        },
      });
  }

  // Upgrade Example Town Council billing account to active changemaker so customer card & ledger shine
  await database.client`
    UPDATE billing_account
    SET tier = 'changemaker',
        status = 'active',
        payment_mode = 'offline',
        billing_period = 'annual',
        provisioned_seats = 5,
        billing_legal_name = ${ORG_NAME},
        billing_city = 'Amersfoort',
        billing_country = 'Netherlands',
        billing_country_code = 'NL',
        updated_at = ${nowIso}
    WHERE org_id = ${DEMO_IDS.org}::uuid
  `;

  // Org memberships & workspaces
  const orgMemberships = [
    {
      key: "om-utrecht-admin",
      orgId: ORGS.utrecht.id,
      userId: utrechtAdmin.appUserId,
      role: "admin",
    },
    {
      key: "om-utrecht-sanne",
      orgId: ORGS.utrecht.id,
      userId: portableFacilitator.appUserId,
      role: "member",
    },
    { key: "om-pzh-admin", orgId: ORGS.pzh.id, userId: pzhLead.appUserId, role: "admin" },
    { key: "om-aachen-admin", orgId: ORGS.aachen.id, userId: aachenLead.appUserId, role: "admin" },
    { key: "om-lyon-admin", orgId: ORGS.lyon.id, userId: lyonLead.appUserId, role: "admin" },
    { key: "om-kpmg-admin", orgId: ORGS.kpmg.id, userId: kpmgLead.appUserId, role: "admin" },
    {
      key: "om-kpmg-sanne",
      orgId: ORGS.kpmg.id,
      userId: portableFacilitator.appUserId,
      role: "member",
    },
    {
      key: "om-berenschot-admin",
      orgId: ORGS.berenschot.id,
      userId: berenschotLead.appUserId,
      role: "admin",
    },
  ] as const;

  for (const m of orgMemberships) {
    await db
      .insert(schema.org_membership)
      .values({
        id: uid(m.key),
        org_id: m.orgId,
        user_id: m.userId,
        role: m.role,
        created_at: nowIso,
        updated_at: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.org_membership.id,
        set: { role: m.role, deleted_at: null, updated_at: nowIso },
      });
  }

  // Regular + Partner-managed workspaces
  const workspaces = [
    {
      id: uid("ws-utrecht-omgevingsvisie"),
      orgId: ORGS.utrecht.id,
      billingId: uid("billing-utrecht"),
      name: "Omgevingsvisie 2040",
      ownerId: utrechtAdmin.appUserId,
      usageContext: "internal",
      effectiveClientId: null,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: null,
      dataOwnerEmail: null,
    },
    {
      id: uid("ws-aachen-buergerdialog"),
      orgId: ORGS.aachen.id,
      billingId: uid("billing-aachen"),
      name: "Bürgerdialog Mobilität",
      ownerId: aachenLead.appUserId,
      usageContext: "internal",
      effectiveClientId: null,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: null,
      dataOwnerEmail: null,
    },
    {
      id: uid("ws-lyon-convention"),
      orgId: ORGS.lyon.id,
      billingId: uid("billing-lyon"),
      name: "Convention Citoyenne Métropole",
      ownerId: lyonLead.appUserId,
      usageContext: "internal",
      effectiveClientId: null,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: null,
      dataOwnerEmail: null,
    },
    {
      id: uid("ws-pzh-klimaat"),
      orgId: ORGS.pzh.id,
      billingId: uid("billing-pzh"),
      name: "Burgerberaad Klimaat 2027 (Trial)",
      ownerId: pzhLead.appUserId,
      usageContext: "internal",
      effectiveClientId: null,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: null,
      dataOwnerEmail: null,
    },
    // Partner-managed workspace 1: active_managed under KPMG for Waterschap Rivierenland
    {
      id: uid("ws-kpmg-managed-waterschap"),
      orgId: ORGS.kpmg.id,
      billingId: uid("billing-kpmg"),
      name: "Dijkversterking Participatie (Managed)",
      ownerId: kpmgLead.appUserId,
      usageContext: "external",
      effectiveClientId: ORGS.waterschap.id,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: "Waterschap Rivierenland",
      dataOwnerEmail: "participatie@waterschap.test",
    },
    // Partner-managed workspace 2: handoff_pending under KPMG -> Provincie Zuid-Holland
    {
      id: uid("ws-kpmg-managed-pzh"),
      orgId: ORGS.kpmg.id,
      billingId: uid("billing-kpmg"),
      name: "Energietransitie Zuid-Holland",
      ownerId: kpmgLead.appUserId,
      usageContext: "external",
      effectiveClientId: ORGS.pzh.id,
      handoffStatus: "pending",
      handoffTargetId: ORGS.pzh.id,
      dataOwnerName: "Provincie Zuid-Holland",
      dataOwnerEmail: "l.devries@pzh.test",
    },
    // Partner-managed workspace 3: active_managed under Berenschot for Gemeente Utrecht
    {
      id: uid("ws-berenschot-managed-utrecht"),
      orgId: ORGS.berenschot.id,
      billingId: uid("billing-berenschot"),
      name: "Wijkdialogen Overvecht",
      ownerId: berenschotLead.appUserId,
      usageContext: "external",
      effectiveClientId: ORGS.utrecht.id,
      handoffStatus: null,
      handoffTargetId: null,
      dataOwnerName: "Gemeente Utrecht",
      dataOwnerEmail: "m.vermeer@utrecht.test",
    },
  ] as const;

  for (const w of workspaces) {
    await db
      .insert(schema.workspace)
      .values({
        id: w.id,
        org_id: w.orgId,
        billing_account_id: w.billingId,
        billed_to_team_id: w.usageContext === "external" ? w.orgId : null,
        name: w.name,
        visibility: "open_to_organisation",
        is_default: w.usageContext === "internal",
        usage_context: w.usageContext,
        effective_client_team_id: w.effectiveClientId,
        handoff_status: w.handoffStatus,
        handoff_target_team_id: w.handoffTargetId,
        data_owner_org_name: w.dataOwnerName,
        data_owner_email: w.dataOwnerEmail,
        created_by: w.ownerId,
        created_at: daysAgo(30).toISOString(),
        updated_at: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.workspace.id,
        set: {
          name: w.name,
          usage_context: w.usageContext,
          effective_client_team_id: w.effectiveClientId,
          handoff_status: w.handoffStatus,
          handoff_target_team_id: w.handoffTargetId,
          data_owner_org_name: w.dataOwnerName,
          data_owner_email: w.dataOwnerEmail,
          updated_at: nowIso,
        },
      });

    await db
      .insert(schema.workspace_membership)
      .values({
        id: uid(`wm-${w.id}`),
        workspace_id: w.id,
        user_id: w.ownerId,
        role: "owner",
        source: "direct",
        created_at: daysAgo(30).toISOString(),
        updated_at: nowIso,
      })
      .onConflictDoNothing();
  }

  // CRM-only room contacts (no app_user account yet, so People directory shows both kinds)
  const roomContacts = [
    {
      id: uid("rp-pzh-dpo"),
      orgId: ORGS.pzh.id,
      email: "fg-privacy@pzh.test",
      name: "Hendrik van den Berg (FG / DPO)",
      labels: ["privacy_ai", "it_security"],
    },
    {
      id: uid("rp-pzh-inkoop"),
      orgId: ORGS.pzh.id,
      email: "inkoop@pzh.test",
      name: "Fatima El Amrani (Inkoop)",
      labels: ["contract_purchasing", "go_ahead"],
    },
    {
      id: uid("rp-utrecht-ciso"),
      orgId: ORGS.utrecht.id,
      email: "ciso@utrecht.test",
      name: "Bram Koster (CISO)",
      labels: ["it_security"],
    },
  ] as const;

  for (const rp of roomContacts) {
    await db
      .insert(schema.account_room_person)
      .values({
        id: rp.id,
        orgId: rp.orgId,
        email: rp.email,
        name: rp.name,
        labels: [...rp.labels],
        accessGrantedAt: daysAgo(10),
        createdAt: daysAgo(14),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.account_room_person.id,
        set: { name: rp.name, labels: [...rp.labels], updatedAt: now },
      });
  }

  // 4. Deals across all pipeline stages & kinds
  const DEALS = [
    {
      id: uid("deal-pzh-framework"),
      orgId: ORGS.pzh.id,
      name: "Provincie Zuid-Holland: Burgerberaad Klimaat 2027",
      kind: "plan",
      stage: "negotiation",
      ownerUserId: staffPrimary.appUserId,
      expectedValueCents: 2_850_000,
      expectedCloseDate: daysFromNow(18).toISOString().slice(0, 10),
      partnerOrgId: ORGS.kpmg.id,
      lostReason: null,
      notes: "DPIA & GIBIT checklist under final review by FG; procurement ready to sign.",
    },
    {
      id: uid("deal-utrecht-expansion"),
      orgId: ORGS.utrecht.id,
      name: "Gemeente Utrecht: City-wide Participatie Expansion (25 seats)",
      kind: "plan",
      stage: "proposal",
      ownerUserId: staffPrimary.appUserId,
      expectedValueCents: 1_950_000,
      expectedCloseDate: daysFromNow(32).toISOString().slice(0, 10),
      partnerOrgId: ORGS.berenschot.id,
      lostReason: null,
      notes: "Expanding from Omgevingsvisie team to 4 neighbourhood participation teams.",
    },
    {
      id: uid("deal-aachen-pilot"),
      orgId: ORGS.aachen.id,
      name: "Stadt Aachen: Mobilitätsdialog 4 Bezirke",
      kind: "event",
      stage: "qualified",
      ownerUserId: staffSecondary.appUserId,
      expectedValueCents: 890_000,
      expectedCloseDate: daysFromNow(45).toISOString().slice(0, 10),
      partnerOrgId: null,
      lostReason: null,
      notes: "4 district town halls in Q1; testing multilingual German/French border synthesis.",
    },
    {
      id: uid("deal-waterschap-intro"),
      orgId: ORGS.waterschap.id,
      name: "Waterschap Rivierenland: Dijkversterking Handoff Licence",
      kind: "plan",
      stage: "prospect",
      ownerUserId: staffPrimary.appUserId,
      expectedValueCents: 1_200_000,
      expectedCloseDate: daysFromNow(60).toISOString().slice(0, 10),
      partnerOrgId: ORGS.kpmg.id,
      lostReason: null,
      notes: "Direct client licence following KPMG managed delivery.",
    },
    {
      id: uid("deal-lyon-annual"),
      orgId: ORGS.lyon.id,
      name: "Métropole de Lyon: Convention Citoyenne Annual Plan",
      kind: "plan",
      stage: "won",
      ownerUserId: staffSecondary.appUserId,
      expectedValueCents: 2_400_000,
      expectedCloseDate: daysAgo(20).toISOString().slice(0, 10),
      partnerOrgId: null,
      lostReason: null,
      notes: "Signed annual changemaker licence + French facilitator cohort.",
    },
    {
      id: uid("deal-kpmg-cohort"),
      orgId: ORGS.kpmg.id,
      name: "KPMG Advisory: 12-Consultant Practitioner Certification",
      kind: "training",
      stage: "won",
      ownerUserId: staffPrimary.appUserId,
      expectedValueCents: 1_440_000,
      expectedCloseDate: daysAgo(35).toISOString().slice(0, 10),
      partnerOrgId: null,
      lostReason: null,
      notes: "Certified advisory cohort for public-sector engagements.",
    },
    {
      id: uid("deal-lost-sample"),
      orgId: DEMO_IDS.org,
      name: "Example Town Council: Summer Festival Add-on",
      kind: "event",
      stage: "lost",
      ownerUserId: staffSecondary.appUserId,
      expectedValueCents: 450_000,
      expectedCloseDate: daysAgo(15).toISOString().slice(0, 10),
      partnerOrgId: null,
      lostReason: "Postponed municipal budget cycle to Q3",
      notes: "Revisit in autumn budget round.",
    },
  ] as const;

  for (const d of DEALS) {
    await db
      .insert(schema.account_deal)
      .values({
        id: d.id,
        orgId: d.orgId,
        name: d.name,
        kind: d.kind,
        stage: d.stage,
        ownerUserId: d.ownerUserId,
        expectedValueCents: d.expectedValueCents,
        expectedCloseDate: d.expectedCloseDate,
        partnerOrgId: d.partnerOrgId,
        lostReason: d.lostReason,
        notes: d.notes,
        createdAt: daysAgo(40),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.account_deal.id,
        set: {
          name: d.name,
          kind: d.kind,
          stage: d.stage,
          ownerUserId: d.ownerUserId,
          expectedValueCents: d.expectedValueCents,
          expectedCloseDate: d.expectedCloseDate,
          partnerOrgId: d.partnerOrgId,
          lostReason: d.lostReason,
          notes: d.notes,
          updatedAt: now,
        },
      });
    // The deal service notes on the timeline when a deal is won, and the "offer signed"
    // email flow starts from that note alone. A won demo deal gets the same note, dated
    // when it closed, so the demo shows the flow as a deal won in the app would start it.
    if (d.stage === "won")
      await db
        .insert(schema.account_event)
        .values({
          id: uid(`deal-won:${d.id}`),
          orgId: d.orgId,
          actorKind: "staff",
          actorUserId: null,
          type: DEAL_WON_EVENT,
          subjectType: "deal",
          subjectId: d.id,
          detail: { from: "negotiation" },
          createdAt: new Date(`${d.expectedCloseDate}T09:00:00.000Z`),
        })
        .onConflictDoNothing();
  }

  // Link base demo offer to an active deal on Example Town Council too
  const exampleDealId = uid("deal-example-town-annual");
  await db
    .insert(schema.account_deal)
    .values({
      id: exampleDealId,
      orgId: DEMO_IDS.org,
      name: "Example Town Council: Annual Changemaker Licence",
      kind: "plan",
      stage: "proposal",
      ownerUserId: staffPrimary.appUserId,
      expectedValueCents: 1_250_000,
      expectedCloseDate: daysFromNow(10).toISOString().slice(0, 10),
      notes: "Offer sent and viewed; waiting on PO number.",
      createdAt: daysAgo(14),
      updatedAt: now,
    })
    .onConflictDoNothing();

  // 5. Quotes (Offers) & Invoices Ledger (note: sent/signed documents have freeze triggers, so insert-if-absent)
  const DOCUMENTS = [
    {
      id: uid("doc-quote-pzh"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "offer",
      title: "Subscription offer Q-2026-089",
      language: "nl",
      reference: "Q-2026-089",
      template: "subscription",
      status: "viewed",
      requiresSignature: true,
      subtotalCents: 2_850_000,
      vatCents: 598_500,
      totalCents: 3_448_500,
      currency: "EUR",
      validUntil: daysFromNow(21).toISOString().slice(0, 10),
      exactId: null,
      issuedOn: null,
      dueOn: null,
      invoiceStatus: null,
      paidAt: null,
      paymentReference: null,
      sentAt: daysAgo(6),
      viewedAt: daysAgo(2),
      signedAt: null,
      body: "Offerte Q-2026-089: Provincie Zuid-Holland Burgerberaad Klimaat 2027 (dembrane changemaker + begeleiding).",
    },
    {
      id: uid("doc-quote-utrecht-draft"),
      orgId: ORGS.utrecht.id,
      dealId: uid("deal-utrecht-expansion"),
      kind: "offer",
      title: "Subscription offer Q-2026-094 (Draft)",
      language: "nl",
      reference: "Q-2026-094",
      template: "subscription",
      status: "draft",
      requiresSignature: true,
      subtotalCents: 1_950_000,
      vatCents: 409_500,
      totalCents: 2_359_500,
      currency: "EUR",
      validUntil: daysFromNow(30).toISOString().slice(0, 10),
      exactId: null,
      issuedOn: null,
      dueOn: null,
      invoiceStatus: null,
      paidAt: null,
      paymentReference: null,
      sentAt: null,
      viewedAt: null,
      signedAt: null,
      body: "Conceptofferte Q-2026-094: Uitbreiding Gemeente Utrecht naar 25 seats.",
    },
    {
      id: uid("doc-inv-utrecht-paid"),
      orgId: ORGS.utrecht.id,
      dealId: null,
      kind: "invoice",
      title: "Invoice 2026-0312",
      language: "nl",
      reference: "2026-0312",
      template: null,
      status: "sent",
      requiresSignature: false,
      subtotalCents: 1_500_000,
      vatCents: 315_000,
      totalCents: 1_815_000,
      currency: "EUR",
      validUntil: null,
      exactId: "DEMO-EXACT-0312",
      issuedOn: daysAgo(60).toISOString().slice(0, 10),
      dueOn: daysAgo(30).toISOString().slice(0, 10),
      invoiceStatus: "paid",
      paidAt: daysAgo(34),
      paymentReference: "PEPPOL-UTR-2026-0312",
      sentAt: daysAgo(60),
      viewedAt: daysAgo(58),
      signedAt: null,
      body: "Factuur 2026-0312: Gemeente Utrecht jaarlicentie Omgevingsvisie.",
    },
    {
      id: uid("doc-inv-lyon-paid"),
      orgId: ORGS.lyon.id,
      dealId: uid("deal-lyon-annual"),
      kind: "invoice",
      title: "Invoice 2026-0398",
      language: "en",
      reference: "2026-0398",
      template: null,
      status: "sent",
      requiresSignature: false,
      subtotalCents: 2_400_000,
      vatCents: 0,
      totalCents: 2_400_000,
      currency: "EUR",
      validUntil: null,
      exactId: "DEMO-EXACT-0398",
      issuedOn: daysAgo(20).toISOString().slice(0, 10),
      dueOn: daysFromNow(10).toISOString().slice(0, 10),
      invoiceStatus: "paid",
      paidAt: daysAgo(5),
      paymentReference: "SEPA-LYON-2026-0398",
      sentAt: daysAgo(20),
      viewedAt: daysAgo(18),
      signedAt: null,
      body: "Invoice 2026-0398: Métropole de Lyon annual changemaker licence (reverse-charged VAT).",
    },
    {
      id: uid("doc-inv-kpmg-overdue"),
      orgId: ORGS.kpmg.id,
      dealId: uid("deal-kpmg-cohort"),
      kind: "invoice",
      title: "Invoice 2026-0355",
      language: "nl",
      reference: "2026-0355",
      template: null,
      status: "sent",
      requiresSignature: false,
      subtotalCents: 1_440_000,
      vatCents: 302_400,
      totalCents: 1_742_400,
      currency: "EUR",
      validUntil: null,
      exactId: "DEMO-EXACT-0355",
      issuedOn: daysAgo(42).toISOString().slice(0, 10),
      dueOn: daysAgo(12).toISOString().slice(0, 10),
      invoiceStatus: "overdue",
      paidAt: null,
      paymentReference: "2026-0355",
      sentAt: daysAgo(42),
      viewedAt: daysAgo(40),
      signedAt: null,
      body: "Factuur 2026-0355: KPMG Practitioner Cohort (12 deelnemers). Wacht op kostenplaatsgoedkeuring.",
    },
  ] as const;

  for (const doc of DOCUMENTS) {
    await db
      .insert(schema.account_document)
      .values({
        id: doc.id,
        orgId: doc.orgId,
        dealId: doc.dealId,
        kind: doc.kind,
        title: doc.title,
        language: doc.language,
        reference: doc.reference,
        template: doc.template,
        body: doc.body,
        sha256: sha256(doc.body),
        requiresSignature: doc.requiresSignature,
        status: doc.status,
        subtotalCents: doc.subtotalCents,
        vatCents: doc.vatCents,
        totalCents: doc.totalCents,
        currency: doc.currency,
        validUntil: doc.validUntil,
        exactId: doc.exactId,
        issuedOn: doc.issuedOn,
        dueOn: doc.dueOn,
        invoiceStatus: doc.invoiceStatus,
        paidAt: doc.paidAt,
        paymentUrl:
          doc.invoiceStatus === "overdue" ? "https://mollie.test/pay/demo-2026-0355" : null,
        paymentReference: doc.paymentReference,
        sentAt: doc.sentAt,
        viewedAt: doc.viewedAt,
        signedAt: doc.signedAt,
        createdBy: staffPrimary.userId,
        createdAt: doc.sentAt ?? daysAgo(3),
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  // 6. Shared Client Workspaces (`dembrane x <client>`) + Curated Data Room + Papermark View Telemetry
  const sharedStore = sharedWorkspacesStorage(db);
  for (const targetOrgId of [ORGS.pzh.id, DEMO_IDS.org, ORGS.utrecht.id]) {
    await sharedStore.provisionSharedWorkspace({
      orgId: targetOrgId,
      staffAppUserId: staffPrimary.appUserId,
      autoInviteOrgAdmins: true,
      now,
    });
  }

  // Curated Data Room items + client view events for Provincie Zuid-Holland
  const roomItems = [
    {
      id: uid("ri-pzh-quote"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "document" as const,
      title: "Offerte Q-2026-089: Burgerberaad Klimaat",
      description: "Inclusief SLA, verwerkersovereenkomst (BIO) en 8 facilitator-seats.",
      targetId: uid("doc-quote-pzh"),
      externalUrl: null,
      pinned: true,
      position: 1,
      views: [
        { id: uid("rv-1"), email: "l.devries@pzh.test", seconds: 215, at: hoursAgo(26) },
        { id: uid("rv-2"), email: "inkoop@pzh.test", seconds: 340, at: hoursAgo(5) },
      ],
    },
    {
      id: uid("ri-pzh-dpia"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "link" as const,
      title: "EU AI Act & BIO/ISO-27001 Security Dossier",
      description: "EU-resident verwerking (Frankfurt/Amsterdam), geen modeltraining op klantdata.",
      targetId: null,
      externalUrl: "https://dembrane.com/legal",
      pinned: true,
      position: 2,
      views: [{ id: uid("rv-3"), email: "fg-privacy@pzh.test", seconds: 480, at: hoursAgo(14) }],
    },
    {
      id: uid("ri-pzh-checklist"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "checklist" as const,
      title: "Onboarding & Kick-off Stappenplan Q1 2027",
      description:
        "1. Verwerkersovereenkomst tekenen · 2. Peppol-ID bevestigen · 3. Facilitator training plannen",
      targetId: null,
      externalUrl: null,
      pinned: false,
      position: 3,
      views: [{ id: uid("rv-4"), email: "l.devries@pzh.test", seconds: 95, at: hoursAgo(3) }],
    },
  ];

  for (const item of roomItems) {
    const lastView = item.views[item.views.length - 1];
    await db
      .insert(schema.account_room_item)
      .values({
        id: item.id,
        orgId: item.orgId,
        dealId: item.dealId,
        kind: item.kind,
        title: item.title,
        description: item.description,
        targetId: item.targetId,
        externalUrl: item.externalUrl,
        visibleToClient: true,
        pinned: item.pinned,
        position: item.position,
        viewCount: item.views.length,
        lastViewedAt: lastView ? lastView.at : null,
        lastViewedByEmail: lastView ? lastView.email : null,
        createdBy: staffPrimary.appUserId,
        createdAt: daysAgo(7),
      })
      .onConflictDoUpdate({
        target: schema.account_room_item.id,
        set: {
          title: item.title,
          description: item.description,
          pinned: item.pinned,
          viewCount: item.views.length,
          lastViewedAt: lastView ? lastView.at : null,
          lastViewedByEmail: lastView ? lastView.email : null,
        },
      });

    for (const v of item.views) {
      await db
        .insert(schema.account_room_view_event)
        .values({
          id: v.id,
          roomItemId: item.id,
          orgId: item.orgId,
          viewerEmail: v.email,
          durationSeconds: v.seconds,
          viewedAt: v.at,
        })
        .onConflictDoNothing();
    }
  }

  // 7. Support Labels, `/` Macros, and Multilingual Support Tickets (NL cached, DE un-cached, FR urgent, EN snoozed + historical resolved)
  const parityStore = supportStaffParityStorage(db);
  await parityStore.listMacrosWithAutoSeed(nowIso);
  await database.client`DELETE FROM support_macro WHERE shortcut = '/access'`;

  const LABELS = [
    { id: uid("lbl-multilingual"), slug: "multilingual", name: "Multilingual", color: "indigo" },
    { id: uid("lbl-dpa-bio"), slug: "dpa-bio", name: "DPA & BIO", color: "teal" },
    { id: uid("lbl-peppol"), slug: "peppol-billing", name: "Peppol & Billing", color: "amber" },
    { id: uid("lbl-audio"), slug: "audio-upload", name: "Audio Upload", color: "red" },
    { id: uid("lbl-procurement"), slug: "procurement", name: "Procurement", color: "violet" },
  ] as const;

  for (const l of LABELS) {
    await db
      .insert(schema.support_label)
      .values({ id: l.id, slug: l.slug, name: l.name, color: l.color, createdAt: daysAgo(30) })
      .onConflictDoUpdate({
        target: schema.support_label.slug,
        set: { name: l.name, color: l.color },
      });
  }

  // Fetch canonical label IDs by slug (in case slug already existed)
  const labelRows = await parityStore.listLabels();
  const labelIdBySlug = new Map(labelRows.map((l) => [l.slug, l.id]));

  // Ticket A: Dutch ticket from Gemeente Utrecht WITH pre-cached English translation so toggle works immediately!
  const nlTicketId = uid("ticket-nl-utrecht");
  const nlMsg1Id = uid("ticket-nl-utrecht-msg-1");
  const nlMsg2Id = uid("ticket-nl-utrecht-msg-2");
  const nlSubject = "Vraag over BIO-bijlage bij de verwerkersovereenkomst en Peppol facturatie";
  const nlBody1 = `Goedemorgen team dembrane,

Onze CISO vraagt of jullie standaard verwerkersovereenkomst al de nieuwe BIO-maatregelen bevat voor gemeentelijke burgerberaden. Daarnaast willen we graag ons Peppol-ID (0106:30280353) koppelen voor de volgende factuur.

Alvast bedankt!
Marloes`;
  const nlBody2 =
    "Nog een kleine aanvulling: kunnen wij ook twee observanten van de gemeenteraad meekijkrechten geven in de gedeelde omgeving zonder extra licentiekosten?";

  await db
    .insert(schema.support_ticket)
    .values({
      id: nlTicketId,
      kind: "request",
      scope: "account",
      orgId: ORGS.utrecht.id,
      workspaceId: uid("ws-utrecht-omgevingsvisie"),
      subject: nlSubject,
      status: "waiting_on_dembrane",
      category: "question",
      openedBy: utrechtAdmin.userId,
      requesterUserId: utrechtAdmin.userId,
      assigneeUserId: staffPrimary.userId,
      source: "accounts",
      priority: "high",
      slaDueAt: hoursFromNow(2),
      context: {
        locale: "nl-NL",
        staff_translation: {
          detected_language_code: "nl",
          detected_language_name: "Dutch",
          subject_en:
            "Question about the BIO annex to the data processing agreement and Peppol e-invoicing",
          messages_en: {
            [nlMsg1Id]: `Good morning dembrane team,

Our CISO is asking whether your standard Data Processing Agreement already includes the updated BIO security controls for municipal citizens' assemblies. In addition, we would like to link our Peppol ID (0106:30280353) for the upcoming invoice.

Thanks in advance!
Marloes`,
            [nlMsg2Id]:
              "One small follow-up: can we also grant two city council observers read-only access in the shared workspace without extra seat charges?",
          },
          translated_at: hoursAgo(1).toISOString(),
        },
      },
      createdAt: hoursAgo(3),
      updatedAt: hoursAgo(1),
    })
    .onConflictDoNothing();

  await db
    .insert(schema.support_ticket_message)
    .values([
      {
        id: nlMsg1Id,
        ticketId: nlTicketId,
        authorUserId: utrechtAdmin.userId,
        fromStaff: false,
        visibility: "public",
        body: nlBody1,
        createdAt: hoursAgo(3),
      },
      {
        id: nlMsg2Id,
        ticketId: nlTicketId,
        authorUserId: utrechtAdmin.userId,
        fromStaff: false,
        visibility: "public",
        body: nlBody2,
        createdAt: hoursAgo(2),
      },
    ])
    .onConflictDoNothing();

  // Ticket B: German ticket from Stadt Aachen (UN-CACHED so clicking "Translate thread to English" runs live!)
  const deTicketId = uid("ticket-de-aachen");
  await db
    .insert(schema.support_ticket)
    .values({
      id: deTicketId,
      kind: "request",
      scope: "workspace",
      orgId: ORGS.aachen.id,
      workspaceId: uid("ws-aachen-buergerdialog"),
      subject: "Tischgespräche aus vier Stadtbezirken in einem Themennetz zusammenführen?",
      status: "waiting_on_dembrane",
      category: "question",
      openedBy: aachenLead.userId,
      requesterUserId: aachenLead.userId,
      assigneeUserId: null,
      source: "app",
      priority: "normal",
      slaDueAt: new Date(computeDefaultSlaDueAt("normal", hoursAgo(5).toISOString())),
      context: { locale: "de-DE" },
      createdAt: hoursAgo(5),
      updatedAt: hoursAgo(5),
    })
    .onConflictDoNothing();

  await db
    .insert(schema.support_ticket_message)
    .values({
      id: uid("ticket-de-aachen-msg-1"),
      ticketId: deTicketId,
      authorUserId: aachenLead.userId,
      fromStaff: false,
      visibility: "public",
      body: `Hallo liebes dembrane-Team,

wir planen im Januar vier Bürgerdialoge zur Mobilitätswende in Aachen. Können wir alle 24 Tischaufnahmen in einem gemeinsamen Projekt analysieren und trotzdem nach Stadtbezirk filtern?

Viele Grüße
Katrin Weber`,
      createdAt: hoursAgo(5),
    })
    .onConflictDoNothing();

  // Ticket C: Urgent French audio upload ticket near SLA breach
  const frTicketId = uid("ticket-fr-lyon");
  await db
    .insert(schema.support_ticket)
    .values({
      id: frTicketId,
      kind: "request",
      scope: "workspace",
      orgId: ORGS.lyon.id,
      subject: "Import audio M4A bloqué à 92 % sur un enregistrement de 2 h 40",
      status: "waiting_on_dembrane",
      category: "problem",
      openedBy: lyonLead.userId,
      requesterUserId: lyonLead.userId,
      assigneeUserId: null,
      source: "app",
      priority: "urgent",
      slaDueAt: hoursFromNow(0.75),
      context: {
        locale: "fr-FR",
        staff_translation: {
          detected_language_code: "fr",
          detected_language_name: "French",
          subject_en: "M4A audio import stuck at 92% on a 2h40 recording",
          messages_en: {
            [uid("ticket-fr-lyon-msg-1")]:
              "Hello, our plenary table recording from last night (Zoom H4n, 410 MB M4A) stops at 92% upload. Our facilitators present the synthesis tomorrow morning at 09:30. Could someone take a look urgently?",
          },
          translated_at: hoursAgo(1).toISOString(),
        },
      },
      createdAt: hoursAgo(1.25),
      updatedAt: hoursAgo(1),
    })
    .onConflictDoNothing();

  await db
    .insert(schema.support_ticket_message)
    .values({
      id: uid("ticket-fr-lyon-msg-1"),
      ticketId: frTicketId,
      authorUserId: lyonLead.userId,
      fromStaff: false,
      visibility: "public",
      body: "Bonjour, l'enregistrement de la table plénière d'hier soir (Zoom H4n, 410 Mo en M4A) bloque à 92 % lors du téléversement. Nos facilitateurs présentent la synthèse demain matin à 09h30. Pouvez-vous regarder en urgence ?",
      createdAt: hoursAgo(1.25),
    })
    .onConflictDoNothing();

  // Ticket D: Snoozed waiting-on-customer ticket so Snoozed queue has data
  const snoozedTicketId = uid("ticket-snoozed-pzh");
  await db
    .insert(schema.support_ticket)
    .values({
      id: snoozedTicketId,
      kind: "request",
      scope: "account",
      orgId: ORGS.pzh.id,
      subject: "SSO SAML metadata exchange with Provincie Zuid-Holland IdP",
      status: "waiting_on_customer",
      category: "account_access",
      openedBy: pzhLead.userId,
      requesterUserId: pzhLead.userId,
      assigneeUserId: staffSecondary.userId,
      source: "accounts",
      priority: "low",
      snoozedUntil: daysFromNow(3),
      firstResponseAt: daysAgo(2),
      context: { locale: "en-US" },
      createdAt: daysAgo(3),
      updatedAt: daysAgo(2),
    })
    .onConflictDoNothing();

  await db
    .insert(schema.support_ticket_message)
    .values([
      {
        id: uid("ticket-snoozed-msg-1"),
        ticketId: snoozedTicketId,
        authorUserId: pzhLead.userId,
        fromStaff: false,
        visibility: "public",
        body: "Could you share your SAMLACS URL and entity ID for our IT identity team next week?",
        createdAt: daysAgo(3),
      },
      {
        id: uid("ticket-snoozed-msg-2"),
        ticketId: snoozedTicketId,
        authorUserId: staffSecondary.userId,
        fromStaff: true,
        visibility: "public",
        body: "Shared our metadata XML in the Provincie Zuid-Holland Data Room. Snoozing until Thursday while your IdP admin configures the claim mapping.",
        createdAt: daysAgo(2),
      },
    ])
    .onConflictDoNothing();

  // Historical resolved tickets across the past 5 months so Overview monthly ticket chart has multi-month bars
  const historicalMonths = [140, 110, 82, 50, 22] as const;
  for (const [idx, dAgo] of historicalMonths.entries()) {
    const histId = uid(`ticket-hist-${idx}`);
    const opened = daysAgo(dAgo);
    const resolved = daysAgo(dAgo - 1);
    await db
      .insert(schema.support_ticket)
      .values({
        id: histId,
        kind: "request",
        scope: "account",
        orgId: idx % 2 === 0 ? ORGS.utrecht.id : ORGS.kpmg.id,
        subject: `Resolved historical support thread #${idx + 1}`,
        status: "resolved",
        category: "question",
        openedBy: utrechtAdmin.userId,
        requesterUserId: utrechtAdmin.userId,
        assigneeUserId: staffPrimary.userId,
        source: "app",
        priority: "normal",
        firstResponseAt: new Date(opened.getTime() + 1_800_000),
        resolvedAt: resolved,
        createdAt: opened,
        updatedAt: resolved,
      })
      .onConflictDoNothing();
  }

  // Attach labels to tickets
  const ticketLabels: Array<[string, string]> = [
    [nlTicketId, "multilingual"],
    [nlTicketId, "dpa-bio"],
    [nlTicketId, "peppol-billing"],
    [deTicketId, "multilingual"],
    [frTicketId, "multilingual"],
    [frTicketId, "audio-upload"],
    [snoozedTicketId, "procurement"],
  ];
  for (const [tId, slug] of ticketLabels) {
    const lId = labelIdBySlug.get(slug);
    if (lId) {
      await db
        .insert(schema.support_ticket_label)
        .values({ ticketId: tId, labelId: lId })
        .onConflictDoNothing();
    }
  }

  // 8. Overview & Triage: sam Proposals, Calculator Signals, and Negative AI Response Feedback
  const PROPOSALS = [
    {
      id: uid("prop-sam-pzh-stage"),
      source: "sam",
      kind: "deal_stage_advance",
      title: "Move Provincie Zuid-Holland deal to Closing: FG & Inkoop viewed Offerte twice today",
      summary:
        "Fatima El Amrani (Inkoop) spent 5m 40s on Offerte Q-2026-089 and Hendrik van den Berg (FG) reviewed the BIO dossier for 8m.",
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      personEmail: "inkoop@pzh.test",
      payload: {
        recommended_action: "Send signing reminder to Lars de Vries",
        deal_value_eur: 28500,
      },
    },
    {
      id: uid("prop-sam-utrecht-quote"),
      source: "sam",
      kind: "send_quote",
      title: "Send draft expansion quote Q-2026-094 to Gemeente Utrecht",
      summary:
        "Omgevingsvisie 2040 workspace reached 14/15 active facilitators this week; Marloes asked about council observer seats.",
      orgId: ORGS.utrecht.id,
      dealId: uid("deal-utrecht-expansion"),
      personEmail: "m.vermeer@utrecht.test",
      payload: {
        document_id: uid("doc-quote-utrecht-draft"),
        seats_proposed: 25,
      },
    },
    {
      id: uid("prop-sam-calculator-followup"),
      source: "sam",
      kind: "outbound_lead",
      title: "High-volume calculator submission from Gemeente Eindhoven (40 tables, unbooked)",
      summary:
        "Completed all pricing steps for a 300-person housing dialogue in February without booking a call.",
      orgId: null,
      dealId: null,
      personEmail: "s.kuiper@eindhoven-participatie.test",
      payload: {
        reference: "CALC-2026-EHV9",
        concurrency: 40,
      },
    },
  ] as const;

  for (const p of PROPOSALS) {
    await db
      .insert(schema.staff_proposal)
      .values({
        id: p.id,
        source: p.source,
        kind: p.kind,
        title: p.title,
        summary: p.summary,
        orgId: p.orgId,
        dealId: p.dealId,
        personEmail: p.personEmail,
        payload: p.payload,
        status: "pending",
        createdAt: hoursAgo(4),
      })
      .onConflictDoNothing();
  }

  // Unbooked pricing calculator signals
  const SIGNALS = [
    {
      id: uid("sig-eindhoven"),
      ref: "CALC-2026-EHV9",
      session: "sess-demo-ehv9",
      email: "s.kuiper@eindhoven-participatie.test",
      locale: "nl-NL",
      volume: "250_500_hours",
      concurrency: "25_50_tables",
      exact: 40,
      submittedAt: hoursAgo(6).toISOString(),
    },
    {
      id: uid("sig-antwerpen"),
      ref: "CALC-2026-ANT4",
      session: "sess-demo-ant4",
      email: "jan.peeters@stad-antwerpen.test",
      locale: "nl-BE",
      volume: "50_250_hours",
      concurrency: "10_25_tables",
      exact: 18,
      submittedAt: daysAgo(2).toISOString(),
    },
  ] as const;

  for (const s of SIGNALS) {
    await db
      .insert(schema.pricing_configuration)
      .values({
        id: s.id,
        reference: s.ref,
        config_session_id: s.session,
        status: "submitted",
        email: s.email,
        is_internal: false,
        locale: s.locale,
        mount: "web",
        volume_bucket: s.volume,
        concurrency_bucket: s.concurrency,
        concurrency_exact: s.exact,
        answered_count: 6,
        furthest_step: 6,
        booking_status: "none",
        booking_uid: null,
        created_at: s.submittedAt,
        updated_at: s.submittedAt,
        submitted_at: s.submittedAt,
      })
      .onConflictDoNothing();
  }

  // Find a seeded project from Example Town Council for AI response feedback context
  const [demoProject] = await database.client<{ id: string }[]>`
    SELECT id FROM project WHERE workspace_id = ${DEMO_IDS.workspace}::uuid LIMIT 1
  `;

  const FEEDBACK_ITEMS = [
    {
      id: uid("mrf-1"),
      userId: utrechtAdmin.userId,
      projectId: demoProject?.id ?? null,
      rating: "down",
      reason: "missing_citation",
      reasons: ["missing_citation", "hallucinated_quote"],
      comment:
        "De samenvatting noemt 4 bezwaren tegen parkeernormen in Tafel 3, maar citeert alleen Tafel 1.",
      snapshot:
        "Uit alle gesprekstafels blijkt brede steun voor autoluwe straten, met slechts enkele zorgen over bezoekersparkeren [Bron: Tafel 1].",
      triageStatus: "untriaged",
      createdAt: hoursAgo(3).toISOString(),
    },
    {
      id: uid("mrf-2"),
      userId: aachenLead.userId,
      projectId: demoProject?.id ?? null,
      rating: "down",
      reason: "wrong_language",
      reasons: ["wrong_language"],
      comment:
        "Asked in German for minority viewpoints, and two bullet points switched into English.",
      snapshot: `1. Anwohner fordern sichere Radwege an der Jülicher Straße.
2. Several shop owners raised delivery window concerns.`,
      triageStatus: "untriaged",
      createdAt: hoursAgo(18).toISOString(),
    },
    {
      id: uid("mrf-3"),
      userId: pzhLead.userId,
      projectId: demoProject?.id ?? null,
      rating: "up",
      reason: "accurate_synthesis",
      reasons: ["accurate_synthesis"],
      comment: "Heel scherpe scheiding tussen feitelijke zorgen en waardenconflicten.",
      snapshot:
        "Deelnemers zijn het eens over de urgentie van netcongestie, maar verschillen van mening over de verdeling van lusten en lasten bij windmolens.",
      triageStatus: "reviewed",
      createdAt: daysAgo(2).toISOString(),
    },
  ] as const;

  for (const f of FEEDBACK_ITEMS) {
    await db
      .insert(schema.model_response_feedback)
      .values({
        id: f.id,
        project_id: f.projectId,
        user_id: f.userId,
        chat_mode: "ask",
        target_type: "assistant_message",
        target_id: `msg-${f.id.slice(0, 8)}`,
        rating: f.rating,
        reason: f.reason,
        reasons: f.reasons,
        comment: f.comment,
        response_snapshot: f.snapshot,
        triage_status: f.triageStatus,
        date_created: f.createdAt,
        date_updated: f.createdAt,
      })
      .onConflictDoNothing();
  }

  // 9. Training Offerings, Cohort Sessions, Attendance & Portable Practitioner Licences
  const OFFERINGS = [
    {
      id: uid("toff-foundations"),
      slug: "deliberative-foundations",
      name: "Deliberative Dialogue Foundations",
      description:
        "Core facilitation & sensemaking certification for running multi-table public dialogues with dembrane.",
      format: "online",
      level: "foundational",
      durationMinutes: 240,
      includedParticipants: 8,
      maxParticipants: 16,
      priceCents: 195_000,
      extraCents: 22_500,
      validityDays: 365,
      position: 1,
    },
    {
      id: uid("toff-practitioner"),
      slug: "certified-practitioner",
      name: "Certified dembrane Practitioner",
      description:
        "Hands-on hybrid cohort covering table host kits, prompt-grounded synthesis verification, and stakeholder reporting.",
      format: "hybrid",
      level: "practitioner",
      durationMinutes: 480,
      includedParticipants: 6,
      maxParticipants: 12,
      priceCents: 360_000,
      extraCents: 45_000,
      validityDays: 365,
      position: 2,
    },
    {
      id: uid("toff-partner-trainer"),
      slug: "partner-train-the-trainer",
      name: "Partner Train-the-Trainer Intensive",
      description:
        "Enables certified consultancy partners to lead client workshops and manage workspace handoffs.",
      format: "in_person",
      level: "advanced",
      durationMinutes: 480,
      includedParticipants: 5,
      maxParticipants: 10,
      priceCents: 495_000,
      extraCents: 65_000,
      validityDays: 730,
      position: 3,
    },
  ] as const;

  for (const off of OFFERINGS) {
    await db
      .insert(schema.training_offering)
      .values({
        id: off.id,
        slug: off.slug,
        name: off.name,
        description: off.description,
        format: off.format,
        level: off.level,
        duration_minutes: off.durationMinutes,
        included_participants: off.includedParticipants,
        max_participants: off.maxParticipants,
        price_cents: off.priceCents,
        extra_participant_cents: off.extraCents,
        grants_license: true,
        license_duration_days: off.validityDays,
        active: true,
        coming_soon: false,
        position: off.position,
        syllabus: [
          "1. Designing inclusive table prompts & consent",
          "2. Recording hygiene & speaker attribution",
          "3. Auditing citations in Ask & Argument Maps",
        ],
        created_at: daysAgo(90).toISOString(),
        updated_at: nowIso,
      })
      .onConflictDoUpdate({
        target: schema.training_offering.slug,
        set: {
          name: off.name,
          description: off.description,
          price_cents: off.priceCents,
          updated_at: nowIso,
        },
      });
  }

  // Training requests (1 completed for Utrecht/KPMG, 1 pending request for Provincie Zuid-Holland so Triage shows it!)
  const completedTrainingId = uid("training-completed-cohort");
  const requestedTrainingId = uid("training-requested-pzh");
  await db
    .insert(schema.training)
    .values([
      {
        id: completedTrainingId,
        org_id: ORGS.kpmg.id,
        requested_by: kpmgLead.appUserId,
        type: "in_person",
        status: "completed",
        grants_license: true,
        included_participants: 8,
        base_price_eur: 3600,
        scheduled_at: daysAgo(32).toISOString(),
        notes: "Autumn Dutch public-sector practitioner cohort in Utrecht.",
        created_at: daysAgo(45).toISOString(),
        updated_at: daysAgo(31).toISOString(),
      },
      {
        id: requestedTrainingId,
        org_id: ORGS.pzh.id,
        requested_by: pzhLead.appUserId,
        type: "hybrid",
        status: "requested",
        grants_license: true,
        included_participants: 8,
        extra_participants: 2,
        base_price_eur: 3600,
        extra_price_eur: 450,
        notes:
          "Preferred dates: 2nd or 3rd week of January in Den Haag for 10 klimaatberaad hosts.",
        created_at: hoursAgo(9).toISOString(),
        updated_at: hoursAgo(9).toISOString(),
      },
    ])
    .onConflictDoNothing();

  // Cohort sessions
  const pastSessionId = uid("tsess-autumn-utrecht");
  const upcomingSessionId = uid("tsess-january-denhaag");
  await db
    .insert(schema.training_session)
    .values([
      {
        id: pastSessionId,
        offering_id: uid("toff-practitioner"),
        training_id: completedTrainingId,
        org_id: ORGS.kpmg.id,
        title: "Autumn Practitioner Cohort: Utrecht",
        status: "completed",
        starts_at: daysAgo(32).toISOString(),
        ends_at: new Date(daysAgo(32).getTime() + 6 * 3_600_000).toISOString(),
        timezone: "Europe/Amsterdam",
        location: "Domstad Conferentiecentrum, Utrecht",
        trainer_name: "Jorim Staff (Demo)",
        trainer_user_id: staffPrimary.appUserId,
        capacity: 12,
        notes: "All 4 practitioners passed live synthesis verification.",
        created_at: daysAgo(45).toISOString(),
        updated_at: daysAgo(31).toISOString(),
      },
      {
        id: upcomingSessionId,
        offering_id: uid("toff-foundations"),
        training_id: requestedTrainingId,
        org_id: ORGS.pzh.id,
        title: "Burgerberaad Klimaat Host Onboarding",
        status: "scheduled",
        starts_at: daysFromNow(9).toISOString(),
        ends_at: new Date(daysFromNow(9).getTime() + 4 * 3_600_000).toISOString(),
        timezone: "Europe/Amsterdam",
        meeting_url: "https://meet.dembrane.test/klimaat-cohort",
        trainer_name: "Noor van Dijk",
        trainer_user_id: staffSecondary.appUserId,
        capacity: 12,
        notes: "Include BIO recording consent walk-through.",
        created_at: daysAgo(2).toISOString(),
        updated_at: nowIso,
      },
    ])
    .onConflictDoNothing();

  // Portable Practitioner Licences (including 1 org-less portable licence & 1 expiring within 60 days!)
  const LICENCES = [
    {
      id: uid("tlic-sanne-portable"),
      appUserId: portableFacilitator.appUserId,
      orgId: null, // Portable independent licence! Resolves across Gemeente Utrecht & KPMG!
      trainingId: completedTrainingId,
      code: "DEM-2026-PORT-001",
      status: "active",
      completedAt: daysAgo(32).toISOString(),
      expiresAt: daysFromNow(333).toISOString(),
    },
    {
      id: uid("tlic-kpmg-pieter"),
      appUserId: kpmgLead.appUserId,
      orgId: ORGS.kpmg.id,
      trainingId: completedTrainingId,
      code: "DEM-2026-KPMG-014",
      status: "active",
      completedAt: daysAgo(32).toISOString(),
      expiresAt: daysFromNow(333).toISOString(),
    },
    {
      id: uid("tlic-utrecht-marloes-expiring"),
      appUserId: utrechtAdmin.appUserId,
      orgId: ORGS.utrecht.id,
      trainingId: completedTrainingId,
      code: "DEM-2025-UTR-088",
      status: "active",
      completedAt: daysAgo(330).toISOString(),
      expiresAt: daysFromNow(35).toISOString(), // Triggers Expiring <=60d alert!
    },
    {
      id: uid("tlic-berenschot-eva"),
      appUserId: berenschotLead.appUserId,
      orgId: ORGS.berenschot.id,
      trainingId: completedTrainingId,
      code: "DEM-2026-BER-007",
      status: "active",
      completedAt: daysAgo(70).toISOString(),
      expiresAt: daysFromNow(295).toISOString(),
    },
  ] as const;

  for (const lic of LICENCES) {
    await db
      .insert(schema.training_license)
      .values({
        id: lic.id,
        app_user_id: lic.appUserId,
        org_id: lic.orgId,
        training_id: lic.trainingId,
        certificate_code: lic.code,
        status: lic.status,
        granted_by: staffPrimary.appUserId,
        completed_at: lic.completedAt,
        expires_at: lic.expiresAt,
        created_at: lic.completedAt,
      })
      .onConflictDoUpdate({
        target: schema.training_license.id,
        set: {
          org_id: lic.orgId,
          expires_at: lic.expiresAt,
          status: lic.status,
        },
      });
  }

  await db
    .insert(schema.training_attendance)
    .values([
      {
        id: uid("tatt-1"),
        session_id: pastSessionId,
        training_id: completedTrainingId,
        app_user_id: portableFacilitator.appUserId,
        license_id: uid("tlic-sanne-portable"),
        name: "Sanne Bakker",
        email: "sanne.bakker@facilitator.test",
        status: "attended",
        attended_at: daysAgo(32).toISOString(),
      },
      {
        id: uid("tatt-2"),
        session_id: pastSessionId,
        training_id: completedTrainingId,
        app_user_id: kpmgLead.appUserId,
        org_id: ORGS.kpmg.id,
        license_id: uid("tlic-kpmg-pieter"),
        name: "Pieter Janssen",
        email: "p.janssen@kpmg-advisory.test",
        status: "attended",
        attended_at: daysAgo(32).toISOString(),
      },
      {
        id: uid("tatt-3"),
        session_id: upcomingSessionId,
        training_id: requestedTrainingId,
        app_user_id: pzhLead.appUserId,
        org_id: ORGS.pzh.id,
        name: "Lars de Vries",
        email: "l.devries@pzh.test",
        status: "registered",
      },
    ])
    .onConflictDoNothing();

  // 10. Partnerships: Profiles, Referrals & Commission Ledger
  await db
    .insert(schema.partner_profile)
    .values([
      {
        orgId: ORGS.kpmg.id,
        tier: "strategic",
        status: "active",
        agreementSignedAt: daysAgo(150),
        defaultCommissionBps: 1500,
        referralCode: "KPMG-NL",
        partnerManagerUserId: staffPrimary.appUserId,
        notes:
          "Strategic Dutch public-sector advisory partner; runs managed citizen assemblies and hands off workspaces.",
        createdAt: daysAgo(155),
        updatedAt: now,
      },
      {
        orgId: ORGS.berenschot.id,
        tier: "certified",
        status: "active",
        agreementSignedAt: daysAgo(70),
        defaultCommissionBps: 2000,
        referralCode: "BERENSCHOT",
        partnerManagerUserId: staffSecondary.appUserId,
        notes:
          "Certified municipal participation consultancy; co-sells neighbourhood dialogue trajectories.",
        createdAt: daysAgo(75),
        updatedAt: now,
      },
    ])
    .onConflictDoUpdate({
      target: schema.partner_profile.orgId,
      set: { updatedAt: now },
    });

  await db
    .insert(schema.partner_referral)
    .values([
      {
        id: uid("pref-kpmg-pzh"),
        partnerOrgId: ORGS.kpmg.id,
        clientOrgId: ORGS.pzh.id,
        clientOrgName: ORGS.pzh.name,
        dealId: uid("deal-pzh-framework"),
        kind: "managed_delivery",
        status: "accepted",
        notes: "KPMG ran pilot phase and initiated workspace handoff to Provincie Zuid-Holland.",
        createdAt: daysAgo(40),
        updatedAt: now,
      },
      {
        id: uid("pref-kpmg-waterschap"),
        partnerOrgId: ORGS.kpmg.id,
        clientOrgId: ORGS.waterschap.id,
        clientOrgName: ORGS.waterschap.name,
        dealId: uid("deal-waterschap-intro"),
        kind: "referral",
        status: "submitted",
        notes: "Warm introduction to Waterschap Rivierenland programme director.",
        createdAt: daysAgo(10),
        updatedAt: now,
      },
      {
        id: uid("pref-berenschot-utrecht"),
        partnerOrgId: ORGS.berenschot.id,
        clientOrgId: ORGS.utrecht.id,
        clientOrgName: ORGS.utrecht.name,
        dealId: uid("deal-utrecht-expansion"),
        kind: "co_sell",
        status: "won",
        notes: "Jointly scoped Overvecht & Leidsche Rijn neighbourhood dialogues.",
        createdAt: daysAgo(65),
        updatedAt: now,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(schema.partner_commission_entry)
    .values([
      {
        id: uid("pcomm-berenschot-paid"),
        partnerOrgId: ORGS.berenschot.id,
        clientOrgId: ORGS.utrecht.id,
        dealId: uid("deal-utrecht-expansion"),
        documentId: uid("doc-inv-utrecht-paid"),
        description: "20% partner commission: Gemeente Utrecht Omgevingsvisie Year 1",
        grossCents: 1_500_000,
        rateBps: 2000,
        commissionCents: 300_000,
        currency: "EUR",
        status: "paid",
        payoutReference: "SEPA-OUT-2026-1104",
        paidAt: daysAgo(20),
        createdAt: daysAgo(34),
      },
      {
        id: uid("pcomm-kpmg-approved"),
        partnerOrgId: ORGS.kpmg.id,
        clientOrgId: ORGS.pzh.id,
        dealId: uid("deal-pzh-framework"),
        documentId: null,
        description: "15% co-sell commission: Provincie Zuid-Holland Klimaatberaad",
        grossCents: 2_850_000,
        rateBps: 1500,
        commissionCents: 427_500,
        currency: "EUR",
        status: "approved",
        payoutReference: null,
        paidAt: null,
        createdAt: daysAgo(7),
      },
      {
        id: uid("pcomm-kpmg-accrued"),
        partnerOrgId: ORGS.kpmg.id,
        clientOrgId: ORGS.waterschap.id,
        dealId: uid("deal-waterschap-intro"),
        documentId: null,
        description: "15% referral accrual: Waterschap Rivierenland Dijkversterking",
        grossCents: 1_200_000,
        rateBps: 1500,
        commissionCents: 180_000,
        currency: "EUR",
        status: "accrued",
        payoutReference: null,
        paidAt: null,
        createdAt: daysAgo(3),
      },
    ])
    .onConflictDoNothing();

  // 11. Compliance Governance Documents & Records + Notion/Attio Custom Fields + Shared Saved Views + Audit Trail
  const COMPLIANCE_DOCUMENTS = [
    {
      id: uid("doc-comp-utrecht-dpa"),
      orgId: ORGS.utrecht.id,
      dealId: uid("deal-utrecht-expansion"),
      kind: "dpa",
      title: "VNG Verwerkersovereenkomst v3.1",
      language: "nl",
      reference: "DPA-UTR-2026-3.1",
      status: "signed",
      requiresSignature: true,
      signerEmail: "ciso@utrecht.test",
      signerName: "CISO Gemeente Utrecht",
      signerRole: "Chief Information Security Officer",
      sentAt: daysAgo(135),
      viewedAt: daysAgo(132),
      signedAt: daysAgo(130),
      body: "VNG Verwerkersovereenkomst v3.1 tussen Gemeente Utrecht en dembrane voor gemeentelijke participatietrajecten.",
    },
    {
      id: uid("doc-comp-utrecht-bio"),
      orgId: ORGS.utrecht.id,
      dealId: uid("deal-utrecht-expansion"),
      kind: "other",
      title: "BIO Supplier Attestation 2026",
      language: "nl",
      reference: "BIO-UTR-2026",
      status: "signed",
      requiresSignature: false,
      signerEmail: "ciso@utrecht.test",
      signerName: "CISO Gemeente Utrecht",
      signerRole: "Chief Information Security Officer",
      sentAt: daysAgo(132),
      viewedAt: daysAgo(131),
      signedAt: daysAgo(130),
      body: "Jaarlijkse BIO leveranciersverklaring 2026 voor Gemeente Utrecht met ISO 27001 controleoverzicht.",
    },
    {
      id: uid("doc-comp-pzh-dpia"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "other",
      title: "DPIA Burgerberaad Klimaat v1.2",
      language: "nl",
      reference: "DPIA-PZH-2026-1.2",
      status: "viewed",
      requiresSignature: false,
      signerEmail: "fg-privacy@pzh.test",
      signerName: "Functionaris Gegevensbescherming PZH",
      signerRole: "Data Protection Officer",
      sentAt: daysAgo(8),
      viewedAt: daysAgo(2),
      signedAt: null,
      body: "DPIA Burgerberaad Klimaat v1.2 voor Provincie Zuid-Holland: 30 dagen bewaartermijn voor stemopnames en EU-subverwerkers.",
    },
    {
      id: uid("doc-comp-pzh-gibit"),
      orgId: ORGS.pzh.id,
      dealId: uid("deal-pzh-framework"),
      kind: "other",
      title: "GIBIT 2023 Clause Mapping",
      language: "nl",
      reference: "GIBIT-PZH-2026",
      status: "sent",
      requiresSignature: false,
      signerEmail: "inkoop@pzh.test",
      signerName: "Team Inkoop PZH",
      signerRole: "Procurement",
      sentAt: daysAgo(5),
      viewedAt: daysAgo(1),
      signedAt: null,
      body: "GIBIT 2023 artikelmapping naar de dembrane SLA, beschikbaarheidsnormen en exit-afspraken.",
    },
    {
      id: uid("doc-comp-lyon-residency"),
      orgId: ORGS.lyon.id,
      dealId: uid("deal-lyon-annual"),
      kind: "other",
      title: "EU Data Residency Addendum",
      language: "en",
      reference: "RES-LYON-2026",
      status: "signed",
      requiresSignature: true,
      signerEmail: "c.moreau@metropole-lyon.test",
      signerName: "Claire Moreau",
      signerRole: "Directrice Participation",
      sentAt: daysAgo(24),
      viewedAt: daysAgo(22),
      signedAt: daysAgo(20),
      body: "EU Data Residency Addendum pinning all transcription and synthesis processing for Metropole de Lyon to Scaleway Paris and GCP EU.",
    },
    {
      id: uid("doc-comp-aachen-aiact"),
      orgId: ORGS.aachen.id,
      dealId: uid("deal-aachen-pilot"),
      kind: "other",
      title: "EU AI Act Transparency Notice",
      language: "en",
      reference: "AIACT-AACHEN-2026",
      status: "signed",
      requiresSignature: false,
      signerEmail: "k.weber@aachen.test",
      signerName: "Katharina Weber",
      signerRole: "Projektkoordination",
      sentAt: daysAgo(54),
      viewedAt: daysAgo(52),
      signedAt: daysAgo(50),
      body: "EU AI Act Art. 50 transparency notice enabled on the Stadt Aachen participant portal and synthesis exports.",
    },
  ] as const;

  for (const doc of COMPLIANCE_DOCUMENTS) {
    await db
      .insert(schema.account_document)
      .values({
        id: doc.id,
        orgId: doc.orgId,
        dealId: doc.dealId,
        kind: doc.kind,
        title: doc.title,
        language: doc.language,
        reference: doc.reference,
        template: null,
        body: doc.body,
        sha256: sha256(doc.body),
        requiresSignature: doc.requiresSignature,
        status: doc.status,
        signerEmail: doc.signerEmail,
        signerName: doc.signerName,
        signerRole: doc.signerRole,
        sentAt: doc.sentAt,
        viewedAt: doc.viewedAt,
        signedAt: doc.signedAt,
        createdBy: staffPrimary.userId,
        createdAt: doc.sentAt,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  const COMPLIANCE_RECORDS = [
    {
      id: uid("comp-utrecht-dpa"),
      orgId: ORGS.utrecht.id,
      framework: "dpa",
      status: "active",
      documentId: uid("doc-comp-utrecht-dpa"),
      externalUrl: null,
      ownerEmail: "ciso@utrecht.test",
      effectiveAt: daysAgo(130),
      expiresAt: daysFromNow(235),
      notes: "Signed VNG-aligned verwerkersovereenkomst v3.1.",
    },
    {
      id: uid("comp-utrecht-bio"),
      orgId: ORGS.utrecht.id,
      framework: "bio_iso27001",
      status: "active",
      documentId: uid("doc-comp-utrecht-bio"),
      externalUrl: "https://trust.dembrane.test/bio-2026-attestation",
      ownerEmail: "ciso@utrecht.test",
      effectiveAt: daysAgo(130),
      expiresAt: daysFromNow(45), // Expiring soon!
      notes: "Annual BIO supplier attestation due for renewal in January.",
    },
    {
      id: uid("comp-pzh-dpia"),
      orgId: ORGS.pzh.id,
      framework: "dpia",
      status: "in_review",
      documentId: uid("doc-comp-pzh-dpia"),
      externalUrl: null,
      ownerEmail: "fg-privacy@pzh.test",
      effectiveAt: null,
      expiresAt: null,
      notes: "FG reviewing citizen assembly voice-recording retention window (30 days).",
    },
    {
      id: uid("comp-pzh-gibit"),
      orgId: ORGS.pzh.id,
      framework: "gibit",
      status: "in_review",
      documentId: uid("doc-comp-pzh-gibit"),
      externalUrl: null,
      ownerEmail: "inkoop@pzh.test",
      effectiveAt: null,
      expiresAt: null,
      notes: "GIBIT 2023 articles mapped to dembrane SLA.",
    },
    {
      id: uid("comp-lyon-residency"),
      orgId: ORGS.lyon.id,
      framework: "data_residency",
      status: "active",
      documentId: uid("doc-comp-lyon-residency"),
      externalUrl: "https://trust.dembrane.test/eu-data-residency",
      ownerEmail: "c.moreau@metropole-lyon.test",
      effectiveAt: daysAgo(20),
      expiresAt: daysFromNow(345),
      notes: "EU-only processing pinned (Scaleway Paris / GCP EU).",
    },
    {
      id: uid("comp-aachen-aiact"),
      orgId: ORGS.aachen.id,
      framework: "ai_act",
      status: "active",
      documentId: uid("doc-comp-aachen-aiact"),
      externalUrl: "https://trust.dembrane.test/eu-ai-act-transparency",
      ownerEmail: "k.weber@aachen.test",
      effectiveAt: daysAgo(50),
      expiresAt: null,
      notes: "Transparency notice enabled on participant portal.",
    },
  ] as const;

  for (const cr of COMPLIANCE_RECORDS) {
    await db
      .insert(schema.account_compliance_record)
      .values({
        id: cr.id,
        orgId: cr.orgId,
        framework: cr.framework,
        status: cr.status,
        documentId: cr.documentId,
        externalUrl: cr.externalUrl,
        ownerEmail: cr.ownerEmail,
        effectiveAt: cr.effectiveAt,
        expiresAt: cr.expiresAt,
        notes: cr.notes,
        updatedBy: staffPrimary.appUserId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.account_compliance_record.id,
        set: {
          status: cr.status,
          documentId: cr.documentId,
          externalUrl: cr.externalUrl,
          ownerEmail: cr.ownerEmail,
          effectiveAt: cr.effectiveAt,
          expiresAt: cr.expiresAt,
          notes: cr.notes,
          updatedAt: now,
        },
      });
  }

  // Seed Notion/Attio Custom Fields & realistic values
  const viewsStore = staffViewsStorage(db);
  await viewsStore.upsertLegacyFieldDefs(LEGACY_MOULD_FIELDS, nowIso);

  const allOrgFields = await viewsStore.listFieldDefs({
    objectKey: "organisation",
    includeArchived: false,
  });
  const allDealFields = await viewsStore.listFieldDefs({
    objectKey: "deal",
    includeArchived: false,
  });
  const orgFieldBySlug = new Map(allOrgFields.map((f) => [f.slug, f.id]));
  const dealFieldBySlug = new Map(allDealFields.map((f) => [f.slug, f.id]));

  const customValues: Array<{ fieldId: string | undefined; entityId: string; value: unknown }> = [
    {
      fieldId: orgFieldBySlug.get("sector"),
      entityId: ORGS.utrecht.id,
      value: "Municipality (G4)",
    },
    {
      fieldId: orgFieldBySlug.get("procurement_framework"),
      entityId: ORGS.utrecht.id,
      value: "VNG / GIBIT",
    },
    { fieldId: orgFieldBySlug.get("renewal_notice_days"), entityId: ORGS.utrecht.id, value: 60 },
    { fieldId: orgFieldBySlug.get("sector"), entityId: ORGS.pzh.id, value: "Province" },
    {
      fieldId: orgFieldBySlug.get("procurement_framework"),
      entityId: ORGS.pzh.id,
      value: "European Tender / GIBIT",
    },
    {
      fieldId: orgFieldBySlug.get("sector"),
      entityId: ORGS.aachen.id,
      value: "Kommunalverwaltung (DE)",
    },
    { fieldId: orgFieldBySlug.get("sector"), entityId: ORGS.lyon.id, value: "Métropole (FR)" },
    {
      fieldId: dealFieldBySlug.get("champion_notes"),
      entityId: uid("deal-pzh-framework"),
      value: "Lars de Vries presenting synthesis demo to Gedeputeerde Staten next Tuesday.",
    },
  ];

  for (const cv of customValues) {
    if (!cv.fieldId) continue;
    await viewsStore.upsertFieldValue({
      field_id: cv.fieldId,
      entity_id: cv.entityId,
      value: cv.value,
      external_ref: null,
      updated_by: staffPrimary.userId,
      updated_at: nowIso,
    });
  }

  // Shared Saved Views
  const SAVED_VIEWS = [
    {
      id: uid("sview-orgs-customers"),
      objectKey: "organisation",
      name: "Active Public Sector Customers",
      layout: "table",
      position: 1,
      state: { search: "", filters: [{ field: "is_customer", op: "eq", value: true }] },
    },
    {
      id: uid("sview-deals-board"),
      objectKey: "deal",
      name: "Partner Co-Sell Pipeline",
      layout: "board",
      position: 1,
      state: { search: "" },
    },
  ] as const;

  for (const sv of SAVED_VIEWS) {
    await db
      .insert(schema.staff_saved_view)
      .values({
        id: sv.id,
        objectKey: sv.objectKey,
        name: sv.name,
        ownerStaffUserId: staffPrimary.userId,
        isShared: true,
        isDefault: false,
        position: sv.position,
        layout: sv.layout,
        state: sv.state,
        createdAt: daysAgo(14),
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  // Staff audit events so Governance -> Audit log & Staff activity counters look realistic
  const AUDIT_EVENTS = [
    {
      id: uid("audit-1"),
      staffUserId: staffPrimary.userId,
      permission: "staff:workspaces",
      action: "shared_workspace.provisioned",
      targetType: "org",
      targetId: ORGS.pzh.id,
      detail: { workspace_name: "dembrane x Provincie Zuid-Holland" },
      at: daysAgo(7),
    },
    {
      id: uid("audit-2"),
      staffUserId: staffPrimary.userId,
      permission: "staff:accounts",
      action: "offer.sent",
      targetType: "document",
      targetId: uid("doc-quote-pzh"),
      detail: { reference: "Q-2026-089", total_cents: 3448500 },
      at: daysAgo(6),
    },
    {
      id: uid("audit-3"),
      staffUserId: staffSecondary.userId,
      permission: "staff:partners",
      action: "partner.commission_approved",
      targetType: "org",
      targetId: ORGS.kpmg.id,
      detail: { commission_cents: 427500 },
      at: daysAgo(2),
    },
    {
      id: uid("audit-4"),
      staffUserId: staffPrimary.userId,
      permission: "staff:accounts",
      action: "deal.stage_changed",
      targetType: "deal",
      targetId: uid("deal-pzh-framework"),
      detail: {
        deal_name: "Provincie Zuid-Holland: Burgerberaad Klimaat 2027",
        from_stage: "proposal",
        to_stage: "negotiation",
      },
      at: daysAgo(4),
    },
    {
      id: uid("audit-5"),
      staffUserId: staffSecondary.userId,
      permission: "staff:training",
      action: "certificate.issued",
      targetType: "training_license",
      targetId: uid("tlic-kpmg-pieter"),
      detail: {
        certificate_code: "DEM-2026-KPMG-014",
        org_name: "KPMG Advisory NL",
      },
      at: daysAgo(1),
    },
  ] as const;

  for (const ae of AUDIT_EVENTS) {
    await db
      .insert(schema.staff_audit_event)
      .values({
        id: ae.id,
        staffUserId: ae.staffUserId,
        permission: ae.permission,
        action: ae.action,
        targetType: ae.targetType,
        targetId: ae.targetId,
        detail: ae.detail,
        createdAt: ae.at,
      })
      .onConflictDoNothing();
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        staff_logins: [EASY_STAFF_EMAIL, baseSummary.staff_email, SECOND_STAFF_EMAIL],
        customer_logins: [
          baseSummary.customer_email,
          "m.vermeer@utrecht.test",
          "l.devries@pzh.test",
        ],
        password_source: process.env.DEMO_PASSWORD
          ? "DEMO_PASSWORD"
          : "default_local_demo_password",
        seeded: {
          organisations: Object.keys(ORGS).length + 1,
          deals: DEALS.length + 1,
          documents_and_invoices: DOCUMENTS.length + COMPLIANCE_DOCUMENTS.length + 2,
          compliance_documents: COMPLIANCE_DOCUMENTS.length,
          shared_workspaces: 3,
          multilingual_tickets: 4,
          sam_proposals: PROPOSALS.length,
          calculator_signals: SIGNALS.length,
          ai_feedback: FEEDBACK_ITEMS.length,
          training_offerings: OFFERINGS.length,
          practitioner_licences: LICENCES.length,
          partners: 2,
          compliance_records: COMPLIANCE_RECORDS.length,
          audit_events: AUDIT_EVENTS.length,
        },
      },
      null,
      2,
    )}\n`,
  );
} finally {
  await database.close();
}
