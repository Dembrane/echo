import { schema } from "@dembrane/db";
import { demoIdentity } from "@dembrane/popcorn";
import { and, eq, sql } from "drizzle-orm";
import type { Conn } from "./deps";
import {
  publishResource,
  type ResourceLocale,
  type ResourceType,
  type ResourceVisibility,
  upsertDraft,
} from "./resources-storage";

/**
 * The resources library and the sales data rooms of the demo organisations (Provincie
 * Zuid-Holland, Gemeente Utrecht, Example Town Council), for scripts/seed-resources-demo.ts.
 * Idempotent: ids come from slugs, a published version is never published twice, and the
 * git mirror never commits a version twice nor replaces a newer document on the site.
 */
const uid = (key: string) => demoIdentity("resources-demo-v1", key);
const PUBLISHER = "staff@dembrane.test";

const DEMO_EN =
  "> Demo content seeded by echo for the local data room. Replace it with the reviewed document before sharing it with a customer.";
const DEMO_NL =
  "> Demo-inhoud, door echo aangemaakt voor de lokale dataroom. Vervang dit door het gecontroleerde document voordat je het met een klant deelt.";
const body = (locale: ResourceLocale, text: string) =>
  `${locale === "nl" ? DEMO_NL : DEMO_EN}\n\n${text.trim()}\n`;

interface VersionSeed {
  readonly version: string;
  readonly locale: ResourceLocale;
  readonly title: string;
  readonly summary: string;
  readonly effectiveDate: string;
  readonly publishedDaysAgo: number;
  readonly releaseNotes: string;
  readonly markdown: string;
}
interface ResourceSeed {
  readonly slug: string;
  readonly type: ResourceType;
  readonly visibility: ResourceVisibility;
  readonly orgName?: string;
  readonly audiences: string[];
  readonly frameworks: string[];
  readonly section: "legal" | "assessments" | "security" | "templates";
  readonly signable?: boolean;
  readonly trustPage?: boolean;
  readonly defaultInRoom?: boolean;
  readonly sortOrder: number;
  readonly versions: VersionSeed[];
}

const DPIA_EN = (extra: string) => `
# DPIA template for dembrane projects

Use this template to assess a dembrane project before the first conversation is recorded.

## 1. Describe the processing

- **Purpose:** what the conversations are for and who uses the results.
- **Participants:** residents, staff or stakeholders, and how they are invited.
- **Data:** audio recordings, transcripts, summaries and optional contact details.

## 2. Necessity and proportionality

| Question | Answer |
|---|---|
| Is recording needed for the purpose? | |
| Can participants take part anonymously? | |
| How long are recordings kept? | |

## 3. Risks to participants

1. A participant shares special category data without meaning to.
2. A transcript is read by someone outside the project team.
3. A summary misrepresents what a participant said.

## 4. Measures

- Participants give consent in the portal before recording starts.
- Project access is limited to named members of the workspace.
- Hosts review summaries before they are shared.
${extra}`;

const DPIA_NL = (extra: string) => `
# DPIA-sjabloon voor dembrane-projecten

Gebruik dit sjabloon om een dembrane-project te beoordelen voordat het eerste gesprek wordt opgenomen.

## 1. Beschrijf de verwerking

- **Doel:** waarvoor de gesprekken dienen en wie de uitkomsten gebruikt.
- **Deelnemers:** inwoners, medewerkers of belanghebbenden, en hoe zij worden uitgenodigd.
- **Gegevens:** audio-opnames, transcripten, samenvattingen en eventuele contactgegevens.

## 2. Noodzaak en evenredigheid

| Vraag | Antwoord |
|---|---|
| Is opnemen nodig voor het doel? | |
| Kunnen deelnemers anoniem meedoen? | |
| Hoe lang worden opnames bewaard? | |

## 3. Risico's voor deelnemers

1. Een deelnemer deelt onbedoeld bijzondere persoonsgegevens.
2. Een transcript wordt gelezen door iemand buiten het projectteam.
3. Een samenvatting geeft verkeerd weer wat een deelnemer zei.

## 4. Maatregelen

- Deelnemers geven in het portaal toestemming voordat de opname begint.
- Alleen benoemde leden van de werkruimte hebben toegang tot het project.
- Gespreksleiders controleren samenvattingen voordat ze worden gedeeld.
${extra}`;

