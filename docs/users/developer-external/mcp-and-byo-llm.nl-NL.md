---
title: MCP en je eigen taalmodel
description: Koppel een assistent via MCP aan dembrane. Het adres, de OAuth-flow en de toestemmingspagina, de schakelaar van de organisatie, de vijftien tools en hun limieten.
audience: developer-external
generated_by: docs generator
source_hash: sha256:56c724c0cf206031f570ca0a7a83682add61658dfb5c4ddbe681d8ff87ec6b08
---

# MCP en je eigen taalmodel

dembrane heeft een MCP-server. Een assistent zoals Claude, ChatGPT of Le Chat koppelt daarmee en leest de gesprekken, transcripten en projecten die één persoon al kan zien. Het product noemt het bèta.

Op de gehoste dienst is het adres:

```text
https://api.dembrane.com/api/mcp
```

Op elke andere installatie is het `<API origin>/api/mcp`.

Dit is wat "je eigen taalmodel meebrengen" in dembrane betekent: je assistent brengt een eigen model mee en leest dembrane via tools. Het verandert het model achter de eigen functies van dembrane niet. Zie [configuratie](./configuration-and-llm-providers.nl-NL.md).

## Voordat iemand kan koppelen

MCP-toegang staat voor elke organisatie uit tot een organisatiebeheerder of eigenaar die aanzet.

1. Open de instellingen van de organisatie en kies "MCP-toegang".
2. Zet de schakelaar aan en bevestig "MCP-toegang inschakelen?".

Zet je hem uit, dan stopt elke gekoppelde agent in die organisatie bij de volgende aanroep. Leden houden hun koppelingen, en die werken weer als de schakelaar weer aan staat.

## Een assistent koppelen

1. Open "Koppel je agent" in het dashboard, op `/connect-agent`. Bij je eerste bezoek accepteer je de melding "Je gegevens verlaten dembrane". Kopieer de "MCP-URL". Organisatiebeheerders vinden onder "MCP-toegang" ook een link naar deze pagina.
2. Voeg die URL als MCP-server toe aan je assistent.
3. De assistent opent dembrane in je browser. Je ziet "{agent} wil MCP-toegang tot dembrane".
4. Kies onder "In welke organisaties". Een organisatie waar de schakelaar uit staat, toont "Niet ingeschakeld door een beheerder van {organisation}" en kun je niet kiezen.
5. Vraagt de agent om te schrijven, dan zie je "Ook toestaan om projectinstellingen te wijzigen". Vink het alleen aan als de agent het nodig heeft.
6. Kies "Toegang verloopt na": 30, 90 of 365 dagen. De standaard is 90.
7. Vink "Ik begrijp dat {agent} en diens provider deze gegevens ontvangen" aan, en dan "Toestaan".

De agent handelt als jou. Die ziet wat jij ziet in de organisaties die je koos en verder niets, en is nooit medewerker.

## Voor wie clients bouwt: de OAuth-flow

De server is een OAuth 2.1-autorisatieserver en een MCP-server op één adres.

| Onderdeel | Waarde |
|---|---|
| Issuer en MCP-endpoint | `<API origin>/api/mcp` |
| Autorisatie | `/api/mcp/authorize`, met PKCE. `S256` is de enige methode. |
| Token | `/api/mcp/token`. Grant types `authorization_code` en `refresh_token`. |
| Registratie | `/api/mcp/register`. Dynamische clientregistratie (RFC 7591), open, beperkt tot 20 per uur per adres. |
| Intrekken | `/api/mcp/revoke` |
| Clientauthenticatie | `client_secret_post` of `client_secret_basic` |
| Discovery | `/.well-known/oauth-authorization-server/api/mcp`, `/api/mcp/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource/api/mcp` |
| Transport | Stateless streamable HTTP met JSON-antwoorden |

1. Je client registreert zichzelf.
2. Die stuurt de browser naar het autorisatie-endpoint. De server bewaart het verzoek 10 minuten en stuurt de browser door naar de toestemmingspagina in het dashboard.
3. De persoon staat het toe of weigert. Toestaan geeft een code voor eenmalig gebruik terug, 5 minuten geldig, naar je redirectadres. Weigeren geeft een fout terug.
4. Je client wisselt de code om voor een tokenpaar.

| Token | Voorvoegsel | Levensduur |
|---|---|---|
| Toegangstoken | `dbr_at_` | 1 uur |
| Verversingstoken | `dbr_rt_` | 30 dagen |

Verversen vervangt beide tokens. Een van beide intrekken beëindigt allebei.

De scopes zijn `read` en `write`. Elke toestemming bevat `read`, en het MCP-endpoint heeft die nodig. Zonder geldig token antwoordt het endpoint `401` met een header `WWW-Authenticate` die verwijst naar het document over de beschermde resource.

## De tools

