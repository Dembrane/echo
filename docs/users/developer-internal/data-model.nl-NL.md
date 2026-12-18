---
title: Het datamodel
description: Waar het schema van dembrane staat, de ruggengraat van organisatie tot gespreksstuk, de belangrijkste groepen tabellen, en hoe je een tabel wijzigt.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:4f20f607f6ce9a0c5225b0c42114b6b4a6f8bf3d1326a7b59bed9aefa54bb9e5
---

# Het datamodel

Het Drizzle-schema in `dembrane/platform/packages/db/src/schema/` is de bron van waarheid voor elke tabel. Deze pagina geeft je de ruggengraat en de groepen, zodat je weet waar je moet kijken. Lees het schemabestand voor de kolommen.

## Waar het schema staat

| Bestand | Tabellen |
|---|---|
| `index.ts` | De producttabellen: organisaties, werkruimtes, projecten, gesprekken, chats, rapporten en de rest. |
| `auth.ts` | De tabellen van Better Auth. |
| `platform.ts` | Platformtabellen: heartbeats van workers, limieten, aanwezigheid, metering van modelaanroepen. |
| `accounts.ts` | Klantaccounts, die het dembrane-team gebruikt voor offertes, ondertekenen en taken. |
| `support.ts` | Supporttickets, ticketberichten en aanbiedingen van 24 uur supporttoegang per ticket (`support_access_until`). |
| `staff.ts` | Het auditspoor van staff. |
| `relations.ts` | Drizzle-relatiedefinities over de schematabellen heen. |

Migraties zijn SQL-bestanden in `packages/db/migrations`. DBOS, de taakengine, houdt de eigen tabellen bij in een apart schema met de naam `dbos`.

## Een tabel wijzigen

1. Wijzig de tabel in het Drizzle-schema.
2. Draai `bun run db:generate` in `dembrane/platform`. Dat schrijft een nieuwe SQL-migratie.
3. Draai `bun run db:migrate` om die lokaal toe te passen.
4. Commit de schemawijziging en de migratie samen.

CI faalt als het schema en de migraties het oneens zijn. In elke omgeving draait de app `migrate` voordat de nieuwe versie verkeer krijgt, en een mislukte migratie stopt de deploy. Zie [deployment en releases](./deployment-and-releases.nl-NL.md).

Een migratie waarvan de naam `_contract_` bevat, gooit iets weg. Buiten de omgevingen local, test en preview draait die alleen nadat een archief van de weggegooide tabellen is vastgelegd.

## De ruggengraat

```text
org
  workspace                (workspace.org_id)
    project                (project.workspace_id)
      conversation         (conversation.project_id)
        conversation_chunk (conversation_chunk.conversation_id)

billing_account            (workspace.billing_account_id)
```

| Tabel | Wat je moet weten |
|---|---|
| `org` | De organisatie. Heeft `is_partner` en de schakelaar voor agenttoegang `agent_access_enabled`. |
| `workspace` | Hoort bij een org. Heeft `visibility`, de verplichte `billing_account_id`, de velden voor de data-eigenaar en `allow_support_access`. |
| `billing_account` | De eenheid van facturatie: `tier`, `status`, `payment_mode`, plekken, factuurgegevens. Het niveau van een werkruimte is het niveau van het factuuraccount. |
| `project` | Hoort bij een werkruimte. Bevat de portalinstellingen, `language`, `visibility`, `is_conversation_allowed` en `anonymize_transcripts`. |
| `conversation` | Eén bijdrage. Vlaggen: `is_finished`, `is_all_chunks_transcribed`, `is_anonymized`, en `is_over_cap`, die is uitgefaseerd en niet meer als blokkade wordt gezet of gelezen. Ook `summary`, `title`, `duration` en `merged_audio_path`. |
| `conversation_chunk` | De eenheid van upload en transcriptie: `path`, `transcript`, `error`, `diarization`, `timestamp`, `source`. |

Een stuk is in afwachting zolang het geen transcript en geen fout heeft. [De verwerkingspipeline](./processing-pipeline.nl-NL.md) legt uit hoe de vlaggen veranderen.

## De groepen

