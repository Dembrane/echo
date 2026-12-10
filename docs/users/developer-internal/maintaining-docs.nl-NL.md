---
title: De documentatie onderhouden
description: Hoe deze documentatie trouw blijft aan het product. Waar de pagina's staan, de regel dat een productwijziging de pagina in dezelfde pull request bijwerkt, en hoe de site per omgeving wordt gebouwd en gepubliceerd.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:106cb3a5205d36180c27e1d1c15df47cb83772f7ecf94f2cfb73782f909c3357
---

# De documentatie onderhouden

De werkregel is kort: een wijziging aan het product wijzigt de pagina in dezelfde pull request. Een verouderde pagina misleidt de mensen die hem lezen en de agents die eruit antwoorden, dus de documentatie wordt kloppend gehouden als deel van de wijziging, niet achteraf.

## Waar alles staat

| Onderdeel | Pad |
|---|---|
| De gepubliceerde pagina's | `docs/` in de root van de repository |
| Hoe je schrijft | `docs/_authoring/STYLE.md`: toon, spelling, frontmatter, links |
| Instellingen van de site | `docs/manifest.json`: naam, kleuren, de twee talen (`en-UK` en `nl-NL`), reacties |
| De zijbalk | `docs/sidebar.json`: de onderdelen en de volgorde van de pagina's in de navigatie van de site |
| Publiceren | `.github/workflows/docs.yml` |

Niets in `docs/_authoring/` wordt gepubliceerd. Geen enkele pagina linkt ernaar.

## Wie de gepubliceerde site leest

- Mensen: hosts, partners, deelnemers en ontwikkelaars.
- Het dashboard. Dat linkt naar de startpagina van de site, naar de Nederlandse startpagina, en direct naar twee pagina's (zie "Pagina's die niet mogen verhuizen").
- Agents die via MCP zijn gekoppeld. Hun documentatietools lezen de gepubliceerde site: ze halen `llms.txt` op en dan de markdown-tweeling van elke pagina die daarin staat. Een pagina die daar niet in staat, is voor hen onzichtbaar.

Een verkeerde zin blijft dus niet op één pagina. Een agent herhaalt die als zelfverzekerd antwoord.

## De regel, stap voor stap

1. Deel de wijziging in. Alles wat een gebruiker kan zien, vraagt een bijgewerkte pagina: een label in de interface, een route, een recht, een niveau, een endpoint, een limiet. Een wijziging aan hoe de code is gebouwd, hoort op de pagina's in dit deel. "Geen gevolgen voor de documentatie" is een geldige conclusie. Zeg dat in de pull request.
2. Vind de pagina's. Kijk op drie manieren: per functie (`docs/features/` heeft één pagina per functie), per publiek (elke map onder `docs/users/` vertelt de functies opnieuw voor één soort lezer), en op tekst (zoek in `docs/` naar de precieze labels en namen die je wijziging raakt).
3. Werk eerst de functiepagina bij, dan de pagina's per publiek.
4. Baseer elke bewering op code. Lees de code, niet de beschrijving van de pull request. Kopieer labels in de interface precies uit de broncode. Kun je iets niet controleren, laat het dan weg.
5. Controleer de links en open de pull request met de codewijziging.

De regels voor een pagina staan in `STYLE.md`. Deze breken de site als je ze vergeet:

- Elke pagina begint met frontmatter: `title`, `description`, `audience`.
- Links zijn relatieve links naar `.md`-bestanden.
- folder2website vindt pagina's door links te volgen vanaf `docs/README.md`. Een pagina waar niets naar linkt, verschijnt niet op de site. Voeg je een pagina toe, link die dan vanuit de index van het onderdeel en vanuit `docs/map.md`, en voeg die toe aan `docs/sidebar.json`. Een pagina die in dat bestand ontbreekt, staat niet in de zijbalk.
- Een vertaling is een tweelingbestand naast de pagina, met de naam `<page>.nl-NL.md`.

## Pagina's die niet mogen verhuizen

Het product en de repository linken naar deze adressen. Een ervan hernoemen of verplaatsen breekt een link waar iemand op klikt.

| Gelinkt vanuit | Pagina's |
|---|---|
| Het dashboard (`dembrane/frontend/src/config.ts`) | De startpagina en de Nederlandse tweeling, `users/host/chat-and-ask.md`, `users/host/troubleshooting-transcripts-and-summaries.md` |
| De `README.md` in de root | `users/host/getting-started.md`, `users/developer-external/self-hosting.md`, `users/developer-external/configuration-and-llm-providers.md`, `users/developer-internal/architecture.md`, en de indexen van de onderdelen voor hosts, deelnemers, externe ontwikkelaars en functies |

## Hoe de site wordt gebouwd en gepubliceerd

De site wordt met folder2website gebouwd uit `docs/`. Er is één site per omgeving, zodat elke site het product beschrijft dat die omgeving draait.

| Site | Gepubliceerd vanuit | Wanneer |
|---|---|---|
| `docs.staging.dembrane.com` | `main` | Bij elke push naar `main` die `docs/` wijzigt |
| `docs.dembrane.com` | De releasetag | Bij elke release naar productie, na de deploy naar productie |

Wat dit voor jou betekent:

- Een samengevoegde wijziging aan de documentatie verschijnt eerst op de stagingsite. Die bereikt `docs.dembrane.com` met de volgende release, samen met de productwijziging die ze beschrijft.
- Een correctie aan alleen de pagina's hoeft niet op een release te wachten. Een maintainer kan de workflow met de hand draaien om een gekozen ref naar productie te publiceren. Dat publiceert alles wat `docs/` op die ref zegt, dus controleer dat die niets beschrijft wat nog niet is uitgebracht.
- De build heeft de volledige git-geschiedenis nodig, omdat folder2website de geschiedenis van elke pagina leest voor de datums.
- De site wordt gebouwd met het adres waarop die wordt geleverd. De MCP-documentatietools hangen af van dat adres in `llms.txt`.

Het precieze buildcommando en de vastgezette versie van de builder staan in `.github/workflows/docs.yml`.
Wil je de site op je eigen machine bekijken, draai dan `./docs/build.sh --serve`.

## Als een pagina niet blijkt te kloppen

Verbeter de pagina. Zoek dan de wijziging die hem verouderd maakte, en controleer de andere pagina's die die wijziging had moeten raken.

## Gerelateerd

- [Overzicht voor interne ontwikkelaars](./index.nl-NL.md)
- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Chat en de assistent](./chat-and-agent.nl-NL.md)
- [MCP en toegang voor agents](../developer-external/mcp-and-byo-llm.nl-NL.md)
- [Bijdragen](../developer-external/contributing.nl-NL.md)