const AI_ACT_EN = (extra: string) => `
# EU AI Act transparency notes

This note describes where dembrane uses AI models and what participants and hosts are told.

## Where AI is used

- **Transcription:** speech is turned into text.
- **Summaries and analysis:** language models help hosts see themes across conversations.

## What people are told

- Participants see, before recording, that their conversation is transcribed and summarised with AI.
- Hosts see which outputs are generated, and can edit them before sharing.

## Human oversight

Hosts decide what is published. Generated text is marked as generated until a person reviews it.
${extra}`;

const AI_ACT_NL = (extra: string) => `
# Transparantie onder de EU AI-verordening

Deze notitie beschrijft waar dembrane AI-modellen gebruikt en wat deelnemers en gespreksleiders te horen krijgen.

## Waar AI wordt gebruikt

- **Transcriptie:** spraak wordt omgezet in tekst.
- **Samenvattingen en analyse:** taalmodellen helpen gespreksleiders thema's over gesprekken heen te zien.

## Wat mensen te horen krijgen

- Deelnemers zien voor de opname dat hun gesprek met AI wordt getranscribeerd en samengevat.
- Gespreksleiders zien welke uitkomsten gegenereerd zijn en kunnen die aanpassen voordat ze worden gedeeld.

## Menselijk toezicht

Gespreksleiders beslissen wat wordt gepubliceerd. Gegenereerde tekst blijft gemarkeerd tot iemand hem heeft gecontroleerd.
${extra}`;

const PROCUREMENT_EN = `
# Procurement checklist

Questions buyers in the public sector usually ask, with where to find the answer in this data room.

- [ ] General terms and conditions: see **General Terms & Conditions**.
- [ ] Data processing agreement: see **Data Processing Agreement**.
- [ ] Service levels and support hours: see **Service Level Agreement**.
- [ ] Information security baseline: see **BIO and ISO 27001 overview**.
- [ ] AI transparency: see **EU AI Act transparency notes**.
- [ ] DPIA: start from the **DPIA template**.
`;

const PROCUREMENT_NL = `
# Inkoopchecklist

Vragen die inkopers bij de overheid meestal stellen, en waar het antwoord in deze dataroom staat.

- [ ] Algemene voorwaarden: zie **Algemene voorwaarden**.
- [ ] Verwerkersovereenkomst: zie **Verwerkersovereenkomst**.
- [ ] Serviceniveaus en supporttijden: zie **Service Level Agreement**.
- [ ] Informatiebeveiliging: zie **Overzicht BIO en ISO 27001**.
- [ ] Transparantie over AI: zie **Transparantie onder de EU AI-verordening**.
- [ ] DPIA: begin met het **DPIA-sjabloon**.
`;

const TRUSTWORTHY_EN = `
# Trustworthy AI checklist

1. Participants know they are talking to a recorder and that AI processes the recording.
2. Hosts can see and correct every generated summary.
3. Personal data stays within the agreed region.
4. Results are traced back to the conversations they came from.
`;

const TRUSTWORTHY_NL = `
# Checklist betrouwbare AI

1. Deelnemers weten dat ze worden opgenomen en dat AI de opname verwerkt.
2. Gespreksleiders kunnen elke gegenereerde samenvatting zien en corrigeren.
3. Persoonsgegevens blijven in de afgesproken regio.
4. Uitkomsten zijn terug te voeren op de gesprekken waar ze vandaan komen.
`;

const BIO_EN = (extra: string) => `
# BIO and ISO 27001 overview

How dembrane's measures map to the Baseline Informatiebeveiliging Overheid (BIO) and ISO 27001 control themes.

| Theme | dembrane measure |
|---|---|
| Access control | Workspace roles; staff reach customer data only through an audited support session. |
| Logging | Staff actions are written to an audit log. |
| Encryption | Data is encrypted in transit and at rest. |
| Supplier management | Sub-processors are listed in the DPA. |
${extra}`;

