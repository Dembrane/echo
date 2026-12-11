---
title: Beheerde facturatie
description: Hoe dembrane-medewerkers een account op beheerde facturatie zetten, een accountmanager noemen, een betaallink of een factuur uitgeven, een betaalde factuur vastleggen, en een account weer van beheerde facturatie halen.
audience: staff
generated_by: docs generator
source_hash: sha256:a636111d0fe69558639a1d9fb200d47258f24dca8a45292314975dcebcac4571
---

# Beheerde facturatie

Een beheerd account betaalt per factuur, niet met een kaart. dembrane schrijft niets automatisch
af en het niveau heeft geen einddatum. Elke functie van het niveau blijft aan.

De factuurpagina van de klant toont dan het label "Beheerd door dembrane" en de regel "Je
abonnement wordt beheerd door dembrane. Neem contact op met je accountmanager om wijzigingen te
maken.", met "Plekken", "Accountmanager", de facturen en het formulier voor factuurgegevens.

> [!NOTE]
> Facturen voor een ondertekende offerte komen niet van dit scherm. Het boekhoudsysteem van
> dembrane maakt en verstuurt ze. Zie [klantaccounts](./customer-accounts.nl-NL.md#de-factuur).

## Een account op beheerde facturatie zetten

1. Open de accountacties op "Gebruik en facturering" (de knop met drie puntjes bij de rij van het
   account).
2. Kies onder "Facturatiemodus" "Zet op beheerde facturatie".
3. Bevestig met "Zet op beheerd".

Het account houdt zijn niveau. Zet je een account op een betaald niveau, dan gaat het ook op
beheerde facturatie. Zie [abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md).

Een account dat met een kaartabonnement betaalt, kan niet worden omgezet: "Dit account heeft een
lopend Mollie-abonnement. Zeg dat eerst op." De klant zegt het op via de eigen factuurpagina.

## Het scherm voor beheerde facturatie

"Beheerde facturatie" staat niet in de zijbalk. Open het op `/admin/managed-billing` en kies de
klant onder "Account". Accounts die al beheerd zijn, zijn gemarkeerd met "(managed)".

| Je wilt | Gebruik |
|---|---|
| Het account op beheerde facturatie zetten op een niveau | "Niveau", dan "Instellen als beheerd" |
| Het contact van de klant bij dembrane noemen | "Accountmanager", dan "Toewijzen" |
| De klant een link geven om online te betalen | "Bedrag betaallink, EUR", dan "Betaallink uitgeven" |
| Een factuur uitgeven | "Factuurbedrag, EUR", dan "Factuur uitgeven" |
| Een factuur vastleggen die de klant al heeft betaald | "Factuurbedrag, EUR" en "Betalingskenmerk", dan "Factuur markeren als betaald" |

Goed om te weten:

- "Accountmanager" neemt het dembrane-gebruikers-ID van een collega. Alleen een account met een
  adres op @dembrane.com wordt geaccepteerd. De klant ziet de accountmanager op de eigen
  factuurpagina.
- Het scherm zegt over de bedragen dat die standaard het aantal plekken van het account maal de
  prijs per plek zijn, en dat je ze alleen aanpast als dat nodig is.
- "Betaallink uitgeven" opent de link in een nieuw tabblad. Stuur die zelf naar de klant.
- Vink "E-factuur" aan om de factuur als e-factuur uit te geven.
- "Factuur markeren als betaald" is voor geld dat al per bankoverschrijving binnenkwam. Het legt
  een nieuwe factuur vast als betaald, met je "Betalingskenmerk". Het verrekent geen factuur die je
  eerder maakte met "Factuur uitgeven".

## Weg van beheerde facturatie

1. Open de accountacties op "Gebruik en facturering".
2. Kies onder "Facturatiemodus" "Overzetten naar self-serve facturering".
3. Kies wat er met het abonnement gebeurt:
   - "Nu terug naar Free": het account gaat naar Free.
   - "{tier} houden tot een datum": kies de datum onder "Toegang stopt op". Het account houdt het
     niveau tot dan.
4. Kies "Overzetten naar self-serve".

Een account dat zijn niveau houdt tot een datum, heeft het label "Proef" op "Gebruik en
facturering". Is de datum voorbij:

- Het account gaat binnen het uur naar Free.
- De beheerders, eigenaren en leden met facturering van de werkruimte krijgen een melding in de app
  en de e-mail "{workspace_name} zit nu op het gratis abonnement".
- Een werkruimte die op een eigen account wordt gefactureerd, krijgt 3 dagen van tevoren ook één
  waarschuwing: "{workspace_name} gaat op {date} over naar het gratis abonnement". Werkruimtes op
  een organisatieaccount krijgen geen waarschuwingsmail, dus vertel die klant zelf de datum.

## Gerelateerd

- [Abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md): het niveau wijzigen en een korting instellen.
- [Gebruik, facturatie en betalingen](./usage-and-billing-rollup.nl-NL.md): waar beheerde accounts staan, en het scherm met betalingen.
- [Klantaccounts](./customer-accounts.nl-NL.md): offertes, en de facturen die op een ondertekende offerte volgen.
- [Abonnementen en facturatie](../../features/tiers-and-billing.nl-NL.md): de factuurpagina zoals de klant die ziet.
