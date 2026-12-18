---
title: Uitnodigingen en toegang
description: Hoe mensen bij een organisatie of werkruimte in dembrane komen. Een uitnodiging versturen, wat de uitgenodigde ziet, accepteren, openstaande uitnodigingen en vertrekken.
audience: all
generated_by: docs generator
source_hash: sha256:917fb3a907e3569d8ddbc7ab9ab079a6e42182a7c2047b80ab45066e2f49d63e
---

# Uitnodigingen en toegang

Je voegt mensen toe met "Mensen uitnodigen". Een collega die al in je organisatie zit, wordt meteen
aan de werkruimte toegevoegd. Alle anderen krijgen een uitnodiging en doen pas mee als ze die
accepteren, of ze nu een dembrane-account hebben of niet.

## Een uitnodiging versturen

1. Open de pagina "Leden" van je organisatie of van een werkruimte en kies "Mensen uitnodigen".
2. Typ een of meer e-mailadressen.
3. Kies een "Rol". Zie [rollen en rechten](./roles-and-permissions.nl-NL.md) voor welke.
4. Vink onder "Toevoegen aan werkruimtes" de werkruimtes aan waar ze bij moeten. Dezelfde rol geldt
   voor elke werkruimte die je aanvinkt.
5. Verstuur.

Wie kan uitnodigen, en waarvoor:

- Een werkruimtebeheerder nodigt mensen uit voor de werkruimtes die die beheert. Er moet er
  minstens één worden gekozen: "Kies minstens één werkruimte om de uitnodiging te versturen."
- Een organisatiebeheerder kan ook alleen voor de organisatie uitnodigen, zonder werkruimte
  aangevinkt: "Geen werkruimte gekozen. Ze worden toegevoegd aan {orgName} en kunnen zelf
  werkruimtetoegang aanvragen."
- Voor een werkruimte kun je Beheerder, Lid, Facturering, Extern of Waarnemer geven. Voor alleen de
  organisatie kun je Lid, Facturering of Beheerder geven.
- Extern en Waarnemer hebben een werkruimte nodig: "Externen bestaan alleen binnen een werkruimte.
  Kies er minstens één om de uitnodiging te versturen." Waarnemer werkt alleen in een werkruimte
  voor een externe klant.
- Je kunt geen rol geven die hoger is dan je eigen rol, en je kunt jezelf niet uitnodigen.
- Eén persoon kan 20 uitnodigingen voor werkruimtes per uur versturen.

## Wat er daarna gebeurt

Elk adres krijgt een regel met het resultaat.