const BIO_NL = (extra: string) => `
# Overzicht BIO en ISO 27001

Hoe de maatregelen van dembrane aansluiten op de Baseline Informatiebeveiliging Overheid (BIO) en de thema's van ISO 27001.

| Thema | Maatregel van dembrane |
|---|---|
| Toegangsbeheer | Rollen per werkruimte; medewerkers van dembrane bereiken klantgegevens alleen via een gelogde supportsessie. |
| Logging | Handelingen van medewerkers worden vastgelegd in een auditlog. |
| Versleuteling | Gegevens worden versleuteld tijdens transport en in opslag. |
| Leveranciersbeheer | Subverwerkers staan in de verwerkersovereenkomst. |
${extra}`;

const LEGAL_EN = (name: string, extra: string) => `
# ${name}

## 1. Scope

This document forms part of the agreement between the customer and dembrane B.V.

## 2. Definitions

Capitalised terms have the meaning given in the General Terms & Conditions.

## 3. Changes

dembrane announces changes to this document in the release notes before they take effect.
${extra}`;

const RESOURCES: ResourceSeed[] = [
  {
    slug: "dpia-template",
    type: "template",
    visibility: "public",
    audiences: ["privacy_ai", "rollout"],
    frameworks: ["gdpr", "dpia"],
    section: "templates",
    trustPage: true,
    sortOrder: 40,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "DPIA template",
        summary: "A data protection impact assessment template for dembrane projects.",
        effectiveDate: "2026-09-01",
        publishedDaysAgo: 90,
        releaseNotes: "First version.",
        markdown: body("en", DPIA_EN("")),
      },
      {
        version: "1.0",
        locale: "nl",
        title: "DPIA-sjabloon",
        summary:
          "Een sjabloon voor een gegevensbeschermingseffectbeoordeling van dembrane-projecten.",
        effectiveDate: "2026-09-01",
        publishedDaysAgo: 90,
        releaseNotes: "Eerste versie.",
        markdown: body("nl", DPIA_NL("")),
      },
      {
        version: "1.1",
        locale: "en",
        title: "DPIA template",
        summary: "A data protection impact assessment template for dembrane projects.",
        effectiveDate: "2026-11-15",
        publishedDaysAgo: 24,
        releaseNotes: "Added a section on retention and deletion.",
        markdown: body(
          "en",
          DPIA_EN(
            "\n## 5. Retention and deletion\n\n- Agree a retention period per project.\n- Deleting a project deletes its recordings and transcripts.",
          ),
        ),
      },
      {
        version: "1.1",
        locale: "nl",
        title: "DPIA-sjabloon",
        summary:
          "Een sjabloon voor een gegevensbeschermingseffectbeoordeling van dembrane-projecten.",
        effectiveDate: "2026-11-15",
        publishedDaysAgo: 24,
        releaseNotes: "Paragraaf over bewaren en verwijderen toegevoegd.",
        markdown: body(
          "nl",
          DPIA_NL(
            "\n## 5. Bewaren en verwijderen\n\n- Spreek per project een bewaartermijn af.\n- Een project verwijderen verwijdert ook de opnames en transcripten.",
          ),
        ),
      },
    ],
  },
  {
    slug: "bio-iso27001-overview",
    type: "security",
    visibility: "room_member",
    audiences: ["it_security"],
    frameworks: ["bio", "iso27001"],
    section: "security",
    sortOrder: 20,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "BIO and ISO 27001 overview",
        summary: "How dembrane's measures map to the BIO and ISO 27001 control themes.",
        effectiveDate: "2026-06-01",
        publishedDaysAgo: 180,
        releaseNotes: "First version.",
        markdown: body("en", BIO_EN("")),
      },
      {
        version: "2.0",
        locale: "en",
        title: "BIO and ISO 27001 overview",
        summary: "How dembrane's measures map to the BIO and ISO 27001 control themes.",
        effectiveDate: "2026-11-01",
        publishedDaysAgo: 38,
        releaseNotes: "Restructured by BIO chapter and added business continuity.",
        markdown: body(
          "en",
          BIO_EN("| Business continuity | Daily backups, restored in a quarterly test. |"),
        ),
      },
      {
        version: "2.0",
        locale: "nl",
        title: "Overzicht BIO en ISO 27001",
        summary: "Hoe de maatregelen van dembrane aansluiten op BIO en ISO 27001.",
        effectiveDate: "2026-11-01",
        publishedDaysAgo: 38,
        releaseNotes: "Ingedeeld per BIO-hoofdstuk en bedrijfscontinuïteit toegevoegd.",
        markdown: body(
          "nl",
          BIO_NL(
            "| Bedrijfscontinuïteit | Dagelijkse back-ups, elk kwartaal getest met een herstel. |",
          ),
        ),
      },
    ],
  },
  {
    slug: "eu-ai-act-transparency",
    type: "assessment",
    visibility: "public",
    audiences: ["privacy_ai", "go_ahead"],
    frameworks: ["eu_ai_act"],
    section: "assessments",
    trustPage: true,
    sortOrder: 30,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "EU AI Act transparency notes",
        summary: "Where dembrane uses AI and what participants and hosts are told.",
        effectiveDate: "2026-08-01",
        publishedDaysAgo: 120,
        releaseNotes: "First version.",
        markdown: body("en", AI_ACT_EN("")),
      },
      {
        version: "1.0",
        locale: "nl",
        title: "Transparantie onder de EU AI-verordening",
        summary: "Waar dembrane AI gebruikt en wat deelnemers en gespreksleiders te horen krijgen.",
        effectiveDate: "2026-08-01",
        publishedDaysAgo: 120,
        releaseNotes: "Eerste versie.",
        markdown: body("nl", AI_ACT_NL("")),
      },
      {
        version: "1.1",
        locale: "en",
        title: "EU AI Act transparency notes",
        summary: "Where dembrane uses AI and what participants and hosts are told.",
        effectiveDate: "2026-12-01",
        publishedDaysAgo: 8,
        releaseNotes: "Added how to ask for a human review of a summary.",
        markdown: body(
          "en",
          AI_ACT_EN(
            "\n## Asking for a review\n\nA participant can ask the host to review or remove a summary of their conversation.",
          ),
        ),
      },
      {
        version: "1.1",
        locale: "nl",
        title: "Transparantie onder de EU AI-verordening",
        summary: "Waar dembrane AI gebruikt en wat deelnemers en gespreksleiders te horen krijgen.",
        effectiveDate: "2026-12-01",
        publishedDaysAgo: 8,
        releaseNotes: "Toegevoegd hoe je om een menselijke controle van een samenvatting vraagt.",
        markdown: body(
          "nl",
          AI_ACT_NL(
            "\n## Om controle vragen\n\nEen deelnemer kan de gespreksleider vragen een samenvatting van het eigen gesprek te controleren of te verwijderen.",
          ),
        ),
      },
    ],
  },
  {
    slug: "procurement-checklist",
    type: "checklist",
    visibility: "public",
    audiences: ["contract_purchasing", "go_ahead"],
    frameworks: [],
    section: "assessments",
    sortOrder: 10,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "Procurement checklist",
        summary: "What public-sector buyers usually ask, and where the answer is.",
        effectiveDate: "2026-10-15",
        publishedDaysAgo: 55,
        releaseNotes: "First version.",
        markdown: body("en", PROCUREMENT_EN),
      },
      {
        version: "1.0",
        locale: "nl",
        title: "Inkoopchecklist",
        summary: "Wat inkopers bij de overheid meestal vragen, en waar het antwoord staat.",
        effectiveDate: "2026-10-15",
        publishedDaysAgo: 55,
        releaseNotes: "Eerste versie.",
        markdown: body("nl", PROCUREMENT_NL),
      },
    ],
  },
  {
    slug: "trustworthy-ai-checklist",
    type: "checklist",
    visibility: "public",
    audiences: ["privacy_ai", "staff_stakeholders"],
    frameworks: ["eu_ai_act"],
    section: "assessments",
    sortOrder: 35,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "Trustworthy AI checklist",
        summary: "Four checks for using AI responsibly in conversations.",
        effectiveDate: "2026-11-26",
        publishedDaysAgo: 13,
        releaseNotes: "First version.",
        markdown: body("en", TRUSTWORTHY_EN),
      },
      {
        version: "1.0",
        locale: "nl",
        title: "Checklist betrouwbare AI",
        summary: "Vier controles voor verantwoord gebruik van AI in gesprekken.",
        effectiveDate: "2026-11-26",
        publishedDaysAgo: 13,
        releaseNotes: "Eerste versie.",
        markdown: body("nl", TRUSTWORTHY_NL),
      },
    ],
  },
  ...(
    [
      [
        "dpa",
        "Data Processing Agreement (DPA)",
        "3.1",
        "2026-10-30",
        40,
        ["privacy_ai", "contract_purchasing"],
        ["gdpr"],
      ],
      [
        "terms",
        "General Terms & Conditions",
        "3.0",
        "2026-10-30",
        40,
        ["contract_purchasing", "go_ahead"],
        [],
      ],
      [
        "sla",
        "Service Level Agreement (SLA)",
        "1.1",
        "2026-06-21",
        170,
        ["it_security", "contract_purchasing"],
        [],
      ],
    ] as const
  ).map(
    ([slug, title, version, date, ago, audiences, frameworks]): ResourceSeed => ({
      slug,
      type: "legal",
      visibility: "public",
      audiences: [...audiences],
      frameworks: [...frameworks],
      section: "legal",
      signable: slug === "dpa",
      trustPage: true,
      sortOrder: 1,
      versions: [
        {
          version,
          locale: "en",
          title,
          summary: `The ${title} as it applies to every dembrane customer.`,
          effectiveDate: date,
          publishedDaysAgo: ago,
          releaseNotes: "Imported into the resources library.",
          markdown: body("en", LEGAL_EN(title, "")),
        },
      ],
    }),
  ),
  {
    slug: "pentest-summary-2026",
    type: "security",
    visibility: "room_member",
    audiences: ["it_security"],
    frameworks: ["iso27001"],
    section: "security",
    sortOrder: 25,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "Penetration test summary 2026",
        summary: "Scope, method and the status of findings from the 2026 penetration test.",
        effectiveDate: "2026-09-20",
        publishedDaysAgo: 80,
        releaseNotes: "First version.",
        markdown: body(
          "en",
          "# Penetration test summary 2026\n\n## Scope\n\nThe dashboard, the participant portal and the public API.\n\n## Findings\n\n| Severity | Count | Status |\n|---|---|---|\n| High | (fill in) | |\n| Medium | (fill in) | |\n| Low | (fill in) | |",
        ),
      },
    ],
  },
  {
    slug: "enterprise-pricing-guide",
    type: "commercial",
    visibility: "room_member",
    audiences: ["go_ahead", "contract_purchasing"],
    frameworks: [],
    section: "assessments",
    sortOrder: 50,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "Enterprise pricing guide",
        summary: "How yearly plans, seats and add-ons are priced for larger organisations.",
        effectiveDate: "2026-10-01",
        publishedDaysAgo: 69,
        releaseNotes: "First version.",
        markdown: body(
          "en",
          "# Enterprise pricing guide\n\n## Yearly plan\n\nOne price per organisation per year, invoiced up front.\n\n## What changes the price\n\n- The number of hosts.\n- Conversation hours per year.\n- Dedicated data residency.",
        ),
      },
    ],
  },
  {
    slug: "pzh-custom-data-residency-addendum",
    type: "legal",
    visibility: "org_specific",
    orgName: "Provincie Zuid-Holland",
    audiences: ["privacy_ai", "it_security", "contract_purchasing"],
    frameworks: ["data_residency"],
    section: "legal",
    signable: true,
    sortOrder: 5,
    versions: [
      {
        version: "1.0",
        locale: "nl",
        title: "Addendum dataresidentie Provincie Zuid-Holland",
        summary: "Afspraken over waar de gegevens van de provincie worden opgeslagen en verwerkt.",
        effectiveDate: "2026-12-15",
        publishedDaysAgo: 3,
        releaseNotes: "Eerste versie, ter ondertekening.",
        markdown: body(
          "nl",
          "# Addendum dataresidentie\n\n## 1. Opslag\n\nGegevens van de provincie worden opgeslagen in datacentra binnen de Europese Unie.\n\n## 2. Subverwerkers\n\nNieuwe subverwerkers worden vooraf gemeld.",
        ),
      },
    ],
  },
  {
    slug: "internal-discount-playbook",
    type: "commercial",
    visibility: "staff_only",
    audiences: [],
    frameworks: [],
    section: "assessments",
    defaultInRoom: false,
    sortOrder: 90,
    versions: [
      {
        version: "1.0",
        locale: "en",
        title: "Internal discount playbook",
        summary: "When staff may offer a discount, and who approves it.",
        effectiveDate: "2026-09-01",
        publishedDaysAgo: 99,
        releaseNotes: "First version.",
        markdown: body(
          "en",
          "# Internal discount playbook\n\nStaff only. Never shared with customers.\n\n- Multi-year commitments: ask a founder.\n- Pilots: no discount, a shorter term instead.",
        ),
      },
    ],
  },
];

