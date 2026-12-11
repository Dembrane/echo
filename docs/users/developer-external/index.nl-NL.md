---
title: Bouwen op dembrane (externe ontwikkelaars)
description: Koppel met dembrane via webhooks, MCP en export, draai de code zelf, of draag bij aan de source-available repository. Begin hier.
audience: developer-external
generated_by: docs generator
source_hash: sha256:be8db1c8cbe16529a01ee870046913a3183e94a501728ce3bff0f722dd6f52de
---

# Bouwen op dembrane

Een externe ontwikkelaar kan drie dingen met dembrane doen. Kies waarvoor je komt.

| Je wilt | Begin bij |
|---|---|
| Gesprekken, transcripten en rapporten in je eigen systeem krijgen | [Webhooks](./webhooks.nl-NL.md), [MCP](./mcp-and-byo-llm.nl-NL.md) of [export](./export-and-integrations.nl-NL.md) |
| De code op je eigen machines draaien | [Zelf hosten](./self-hosting.nl-NL.md) en [configuratie](./configuration-and-llm-providers.nl-NL.md) |
| Iets in de repository verbeteren of toevoegen | [Bijdragen](./contributing.nl-NL.md) en [licenties](./licensing.nl-NL.md) |

## Waar je op kunt bouwen

dembrane heeft geen gepubliceerde API-naslag. De API levert geen OpenAPI-document en geen verkenpagina. Dit zijn de oppervlakken waar een integrator op kan bouwen, de stevigste eerst.

1. Webhooks. dembrane POST een JSON-body naar je URL als een gesprek begint, wordt getranscribeerd of wordt samengevat, en als er een rapport wordt gegenereerd. v3 hield de body en de handtekening byte voor byte hetzelfde als eerder. Zie [webhooks](./webhooks.nl-NL.md).
2. MCP en de REST-kant ervan. Een assistent koppelt via OAuth en leest wat één persoon kan zien. Het tokenformaat, de levensduur en de scopes worden behandeld als contract. Zie [MCP](./mcp-and-byo-llm.nl-NL.md).
3. De endpoints voor deelnemers. De portal neemt erdoor op en hun paden en bodies blijven bewaard, maar dembrane belooft ze niet als publiek contract. Zie [de deelnemers-API](./participant-api.nl-NL.md).
4. Routes voor een ingelogde persoon, zoals de export van transcripten. Die werken met een sessie. Ze zijn niet gebouwd voor scripts die zonder toezicht draaien. Zie [export](./export-and-integrations.nl-NL.md).

Al het andere onder `/api/*` en `/api/v2/*` bestaat voor het dashboard en de portal. Het is intern en kan in elke release veranderen. Routes onder `/api/v2/admin/*` zijn voor dembrane-medewerkers.

## Wat er niet is

- Geen API-sleutels, persoonlijke toegangstokens of statische tokens. De inloggegevens zijn een ingelogde sessie, een OAuth-token uit MCP en het deelnemerstoken. Zie [authenticatie](./authentication.nl-NL.md).
- Geen onderhandeling over API-versies. `/api/*` en `/api/v2/*` zijn twee generaties die naast elkaar blijven bestaan.
- Geen aanroepen vanuit de browser op je eigen site. De API staat cross-origin-aanroepen met inloggegevens alleen toe vanaf het dashboard en de portal.

## Wat het platform is

dembrane v3 bestaat uit vijf Bun-apps op PostgreSQL. De broncode staat in `dembrane/platform`, en het dashboard en de deelnemersportal zijn één React-codebase in `dembrane/frontend`.

| App | Wat die doet |
|---|---|
| `api` | De HTTP-server voor het dashboard, de portal en externe agents. |
| `worker` | Draait taken uit de wachtrij en planningen: de audiopipeline, analyse, rapporten, e-mails. |
| `media` | Een ffmpeg-dienst die audio omzet, opsplitst en samenvoegt. |
| `web` | Levert het gebouwde dashboard en de portal, en stuurt `/api` door naar de API. |
| `migrate` | Een eenmalige taak die voor elke uitrol draait. |

PostgreSQL is de enige dienst met state die het platform zelf nodig heeft. Audio en bestanden gaan naar S3-compatibele opslag, taalmodellen draaien op Google Vertex AI, en e-mail gaat via SendGrid. De [architectuurgids](../developer-internal/architecture.nl-NL.md) gaat dieper.

## De licentie in één regel

De repository is source available onder de Business Source License 1.1. Dat is geen opensourcelicentie. Lees [licenties](./licensing.nl-NL.md) voordat je dembrane in productie draait.

## De pagina's hier

- [Authenticatie](./authentication.nl-NL.md): de drie soorten inloggegevens en wie welke gebruikt.
- [Webhooks](./webhooks.nl-NL.md): gebeurtenissen, payloads, de handtekening, nieuwe pogingen.
- [MCP en je eigen taalmodel](./mcp-and-byo-llm.nl-NL.md): het adres, de OAuth-flow, de tools.
- [Export en koppelingen](./export-and-integrations.nl-NL.md): de routes die data eruit halen.
- [De deelnemers-API](./participant-api.nl-NL.md): de endpoints achter de recorder.
- [Zelf hosten](./self-hosting.nl-NL.md): wat het platform nodig heeft, de lokale opzet, en wat niet wordt ondersteund.
- [Configuratie en LLM-aanbieders](./configuration-and-llm-providers.nl-NL.md): de instellingen, en de ene modelaanbieder.
- [Licenties](./licensing.nl-NL.md): de voorwaarden zoals het bestand `LICENSE` ze noemt.
- [Bijdragen](./contributing.nl-NL.md): pull requests, de bijdragersovereenkomst, vertalingen.

## Gerelateerd

- [Architectuur](../developer-internal/architecture.nl-NL.md)
- [Overzicht voor interne ontwikkelaars](../developer-internal/index.nl-NL.md)
- [Webhooks en koppelingen (functie)](../../features/webhooks-and-integrations.nl-NL.md)
- [Functiecatalogus](../../features/index.nl-NL.md)
