---
title: MCP en je eigen taalmodel
description: Koppel een assistent zoals Claude of ChatGPT via MCP aan je dembrane-gesprekken. Hoe je koppelt, waar je toestemming voor geeft, de schakelaar van de organisatie, en wat de tools kunnen.
audience: all
generated_by: docs generator
source_hash: sha256:e88fe1ea9bfc277df0babeaecd8bc479b902f90fead1247044bbd106c20259f2
---

# MCP en je eigen taalmodel

MCP is een brug waarmee een assistent zoals Claude, ChatGPT of Le Chat je dembrane-gesprekken en
-projecten kan lezen. De assistent handelt als jou: hij kan zien wat jij al kunt zien, in de
organisaties die je toestaat, en verder niets. In het product heet dit "Koppel je agent" (bèta).

Het werkt op elk abonnement. Een gratis organisatie krijgt 1.000 toolaanroepen per kalendermaand.
Een organisatie met minstens één betaalde werkruimte wordt niet geteld.

> [!WARNING]
> De assistent die je koppelt, en het bedrijf dat die runt, ontvangen de gesprekken en projecten
> die je toestaat. dembrane is niet verantwoordelijk voor wat zij met die data doen. Je kunt een
> koppeling altijd intrekken.

## Eerst: de schakelaar van de organisatie

MCP-toegang staat voor elke organisatie uit tot een organisatiebeheerder of eigenaar die aanzet.

1. Open de instellingen van de organisatie en kies "MCP-toegang".
2. Zet de schakelaar aan, en bevestig met "Inschakelen".

Vanaf dan kunnen leden van de organisatie assistenten koppelen aan wat ze daar al kunnen zien. Zet
je de schakelaar uit, dan stopt elke gekoppelde agent in de organisatie meteen. Leden houden hun
koppelingen, en die werken weer als je hem opnieuw aanzet.

Dezelfde pagina toont twee lijsten voor de organisatie: "Gekoppelde agents", elke koppeling van een
lid die de organisatie noemt, en "Activiteit", elke aanroep die een agent deed, de nieuwste eerst.
Een beheerder kan elke koppeling in de eerste lijst intrekken.

## Een assistent koppelen

1. Open "Koppel je agent" en kopieer de "MCP-URL". Organisatiebeheerders en eigenaren vinden de
   pagina via de link op "MCP-toegang". Iedereen die is ingelogd, kan hem openen op
   `https://dashboard.dembrane.com/connect-agent`. De eerste keer bevestig je een melding met de
   titel "Je gegevens verlaten dembrane".
2. Plak het adres in je assistent waar die om een MCP-server vraagt.
3. De assistent opent dembrane in je browser en vraagt je toestemming. Log in als daarom wordt
   gevraagd.
4. Kijk op het toestemmingsscherm waar hij om vraagt. Hij vraagt altijd om "gesprekken,
   transcripts, projecten en instellingen lezen die je kunt zien". "Ook toestaan om
   projectinstellingen te wijzigen" staat uit tenzij je het aanvinkt.
5. Vink onder "In welke organisaties" de organisaties aan die hij mag lezen. Een organisatie waar
   de schakelaar uit staat, kun je niet aanvinken.
6. Kies "Toegang verloopt na": 30, 90 of 365 dagen. 90 is de standaard.
7. Vink het vakje aan dat zegt dat je begrijpt dat de assistent en de aanbieder ervan deze data
   ontvangen, en kies dan "Toestaan". "Weigeren" stuurt je terug zonder toegang te geven.

"Je organisaties" op dezelfde pagina toont waar MCP-toegang aan staat. Staat die van jou uit en ben
je geen beheerder, dan staat er "Vraag het je beheerder".

## Een koppeling beëindigen

Open "Koppel je agent". Kies onder "Gekoppelde agents" "Intrekken" naast de koppeling. De assistent
verliest meteen de toegang. Een koppeling eindigt ook vanzelf als die verloopt.

## Wat de assistent kan

Dit zijn de tools die een assistent krijgt. Hun namen verschijnen in je assistent en in de lijst
"Activiteit".

| Tool | Wat die doet |
|---|---|
| `dembrane_whoami` | Zegt als wie de assistent handelt, en bij welke organisaties en werkruimtes hij kan |
| `dembrane_list_tools` | Toont elke tool met een beschrijving van één regel |
| `dembrane_find_projects` | Vindt projecten op naam in de werkruimtes waar hij bij kan |
| `dembrane_get_project` | Leest de instellingen van één project |
| `dembrane_update_project` | Wijzigt projectinstellingen. Alleen als je wijzigingen hebt toegestaan en je het project zelf mag bewerken |
| `dembrane_list_project_webhooks` | Toont de webhooks van een project, nooit het geheim. Alleen als je webhooks mag beheren |
| `dembrane_list_conversations` | Toont de gesprekken van een project, zonder transcripten |
| `dembrane_get_conversation` | Leest de gegevens van één gesprek: deelnemer, titel, samenvatting, tags, status en duur |
| `dembrane_search_transcripts` | Vindt de gesprekken in een project waarvan het transcript je woorden bevat, met korte fragmenten |
| `dembrane_grep_conversation` | Vindt passages rond je woorden in het transcript van één gesprek |
| `dembrane_read_transcript` | Leest het transcript van één gesprek, een pagina per keer |
| `dembrane_search_docs` | Doorzoekt de documentatie van dembrane |
| `dembrane_read_doc` | Leest één pagina van de documentatie van dembrane |
| `dembrane_report_issue` | Maakt op jouw naam een supportticket aan |
| `dembrane_request_tool` | Vraagt het dembrane-team om een tool die nog niet bestaat |

Het gratis abonnement verbergt geen transcripten. Elke tool geeft op elk abonnement dezelfde tekst.

## Je eigen taalmodel meebrengen

Je eigen aanbieder van taalmodellen meebrengen voor de functies van dembrane zelf (transcriptie,
samenvattingen, chat en rapporten) kan in deze versie niet via configuratie.

MCP werkt andersom: je assistent brengt een eigen model mee en leest dembrane via de tools
hierboven.

## Voor ontwikkelaars

Het adrespatroon, het inlogproces, de levensduur van tokens en de limieten staan bij
[MCP voor ontwikkelaars](../users/developer-external/mcp-and-byo-llm.nl-NL.md).

## Gerelateerd

- [MCP voor ontwikkelaars](../users/developer-external/mcp-and-byo-llm.nl-NL.md): de technische details.
- [Webhooks en koppelingen](./webhooks-and-integrations.nl-NL.md): laat dembrane in plaats daarvan data
  naar je systeem sturen.
- [Export en dataportabiliteit](./export-and-data-portability.nl-NL.md): downloads.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): wie organisatiebeheerder is.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md): wat het gratis abonnement bevat.
