---
title: Projecten
description: Een project bevat een set gesprekken en alles wat ervan gemaakt is. Hoe je er een aanmaakt, waar de instellingen staan, en hoe je het deelt, kloont, verplaatst en verwijdert.
audience: host
generated_by: docs generator
source_hash: sha256:c3e6101af966e9a5c5dcc8bd178b3dcc9d935ffede8746186e162fc4a2475fb3
---

# Projecten

Een project bevat de gesprekken die bij elkaar horen en alles wat ervan gemaakt is: transcripten,
samenvattingen, chats en rapporten. Een goede regel is één vraag of één traject per project. Als je
er als één geheel over zou rapporteren, is het één project.

Projecten wonen in een [werkruimte](./organisations-and-workspaces.nl-NL.md). De startpagina van de
werkruimte toont ze, met een zoekvak "Zoek projecten" en een knop "Aanmaken" erboven.

## Wie wat kan

| Je wilt | Rol in de werkruimte die je nodig hebt |
|---|---|
| Een project openen en de gesprekken lezen | Elke rol behalve facturering |
| Instellingen, de portal, tags en samenvattingen wijzigen | Eigenaar, beheerder, lid of extern |
| Een project aanmaken of klonen | Eigenaar, beheerder of lid |
| Een project verwijderen of verplaatsen, of privé maken | Eigenaar of beheerder |

De volledige tabel staat bij [rollen en rechten](./roles-and-permissions.nl-NL.md).

## Een project aanmaken

Kies "+ Project aanmaken" in de zijbalk van de werkruimte, of "Aanmaken" boven het zoekvak op de
startpagina van de werkruimte, en dan "Snel project" of "Project vanuit een sjabloon". Op een
telefoon is de knop een plusteken. Home, de pagina die vraagt "Wat wil je doen?", heeft dezelfde
knop "Aanmaken". Kun je in meer dan één werkruimte projecten aanmaken, dan vraagt die eerst
"Welke werkruimte?". Een werkruimte die je net hebt aangemaakt, heeft nog geen projecten, dus die
opent op deze pagina. "Annuleren" brengt je naar het lege overzicht.

1. Kies hoe je begint. Onder "Begin met een sjabloon" maakt de eerste kaart, "Snelstart", een
   eenvoudig project: er wordt niets voor je ingesteld, en je kunt elke instelling later wijzigen.
   De kaarten daarna zijn sjablonen, zoals "Tafelgesprekken" of "Focusgroep", die het project
   inrichten voor dat soort sessie. "Bekijk alle sjablonen" toont elk sjabloon met filters. Onder
   de kaarten kun je in plaats daarvan een agenda, uitnodiging of draaiboek neerzetten, zodat
   dembrane de opzet voor je voorstelt. "Snel project" slaat deze stap over en begint vanaf
   "Snelstart".
2. Vul "Projectnaam" in en, als je wilt, "Projectcontext". De context zegt waar het project over
   gaat en wat je wilt leren. dembrane gebruikt die als het samenvattingen schrijft, in de chat
   antwoordt en deelnemers antwoordt. Je kunt ook "Kernbegrippen voorstellen" kiezen op basis van
   je context, of achtergrondmateriaal toevoegen met "Toevoegen uit een bestand" (PDF, Word,
   PowerPoint of tekst, tot 5 bestanden van 10 MB), "Tekst plakken" of "Link toevoegen". De "i"
   naast een label zegt meer over dat veld als je ernaar wijst of erop tikt.