const ORGS = ["Provincie Zuid-Holland", "Gemeente Utrecht", "Example Town Council"] as const;

/** Seeds everything and answers one line per thing done or skipped. */
export async function seedResourcesDemo(db: Conn, now: Date = new Date()): Promise<string[]> {
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);
  const log: string[] = [];

  const orgIds = new Map<string, string>();
  for (const name of ORGS) {
    const [row] = await db
      .select({ id: schema.org.id })
      .from(schema.org)
      .where(
        and(sql`${schema.org.name} ilike ${`${name}%`}`, sql`${schema.org.deleted_at} is null`),
      )
      .limit(1);
    if (row) orgIds.set(name, row.id);
    else log.push(`organisation not found, skipped: ${name}`);
  }

  // 1. Resources, drafts and versions.
  const resourceIds = new Map<string, string>();
  for (const r of RESOURCES) {
    const orgId = r.orgName ? orgIds.get(r.orgName) : null;
    if (r.orgName && !orgId) continue;
    const [existing] = await db
      .select({ id: schema.resource_item.id })
      .from(schema.resource_item)
      .where(eq(schema.resource_item.slug, r.slug))
      .limit(1);
    const id = existing?.id ?? uid(`resource:${r.slug}`);
    const meta = {
      resourceType: r.type,
      visibility: r.visibility,
      orgId: orgId ?? null,
      audiences: r.audiences,
      complianceFrameworks: r.frameworks,
      ownerEmail: PUBLISHER,
      contractSignable: r.signable ?? false,
      defaultInRoom: r.defaultInRoom ?? true,
      publishToTrustPage: r.trustPage ?? false,
      publicSection: r.section,
      sortOrder: r.sortOrder,
      archived: false,
    };
    await db
      .insert(schema.resource_item)
      .values({ id, slug: r.slug, createdAt: daysAgo(200), updatedAt: now, ...meta })
      .onConflictDoUpdate({ target: schema.resource_item.id, set: meta });
    resourceIds.set(r.slug, id);

    for (const v of r.versions) {
      const [done] = await db
        .select({ id: schema.resource_version.id })
        .from(schema.resource_version)
        .where(
          and(
            eq(schema.resource_version.resourceId, id),
            eq(schema.resource_version.locale, v.locale),
            eq(schema.resource_version.version, v.version),
          ),
        )
        .limit(1);
      if (done) continue;
      const at = daysAgo(v.publishedDaysAgo);
      await upsertDraft(
        db,
        id,
        v.locale,
        {
          title: v.title,
          summary: v.summary,
          body_markdown: v.markdown,
          planned_version: v.version,
          planned_effective_date: v.effectiveDate,
          release_notes: v.releaseNotes,
        },
        null,
        at,
      );
      const out = await publishResource(
        db,
        id,
        { locale: v.locale, version: v.version },
        { appUserId: null, email: PUBLISHER },
        at,
      );
      const g = out.git_mirror_result;
      log.push(
        `published ${r.slug} v${v.version} (${v.locale})${
          g.mirrored
            ? `, committed ${g.commit_sha?.slice(0, 8)} to ${g.path}`
            : g.error
              ? `, not mirrored: ${g.error}`
              : ""
        }`,
      );
    }
  }

  // 1b. Demo staff member profiles (phone numbers & Cal.com links for the Sales Data Room).
  const STAFF_PROFILES = [
    {
      email: "staff@dembrane.test",
      jobTitle: "Co-founder & Account Lead",
      phoneNumber: "+31 6 4120 8891",
      calBookingUrl: "https://cal.com/jorim-dembrane/30min",
      bio: "Helps European public-sector teams run inclusive deliberations with dembrane.",
    },
    {
      email: "noor@dembrane.test",
      jobTitle: "Customer Success & Procurement Lead",
      phoneNumber: "+31 6 5239 4410",
      calBookingUrl: "https://cal.com/noor-dembrane/30min",
      bio: "Supports Dutch municipalities from DPIA review through live rollout.",
    },
  ] as const;

  const staffUserIds = new Map<string, string>();
  for (const sp of STAFF_PROFILES) {
    const [userRow] = await db
      .select({ id: schema.app_user.id })
      .from(schema.app_user)
      .where(sql`lower(${schema.app_user.email}) = ${sp.email}`)
      .limit(1);
    if (!userRow) {
      log.push(`staff user not found, skipped profile: ${sp.email}`);
      continue;
    }
    staffUserIds.set(sp.email, userRow.id);
    await db
      .insert(schema.staff_member_profile)
      .values({
        appUserId: userRow.id,
        jobTitle: sp.jobTitle,
        phoneNumber: sp.phoneNumber,
        calBookingUrl: sp.calBookingUrl,
        bio: sp.bio,
        activeAccountManager: true,
        updatedBy: userRow.id,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.staff_member_profile.appUserId,
        set: {
          jobTitle: sp.jobTitle,
          phoneNumber: sp.phoneNumber,
          calBookingUrl: sp.calBookingUrl,
          bio: sp.bio,
          activeAccountManager: true,
          updatedBy: userRow.id,
          updatedAt: now,
        },
      });
    log.push(`staff profile ready: ${sp.email}`);
  }

  const ORG_ACCOUNT_LEAD_EMAIL: Record<string, string> = {
    "Provincie Zuid-Holland": "staff@dembrane.test",
    "Gemeente Utrecht": "noor@dembrane.test",
  };

  // 2. The three demo rooms.
  const PEOPLE = [
    ["fg", "Functionaris gegevensbescherming", ["privacy_ai"], true],
    ["ciso", "CISO", ["it_security"], true],
    ["inkoop", "Inkoopadviseur", ["contract_purchasing"], false],
    ["directeur", "Directeur", ["go_ahead"], false],
    ["projectleider", "Projectleider", ["rollout", "staff_stakeholders"], true],
  ] as const;
  const OPENED: Record<string, readonly string[]> = {
    fg: ["dpa", "dpia-template", "eu-ai-act-transparency", "pzh-custom-data-residency-addendum"],
    ciso: ["bio-iso27001-overview", "pentest-summary-2026", "sla"],
    inkoop: ["procurement-checklist", "terms", "enterprise-pricing-guide"],
    projectleider: ["trustworthy-ai-checklist", "dpia-template"],
  };
  for (const [name, orgId] of orgIds) {
    const domain = name
      .toLowerCase()
      .replace(/[^a-z]+/g, "-")
      .replace(/^-|-$/g, "");
    const leadEmail = ORG_ACCOUNT_LEAD_EMAIL[name];
    const leadUserId = leadEmail ? (staffUserIds.get(leadEmail) ?? null) : null;
    await db
      .insert(schema.account_room_config)
      .values({
        orgId,
        headline: `${name} and dembrane`,
        welcomeNote:
          "Everything your team needs to decide: our legal texts, security notes and assessments, in their current versions. Ask us anything from any document.",
        showComplianceStrip: true,
        accountLeadUserId: leadUserId,
        accountLeadName: leadUserId ? null : "dembrane sales",
        accountLeadEmail: leadUserId ? null : "sales@dembrane.test",
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.account_room_config.orgId,
        set: {
          headline: `${name} and dembrane`,
          accountLeadUserId: leadUserId,
          ...(leadUserId ? { accountLeadName: null, accountLeadEmail: null } : {}),
          updatedAt: now,
        },
      });

    for (const [key, title, labels, granted] of PEOPLE) {
      const email = `${key}@${domain}.test`;
      await db
        .insert(schema.account_room_person)
        .values({
          id: uid(`person:${orgId}:${key}`),
          orgId,
          email,
          name: `${title}, ${name}`,
          labels: [...labels],
          accessGrantedAt: granted ? daysAgo(30) : null,
          createdAt: daysAgo(30),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [schema.account_room_person.orgId, schema.account_room_person.email],
          set: { labels: [...labels], updatedAt: now },
        });
      for (const [i, slug] of (OPENED[key] ?? []).entries()) {
        const resourceId = resourceIds.get(slug);
        const [item] = resourceId
          ? await db
              .select({
                visibility: schema.resource_item.visibility,
                orgId: schema.resource_item.orgId,
              })
              .from(schema.resource_item)
              .where(eq(schema.resource_item.id, resourceId))
          : [];
        if (!resourceId || !item) continue;
        if (item.visibility === "org_specific" && item.orgId !== orgId) continue;
        await db
          .insert(schema.account_resource_open)
          .values({
            id: uid(`open:${orgId}:${slug}:${key}`),
            orgId,
            resourceId,
            viewerEmail: email,
            viewerName: `${title}, ${name}`,
            viewerLabels: [...labels],
            openCount: 1 + (i % 3),
            totalDurationSeconds: 90 + i * 140,
            firstOpenedAt: daysAgo(14 - i),
            lastOpenedAt: daysAgo(2 + i),
          })
          .onConflictDoNothing();
      }
    }

    // Overrides: the addendum and the DPA pinned on top for the province; pricing hidden
    // for the municipality, which has its own framework agreement.
    const overrides: [
      string,
      Partial<typeof schema.account_room_resource_override.$inferInsert>,
    ][] =
      name === "Provincie Zuid-Holland"
        ? [
            [
              "pzh-custom-data-residency-addendum",
              { pinned: true, position: 0, staffNote: "Ready to sign." },
            ],
            ["pentest-summary-2026", { staffNote: "Full report on request, under NDA." }],
          ]
        : name === "Gemeente Utrecht"
          ? [["enterprise-pricing-guide", { hidden: true }]]
          : [["procurement-checklist", { pinned: true, position: 1 }]];
    for (const [slug, set] of overrides) {
      const resourceId = resourceIds.get(slug);
      if (!resourceId) continue;
      await db
        .insert(schema.account_room_resource_override)
        .values({ id: uid(`override:${orgId}:${slug}`), orgId, resourceId, updatedAt: now, ...set })
        .onConflictDoUpdate({
          target: [
            schema.account_room_resource_override.orgId,
            schema.account_room_resource_override.resourceId,
          ],
          set: { ...set, updatedAt: now },
        });
    }

    // Compliance records pinned to the version the organisation agreed to.
    const PINS: [string, string, string][] = [
      ["dpa", "dpa", "3.1"],
      ["bio_iso27001", "bio-iso27001-overview", "2.0"],
      ["dpia", "dpia-template", "1.1"],
      ["ai_act", "eu-ai-act-transparency", "1.1"],
    ];
    for (const [framework, slug, version] of PINS) {
      const resourceId = resourceIds.get(slug);
      if (!resourceId) continue;
      const [v] = await db
        .select()
        .from(schema.resource_version)
        .where(
          and(
            eq(schema.resource_version.resourceId, resourceId),
            eq(schema.resource_version.version, version),
            eq(schema.resource_version.locale, "en"),
          ),
        )
        .limit(1);
      if (!v) continue;
      const pin = {
        resourceId,
        pinnedVersionId: v.id,
        pinnedSha256: v.sha256,
        pinnedGitCommitSha: v.gitCommitSha,
      };
      const updated = await db
        .update(schema.account_compliance_record)
        .set(pin)
        .where(
          and(
            eq(schema.account_compliance_record.orgId, orgId),
            eq(schema.account_compliance_record.framework, framework),
          ),
        )
        .returning({ id: schema.account_compliance_record.id });
      if (updated.length === 0)
        await db
          .insert(schema.account_compliance_record)
          .values({
            id: uid(`compliance:${orgId}:${framework}`),
            orgId,
            framework,
            status: framework === "dpa" ? "active" : "in_review",
            ownerEmail: PUBLISHER,
            effectiveAt: v.effectiveDate ? new Date(v.effectiveDate) : null,
            ...pin,
          })
          .onConflictDoNothing();
    }
    log.push(`room ready: ${name}`);
  }
  return log;
}
