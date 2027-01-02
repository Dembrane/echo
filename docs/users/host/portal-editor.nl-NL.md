---
title: Het deelnemersportaal aanpassen
description: Stel in wat deelnemers zien en wat hun gevraagd wordt als ze je portallink openen. Kies de taal, de welkomsttekst, de privacykaart, tags, Verkennen en Verifiëren.
audience: host
generated_by: docs generator
source_hash: sha256:cdafa53c9e0fb7b1cd968f616fef6c979ff9090eaa4023439aae8c128dee3a69
---

# Het deelnemersportaal aanpassen

Met de portaalbewerker bepaal je wat deelnemers op hun telefoon zien en hoe hun opname wordt verwerkt. Open "Portaalbewerker" in de zijbalk van het project. Wijzigingen worden automatisch opgeslagen, een seconde nadat je stopt met typen.

Als je "Portaalbewerker" opent, maakt de zijbalk van het project plaats voor de zes pagina's van de bewerker, in de volgorde waarin deelnemers ze tegenkomen: "Welkom", "Privacy", "Over", "Verkennen", "Verifiëren" en "Afronden". Naast de opties staat een live voorvertoning van een telefoon, zodat je elke wijziging controleert voordat je deelt.

> [!TIP]
> De QR-code en de deellink staan op de pagina "Overzicht" van het project, niet in de portaalbewerker. Terug naar "Overzicht" ga je met de pijl terug naast "Portaalbewerker" bovenaan de zijbalk, of door op je projectnaam in het kruimelpad bovenaan te klikken.

![Welkomstscherm van de portaalbewerker met live mobiele voorvertoning](../../assets/screenshots/host-portal-editor.png)

Voor een eerste sessie tellen drie instellingen het meest: "Taal", "Paginatitel" met "Pagina-inhoud", en je "Kernbegrippen" (die stel je in onder "Projectbriefing" in de zijbalk van het project). Waarnemers kunnen de portaalinstellingen bekijken maar niet wijzigen.

## 1. Stel het welkomstscherm in

"Welkom" toont de opties als inklapbare rijen, één tegelijk open. Eerst staat "Taal" open, en de andere rijen zijn ingeklapt met hun huidige waarde, zoals "Nog niets". Klik op een rij om die te openen, of loop ze door met "Volgende" en "Terug":

1. "Taal": kies uit Engels, Nederlands, Duits, Spaans, Frans, Italiaans, Oekraïens en Tsjechisch.
   - Dit bepaalt de taal van de portal, de taal van samenvattingen en gegenereerde titels, en een hint voor de transcriptie (dembrane transcribeert nog steeds elke taal die gesproken wordt).
   - De taal zit vast in de deellink en de QR-code. Wijzig je die later, deel of print dan de nieuwe QR-code.
   - Oekraïens en Tsjechisch tonen de uitlegkaarten en privacykaarten in het Engels. De portaltekst in het Italiaans is vertaald, maar de keuzelijst toont nog steeds dezelfde opmerking over gedeeltelijke ondersteuning als bij Oekraïens en Tsjechisch.
2. "Paginatitel": de kop bovenaan het opnamescherm.
3. "Pagina-inhoud": de opgemaakte tekst onder de titel, die zichtbaar blijft terwijl deelnemers praten. Zet hier je hoofdvraag of opdracht neer. dembrane leest die ook als het samenvattingen schrijft.
4. "Uitlegkaarten": kies onder "Selecteer tutorial" uit "Standaard - geen tutorial (alleen privacyverklaringen)", "Basis (essentiële tutorialslides)" of "Geavanceerd (tips en best practices)". Voor een zaal met mensen die het voor het eerst doen, behandelt "Geavanceerd" achtergrondgeluid, de internetverbinding en het scherm aan houden.

## 2. Stel Privacy in

1. "Rechtsgrondslag": bepaalt de AVG-grondslag en de privacykaart die deelnemers zien voordat ze opnemen.
   - "Door client beheerd" (standaard als er niets anders is ingesteld): zegt dat jouw organisatie verantwoordelijk is voor hoe de gegevens worden gebruikt, met een knop "Ik begrijp het".
   - "Toestemming": voegt een verplicht vinkje toe ("Ik geef toestemming voor het opnemen en verwerken van mijn gesprek.") en een link naar je "URL van het privacybeleid".
   - Alleen werkruimtebeheerders kunnen de rechtsgrondslag wijzigen of op "Overschrijven voor dit project" drukken. Overleg met de privacyverantwoordelijke van je organisatie voordat je die wijzigt. Zie [data-eigenaarschap en compliance](../../features/data-ownership-and-compliance.nl-NL.md).
2. "Transcripten anoniem maken" (bèta): zet "Transcriptanoniem maken inschakelen" aan om persoonsgegevens (namen, e-mailadressen, telefoonnummers, adressen) in nieuwe transcripten te vervangen door plaatshouders zoals `<redacted_name>`.
   - Anonieme gesprekken hebben geen audio-afspelen en geen audiodownload, en kunnen niet opnieuw worden getranscribeerd.
   - Namen die je als kernbegrip hebt opgegeven, worden ook vervangen.
   - Zet dit aan voordat je sessie begint. Eenmaal verwerkt kun je het niet ongedaan maken.

## 3. Kies wat je vraagt op Over

