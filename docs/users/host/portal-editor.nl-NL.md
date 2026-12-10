---
title: Het deelnemersportaal aanpassen
description: Stel in wat deelnemers zien en invullen wanneer ze jouw portaallink openen. Kies de taal, welkomsttekst, privacykaart, trefwoorden, Explore en Verify.
audience: host
generated_by: echo-docs-refresh-2026-12
---

# Het deelnemersportaal aanpassen

Met de portaalbewerker bepaal je wat deelnemers op hun telefoon zien en hoe hun opname wordt verwerkt. Open "Portal editor" in de zijbalk van het project. Wijzigingen worden automatisch opgeslagen, een seconde nadat je stopt met typen.

Zodra je "Portal editor" opent, vervangt het menu van de bewerker de zijbalk van je project met zes pagina's in de volgorde waarin deelnemers ze tegenkomen: "Welcome", "Privacy", "About", "Explore", "Verify" en "Finish". Naast de opties staat een live telefoonvoorbeeld waarmee je elke aanpassing direct kunt controleren.

> [!TIP]
> De QR-code en de deellink staan op "Overview" van je project, niet in de portaalbewerker. Om terug te gaan naar "Overview", klik je op het pijltje terug naast "Portal editor" bovenaan de zijbalk, of op jouw projectnaam in het kruimelpad bovenaan.

![De pagina Welcome in de portaalbewerker met live mobiel voorbeeld](../../assets/screenshots/host-portal-editor.png)

Voor een eerste sessie zijn drie instellingen het belangrijkst: "Language", "Page title" met "Page content", en jouw "Key terms" (die je instelt onder "Project brief" in de projectzijbalk). Gebruikers met de rol "Observer" kunnen de instellingen lezen maar niet aanpassen.

## 1. Stel het scherm Welcome in

"Welcome" toont de opties als inklapbare rijen, waarvan er steeds een openstaat (standaard begint "Language" open en tonen de andere rijen hun huidige waarde, zoals "Nothing yet"). Klik op een rij om die te openen, of loop er doorheen met "Next" en "Back":

1. "Language": kies uit Engels, Nederlands, Duits, Spaans, Frans, Italiaans, Oekraïens en Tsjechisch.
   - Dit bepaalt de taal van het portaal, de taal van samenvattingen en gegenereerde titels, en een hint voor de transcriptie (dembrane schrijft nog steeds op welke taal er wordt gesproken).
   - De taal zit verwerkt in de deellink en de QR-code. Pas je de taal later aan, deel of print dan de nieuwe QR-code.
   - In het Oekraïens en Tsjechisch staan de tutorial- en privacykaarten in het Engels. De Italiaanse portaaltekst is vertaald, al toont het keuzemenu naast Oekraïens en Tsjechisch nog de korte taalopmerking.
2. "Page title": de kop bovenaan het opnamescherm.
3. "Page content": de opgemaakte tekst onder de titel die zichtbaar blijft terwijl deelnemers praten. Zet hier je hoofdvraag neer; dembrane leest deze tekst ook mee bij het schrijven van samenvattingen.
4. "Tutorial cards": kies onder "Select tutorial" uit "Default - no tutorial (only privacy statements)", "Basic (essential tutorial slides)" of "Advanced (tips and best practices)". Voor een groep die voor het eerst opneemt legt "Advanced" uit over achtergrondgeluid, internetverbinding en het scherm aan laten staan.

## 2. Stel Privacy in

1. "Legal basis": bepaalt de AVG-rechtsgrondslag en welke privacykaart deelnemers zien voordat ze opnemen.
   - "Client-managed" (standaard als er niets anders is ingesteld): vermeldt dat jouw organisatie verantwoordelijk is voor het gebruik van de gegevens, met de knop "I understand".
   - "Consent": voegt een verplicht vinkje toe ("I consent to my conversation being recorded and processed.") en een link naar jouw "Privacy policy URL".
   - Alleen werkruimte-admins kunnen de rechtsgrondslag wijzigen of op "Override for this project" klikken. Overleg altijd met de privacyverantwoordelijke in jouw organisatie voordat je dit aanpast. Zie [data-eigenaarschap en compliance](../../features/data-ownership-and-compliance.nl-NL.md).
2. "Anonymize transcripts" (Beta): zet "Enable transcript anonymization" aan om persoonsgegevens (namen, e-mailadressen, telefoonnummers, adressen) in nieuwe transcripten te vervangen door plaatshouders zoals `<redacted_name>`.
   - Bij geanonimiseerde gesprekken kun je de audio niet afspelen, niet downloaden en niet opnieuw transcriberen.
   - Namen die je als kernbegrip hebt opgegeven worden ook vervangen.
   - Zet dit aan voordat de sessie begint; achteraf terugdraaien kan niet.

## 3. Kies wat je vraagt op About

