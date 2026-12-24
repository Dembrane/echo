---
title: Overzicht voor interne ontwikkelaars
description: Oriëntatie voor engineers die aan de codebase van dembrane werken. De stack op één scherm, de indeling van de repository, en een kaart van de gidsen in dit deel.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:f5e17236c8d87134510e4e36834ddd8aa22a373eb0940b860483ec26db3669ef
---

# Overzicht voor interne ontwikkelaars

dembrane is één backend in Bun en TypeScript op PostgreSQL, en één React-frontend. Elke pagina in dit deel geeft je in een paar schermen de vorm van één onderdeel, en noemt dan het bestand in de repository dat de details bepaalt.

Koppel je met dembrane of draai je het zelf, begin dan bij de [gids voor externe ontwikkelaars](../developer-external/index.nl-NL.md).

## De stack op één scherm

- Vijf apps worden uitgerold: `api`, `worker`, `media`, `web` en `migrate`. Elke app wordt gebouwd tot één gecompileerde binary.
- De apps zijn gebouwd uit packages in drie lagen. Apps zitten bovenop. Namespaces zijn de productgebieden. Capabilities zijn bouwstenen zonder bedrijfsregels.
- PostgreSQL is de enige dienst met state die het platform nodig heeft. Taken, planningen, live gebeurtenissen, aanwezigheid en limieten draaien er allemaal op. Audio en bestanden staan in S3-compatibele objectopslag.
- Er is geen Redis, geen Directus-dienst, geen Python-proces en geen aparte agentdienst.
- De frontend is één codebase in React en Vite. Die levert zowel het dashboard als de deelnemersportal.
- Taalmodellen draaien op Google Vertex AI. Functies vragen om een modelgroep, nooit om de modelnaam van een leverancier.

[Architectuur](./architecture.nl-NL.md) legt elke regel uit.

## De repository in één oogopslag

| Pad | Wat erin staat |
|---|---|
| `dembrane/platform` | De backend. `apps/` bevat de vijf programma's en `packages/` de bibliotheken waaruit ze zijn gebouwd. `legacy/` bevat wat alleen bestaat vanwege de vorige stack. Niets daaruit zit in een image. |
| `dembrane/frontend` | Het dashboard en de deelnemersportal. |
| `dembrane/infra` | Terraform voor de omgevingen preview, staging en productie. |
| `.github/workflows`, `.github/scripts` | De controles, de builds van images en de deploys. |
| `docs` | Deze documentatie. |
| `dembrane-go` | De iOS-app. |
| `brand`, `skills` | Logo's en stijlmateriaal, en de merkrichtlijnen die agents volgen als ze voor dembrane schrijven. |

## Waar je verder leest

| Je wilt | Lees |
|---|---|
| Het op je eigen machine draaien | [Lokaal ontwikkelen](./local-development.nl-NL.md) |
| Zien hoe de apps en packages in elkaar passen | [Architectuur](./architecture.nl-NL.md) |
| Een tabel vinden | [Het datamodel](./data-model.nl-NL.md) |
| Audio volgen van upload tot samenvatting | [De verwerkingspipeline](./processing-pipeline.nl-NL.md) |
| Een taak toevoegen of debuggen | [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md) |
| Werken aan Stel vraag of de assistent | [Chat en de assistent](./chat-and-agent.nl-NL.md) |
| Wijzigen wie wat mag | [Rollen en beleid in de code](./roles-and-policies.nl-NL.md) |
| Een limiet van het gratis abonnement toevoegen of wijzigen | [Het gratis abonnement in de code](./free-tier.nl-NL.md) |
| Een wijziging uitbrengen | [Deployment en releases](./deployment-and-releases.nl-NL.md) |
| Supporttickets uitbrengen | [Supporttickets uitbrengen](./support-ticketing-release.nl-NL.md) |
| Upgrade, opname en delen controleren | [Het kaartportaal uitbrengen](./card-portal-release.nl-NL.md) |
| Opgeslagen weergaven en het zaalscherm testen | [De privékaart uitbrengen](./private-map-release.nl-NL.md) |
| Een pagina van deze documentatie wijzigen | [De documentatie onderhouden](./maintaining-docs.nl-NL.md) |

## De bestanden die beslissen

Deze pagina's vatten samen. De bestanden hieronder zijn de bron van waarheid, dus controleer ze als een pagina en de code het oneens zijn.

| Bestand | Wat het vastlegt |
|---|---|
| `dembrane/platform/README.md` | Hoe je het platform draait, wat elke app is, de laagregel, en waar je begint met lezen. |
| `dembrane/platform/PACKAGES.md` | Elke app en elk package met een beschrijving van één regel, en welke namespace welke mag importeren. Het wordt gegenereerd. Bewerk het niet met de hand. |
| `dembrane/platform/packages/config/src/schema.ts` | Elke instelling, met beschrijving en standaard. |
| `dembrane/platform/packages/db/src/schema/` | Elke tabel. |
| `dembrane/infra/README.md` | De omgevingen en wat er in elke omgeving draait. |
| `.github/workflows/platform.yml` | De controles op een pull request en hoe elke omgeving wordt uitgerold. |
| `CONTRIBUTING.md`, `TRANSLATING.md` | Hoe je code en vertalingen bijdraagt. |

## Afspraken die je vroeg wilt kennen

- Draai `bun run check` in `dembrane/platform` voordat je pusht. Dat draait de lint, de typecontrole, de laagregel en de tests.
- Een afhankelijkheid wijst alleen omlaag: apps, dan namespaces, dan capabilities. `bun run packages check` faalt als een package dit breekt.
- Code leest een instelling als `config.<section>.<key>`. Een instelling die niet in het schema is gedeclareerd, is een typefout.
- Een tabel verandert eerst in het Drizzle-schema. `bun run db:generate` schrijft de migratie, en CI faalt als het schema en de migraties het oneens zijn.
- Een taak wordt gedefinieerd in de eigen namespace en gedraaid door de worker. Een service kan een taak in de wachtrij zetten binnen de eigen databasetransactie, zodat de taak alleen bestaat als de wijziging commit.
- Toegang tot een werkruimte of project wordt bepaald door policies in `packages/access`. Een route vraagt om een policy op naam.
- Een wijziging aan het product wijzigt de documentatiepagina in dezelfde pull request.
- Je eerste pull request voegt je GitHub-gebruikersnaam toe aan `contributors.yml`. Zo onderteken je de bijdragersovereenkomst. Zie [bijdragen](../developer-external/contributing.nl-NL.md).

## Gerelateerd

- [Architectuur](./architecture.nl-NL.md)
- [Lokaal ontwikkelen](./local-development.nl-NL.md)
- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Het gratis abonnement in de code](./free-tier.nl-NL.md)
- [Gids voor externe ontwikkelaars](../developer-external/index.nl-NL.md)
- [Bijdragen](../developer-external/contributing.nl-NL.md)
- [Licenties](../developer-external/licensing.nl-NL.md)