3. Kies "Project aanmaken". "Meer opties" bevat "Kernbegrippen", wie het project kan zien ("Open
   voor de werkruimte" of "Privé", dat Innovator of hoger vraagt), "Na het aanmaken instellen met
   de assistent" waar dat wordt aangeboden, en een samenvatting om te controleren. Je kunt het
   allemaal overslaan.

Je komt uit op het "Overzicht" van het project, of in een chat met de assistent als je dat had
aangezet.

Een nieuw project kan meteen gesprekken aannemen. Het vraagt deelnemers om een naam, toont geen
uitleg, en neemt de taal over van je eigen interfacetaal: Nederlands als je dembrane in het
Nederlands gebruikt, en in alle andere gevallen Engels. Wijzig dit allemaal in de
[portaalbewerker](./portal-editor.nl-NL.md).

## Wat de taal van het project doet

De taal is één instelling, "Taal" in de portaalbewerker, met drie gevolgen:

- De portal opent in die taal als mensen je link of QR-code gebruiken.
- De transcriptie krijgt die als hint. Die dwingt de taal van de uitvoer niet af: het model krijgt
  de opdracht de audio te vertrouwen en te transcriberen wat er gezegd wordt, ook andere talen.
- Samenvattingen, gegenereerde titels en resultaten van verificatie worden in die taal geschreven.

## In een project

De zijbalk van het project is de kaart van een project:

| Onderdeel | Wat het is |
|---|---|
| "Overzicht" | De startpagina van het project: de kaart "Doe mee" met de QR-code en de link, de lijst met gesprekken, een samenvatting van de portalinstellingen, en snelkoppelingen zoals "Audio uploaden" en "Hostgids" |
| "Projectbriefing" | [Waar het project over gaat](./project-brief.nl-NL.md): naam, context, doel, kernbegrippen, methodologie en het geheugen van de assistent |
| "Stel vraag" | [Chatten](./chat-and-ask.nl-NL.md) met de gesprekken van het project. Verborgen voor waarnemers |
| "Gesprekken" | De [opnames en uploads](./conversations-and-transcripts.nl-NL.md) |
| "Portaalbewerker" | [Wat deelnemers zien](./portal-editor.nl-NL.md) in de portal, één pagina per deel van de portal, met een live voorvertoning |
| "Monitoren" (bèta) | Een [live weergave](./live-monitor.nl-NL.md) van opnamesessies |
| "Presenteren" (bèta) | De pagina waar je het [scherm van de zaal](./present.nl-NL.md) voorbereidt en opent |
| "Map" (bèta) | De [argumentenkaart](./argument-map.nl-NL.md) van het project |
| "Rapport" | Geschreven [rapporten](./reports.nl-NL.md) |
| "Beheren" | "Toegang", "Gebruik", "Exporteer" en "Geavanceerd" ([webhooks](./webhooks-and-integrations.nl-NL.md) van het project voor werkruimtebeheerders en eigenaren, de experimentele schakelaar, verplaatsen en verwijderen) |

## Waar elke instelling staat

| Instelling | Waar | Wat het doet |
|---|---|---|
| "Naam" | "[Projectbriefing](./project-brief.nl-NL.md)", of "Project hernoemen" in het menu van het project op de startpagina van de werkruimte | De naam in het dashboard. Deelnemers zien die niet in de portal. Hij staat op de hostgids. |
| "Projectcontext" | "[Projectbriefing](./project-brief.nl-NL.md)" | Waar het project over gaat. Gebruikt voor samenvattingen, antwoorden in de chat en antwoorden aan deelnemers. |
| "Projectdoel" | "[Projectbriefing](./project-brief.nl-NL.md)" | Vrije tekst met een versiegeschiedenis. Stuurt rapporten en de suggesties van de assistent. |
| "Kernbegrippen" | "[Projectbriefing](./project-brief.nl-NL.md)" | De namen en woorden die de transcriptie goed moet spellen. Met "Kernbegrippen voorstellen". De concepten van Verifiëren spellen ze ook zo. |
| "Methodologie" | "[Projectbriefing](./project-brief.nl-NL.md)" | Hoe het project is opgezet en begeleid, gekozen uit de methodologieën die je werkruimte kan zien. |
| "Assistent-geheugen" | "[Projectbriefing](./project-brief.nl-NL.md)" | Notities die de assistent voor dit project bijhoudt. |
| "Experimenteel" | "Beheren", "Geavanceerd" | Eén schakelaar, "Living canvas en popcorn" (bèta), die [canvassen](./canvas.nl-NL.md) aanzet voor het project. |
| "Taal", "Tags" en elke optie van de portal | [Portaalbewerker](./portal-editor.nl-NL.md) | Wat deelnemers zien en hoe de transcriptie wordt gestuurd. |
| Zichtbaarheid | "Toegang" | Wie in de werkruimte het project kan zien. |

## Wie een project kan zien

Een project is "Open voor de werkruimte" of "Privé".

- Open: iedereen in de werkruimte kan het zien en erin werken, voor zover de rol dat toestaat.
- Privé: alleen de beheerders en eigenaren van de werkruimte, en de mensen met wie je het deelt,
  kunnen het zien. Delen opent het project en meer niet. Wat de persoon erin kan, komt nog steeds
  uit de rol in de werkruimte.

Een werkruimtebeheerder of eigenaar wijzigt dit op het tabblad "Toegang", met "Privé maken", "Deel
met iemand" en "Delen met hele werkruimte". Een project privé maken en delen vraagt Innovator of
hoger. Het weer openzetten voor de werkruimte vraagt nooit een abonnement.

Je deelt via een e-mailadres. Iemand die nog niet in de werkruimte zit, krijgt een uitnodiging, en
het project wordt gedeeld zodra die meedoet. Iemand met de rol facturering kan geen projecten
openen, dus geef die eerst een andere rol.

## Zoeken, vastzetten en hernoemen

- "Zoek projecten" filtert de lijst op naam. Wil je gesprekken, transcripten en chats over
  projecten heen doorzoeken, gebruik dan "Zoeken" in de zijbalk.
- Je kunt tot drie projecten per werkruimte vastzetten. Vastgezette projecten zijn gedeeld: iedereen
  in de werkruimte ziet hetzelfde deel "Vastgezet". De rollen extern en waarnemer kunnen niets
  vastzetten.
- De drie puntjes bij een project bevatten "Project hernoemen" en "Portaal instellen".

## Klonen, verplaatsen en verwijderen

Alle drie staan onder "Beheren", "Geavanceerd".

- "Project klonen" maakt een kopie in dezelfde werkruimte. Instellingen en tags worden gekopieerd.
  Rapporten, chats en gesprekken niet.
- "Naar een andere werkruimte verplaatsen" verplaatst het project met zijn gesprekken en
  rapporten. Leden van de huidige werkruimte verliezen hun toegang. Je moet beheerder of eigenaar
  van beide werkruimtes zijn, en beide moeten dezelfde facturatie en hetzelfde data-eigendom
  hebben. Een werkruimte voor een externe klant staat op zichzelf, dus een project kan er op deze
  manier niet in of uit.
- Wil je meerdere projecten verplaatsen, kies dan "Selecteren" op de startpagina van de werkruimte,
  vink de projecten aan, en kies "Projecten verplaatsen". Mag een ervan niet verhuizen, dan verhuist
  er geen enkele.
- "Project verwijderen" vraagt je twee keer om te bevestigen en kan niet ongedaan worden gemaakt.
  Alleen eigenaren en beheerders zien de knop.

## Gerelateerd

- [Projectbriefing](./project-brief.nl-NL.md): naam, context, doel, kernbegrippen, methodologie en het geheugen van de assistent.
- [Organisaties en werkruimtes](./organisations-and-workspaces.nl-NL.md): waar een project woont.
- [De portaalbewerker](./portal-editor.nl-NL.md): wat deelnemers zien als ze opnemen.
- [Opnemen](./recording.nl-NL.md): de QR-code, de link, de hostgids en audio uploaden.
- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): waarmee een project zich vult.
- [Rollen en rechten](./roles-and-permissions.nl-NL.md) en
  [abonnementen en facturatie](./tiers-and-billing.nl-NL.md): wie wat kan, en wat elk abonnement bevat.
- [Een project maken](../users/host/creating-a-project.nl-NL.md): dezelfde stappen als gids voor hosts.