- "Vraag om naam?" (standaard aan): vraagt deelnemers om een "Sessienaam" voordat ze opnemen. Pas met "Waar het naamveld om vraagt" het label aan (bijvoorbeeld "Tafelnummer of groepsnaam").
- "Tags": voeg tags toe die deelnemers op het startscherm kunnen kiezen, zoals tafelnummers of workshoprondes. Scheid meerdere tags met komma's en sleep om de volgorde te veranderen. Verwijder je een tag, dan verdwijnt die ook van alle gesprekken die hem hebben.
- "Tags in categorieën groeperen": stel één vraag per soort tag, zoals leeftijdsgroep of niveau. Voeg een categorie toe en verplaats er tags naartoe. Zie [tagcategorieën](../../features/portal-editor.nl-NL.md#tagcategorieën).
- "Automatisch titels genereren" (bèta): schrijft een korte titel over het onderwerp van elk gesprek nadat het is samengevat, en kent tot drie van je bestaande tags toe. Stuur de stijl met "Aangepaste titelprompt".
- "Vraag om e-mail?": voegt een optioneel e-mailveld toe op de bedankpagina, zodat deelnemers op de hoogte kunnen blijven.

## 4. Zet Verkennen aan (optioneel, bèta)

Zet "Verkennen inschakelen" aan. Deelnemers kunnen dan na 60 seconden opnemen een taalmodel om een geschreven vervolgvraag vragen, terwijl hun opname doorloopt:

1. Kies een "Modus": "Eén vraag", "Ideeën brainstormen" of "Aangepast" (die opent een veld "Antwoordprompt").
2. Laat "Kruisbestuiving" aan als antwoorden mogen putten uit samenvattingen van andere gesprekken in het project, of zet het uit om antwoorden strikt bij het eigen gesprek van de deelnemer te houden.
3. Druk op "Probeer het" om in de bewerker te testen hoe Verkennen reageert op een voorbeeldgesprek.

Na elk antwoord pauzeert Verkennen 2 minuten voordat de deelnemer opnieuw kan vragen.

## 5. Zet Verifiëren aan (optioneel, bèta)

Zet "Verifiëren inschakelen" aan. Deelnemers kunnen dan wat ze zeiden omzetten in een kort geschreven resultaat, dat herzien en goedkeuren voordat ze afronden:

1. Vink de ingebouwde "Onderwerpen voor Verifiëren" aan waar deelnemers uit kunnen kiezen (er blijft er minstens één aangevinkt), of druk op "Onderwerp toevoegen" om je eigen onderwerp te maken met een label, een prompt en een emoji.
2. Zet eventueel "Gebruikers herinneren om te verifiëren voordat ze klaar zijn" aan. Wie nog niet heeft geverifieerd, krijgt dan bij "Afronden" de vraag om te verifiëren of over te slaan.
3. Druk op "Probeer het" om Verifiëren in de bewerker te testen op een voorbeeldgesprek.

"Kernbegrippen" staat hier alleen ter inzage, zodat je ziet hoe de concepten van Verifiëren woorden zullen spellen. Klik op de link naar "Projectbriefing" om ze te bewerken. Alleen goedgekeurde resultaten verschijnen op de gesprekspagina onder "Resultaten". Zie [verdiepen en verifiëren](../participant/refining-and-verifying.nl-NL.md).

## 6. Pas het afrondscherm aan

- "Inhoud bedankpagina": voeg opgemaakte tekst toe die na "Afronden" verschijnt. Je kunt `{{CONVERSATION_ID}}` en `{{PROJECT_ID}}` gebruiken om kenmerken door te geven aan een link naar een vervolgenquête.
- "Rapportmeldingen" (zichtbaar als "Vraag om e-mail?" aan staat): zet "Rapportmeldingen inschakelen" aan om deelnemers te laten weten dat ze alleen iets van je horen als er een rapport wordt gepubliceerd.
- "dembrane event-uitnodiging": toont een kaart die deelnemers uitnodigt om zelf een event te organiseren. Met een betaald abonnement kun je "Toon de uitnodiging" uitzetten.

## Bekijk de voorvertoning en ga terug naar Overzicht

Gebruik de keuze "Scherm" boven de telefoonvoorvertoning om te wisselen tussen de schermen die horen bij de pagina van de bewerker waar je bent (bijvoorbeeld "Startscherm", "Uitlegkaarten" en "Opnamescherm" bij "Welkom"). Leest alles goed, klik dan op de pijl terug naast "Portaalbewerker" bovenaan de zijbalk (of op je projectnaam in het kruimelpad) om terug te gaan naar "Overzicht". Kopieer daar je link of download de QR-code vanaf de kaart "Doe mee".

De volledige naslag van elke portalinstelling vind je bij [de portaalbewerker](../../features/portal-editor.nl-NL.md).

## Gerelateerd

- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md): deel de QR-code, print de hostgids en bereid je zaal voor.
- [Een project maken vanuit een sjabloon of agenda](./creating-a-project.nl-NL.md): projectbriefing, kernbegrippen en standaardinstellingen.
- [De portaalbewerker](../../features/portal-editor.nl-NL.md): de naslag over deze functie.
- [Het deelnemersportaal](../../features/portal-and-participant-experience.nl-NL.md): naslag per scherm voor deelnemers.
- [Data-eigenaarschap en compliance](../../features/data-ownership-and-compliance.nl-NL.md): rechtsgrondslag en anonimiseren.
