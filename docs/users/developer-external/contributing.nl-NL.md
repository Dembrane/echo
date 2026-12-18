---
title: Bijdragen
description: Hoe je bijdraagt aan dembrane. Wat gewenst is, welke controles je draait, de bijdragersovereenkomst, vertalingen en hoe je een beveiligingsprobleem meldt.
audience: developer-external
generated_by: docs generator
source_hash: sha256:377f67c04df4c1947c29e49955ebbe09823fef51105421446af7d64f131d89fe
---

# Bijdragen

Bijdragen zijn welkom: een bugmelding, een verbetering, een vertaling, een review van de pull request van iemand anders. `CONTRIBUTING.md` in de repository is leidend en deze pagina volgt het.

Voor alles wat groter is dan een kleine verbetering open je een issue en bespreek je het voordat je code schrijft.

## Wat het meest gewenst is

Het team is vooral geïnteresseerd in:

- verbeteringen van de beveiliging
- verbeteringen van de privacy
- verbeteringen van de betrouwbaarheid
- ervaring met toepassingen in de publieke sector
- backendontwikkeling
- frontendontwikkeling

Bijdragen worden in drie groepen behandeld.

| Soort | Hoe die wordt behandeld |
|---|---|
| Verbeteringen van beveiliging en privacy | Hoogste prioriteit. Snel bekeken en samengevoegd als ze aantoonbaar de beveiliging of privacy verbeteren. |
| Bugfixes en kernverbeteringen | Bekeken op impact en op hoe ze passen bij de doelen van het project. |
| Nieuwe functies | Moeten in de roadmap passen, en horen documentatie en tests te bevatten. |

## Voordat je een pull request opent

1. Zet het project op. De commando's staan onder "Lokaal draaien" op de [pagina over zelf hosten](./self-hosting.nl-NL.md). De [gids voor lokaal ontwikkelen](../developer-internal/local-development.nl-NL.md) gaat verder.
2. Volg de bestaande codestijl, voeg tests toe voor nieuwe functies en werk de documentatie bij die je wijziging raakt.
3. Draai de controles die CI draait.

```sh
cd dembrane/platform
bun run check        # lint, types, de laagregel, tests
```

```sh
cd dembrane/frontend
pnpm lint
pnpm exec tsc
pnpm exec vitest run
```

De backend is Bun en TypeScript. De frontend gebruikt pnpm.

## De bijdragersovereenkomst

Je eerste pull request heeft de "Dembrane B.V. Individual Contributor License Agreement" (`CLA.md`) nodig.

- Je houdt alle rechten op je bijdragen, behalve de licenties die je verleent.
- Je verleent Dembrane B.V., en wie haar software ontvangt, een eeuwigdurende, wereldwijde, niet-exclusieve, kosteloze, royaltyvrije, onherroepelijke auteursrechtlicentie, met het recht om sublicenties te geven.
- Je verleent ook een octrooilicentie, die vervalt voor iedereen die een octrooizaak begint over het werk.
- Je verklaart dat de bijdrage je eigen oorspronkelijke werk is, of je markeert werk van derden als zodanig.

Onderteken door je GitHub-gebruikersnaam als nieuwe regel toe te voegen aan `contributors.yml`, in dezelfde pull request. Een controle op elke pull request naar `main` plaatst een reactie als de auteur in dat bestand ontbreekt.

`CONTRIBUTING.md` zegt ook dat je, door bij te dragen, ermee instemt dat je bijdragen onder de licentie van het project vallen. Zie [licenties](./licensing.nl-NL.md).

## Review

1. Eerste review door de maintainers.
2. Feedback en bespreking.
3. Aanpassingen als dat nodig is.
4. Laatste review en samenvoegen.

## Vertalingen

Je kunt het dashboard en de deelnemersportal vertalen zonder ontwikkelaar te zijn. `TRANSLATING.md` in de repository is de gids.

- De interface heeft 8 talen: Engels (de brontekst), Nederlands, Duits, Frans, Spaans, Italiaans, Oekraïens en Tsjechisch. Italiaans, Oekraïens en Tsjechisch zijn gemarkeerd als gedeeltelijk.
- Je kunt woorden voorstellen in een issue, een `.po`-bestand in de browser op GitHub bewerken, of lokaal bewerken.
- Wijzig alleen `msgstr`. Houd plaatshouders, tags en meervoudsvormen precies zoals ze zijn. Laat een regel leeg als je twijfelt.
- Bewerk de gegenereerde `.ts`-catalogi niet met de hand. Een lokale wijziging bevat het `.po`-bestand en de opnieuw gegenereerde catalogus: draai `pnpm messages:extract`, bewerk, en dan `pnpm messages:compile` in `dembrane/frontend`.
- Een nieuwe taal begint met een issue. Alleen een `.po`-bestand zet een taal niet aan.

## Beveiligingsproblemen

Meld een beveiligingslek per e-mail aan het adres dat `CONTRIBUTING.md` daarvoor noemt. Het team onderzoekt alle serieuze meldingen.

## Gedrag en hulp

- De gedragscode is `CODE_OF_CONDUCT.md` in de repository.
- Maak een issue aan voor een bug.
- Voor algemene vragen staat het contactadres in `CONTRIBUTING.md`.

## Gerelateerd

- [Licenties](./licensing.nl-NL.md)
- [Zelf hosten](./self-hosting.nl-NL.md)
- [Lokaal ontwikkelen](../developer-internal/local-development.nl-NL.md)
- [Architectuur](../developer-internal/architecture.nl-NL.md)
- [Bouwen op dembrane](./index.nl-NL.md)