| Resultaat | Wat het betekent |
|---|---|
| "Toegevoegd" | Ze zitten al in de organisatie van de werkruimte, dus ze zitten nu in de werkruimte. Ze krijgen een melding en de e-mail "Je bent toegevoegd aan {workspace_name}". |
| "Verstuurd" | Ze moeten eerst accepteren. Ze krijgen de e-mail "{inviter_name} heeft je uitgenodigd om samen te werken op dembrane" met een link. Hebben ze een account, dan krijgen ze ook een melding met "Actie nodig". |
| "Al lid" | Er verandert niets. |
| "Al uitgenodigd" | Hun uitnodiging staat nog open. Er gaat geen tweede e-mail uit. |
| "Snelheidslimiet bereikt" | Je hebt dit uur 20 uitnodigingen voor werkruimtes verstuurd. |
| "Plan heractiveren" | Je abonnement is opgezegd of een betaling is te laat. Zie [plekken](#plekken). |

Een uitnodiging voor alleen de organisatie wacht altijd op acceptatie, tenzij de persoon al lid is.

Het resultaat is hetzelfde voor een adres met een dembrane-account en een adres zonder. Een
uitnodiging versturen vertelt je nooit of iemand een account heeft.

## Wat de uitgenodigde doet

De link opent een pagina met de titel "{inviterName} heeft je uitgenodigd voor {name}".

- Nog geen account: "Maak een account aan om deel te nemen". Het e-mailveld is ingevuld en
  vergrendeld: "Vergrendeld om bij de uitnodiging te passen. Wil je een ander adres gebruiken?
  Vraag de admin om dat e-mailadres opnieuw uit te nodigen." Na het bevestigen van het e-mailadres
  noemt het welkomstscherm je organisatie, en "Doorgaan" accepteert elke uitnodiging die op die
  persoon wacht.
- Wel een account, uitgelogd: "Heb je al een account? Log in".
- Ingelogd met het uitgenodigde adres: "Accepteren en deelnemen" of "Niet nu".
- Ingelogd met een ander adres: "Deze uitnodiging is niet voor dit account", met "Uitloggen en het
  uitgenodigde e-mailadres gebruiken".

Mensen met een account vinden hun uitnodigingen ook onder "Openstaande uitnodigingen". Het
accountmenu toont "Je hebt een openstaande uitnodiging". Elke uitnodiging toont de rol en wie hem
stuurde, met "Accepteren en deelnemen" en "Weigeren".

Goed om te weten:

- Alleen het uitgenodigde e-mailadres kan accepteren. Wie zich registreert met een ander adres,
  krijgt geen uitnodiging en begint met een eigen organisatie.
- Eén uitnodiging accepteren accepteert ook alle andere openstaande uitnodigingen van dezelfde
  organisatie.
- Accepteer je een uitnodiging voor een werkruimte als Lid, Facturering of Beheerder, dan word je
  ook lid van je organisatie.
- Weigeren haalt de uitnodiging weg. Jij krijgt een melding dat die persoon je uitnodiging heeft
  geweigerd.
- Als iemand accepteert, krijg je een melding dat die persoon bij de werkruimte is gekomen.
  Organisatiebeheerders krijgen een melding over een nieuw lid van de organisatie.
  Werkruimtebeheerders krijgen een melding als een externe of een waarnemer meedoet.

## Links, verlopen, opnieuw versturen en intrekken

- Een uitnodiging verloopt na 7 dagen. De uitgenodigde leest dan "Uitnodigingen verlopen na 7
  dagen. Vraag {inviterName} om een nieuwe te versturen."
- Elke openstaande uitnodiging heeft een eigen link. "Uitnodigingslink kopiëren" staat op de regel
  met het resultaat en in de lijst "Openstaande uitnodigingen". De link is persoonlijk: hij werkt
  alleen voor iemand die is ingelogd met het uitgenodigde adres. Er is geen algemene link om mee te
  doen.
- "Openstaande uitnodigingen" toont het e-mailadres, de rol, wie uitnodigde, en de naam van de
  werkruimte of "Alleen organisatie". Organisatiebeheerders zien elke openstaande uitnodiging van
  de organisatie. Werkruimtebeheerders zien die van hun werkruimte, op de pagina "Leden". Andere
  leden zien de lijst niet.
- "Uitnodiging opnieuw versturen" stuurt de e-mail opnieuw en geeft de uitnodiging 7 dagen extra.
  Wie de uitnodiging stuurde en organisatiebeheerders kunnen dit.
- "Uitnodiging intrekken" annuleert hem: "De uitnodiging aan {email} intrekken? Je kunt deze
  persoon later opnieuw uitnodigen." Wie hem stuurde, organisatiebeheerders en de beheerders van
  de werkruimte kunnen dit.

## Plekken

- Elke rol behalve Waarnemer neemt een plek in zodra de persoon meedoet. Een openstaande
  uitnodiging wordt niet gefactureerd.
- Geen enkel abonnement heeft een limiet op plekken, dus een uitnodiging wordt nooit geweigerd
  vanwege het aantal mensen.
- Eén ding blokkeert wel een uitnodiging voor een betaalde rol: een abonnement dat is opgezegd of
  een betaling die te laat is. De regel met het resultaat zegt dan "Plan heractiveren".
  Uitnodigingen voor waarnemers gaan wel door.
- Vink je werkruimtes aan die apart worden gefactureerd, dan waarschuwt het scherm: "Deze
  werkruimtes worden apart gefactureerd. Elke persoon die je toevoegt neemt een plek in
  {billingContextCount} factureringscontexten in, die elk afzonderlijk worden gefactureerd."

De volledige regels staan bij [abonnementen en facturatie](./tiers-and-billing.nl-NL.md#plekken).

## Vertrekken en verwijderen

- Iedereen kan een werkruimte verlaten met "Werkruimte verlaten", behalve de laatste eigenaar en de
  enige beheerder.
- Verwijdert een beheerder iemand uit een werkruimte, dan brengt de rol in de organisatie die
  persoon er niet weer in. Terugkomen gaat via een nieuwe uitnodiging.
- Iemand uit de organisatie verwijderen, verwijdert die ook uit al haar werkruimtes.
- Wie alle toegang kwijt is, ziet 30 dagen op het startscherm: "Jouw toegang tot {workspace}
  eindigde op {date}."
- Je kunt een externe niet met de rolkeuze lid maken, of een lid extern. Verwijder de persoon en
  nodig die opnieuw uit met de nieuwe rol.

## Vragen om mee te doen

Mensen in je organisatie kunnen ook vragen om bij een werkruimte te komen die ze kunnen vinden, en
organisatiebeheerders kunnen bij sommige werkruimtes komen zonder te vragen. Zie
[zichtbaarheid en vindbaarheid](./visibility-and-discovery.nl-NL.md).

## Gerelateerd

- [Rollen en rechten](./roles-and-permissions.nl-NL.md): de rollen die je geeft.
- [Zichtbaarheid en vindbaarheid](./visibility-and-discovery.nl-NL.md): een werkruimte vinden en vragen om mee te doen.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): de twee soorten lidmaatschap.
- [Abonnementen en facturatie](./tiers-and-billing.nl-NL.md): hoe plekken worden geteld.
- [Meldingen](./notifications.nl-NL.md): de meldingen en e-mails rond uitnodigingen.