- "Ask for name?" (standaard aan): vraagt deelnemers om een "Session name" voor ze opnemen. Met "What the name box asks for" pas je het label aan (bijvoorbeeld "Tafelnummer of groepsnaam").
- "Tags": voeg trefwoorden toe waar deelnemers op het startscherm uit kunnen kiezen, zoals tafelnummers of thema's. Scheid meerdere met komma's en sleep om de volgorde aan te passen. Een trefwoord verwijderen haalt het ook weg bij gesprekken die dat trefwoord al hadden.
- "Auto-generate titles" (Beta): geeft elk gesprek na de samenvatting een korte titel over het onderwerp en kent tot drie bestaande trefwoorden toe. Met "Custom title prompt" stuur je de stijl.
- "Ask for email?": voegt een optioneel e-mailveld toe op de bedankpagina zodat deelnemers op de hoogte kunnen blijven.

## 4. Zet Explore aan (optioneel, Beta)

Zet "Enable Explore" aan zodat deelnemers na 60 seconden opnemen een taalmodel om een korte vervolgreactie kunnen vragen terwijl hun opname doorloopt:

1. Kies een "Mode": "One question", "Brainstorm ideas" of "Custom" (waarbij een veld "Reply prompt" verschijnt).
2. Laat "Cross-pollination" aan om reacties te laten putten uit samenvattingen van andere gesprekken in het project, of zet het uit om reacties beperkt te houden tot het eigen gesprek van de deelnemer.
3. Klik op "Try it" om direct in de bewerker te testen hoe Explore reageert op een voorbeeldgesprek.

Na elke reactie pauzeert Explore 2 minuten voordat een deelnemer opnieuw iets kan vragen.

## 5. Zet Verify aan (optioneel, Beta)

Zet "Enable Verify" aan zodat deelnemers wat ze gezegd hebben kunnen omzetten in een korte geschreven uitkomst, die kunnen bijwerken en goedkeuren voor ze afronden:

1. Vink de standaard "Verify topics" aan waaruit deelnemers kunnen kiezen (minimaal een blijft aangevinkt), of klik op "Add topic" voor een eigen onderwerp met label, prompt en emoji.
2. Zet eventueel "Remind users to verify before finishing" aan zodat mensen die nog niets hebben geverifieerd bij "Finish" de vraag krijgen om alsnog te verifiëren of over te slaan.
3. Klik op "Try it" om Verify direct in de bewerker op een voorbeeldgesprek te testen.

"Key terms" staat hier alleen-lezen zodat je ziet welke spelling Verify gebruikt; klik op de link naar "Project brief" om ze aan te passen. Alleen goedgekeurde uitkomsten verschijnen op de gesprekspagina onder "Outcomes". Zie [verfijnen en verifiëren](../participant/refining-and-verifying.nl-NL.md).

## 6. Pas het scherm Finish aan

- "Thank you page content": voeg opgemaakte tekst toe die na "Finish" verschijnt. Je kunt `{{CONVERSATION_ID}}` en `{{PROJECT_ID}}` opnemen om die waarden mee te geven in een link naar een vervolgvragenlijst.
- "Report notifications" (zichtbaar als "Ask for email?" aan staat): zet "Enable report notifications" aan om deelnemers te laten weten dat ze alleen een bericht krijgen wanneer er een rapport wordt gepubliceerd.
- "dembrane event invitation": toont een kaart die deelnemers uitnodigt zelf een sessie met dembrane te organiseren. Met een betaald abonnement kun je "Show the invitation" uitzetten.

## Controleer het voorbeeld en ga terug naar Overview

Gebruik de schakelaar "Screen" boven het telefoonvoorbeeld om te wisselen tussen de schermen die bij deze pagina horen (op "Welcome" zijn dat "Start screen", "Tutorial cards" en "Recording screen"). Klopt alles? Klik dan op het pijltje terug naast "Portal editor" bovenaan de zijbalk (of op jouw projectnaam in het kruimelpad bovenaan) om terug te keren naar "Overview" en je link te kopiëren of de QR-code te downloaden in de kaart "Take part".

Voor de volledige referentie van elke portaalinstelling, zie [the portal editor](../../features/portal-editor.md).

## Gerelateerd

- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md): de QR-code delen, de hostgids printen en de zaal voorbereiden.
- [Een project maken vanuit een sjabloon of agenda](./creating-a-project.nl-NL.md): projectbrief, kernbegrippen en standaardinstellingen.
- [The portal editor](../../features/portal-editor.md): de volledige functiereferentie.
- [The participant portal](../../features/portal-and-participant-experience.md): scherm-voor-scherm overzicht voor deelnemers.
- [Data-eigenaarschap en compliance](../../features/data-ownership-and-compliance.nl-NL.md): rechtsgrondslag en anonimiseren.
