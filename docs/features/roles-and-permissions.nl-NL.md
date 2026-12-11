---
title: Rollen en rechten
description: Welke rol je iemand geeft in dembrane, en precies wat elke rol in een werkruimte en in een organisatie kan.
audience: all
generated_by: docs generator
source_hash: sha256:5569106e44ce605592a9230118f7521a55127244bed0851e6790f73ccc9dfc0f
---

# Rollen en rechten

Een rol bepaalt wat iemand kan. Je kiest er een elke keer dat je iemand uitnodigt, en die geldt in
de werkruimte of organisatie waarvoor je diegene uitnodigt.

## Welke rol kies ik?

| Je wilt dat ze | Geef ze | Wat het uitnodigingsscherm zegt |
|---|---|---|
| Projecten runnen en met de resultaten werken | "Lid" | "Standaardtoegang. Werkt samen in de werkruimtes waaraan ze zijn toegevoegd." |
| Ook mensen en instellingen beheren | "Beheerder" | "Beheert leden, werkruimtes en organisatie-instellingen." |
| Gebruik en facturen zien, en geen inhoud | "Facturering" | "Ziet gebruik en facturen. Geen toegang tot projecten of content." |
| Met je samenwerken van buiten je organisatie | "Extern" | "Gast met alleen toegang tot de werkruimte. Niet toegevoegd aan de organisatie." |
| Alleen meekijken, gratis, als je klant | "Waarnemer" | "Gratis, alleen-lezen. Ziet projecten, gesprekken en rapporten. Kan niet chatten of rapporten genereren." |

