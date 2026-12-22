---
title: Leden uitnodigen en toegang tot de werkruimte beheren
description: Hoe een werkruimtebeheerder mensen uitnodigt, rollen toewijst, de zichtbaarheid van werkruimte en projecten regelt en vaste context voor de assistent instelt.
audience: host
generated_by: docs generator
source_hash: sha256:947b5e9218be167e494671233bd104fec1a8f2a05afe42a9b6326f44e94028d5
---

# Leden uitnodigen en toegang tot de werkruimte beheren

Een werkruimte bevat je projecten en de mensen die eraan werken. Als "Beheerder" van een werkruimte
beheer je leden en toegang vanaf twee plekken in de zijbalk van de werkruimte: "Leden" en
"Instellingen".

Leden zien onder "Instellingen" alleen "Gebruik en facturering". Gasten ("Extern" en "Waarnemer")
zien de werkruimte-instellingen niet.

## Kies een rol

Kies een rol elke keer dat je iemand uitnodigt:

| Je wilt dat ze… | Rol | Plek |
|---|---|---|
| Mensen, werkruimte-instellingen en alle projecten beheren | "Beheerder" | Ja |
| Projecten aanmaken, bewerken, chatten, rapporten genereren en publiceren | "Lid" | Ja |
| Gebruik en facturen bekijken, zonder toegang tot projecten | "Facturering" | Ja |
| Van buiten je organisatie meewerken aan projecten | "Extern" | Ja |
| Alleen projecten, gesprekken en rapporten lezen (klantwerkruimtes) | "Waarnemer" | Gratis |

Je kunt geen rol toewijzen die hoger is dan je eigen rol, en een bestaand lid van je organisatie
kan niet meedoen als "Extern" of "Waarnemer". Het volledige overzicht van rechten staat bij
[rollen en rechten](../../features/roles-and-permissions.nl-NL.md).

## Mensen uitnodigen

1. Open "Leden" in de zijbalk van de werkruimte en druk op "Mensen uitnodigen".
2. Vul een of meer e-mailadressen in en kies een "Rol".
3. Vink onder "Toevoegen aan werkruimtes" de werkruimtes aan waar ze bij moeten. De gekozen rol
   geldt voor elke werkruimte die je aanvinkt.
4. Verstuur. Elk adres toont een status ("Toegevoegd", "Verstuurd", "Al lid" of "Al
   uitgenodigd").

Mensen die al in je organisatie zitten, worden meteen toegevoegd. Alle anderen krijgen een
persoonlijke uitnodigingslink die na 7 dagen verloopt. Beheer openstaande uitnodigingen onder
"Openstaande uitnodigingen" op "Leden" ("Uitnodigingslink kopiëren", "Uitnodiging opnieuw
versturen" of "Uitnodiging intrekken").

> [!NOTE]
> Een uitnodigingslink hoort bij het uitgenodigde e-mailadres en kun je niet met een groep delen.

## Een rol wijzigen of iemand verwijderen

Gebruik de rolkeuze op "Leden" om te wisselen tussen "Lid", "Facturering" en "Beheerder". Wisselen
naar of van "Extern" of "Waarnemer" kan alleen door de persoon te verwijderen en een nieuwe
uitnodiging te sturen.

Wie je verwijdert, blijft buiten, ook als die nog in je organisatie zit. Terugkomen kan alleen
met een nieuwe uitnodiging. De enige beheerder van een werkruimte kan niet vertrekken of een stap
terug doen tot er een andere beheerder is.

Openstaande uitnodigingen tellen pas als plek als ze zijn geaccepteerd. Hoe plekken over
werkruimtes heen worden geteld, lees je bij [gebruik, abonnementen en facturen bekijken](./tiers-billing-and-usage.nl-NL.md).

## Bepalen wie de werkruimte of een project kan vinden

Open "Instellingen" > "Algemeen" van de werkruimte en zoek "Toegang". Kies een optie en druk op
"Toegang opslaan":

- "Iedereen in je organisatie" (standaard): leden van de organisatie kunnen de werkruimte vinden
  en op "Toegang aanvragen" drukken (goedkeuren of weigeren doe je onder "Toegangsverzoeken" op
  "Leden").
- "Alleen op uitnodiging" (Innovator of hoger): verborgen voor leden van de organisatie.
  Beheerders van de organisatie kunnen nog steeds meedoen.
- "Privé" (Innovator of hoger): alleen mensen die je toevoegt (plus de eigenaar van de
  organisatie).

Wil je één project in een werkruimte afschermen, open dan de pagina "Beheren" > "Toegang" van het
project en kies "Privé maken", dan "Deel met iemand" (Innovator of hoger). Zie
[zichtbaarheid en vindbaarheid](../../features/visibility-and-discovery.nl-NL.md).

## Geef de assistent vaste context

In "Instellingen" > "Algemeen" van de werkruimte bewaart "Assistent-context" (tot 4.000 tekens,
wordt automatisch opgeslagen) vaste instructies die de Agentic-assistent leest in elke projectchat
in de werkruimte. Bijvoorbeeld:

> We zijn een onderzoeksbureau. Rapporten gaan naar gemeentelijke opdrachtgevers, dus houd
> samenvattingen formeel en in het Nederlands.

"Assistent-geheugen" op dezelfde pagina toont de notities die de assistent over de werkruimte heeft
bewaard. Je kunt elke notitie "Verwijderen".

## Andere werkruimte-instellingen

- "Algemeen" bevat ook de "Naam", "Beschrijving" en het "Logo" van de werkruimte (Changemaker of
  hoger, PNG, JPEG of WebP tot 5 MB), "Data-eigendom", de standaard AVG-"Rechtsgrondslag" en
  [supporttoegang](./getting-help.nl-NL.md#dembrane-medewerkers-toelaten-in-je-werkruimte).
- "Gevarenzone" bevat "Deze werkruimte verwijderen". Verwijder eerst alle projecten erin en typ dan
  de naam van de werkruimte om te bevestigen.
- "Verwijderde gegevens" toont wat er is verwijderd, en een organisatiebeheerder kan daar een verwijderde werkruimte terugzetten. Zie [verwijderde gegevens](./deleted-data.nl-NL.md).
- Webhooks van een project staan in elk project onder "Beheren" > "Geavanceerd" > "Webhooks".

## Gerelateerd

- [Voor werkruimte- en organisatiebeheerders](../admin/index.nl-NL.md): het complete overzicht voor rollen, facturatie, compliance, webhooks en MCP.
- [Rollen en rechten](../../features/roles-and-permissions.nl-NL.md): het volledige overzicht van rechten.
- [Uitnodigingen en toegang](../../features/invites-and-access.nl-NL.md): statussen van uitnodigingen en randgevallen.
- [Zichtbaarheid en vindbaarheid](../../features/visibility-and-discovery.nl-NL.md): privacyregels voor werkruimtes en projecten.
- [Werkruimtes voor externe klanten](../host-partner/external-client-workspaces.nl-NL.md): werkruimtes met data-eigenaren en gratis waarnemers.
- [Gebruik, abonnementen en facturen bekijken](./tiers-billing-and-usage.nl-NL.md): plekken, maandgebruik en upgraden.