Elke tool is ook een gewone REST-aanroep onder `/api/v2/agent`, met hetzelfde bearer-token.

| Tool | Wat die doet | REST |
|---|---|---|
| `dembrane_whoami` | Als wie de agent handelt: de persoon, de scopes, de buildversie, en elke organisatie en werkruimte in de toestemming. | `GET /whoami` |
| `dembrane_find_projects` | Vindt projecten op naam in elke werkruimte waar de toestemming bij kan. Hooguit 200 resultaten. | `GET /projects/find` |
| `dembrane_get_project` | De instellingen van één project: naam, taal, context, of nieuwe gesprekken zijn toegestaan. | `GET /projects/:id` |
| `dembrane_update_project` | Wijzigt projectinstellingen. Vraagt de scope `write` en het recht van de persoon om het project te bewerken. | `PATCH /projects/:id` |
| `dembrane_list_project_webhooks` | De webhooks van een project, nooit het geheim. Vraagt het recht om webhooks te beheren. | `GET /projects/:id/webhooks` |
| `dembrane_list_conversations` | Een pagina met de gesprekken van een project, zonder transcripten. Hooguit 500 per pagina. | `GET /projects/:id/conversations` |
| `dembrane_search_transcripts` | Gesprekken in een project waarvan het transcript de zoekwoorden bevat, met tot 3 fragmenten per gesprek. | `GET /projects/:id/search` |
| `dembrane_grep_conversation` | Fragmenten uit het transcript van één gesprek rond de zoekwoorden. Hooguit 50 treffers. | `GET /conversations/:id/grep` |
| `dembrane_read_transcript` | Het transcript van één gesprek als pagina met stukken. Hooguit 200 per pagina. | `GET /conversations/:id/transcript` |
| `dembrane_get_conversation` | De metadata van één gesprek: deelnemer, titel, samenvatting, tags, status, duur. Nooit het transcript. | `GET /conversations/:id` |
| `dembrane_report_issue` | Opent een supportticket op naam van de persoon en geeft het nummer en de link terug. De persoon volgt het via "Ondersteuning"; wordt er een project of gesprek genoemd, dan kunnen de beheerders van die werkruimte het ook zien. | `POST /issues` |
| `dembrane_request_tool` | Vraagt het dembrane-team om een tool die nog niet bestaat. | `POST /tool-requests` |
| `dembrane_read_doc` | Leest één pagina van deze documentatie op pad, met regelnummers. Tot 400 regels per aanroep. | `GET /docs/read` |
| `dembrane_search_docs` | Doorzoekt deze documentatie met een reguliere expressie (hooguit 50 resultaten), of toont elke pagina als er geen patroon is. | `GET /docs/search` |
| `dembrane_list_tools` | Elke tool met een beschrijving van één regel en of die alleen leest. | `GET /tools` |

## Limieten

- Een MCP-antwoord heeft een maximum van ongeveer 60.000 tekens. Een langer antwoord wordt afgekapt, gemarkeerd als `truncated`, en zegt hoe je verder bladert.
- Een organisatie op het gratis abonnement krijgt 1.000 toolaanroepen per kalendermaand (UTC). Een organisatie met een werkruimte op een betaald abonnement wordt niet geteld. `dembrane_whoami` en `dembrane_find_projects` tellen nooit mee.
- Elke tool volgt de eigen rechten van de persoon. Geen enkel abonnement verbergt transcripttekst.

## Controle en audit

- Je eigen koppelingen trek je in onder "Gekoppelde agents" op "Koppel je agent".
- Een organisatiebeheerder trekt elke koppeling in die de organisatie noemt, onder "MCP-toegang".
- Elke toolaanroep wordt vastgelegd: de persoon, de client, de organisatie, de tool, de parameters, de status en de duur. De inhoud van berichten wordt niet vastgelegd. Organisatiebeheerders lezen het spoor van hun organisatie onder "Activiteit".
- Een koppeling stopt als die wordt ingetrokken of verloopt, of als het account van de persoon wordt geschorst of gearchiveerd.

## Wat je eigen taalmodel niet betekent

Je kunt de ingebouwde functies van dembrane (transcriptie, samenvattingen, Stel vraag, rapporten) niet op een andere modelaanbieder laten draaien. Ze draaien op Google Vertex AI, en geen enkele instelling verandert de aanbieder. Zie [configuratie en LLM-aanbieders](./configuration-and-llm-providers.nl-NL.md).

## Gerelateerd

- [MCP en je eigen taalmodel (functie)](../../features/mcp-and-bring-your-own-llm.nl-NL.md)
- [Authenticatie](./authentication.nl-NL.md)
- [Webhooks](./webhooks.nl-NL.md)
- [Export en koppelingen](./export-and-integrations.nl-NL.md)
- [Configuratie en LLM-aanbieders](./configuration-and-llm-providers.nl-NL.md)
