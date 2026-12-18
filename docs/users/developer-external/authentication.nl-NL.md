---
title: Authenticatie
description: De drie soorten inloggegevens die dembrane accepteert (een ingelogde sessie, een OAuth-token voor agents, het deelnemerstoken) en wat geen van drieën is: een API-sleutel.
audience: developer-external
generated_by: docs generator
source_hash: sha256:b6285ff6d5be8ee5a7f64b669392131b6ef2f90f1d309c10f8545bd63f79ed24
---

# Authenticatie

dembrane accepteert drie soorten inloggegevens. Geen ervan is een API-sleutel: er zijn geen API-sleutels, persoonlijke toegangstokens of statische tokens.

| Je bouwt | Inloggegevens | Waar ze vandaan komen |
|---|---|---|
| Iets wat een assistent of agent gebruikt | Een OAuth-toegangstoken | De persoon keurt je client goed op een toestemmingspagina. Zie [MCP](./mcp-and-byo-llm.nl-NL.md). |
| Een recorder voor deelnemers | Het deelnemerstoken | Het antwoord op de aanroep die een gesprek start. Zie [de deelnemers-API](./participant-api.nl-NL.md). |
| Een ontvanger voor gebeurtenissen | Geen. dembrane roept jou aan. | Jij controleert de handtekening. Zie [webhooks](./webhooks.nl-NL.md). |
| Een aanroep als ingelogde persoon | Een sessie | De persoon logt in op het dashboard. |

## Sessies

Inloggen en sessies lopen via Better Auth, door de API geleverd onder `/api/auth/*`.

| Onderwerp | Hoe het werkt |
|---|---|
| Manieren om in te loggen | E-mail en wachtwoord, een eenmalige code per e-mail (6 cijfers, 10 minuten geldig), Google, en een tweede factor met TOTP. |
| Wachtwoorden | 8 tot 256 tekens. Een nieuw account moet het e-mailadres bevestigen voordat het met een wachtwoord kan inloggen. |
| Levensduur | Een sessie duurt 7 dagen en wordt verlengd zodra die ouder is dan 1 dag. |
| Cookie | `<prefix>.session_token`. Het standaardvoorvoegsel is `dembrane`. Buiten lokale ontwikkeling is de cookie secure en begint de naam met `__Secure-`. |
| Bearer | De API leest de sessie uit de cookie of uit een header `Authorization: Bearer`. In beide gevallen is het dezelfde sessie van een persoon die inlogde. |
| Eén browser tegelijk | Inloggen op het dashboard terwijl het account in een andere browser is ingelogd, logt niemand in tot de persoon kiest de andere sessies te vervangen. |
| Einde | Een wachtwoordreset beëindigt de sessies van de persoon. Een geschorst of gearchiveerd account krijgt geen sessie. |

Een route die een persoon nodig heeft, antwoordt `401` met de code `auth.session_expired` als er geen geldige sessie is.

> [!IMPORTANT]
> dembrane heeft geen ondersteunde manier om langlevende inloggegevens voor een script uit te geven. Bouw geen koppeling die zonder toezicht draait op de sessie van een persoon. Gebruik [webhooks](./webhooks.nl-NL.md) om data te ontvangen en [MCP](./mcp-and-byo-llm.nl-NL.md) om die te lezen.

## Wie wat mag

Een sessie zegt wie iemand is. Wat die mag, komt uit de rol in de organisatie en de werkruimte, en uit het abonnement van de werkruimte. Zie [rollen en rechten](../../features/roles-and-permissions.nl-NL.md).

Routes onder `/api/v2/admin/*` zijn voor dembrane-medewerkers en zijn intern. Geen enkele route kan iemand medewerker maken.

## OAuth-tokens voor agents

Een agent die via MCP koppelt, krijgt een tokenpaar dat vastzit aan de toestemming van één persoon.

| Token | Voorvoegsel | Levensduur |
|---|---|---|
| Toegangstoken | `dbr_at_` | 1 uur |
| Verversingstoken | `dbr_rt_` | 30 dagen |

De scopes zijn `read` en `write`. De agent stuurt het toegangstoken als `Authorization: Bearer`. Die ziet wat de persoon ziet in de organisaties die de persoon koos, en is nooit medewerker. De volledige flow staat op de [MCP-pagina](./mcp-and-byo-llm.nl-NL.md).

## Het deelnemerstoken

Een deelnemer heeft geen account en geen sessie. De aanroep die een gesprek start, geeft een token terug in de antwoordheader `x-participant-token`. Het formaat is `p1.<body>.<signature>`.

Bewaar het en stuur het terug in de requestheader `x-participant-token` bij elke aanroep die dat gesprek raakt. Een aanroep met een verkeerd token wordt geweigerd met `403` en de code `participant.token_invalid`.

- De portal van dembrane bewaart het token in `sessionStorage` (`portal:token:<conversationId>`, met een terugval in het geheugen) en bewaart het naast offline audiostukken in de wachtrij, zodat uploads op de achtergrond zich na een herlaad of nieuwe verbinding kunnen aanmelden.
- Nieuwere routes voor deelnemers dwingen een strikte controle van het token af (`ParticipantTokens.require`), ook als `PARTICIPANT_TOKEN_REQUIRED` uit staat (`401` bij een ontbrekende header en `403` bij een ongeldig of niet-passend token), terwijl bestaande opnameroutes de soepele controle houden.

## Fouten

Elke fout van de API is één JSON-body met vier velden: `detail`, `code`, `params` en `action`. Match op `code` (bijvoorbeeld `auth.session_expired`), niet op de tekst in `detail`.

## Als je dembrane zelf draait

| Instelling | Wat die doet |
|---|---|
| `AUTH_SECRET` | Ondertekent sessies en tokens. Minstens 32 tekens. Wijzigen logt iedereen uit. |
| `AUTH_COOKIE_DOMAIN` | Een bovenliggend domein dat het dashboard, de portal en de API delen, zodat één keer inloggen voor alle drie geldt. |
| `AUTH_COOKIE_PREFIX` | Het eerste deel van de cookienamen. Wijzigen logt iedereen uit. |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET` | Inloggen met Google. Niet ingesteld verbergt de optie. |

De rest staat op de [configuratiepagina](./configuration-and-llm-providers.nl-NL.md).

## Gerelateerd

- [MCP en je eigen taalmodel](./mcp-and-byo-llm.nl-NL.md)
- [De deelnemers-API](./participant-api.nl-NL.md)
- [Webhooks](./webhooks.nl-NL.md)
- [Account en beveiliging](../../features/account-and-security.nl-NL.md)
- [Rollen en rechten](../../features/roles-and-permissions.nl-NL.md)
