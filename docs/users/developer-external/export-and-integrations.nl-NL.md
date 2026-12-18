---
title: Export en koppelingen
description: De manieren om data uit dembrane te halen. Webhooks om te pushen, MCP voor een agent, en de exportroutes die een ingelogde persoon kan aanroepen.
audience: developer-external
generated_by: docs generator
source_hash: sha256:391365232817f4b6de9b9892152d66269e3dd0e2e4eeb474f620e65913c330dd
---

# Export en koppelingen

Kies op basis van wie het werk doet.

| Je wilt | Gebruik | Inloggegevens |
|---|---|---|
| Dat dembrane je systeem laat weten wanneer iets klaar is | [Webhooks](./webhooks.nl-NL.md) | Geen. Jij controleert een handtekening. |
| Dat een assistent of agent gesprekken en transcripten leest | [MCP](./mcp-and-byo-llm.nl-NL.md) | Een OAuth-token dat de persoon goedkeurt. |
| Dat een persoon de transcripten van een project downloadt | "Alle transcripties downloaden" op de exportpagina van het project | Hun inlog. |
| Dat je eigen recorder gesprekken toevoegt | [De deelnemers-API](./participant-api.nl-NL.md) | Het deelnemerstoken. |

Gebruik voor een koppeling die zonder toezicht draait webhooks of MCP. De routes hieronder vragen de sessie van een persoon, en dembrane heeft geen API-sleutels. Zie [authenticatie](./authentication.nl-NL.md).

## Het patroon dat de meeste gevallen dekt

Abonneer een webhook op `conversation.summarized`. Elke bezorging bevat al het transcript van het gesprek, de samenvatting, de tags en de naam van de deelnemer, dus je hoeft geen tweede aanroep te doen. Voeg `report.generated` toe als je ook wilt weten wanneer een rapport klaar is.

## Exportroutes voor een ingelogde persoon

| Wat | Route | Geeft terug |
|---|---|---|
| Alle transcripten van een project | `GET /api/projects/:project_id/transcripts` | Een zip met de naam `<project name>_transcripts.zip`, met één markdownbestand per gesprek dat transcripttekst heeft. |
| Het transcript van één gesprek | `GET /api/conversations/:conversation_id/transcript` | Het transcript als JSON-waarde. |
| E-mailadressen die in een gesprek zijn achtergelaten | `GET /api/conversations/:conversation_id/emails` | `emails_csv` en `count`. |
| De audio van een gesprek | `GET /api/conversations/:conversation_id/content` | De samengevoegde audio. |
| De audio van één stuk | `GET /api/conversations/:conversation_id/chunks/:chunk_id/content` | De audio van dat stuk. |
| Je eigen activiteitenlogboek | `GET /api/user-settings/audit-logs` | Je activiteit. Het dashboard bewaart die als CSV of JSON. |

- De transcriptroutes vragen het recht om gesprekken in het project te lezen.
- In de zip begint een bestandsnaam met een tijdstempel en bevat die de naam van de deelnemer en de eerste 8 tekens van het ID van het gesprek.
- De ziproute antwoordt `404` met de code `project.no_conversations` als het project geen gesprekken heeft, en `project.no_transcripts` als geen enkel gesprek transcripttekst heeft.

## Dezelfde data voor een agent

De MCP-tools lezen projecten, gesprekken en transcripten met een OAuth-token, en elke tool is ook een gewone REST-aanroep onder `/api/v2/agent`. Met de scope `write` kan een agent projectinstellingen wijzigen. Zie [MCP](./mcp-and-byo-llm.nl-NL.md).

## Wat je ontvangt

Een export bevat wat deelnemers zeiden. Jij bent verantwoordelijk voor wat je met de data doet nadat die dembrane verlaat. Zie [data-eigendom en compliance](../../features/data-ownership-and-compliance.nl-NL.md).

## Gerelateerd

- [Webhooks](./webhooks.nl-NL.md)
- [MCP en je eigen taalmodel](./mcp-and-byo-llm.nl-NL.md)
- [Authenticatie](./authentication.nl-NL.md)
- [Export en dataportabiliteit (functie)](../../features/export-and-data-portability.nl-NL.md)
- [Data-eigendom en compliance](../../features/data-ownership-and-compliance.nl-NL.md)