Elke rol behalve Waarnemer neemt een [plek](./tiers-and-billing.nl-NL.md#plekken) in.

Er is nog één rol, en die kun je niet kiezen: eigenaar. Wie een organisatie of een werkruimte
aanmaakt, is de eigenaar ervan. Het dashboard toont een eigenaar als "Beheerder". In de lijst
"Leden" van een werkruimte staat de rol van de eigenaar vast, met de opmerking "Eigendom is
vergrendeld. Neem contact op met support om over te dragen."

## Wat elke rol in een werkruimte kan

| Actie | eigenaar | beheerder | lid | facturering | extern | waarnemer |
|---|---|---|---|---|---|---|
| Projecten bekijken | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| Projecten aanmaken | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Projectinstellingen bewerken | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ |
| De rechtsgrondslag van een project wijzigen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Projecten verwijderen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Een project privé maken of weer zichtbaar maken | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Een privéproject delen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Projecten verplaatsen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Gesprekken lezen | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| Gesprekken bewerken, taggen of verplaatsen | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ |
| Gesprekken verwijderen | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| De chat gebruiken | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ |
| Rapporten bekijken | ✓ | ✓ | ✓ | ✗ | ✓ | ✓ |
| Rapporten genereren | ✓ | ✓ | ✓ | ✗ | ✓ | ✗ |
| Rapporten publiceren | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ |
| Rapporten verwijderen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Mensen uitnodigen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Rollen wijzigen, mensen verwijderen, e-mailadressen van leden en openstaande uitnodigingen zien, toegangsverzoeken afhandelen | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Werkruimte-instellingen, de werkruimte verwijderen, supporttoegang | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Gebruik bekijken | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ |
| Facturen bekijken, betaling bijwerken | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ |
| Webhooks | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |
| Eigen logo voor de werkruimte | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ |

Goed om te weten bij het lezen van de tabel:

- Een rol is niet voor elke rij genoeg. Privéprojecten en het delen ervan vragen het
  Innovator-abonnement of hoger. Het logo en webhooks (onder "Beheren", "Geavanceerd") vragen
  Changemaker. Zie [abonnementen en facturatie](./tiers-and-billing.nl-NL.md).
- Facturering krijgt geen enkel project, ook geen privéproject dat iemand met diegene probeert te
  delen.
- Wie een werkruimte of project opent waar die geen toegang toe heeft, krijgt "niet gevonden",
  hetzelfde antwoord als voor iets dat niet bestaat.
- Een rol wijzig je met de rolkeuze in de lijst "Leden". Die biedt "Lid", "Facturering" en
  "Beheerder".

## Extern en waarnemer

Deze twee rollen zijn voor mensen die niet in je organisatie zitten: een klant, een adviseur, een
contactpersoon van een partner.

- Extern is een volwaardige medewerker van buiten. Die leest, bewerkt, chat en genereert
  rapporten, maar kan geen projecten aanmaken of verwijderen, geen rapporten publiceren en
  niemand uitnodigen. Een externe neemt een plek in. Op de pagina "Leden" van de organisatie
  heeft die het label "Extern": "Geen organisatierol. Toegang via werkruimte-uitnodigingen."
- Waarnemer is gratis en kan alleen lezen: projecten, gesprekken en rapporten. Je kunt een
  waarnemer alleen uitnodigen voor een werkruimte die is gemaakt
  [voor een externe klant](./partner-program.nl-NL.md). Overal elders wordt de uitnodiging geweigerd:
  "Waarnemers kunnen alleen deelnemen aan werkruimtes voor een externe klant. Kies een andere
  rol."
- Geen van beide rollen heeft instellingenschermen.

Iemand zit in je organisatie of erbuiten, nooit allebei. Nodig je een collega uit als extern of
waarnemer, dan weigert dembrane: "Deze persoon is al lid van je organisatie en kan daarom niet als
externe samenwerker meedoen."

Je kunt iemand ook niet met de rolkeuze over die grens zetten ("Je kunt hier niet wisselen tussen
externe medewerker en lid. Nodig diegene opnieuw uit met de nieuwe rol."). De rol van een
waarnemer zit op dezelfde manier vast: "Observers zijn gratis gasten die alleen kunnen meelezen.
Wil je ze laten bewerken? Verwijder ze en nodig ze opnieuw uit als lid." Verwijder in beide
gevallen de persoon en nodig die opnieuw uit met de nieuwe rol.

## Rollen in de organisatie

Een organisatie heeft vier rollen. De meeste mensen hebben alleen een rol in een werkruimte nodig.

| Actie | eigenaar | beheerder | facturering | lid |
|---|---|---|---|---|
| De organisatie openen, de ledenlijst zien | ✓ | ✓ | ✓ | ✓ |
| E-mailadressen van andere leden zien | ✓ | ✓ | ✗ | ✗ |
| Gebruik zien van elke werkruimte van de organisatie | ✓ | ✓ | ✓ | alleen de werkruimtes waar ze bij kunnen |
| De onderdelen "Gebruik" en "Facturering" openen | ✓ | ✓ | ✓ | ✗ |
| De organisatie hernoemen, de beschrijving bewerken | ✓ | ✓ | ✗ | ✗ |
| Mensen uitnodigen voor de organisatie | ✓ | ✓ | ✗ | ✗ |
| Openstaande uitnodigingen van de hele organisatie zien, opnieuw versturen en intrekken | ✓ | ✓ | ✗ | ✗ |
| Rollen in de organisatie wijzigen, mensen verwijderen | ✓ | ✓ (niet voor eigenaren) | ✗ | ✗ |
| Een werkruimte aanmaken | ✓ | ✓ | ✗ | ✗ |
| Bij een werkruimte komen zonder uitnodiging | elke werkruimte | open en alleen op uitnodiging | ✗ | ✗ |
| Verzoeken om bij een werkruimte te komen goedkeuren of weigeren | ✓ | ✓ | ✗ | ✗ |
| Toegang aanvragen tot een open werkruimte | komt er direct bij | komt er direct bij | ✓ | ✓ |
| "MCP-toegang" openen in de instellingen van de organisatie | ✓ | ✓ | ✗ | ✗ |
| Offertes, factuurgegevens, taken en facturen | ✓ | ✓ | ✓ | ✗ |

- De rolkeuze op de kaart van een persoon biedt "Lid" en "Beheerder". "Facturering" geef je via
  het uitnodigingsscherm.
- Een rol in de organisatie is geen rol in een werkruimte. Waar een organisatiebeheerder zonder
  uitnodiging bij kan, hangt af van de toegangsinstelling van elke werkruimte. Zie
  [zichtbaarheid en vindbaarheid](./visibility-and-discovery.nl-NL.md).
- De rol Facturering in de organisatie opent nooit een werkruimte of de projecten ervan.
- Er is geen rol extern of waarnemer voor een organisatie. Die twee bestaan alleen in een
  werkruimte.

## Regels die je beschermen

- Niemand kan een rol geven die hoger is dan de eigen rol. Een beheerder kan niemand eigenaar
  maken. Voor deze regel is de volgorde waarnemer, extern, lid, facturering, beheerder, eigenaar.
  De volgorde zegt niets over wat een rol kan: Facturering staat boven Lid en kan veel minder.
- Alleen een eigenaar kan een eigenaar wijzigen of verwijderen.
- De laatste beheerder blijft. De laatste beheerder van een werkruimte kan niet worden verwijderd,
  teruggezet of vertrekken, en de laatste beheerder van een organisatie kan niet worden
  teruggezet: "Dit is de laatste beheerder. Maak eerst iemand anders beheerder of eigenaar."
- Wie in een werkruimte van je organisatie extern is, kan geen beheerder van de organisatie
  worden.
- dembrane-medewerkers hebben geen van deze rollen. Ze komen alleen in een werkruimte als jij dat
  toestaat. Zie [supporttoegang voor staff](./staff-support-access.nl-NL.md).

## Gerelateerd

- [Uitnodigingen en toegang](./invites-and-access.nl-NL.md): hoe je mensen toevoegt en wat ze zien.
- [Zichtbaarheid en vindbaarheid](./visibility-and-discovery.nl-NL.md): wie een werkruimte kan vinden en erbij kan komen.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): de twee niveaus waarop rollen bestaan.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md): plekken en wat elk abonnement bevat.
- [Het partnerprogramma](./partner-program.nl-NL.md): werkruimtes voor een externe klant.
