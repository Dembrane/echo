---
title: Deployment en releases
description: Hoe een wijziging aan dembrane uitkomt. De controles op een pull request, previews per pull request via een label, staging vanuit main, productie vanuit een releasetag na goedkeuring, en hoe migraties daarin passen.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:a7b65f30115bbbcc0c45efa0d4db735302e451902932fe4368c85c643cd3c4f4
---

# Deployment en releases

Een wijziging bereikt mensen in drie stappen: een preview per pull request als je erom vraagt, staging als die in `main` is samengevoegd, en productie met de volgende releasetag. Eén workflow doet het allemaal: `.github/workflows/platform.yml`. Het commentaar bovenaan is de bron van waarheid, samen met `dembrane/infra/README.md`.

## De drie omgevingen

| Omgeving | Hoe een wijziging er komt |
|---|---|
| Preview per pull request | Voeg het label `preview` toe aan een pull request. |
| Staging | Deployt `main`: met de hand, en bij elke push naar `main` zodra de repositoryvariabele `STAGING_DEPLOY_ON_MAIN` op `true` staat. |
| Productie | Een releasetag `vX.Y.Z` op `main`, na goedkeuring in de GitHub-omgeving `prod`. |

Samenvoegen in `main` maakt een wijziging dus beschikbaar op staging. Productie krijgt die met de volgende release.

### Previews per pull request

- Het label `preview` toevoegen deployt een preview. Elke push naar een pull request met het label deployt die opnieuw.
- Het label weghalen, of de pull request sluiten of samenvoegen, haalt die weg.
- Er bestaan hooguit drie previews. Een vierde haalt de oudste weg, dus haal het label weg als je klaar bent.
- Elke preview heeft een eigen database en wordt gevuld met verzonnen voorbeelddata.
- De workflow plaatst één reactie op de pull request met de links.
- Er is geen handmatige route. Previews komen alleen via het label.

### Productie

- De tag moet op `main` staan en de vorm `vX.Y.Z` hebben. De workflow weigert al het andere.
- De reviewers van de omgeving `prod` keuren elke deploy goed voordat de taak draait.
- Na de deploy publiceert de workflow de GitHub Release.
- De documentatiesite wordt met de release gepubliceerd. Zie [de documentatie onderhouden](./maintaining-docs.nl-NL.md).

## Controles op een pull request

De workflow draait op pull requests die `dembrane/platform`, `dembrane/frontend`, `dembrane/infra`, de workflow zelf of `.github/scripts` raken. Een run controleert alleen de kant die veranderde.

| Taak | Wat die controleert |
|---|---|
| `10-check-server` | Biome-lint en opmaak, de typecontrole, `bun run config check`, `bun run packages check`, dat het schema bij de migraties past, dat de gegenereerde API-types van de frontend gelijk lopen, en `bun test --parallel`. |
| `20-check-frontend` | Hoofdletters in paden, `pnpm lint`, `tsc`, de vertalingen, en de gegenereerde API-types. |
| `21-test-frontend` | `vitest run`. |
| `22-e2e-support` | Draait de end-to-end-spec voor de hele ronde van supporttickets tegen een wegwerpstack (Postgres, migraties, gevulde logins, API en gebouwd dashboard). |
| `40-build-images` | Bouwt de vijf images één keer, doet er een rooktest op, en controleert de bundelgrootte bij het eerste laden van de portal. |

Een aparte workflow, `.github/workflows/check-cla.yml`, controleert dat de auteur in `contributors.yml` staat.

Draai de belangrijkste controles zelf voordat je pusht:

```sh
cd dembrane/platform && bun run check
cd dembrane/frontend && pnpm lint && pnpm exec tsc && pnpm test
```

Drie controles laten mensen vaak struikelen:

- Schemadrift. Wijzig je een tabel in het Drizzle-schema, dan faalt CI tot je de migratie commit die `bun run db:generate` schrijft.
- Vertalingen. CI faalt als `pnpm messages:extract` of `pnpm messages:compile` een catalogus wijzigt, of als een taal een bericht mist dat het Engels wel heeft. `TRANSLATING.md` legt de catalogi uit.
- Configuratie. `bun run config check` faalt als een sleutel is gedeclareerd maar nooit gelezen, en als een omgevingsbestand ongeldig is.

## Hoe een deploy loopt

- De vijf images worden één keer per commit gebouwd uit `dembrane/platform/apps/*/Dockerfile`. Elk image krijgt een tag met een hash van de invoer. Een image waarvan de invoer niet veranderde, krijgt een tag voor de nieuwe commit in plaats van opnieuw te worden gebouwd.
- De frontend wordt niet apart gedeployd. Die zit in het image `web`, en één build draait in elke omgeving.
- Een deploy doet alleen migreren, uitrollen en controleren.
- In elke omgeving draait de app `migrate` voordat de nieuwe versie verkeer krijgt. Een mislukte migratie stopt de deploy.
- De draaiende build meldt de release op `/health`.

Previews per pull request en staging draaien op Google Cloud Run in `europe-west4`. Elke omgeving is een eigen cloudproject met eigen identiteiten, dus een preview kan niet bij staging of productie. Productie draait op Kubernetes via een GitOps-repository: de productietaak pusht de images en zet daar de tag van het image, en Argo CD migreert, rolt uit en doet de rooktests.

`.github/scripts/build-images.sh --load` bouwt de images in je lokale Docker-daemon als je er een wilt testen.

## Migraties

- Voeg een tabel toe of wijzig die in het Drizzle-schema, draai `bun run db:generate`, en commit het SQL-bestand.
- Een migratie waarvan de naam `_contract_` bevat, gooit iets weg. Buiten de omgevingen local, test en preview draait die alleen nadat een archief van de weggegooide tabellen is vastgelegd.
- Een advisory lock voorkomt dat twee migratietaken tegelijk lopen.
- De volgorde of het aantal stappen in een duurzame workflow wijzigen, vraagt een ophoging van `WORKFLOW_VERSION`. Zie [achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md).
- Een wijziging die over twee releases loopt, heeft een eigen checklist. Supporttickets hebben er een: [supporttickets uitbrengen](./support-ticketing-release.nl-NL.md).

## Configuratie per omgeving

Waarden die niet geheim zijn, staan per omgeving ingecheckt: `packages/config/environments/{local,test,preview,staging,prod}.ts`. Een geheim mag alleen uit de procesomgeving komen. Een geheim in een omgevingsbestand laat het opstarten mislukken.

Twee tests bewaken deze bestanden. Een test op dataopslag faalt als een locatie voor een model, embedding of e-mail buiten de EU komt. Een test op capaciteit faalt als de databaseverbindingen van een omgeving niet op de server zouden passen.

Functieschakelaars zijn ook configuratiesleutels. `bun run config show <env>` print de werkende waarden voor een omgeving, en `bun run config diff <env> <env>` vergelijkt er twee.

## Gerelateerd

- [Lokaal ontwikkelen](./local-development.nl-NL.md)
- [Architectuur](./architecture.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Supporttickets uitbrengen](./support-ticketing-release.nl-NL.md)
- [De documentatie onderhouden](./maintaining-docs.nl-NL.md)
- [Zelf hosten](../developer-external/self-hosting.nl-NL.md)
- [Bijdragen](../developer-external/contributing.nl-NL.md)