| Gebied | Tabellen |
|---|---|
| Lidmaatschap | `org_membership`, `org_invite`, `workspace_membership`, `workspace_invite`, `access_request`, `project_membership` |
| Gesprekken | `conversation_reply`, `conversation_artifact`, `conversation_link`, `project_tag`, `conversation_project_tag`, `processing_status` |
| Chat en de assistent | `project_chat`, `project_chat_message`, `project_chat_conversation`, `project_chat_message_conversation`, `project_agentic_run`, `project_agentic_run_event`, `agent_memory`, `prompt_template` |
| Rapporten | `project_report`, `project_report_metric`, `project_report_notification_participants` |
| Analyse, kaarten en canvassen | `analysis_run`, `analysis_step`, `analysis_snapshot`, `analysis_object` en verwante tabellen, `map_result`, `map_group`, `map_fact_check`, `map_embedding`, `canvas_generation`, `canvas_config_revision` |
| Webhooks | `project_webhook` |
| Toegang voor agents | `agent_client`, `agent_grant`, `agent_token`, `agent_audit_event` |
| Facturatie | `billing_account`, `recording_overage`, `referral_ledger` |
| Meldingen | `notification`, `announcement` en de vertalingen ervan |
| Verificatie, doelen en training | `verification_topic`, `methodology`, `methodology_version`, `project_goal_revision`, `training`, `training_license` |
| Support en staff | `support_ticket` en `support_ticket_message`, `support_access_request`, `support_access_event`, en `staff_audit_event` met één rij per gebruik van een medewerkersrecht |
| Timers | `scheduled_task`: eenmalige timers die een planning claimt |
| Platform | `dbos_executor_heartbeat`, `platform_rate_limit`, `platform_presence`, `model_call` |

Details die het waard zijn om te weten:

- `workspace_membership` heeft `role`, `source`, `custom_policies` en `expires_at`. `org_membership` heeft `role` en `custom_policies`.
- `project_membership` is delen per project. Het heeft geen rolkolom.
- `project_chat.chat_mode` is `overview`, `deep_dive` of `agentic`.
- `processing_status` krijgt één rij per afgeronde of mislukte stap in de pipeline. De verwerkingstijdlijn in het dashboard leest die.
- `project_webhook` wordt zacht verwijderd met `deleted_at`.
- `map_embedding` bevat de ene pgvector-kolom. De baselinemigratie maakt de extensie `vector` aan, dus de databaselogin die migreert, heeft het recht nodig om dat te doen.
- `model_call` krijgt één rij per poging tot een modelaanroep: alleen namen en getallen, nooit een prompt of antwoord. Rijen worden 2 jaar (730 dagen) bewaard; dagelijkse samenvattingen in `ai_spend_daily` blijven voorgoed.

## Identiteit in de data

Een persoon heeft drie gekoppelde rijen:

| Rij | Rol |
|---|---|
| `auth_user` | Inloggen. De andere tabellen van Better Auth zijn `auth_session`, `auth_account`, `auth_verification` en `auth_two_factor`. |
| `directus_users` | Hetzelfde ID als `auth_user`. Bewaard omdat meerdere tabellen er nog foreign keys naar hebben. |
| `app_user` | De gebruiker van de applicatie. Lidmaatschappen wijzen hiernaar. Onboarding maakt hem aan. |

- Een gebruiker die de onboarding nooit afrondde, heeft geen rij in `app_user` maar is wel ingelogd.
- Staff is de rol met de naam `Administrator` op de rij in `directus_users` van de persoon.
- Toegang wordt afgeleid, niet opgeslagen. De rol op een lidmaatschapsrij wordt in `packages/access` omgezet naar policies. Zie [rollen en beleid in de code](./roles-and-policies.nl-NL.md).

## Wat er over is van de vorige stack

- De tabellen `directus_*` staan nog in het schema. De Directus-dienst is weg.
- De eerste migratie, `0000_baseline`, is het schema dat de vorige stack had. Een database die de oude stack aanmaakte, wordt overgenomen: de baseline wordt als toegepast vastgelegd en niet opnieuw gedraaid.
- Migratie `0012_contract_dead_features.sql` gooit de tabellen weg die geen code meer leest: `view`, `aspect`, `aspect_segment`, `insight`, `project_analysis_run`, `conversation_segment`, `conversation_segment_conversation_chunk`, elke tabel `lightrag_*`, en `workspace_request`.
- Migratie `0060_expand_support_ticket.sql` hernoemt `account_ticket` en `account_ticket_message` naar `support_ticket` en `support_ticket_message`, en laat bijwerkbare views achter onder de oude namen voor de vorige release. Een contract-migratie in de volgende release gooit de views weg.
- `support_request`, waar de vorige release meldingen uit Feedback geven, de assistent en de MCP-tool voor meldingen bewaarde, wordt niet geïmporteerd. Supporttickets beginnen opnieuw. De tabel blijft tot de oude verzoeken zijn opgelost, en wordt dan gearchiveerd en weggegooid. Zie [supporttickets uitbrengen](./support-ticketing-release.nl-NL.md).

## Gerelateerd

- [Architectuur](./architecture.nl-NL.md)
- [De verwerkingspipeline](./processing-pipeline.nl-NL.md)
- [Rollen en beleid in de code](./roles-and-policies.nl-NL.md)
- [Chat en de assistent](./chat-and-agent.nl-NL.md)
- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Webhooks](../developer-external/webhooks.nl-NL.md)
