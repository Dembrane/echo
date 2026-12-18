---
title: Het partnerprogramma
description: Hoe een organisatie dembrane runt voor een klant. Een werkruimte voor een externe organisatie, de data-eigenaar, gratis waarnemers, aparte facturatie, en wat je wel en niet kunt verplaatsen.
audience: host-partner
generated_by: docs generator
source_hash: sha256:36feb17bee82f8c1e09d87691b49bbff0bf878f0fe9c81f8c02087a89fd23846
---

# Het partnerprogramma

Begeleid je sessies voor iemand anders (een gemeente, een klant, een gemeenschap), maak dan een
werkruimte "Voor een externe organisatie". Die noemt de klant als eigenaar van de data, wordt apart
gefactureerd en laat de klant gratis meekijken.

Elke organisatiebeheerder kan dit doen. Je hebt geen speciale status nodig. dembrane kan een
organisatie voor de eigen administratie als partner markeren, en dat label opent niets: elke
organisatiebeheerder ziet dezelfde opties.

## Werkruimtes voor externe klanten

1. Maak als organisatiebeheerder een werkruimte aan.
2. Kies bij de stap "Eigendom" voor "Voor een externe organisatie".
3. Vul "Eigenaar-organisatie" en "E-mail van de data-eigenaar" in. De data-eigenaar kan niet
   iemand zijn die al lid is van je organisatie.
4. Rond de stappen "Toegang" en "Controleren" af.

dembrane doet dan het volgende:

- geeft de werkruimte een eigen factuuraccount, op het gratis abonnement, welk abonnement je
  organisatie ook heeft
- bewaart de eigenaar-organisatie en de data-eigenaar bij de werkruimte
- nodigt de data-eigenaar per e-mail uit als gratis waarnemer ("Je bent de data-eigenaar voor
  {workspace_name} op dembrane"). Die uitnodiging is 30 dagen geldig

## Wat er anders is dan bij je eigen werkruimtes

| | "Voor intern gebruik" | "Voor een externe organisatie" |
|---|---|---|
| Facturatie | Het abonnement en de plekken van je organisatie | Een eigen account, abonnement en plekken. Het label zegt "{Niveau} (partner)": "Apart gefactureerd, geen onderdeel van het abonnement van de organisatie." |
| Abonnement bij de start | Het abonnement van je organisatie | Free. De limieten van het gratis abonnement gelden tot deze werkruimte een eigen betaald abonnement heeft. Zolang je organisatie ook op Free zit, deelt de werkruimte het gratis tegoed van je organisatie |
| Toegangsinstelling bij de start | Elke die je abonnement bevat | Alleen "Iedereen in je organisatie" |
| Waarnemers | Kunnen niet worden uitgenodigd | Kunnen worden uitgenodigd, gratis |
| Data-eigenaar | Geen | De klant die je noemde |
| Limiet van één werkruimte op het gratis abonnement | Telt mee | Telt niet mee |

Een collega die in een klantwerkruimte en in je eigen werkruimtes zit, heeft op beide accounts een
plek. Het uitnodigingsscherm waarschuwt je: "Deze werkruimtes worden apart gefactureerd. Elke
persoon die je toevoegt neemt een plek in {billingContextCount} factureringscontexten in, die elk
afzonderlijk worden gefactureerd."

Een eigen logo hoort niet bij klantwerkruimtes. Elke werkruimte op het Changemaker-abonnement of
hoger kan er een instellen, dus een klantwerkruimte heeft dat abonnement op haar eigen account
nodig.

## De mensen van je klant

- Waarnemer is gratis en kan alleen lezen: projecten, gesprekken en rapporten. Waarnemers bestaan
  alleen in werkruimtes voor een externe klant. De data-eigenaar wordt als waarnemer uitgenodigd.
- Extern neemt een plek in. Een externe kan lezen, bewerken, chatten en rapporten genereren.
- Wil je een waarnemer meer geven, verwijder die dan en nodig die opnieuw uit met de nieuwe rol. De
  rol van een waarnemer kun je niet ter plekke wijzigen.

De volledige tabel staat bij [rollen en rechten](./roles-and-permissions.nl-NL.md).

## Wijzigen wie eigenaar is van de data van een werkruimte

De werkruimte-instellingen hebben "Data-eigendom": "Is deze werkruimte voor intern gebruik binnen
je organisatie, of voor een externe organisatie die eigenaar is van haar data?" Alleen een
beheerder van de organisatie van de werkruimte kan dit wijzigen.

- Wisselen naar extern: "Hiermee krijgt de werkruimte een eigen facturerings- en datacontext. De
  projecten verplaatsen niet meer vrij mee met de rest van je organisatie."
- Terugwisselen: "Hiermee komt de werkruimte terug bij de gedeelde facturering van je organisatie
  en wordt de externe data-eigenaar verwijderd."
- De wissel wordt geweigerd zolang het betrokken account een betaald abonnement heeft.

Wie als data-eigenaar is genoemd, ziet in de zijbalk van de werkruimte een label dat die de
data-eigenaar is.

## Werk verplaatsen en overdragen

- Je kunt projecten verplaatsen tussen je interne werkruimtes, of binnen het account van één
  klantwerkruimte. Je kunt geen project verplaatsen tussen een interne werkruimte en een
  klantwerkruimte, of tussen twee klanten. Je moet beheerder van beide werkruimtes zijn.
- Wil je een klantwerkruimte overdragen aan de organisatie van je klant, neem dan contact op met
  support@dembrane.com.

## Gerelateerd

- [Data-eigendom en compliance](./data-ownership-and-compliance.nl-NL.md): de data-eigenaar, de rechtsgrondslag en anonimiseren.
- [Rollen en rechten](./roles-and-permissions.nl-NL.md): wat waarnemers en externen kunnen.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md): plekken, factuuraccounts en hoe je een betaald abonnement krijgt.
- [Gidsen voor partners](../users/host-partner/index.nl-NL.md): hetzelfde, vanuit een partner bekeken.
- [Werkruimtes voor externe klanten](../users/host-partner/external-client-workspaces.nl-NL.md): de rondleiding.
- [Waarnemers en externe medewerkers](../users/host-partner/observer-and-external-collaborators.nl-NL.md): werken met de mensen van een klant.
- [Data-eigendom en overdracht](../users/host-partner/data-ownership-and-handoff.nl-NL.md): de data-eigenaar in de praktijk.
