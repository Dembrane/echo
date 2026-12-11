---
title: Zichtbaarheid en vindbaarheid
description: Wie in je organisatie een werkruimte kan vinden en erbij kan komen, waar organisatiebeheerders bij kunnen per toegangsinstelling, hoe toegangsverzoeken werken en hoe privéprojecten werken.
audience: all
generated_by: docs generator
source_hash: sha256:d1d7d896341c44bd667756476272e1533422f6e3ce6c8161eb771b05646e0491
---

# Zichtbaarheid en vindbaarheid

Elke werkruimte heeft een instelling "Toegang" met drie opties. Die bepaalt wie in je organisatie de
werkruimte kan vinden, en wie er zonder uitnodiging in kan. Nieuwe werkruimtes beginnen op
"Iedereen in je organisatie".

| | "Iedereen in je organisatie" | "Alleen op uitnodiging" | "Privé" |
|---|---|---|---|
| Leden van de organisatie kunnen hem vinden en toegang aanvragen | ✓ | ✗ | ✗ |
| Organisatiebeheerders hebben beheerderstoegang zonder lid te worden | ✓ | ✗ | ✗ |
| Organisatiebeheerders kunnen erbij komen als beheerder | ✓ | ✓ | ✗ |
| De eigenaar van de organisatie heeft beheerderstoegang zonder lid te worden | ✓ | ✓ | ✓ |

In woorden:

- "Iedereen in je organisatie". Leden kunnen de werkruimte vinden en vragen om erbij te komen.
  Organisatiebeheerders kunnen hem meteen openen als beheerder.
- "Alleen op uitnodiging". Leden zien hem niet. Organisatiebeheerders hebben geen toegang tot ze
  erbij komen, en dat kunnen ze zelf doen.
- "Privé". Organisatiebeheerders kunnen er niet bij komen. Proberen ze het, dan lezen ze "Deze
  werkruimte is privé. Vraag een werkruimtebeheerder om je uit te nodigen." Alleen de eigenaar van
  de organisatie kan er nog in.

De instelling verandert niet wat een lid van de werkruimte kan. Dat bepaalt hun
[rol](./roles-and-permissions.nl-NL.md).

## De instelling wijzigen

Open de instellingen van de werkruimte, "Algemeen", "Toegang", kies een optie en kies "Toegang
opslaan". Je moet werkruimtebeheerder zijn.

- Weggaan van "Iedereen in je organisatie" vraagt het Innovator-abonnement of hoger. Dat geldt ook
  voor een werkruimte aanmaken als "Alleen op uitnodiging" of "Privé".
- Wisselen tussen "Alleen op uitnodiging" en "Privé", of teruggaan naar "Iedereen in je
  organisatie", vraagt geen abonnement.
- Een optie die je abonnement niet bevat, blijft zichtbaar. Kies je die, dan zie je
  "Privéwerkruimtes zijn beschikbaar met een betaald abonnement." Zie
  [abonnementen en facturatie](./tiers-and-billing.nl-NL.md).
- Een werkruimte voor een externe organisatie begint op een eigen gratis abonnement, dus bij het
  aanmaken is alleen "Iedereen in je organisatie" beschikbaar.

## Een werkruimte vinden en erbij komen

De pagina "Overzicht" van de organisatie toont de werkruimtes waar je nog niet bij zit.

- Organisatiebeheerders zien ze allemaal, ook de privéwerkruimtes. Ze vinken aan welke ze willen en
  kiezen "Lid worden als admin". Er is geen goedkeuring nodig. Bij een privéwerkruimte komen wordt
  geweigerd, tenzij je de eigenaar van de organisatie bent.
- Leden van de organisatie en mensen met de rol Facturering in de organisatie zien alleen
  werkruimtes die op "Iedereen in je organisatie" staan. Ze kiezen "Toegang aanvragen", dat daarna
  "Aanvraag verzonden" toont.
- Externen en waarnemers zien hier niets en kunnen niet vragen om erbij te komen.

Een verzoek gaat als melding naar de beheerders van de werkruimte en van de organisatie. Zij
antwoorden onder "Toegangsverzoeken" op de pagina "Leden" van de werkruimte.

- Goedkeuren voegt de persoon toe als Lid. Wie de rol Facturering in de organisatie heeft, wordt
  toegevoegd als Facturering. Die krijgt een melding.
- Weigeren gaat stil: "Dit toegangsverzoek weigeren? De aanvrager krijgt geen melding en zou
  opnieuw toegang moeten aanvragen."

Wie door een beheerder uit een werkruimte is verwijderd, kan er niet op deze manier terugkomen, ook
de eigenaar van de organisatie niet. Die heeft een nieuwe [uitnodiging](./invites-and-access.nl-NL.md)
nodig.

## Een demo die dembrane voor je voorbereidt

Een demo die dembrane in je organisatie voorbereidt, blijft voor iedereen daar verborgen, ook voor
de eigenaar, tot hij is gepubliceerd: zie
[als dembrane een demo voor je maakte](./offers-and-invoices.nl-NL.md#als-dembrane-een-demo-voor-je-maakte).

## Privéprojecten

Binnen een werkruimte is een project zichtbaar voor elk lid, of privé. Een privéproject is
zichtbaar voor de beheerders van de werkruimte en voor de mensen met wie het is gedeeld. Je stelt
dit in op het tabblad "Toegang" van het project.

- "Privé maken" vraagt een werkruimtebeheerder en het Innovator-abonnement of hoger. Iedereen in
  de werkruimte krijgt een melding dat het project nu privé is.
- "Deel met iemand" voegt mensen toe via e-mail. Delen opent alleen het project. Wat de persoon
  erin kan, blijft hun rol in de werkruimte, en delen reikt nooit tot in een andere werkruimte.
- Voor iemand die nog niet in de werkruimte zit, kies je "Uitnodiging versturen". Die krijgt een
  gewone uitnodiging voor de werkruimte en het project opent voor hen zodra ze meedoen:
  "Uitnodiging verstuurd. Het project wordt gedeeld zodra ze meedoen." Eén openstaande uitnodiging
  kan één project meenemen.
- Je kunt niet delen met iemand met de rol Facturering: die kan geen projecten openen, dus geef
  diegene eerst een andere rol.
- Haal je een gedeelde toegang weg, dan krijgt de persoon een melding dat de toegang tot het
  project is ingetrokken.
- "Delen met hele werkruimte" maakt het project weer zichtbaar voor iedereen. Daar is geen
  abonnement voor nodig.

## Gerelateerd

- [Rollen en rechten](./roles-and-permissions.nl-NL.md): wat mensen kunnen als ze erin zitten.
- [Uitnodigingen en toegang](./invites-and-access.nl-NL.md): zelf mensen toevoegen.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): een werkruimte aanmaken en de instellingen ervan.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md): welk abonnement elke optie vraagt.
- [Projecten](./projects.nl-NL.md): de rest van de instellingen van een project.
