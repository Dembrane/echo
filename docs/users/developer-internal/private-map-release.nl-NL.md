---
title: De privékaart uitbrengen
description: Nodig een testproject uit, controleer de schermen voor de host en de zaal en trek de toegang in.
audience: developer-internal
source_hash: sha256:e4a632981ac0e80b9283c57129a38754920e140dd4a944b7a3d2d6227c324a3f
---

# De privékaart uitbrengen

Laat `PRESENT_MAP_PROJECTS` leeg tijdens de uitrol. Voer migratie
`0080_expand_project_map_stories.sql` uit voordat je de API en het dashboard
uitrolt. De migratie maakt de tabel `project_map_story_revision` aan. Bestaande
gesprekken, rapporten en presentaties blijven behouden. De
[uitrol van het kaartportaal](./card-portal-release.nl-NL.md) staat hier los van.
Een project kan met beide portalen de kaart uitproberen.

## Eén testproject uitnodigen

Gebruik fictieve opnamen. Laat een tweede project buiten de proef. Bewaar voor
beide projecten de gewone presentatielink, een link naar een gepubliceerd
rapport en een ingesloten rapport.

1. Zet `ENABLE_PRESENT` aan en voeg de UUID van het testproject toe aan
   `PRESENT_MAP_PROJECTS` op alle API- en workerinstanties. Scheid meerdere UUID's met komma's.
2. Meld je aan als host die het project mag bewerken, rapporten mag bekijken
   en gesprekken mag lezen. Overzicht moet nog steeds als eerste openen. Open
   Map in de zijbalk en “Stel vraag” in de bovenbalk. Controleer de oorspronkelijke
   links en het tweede project.
3. Probeer de privélinks als waarnemer en als bezoeker die niet is aangemeld.
   Beiden mogen geen resultaten ontvangen. Om te projecteren moet de host ook
   rapporten mogen publiceren. Er moet al een presentatie zijn en delen moet
   toegestaan zijn.
4. Test het maken van een rapport als host met de juiste rechten. Zet
   `ENABLE_REPORT_V2` aan op de test-API en de worker en gebruik een dashboard
   waarin de rapportkaart beschikbaar is. De uitnodiging voor de kaart
   verandert deze instellingen niet.

## De sessie van de host controleren

| Actie | Verwacht resultaat |
|---|---|
| Kies “Presenteren” in de zijbalk. Ga met een selectie en niet-opgeslagen weergaven terug naar de kaart. | In het testproject start Popcorn. De selectie en het concept blijven behouden. In het andere project opent de presentatie-editor. |
| Open Presenteren voordat iemand iets heeft bijgedragen. | Een host die een geopend portaal mag delen, ziet de QR-code. Bij voorbeeldprojecten, gesloten portalen en projecten waarvoor delen is geblokkeerd, verschijnt geen code. |
| Keur alleen een titel of samenvatting goed. Toon live Popcorn in de zaal en keur daarna een kernpunt goed. | Het gesprek verschijnt zonder dat het aantal kernpunten stijgt. Bij de volgende verversing verschijnt het eerste kernpunt. Voor het opslaan van een weergave of het projecteren van een gefilterde selectie zijn kernpunten nodig. |
| Kies in een project met goedgekeurde bijdragen en zonder presentatie de knop “Presenteren” met het slotje of open “Liveanalyse”. Kies “Presentatie instellen”. | Er wordt een privépresentatie aangemaakt. Het afspelen gaat door. De host kiest apart wanneer de presentatie in de zaal verschijnt en wanneer de analyse begint. |
| Open “Liveanalyse”, bekijk het menu en sluit het. | Er start geen analyse. “Eenmalig analyseren” leest het project één keer. Een liveanalyse inplannen is een aparte keuze. De kaartfilters beperken de analyse niet. |
| Open “Opgeslagen weergaven” en daarna “Bibliotheek”. Controleer “Rapportkaart openen” en “Eerdere rapporten”. | De bibliotheek bevat opgeslagen weergaven en, als de bèta aanstaat, gepubliceerde en gearchiveerde rapportkaarten. Bestaande links naar rapporten en presentaties blijven werken. |
| Selecteer een kernpunt. Schakel via “Weergave-instellingen” naar Gesprekken en weer terug. Probeer Kaart, Popcorn en Dia’s op de livekaart en de rapportkaart. | Hetzelfde kernpunt blijft geselecteerd. De drie weergaven staan op één regel. De keuze voor inhoud en indeling staat in de onderste werkbalk. |
| Kies “Lokale kaart” in “Weergave-instellingen”. Houd de muis boven een groep en kies “Bekijken”. | De groep blijft gemarkeerd als je naar de knoppen gaat. Er wordt niets opgeslagen of naar een taalmodel gestuurd. Op de livekaart behoud je met “Alleen deze tonen” de selectie in Popcorn en Dia’s. |
| Open Popcorn via “Stel vraag”. Pauzeer, open Tijdlijn en kies een stip. | De zin en de stip hebben de kleur van het gesprek. Als je in Lijst een zin of een heel gesprek verbergt, verandert alleen deze selectie. |
| Open een zin, volg een verwant punt en kies “Toon op kaart”. Ga terug. | De kaart selecteert het punt. Popcorn gaat terug naar het moment waarop je pauzeerde. Bij “Mogelijke bron” komen woorden overeen. Controleer de betekenis. |
| Kies op de livekaart via “Weergave-instellingen” voor Belanghebbenden. Kies een trefwoord, schakel over naar “Netwerk” en open de dia. | De kleur geeft aan hoe de relatie is beoordeeld. Het trefwoord komt uit de beschrijving. Hetzelfde paar blijft geselecteerd. Open de fragmenten voor het aantal afzonderlijke gesprekken. Een leeg vak betekent dat er geen relatie is gevonden. |
| Kies op een telefoon een trefwoord onderaan de heatmap. Laat de fragmenten open en schakel naar “Netwerk” en weer terug. | De weergave-instellingen blijven bereikbaar. Dezelfde fragmenten blijven open en het geselecteerde vak is zichtbaar onder de kolomnamen. |
| Trek bij een paar met twee bronnen één bron in en open de heatmap opnieuw. | Het andere fragment blijft beschikbaar. De eerdere beschrijving, het trefwoord en de beoordeling verdwijnen. Als alle bronnen zijn ingetrokken, verdwijnt het paar. |
| Kies Argumenten bij een project met een bestaande analyse. Open een gecombineerd argument in Popcorn en bekijk de dia. | Controleer de oorspronkelijke uitspraken, fragmenten en eventuele feitencheck. Goedkeuring door deelnemers staat los van de feitencheck. Argumenten en bronnen blijven buiten beeld in de zaal. “Argumenten ophalen”, “Opslaan en titel maken” en een nieuwe feitencheck vragen elk een aparte handeling. |
| Kies “Vraag hierover” en controleer de bronnen. Ga naar een andere pagina in het project. | Je concept blijft open binnen het project. Bij verzending worden de genoemde gesprekken met hun transcripten toegevoegd. Als een bron verandert, moet je die opnieuw selecteren. |
| Kies “Help me met mijn sessie”. | Staat Monitor uit, dan kan de host de gids gebruiken. Staat Monitor aan, dan kan de suggestie actuele aantallen gebruiken. Een conceptvraag opstellen doet geen beroep op een taalmodel. |
| Kies twee keer “Weergave toevoegen”. Wijzig de volgorde, maak de wijziging ongedaan, sla op en open de “Bibliotheek met weergaven” via “Stel vraag”. | Elke weergave opent met een overzicht van de selectie. Als een bron is ingetrokken of gewijzigd, is de bijbehorende weergave niet meer beschikbaar. |
| Vraag om een geïllustreerd rapport over een vraag uit de gesprekken. Kies “Weergaven op de kaart bekijken”. | Controleer de voorgestelde indeling en bronnen. Met “Weergaven toevoegen” bewerk je de reeks zonder een rapport te maken. |
| Kies met minstens drie verschillende goedgekeurde kernpunten “Rapport maken”. Controleer welke punten wegvallen en maak een concept. | Het concept bevat alleen geverifieerde punten en volgt de opgeslagen volgorde en indeling. Sprekersnotities blijven privé. Controleer het concept voor publicatie. |
| Bewerk dezelfde versie in twee tabbladen en sla beide wijzigingen op. | Bij de tweede poging kun je een kopie opslaan. Beide hosts kunnen de eerdere versie openen. De weergaven en de sprekersnotities blijven binnen het projectteam. |

## Het zaalscherm controleren

Gebruik twee vensters in dezelfde browsersessie op één computer. Breid het
bureaublad uit en projecteer alleen het zaalscherm. Houd het dashboard en de
privéfragmenten op het scherm van de host.

1. Verberg een punt in de presentatie-editor en neem het op in een weergave. Die
   weergave moet privé blijven. Gebruik “Beschikbaar voor de zaal” om een selectie
   te maken die de host mag projecteren.
2. Start de presentatie vanaf de volledige kaart. Vergelijk “Gepubliceerd
   rapport” en “Livekaart” als beide beschikbaar zijn. Nieuwe punten horen
   op de livekaart. Een opgeslagen weergave en een gepubliceerd rapport behouden
   elk hun eigen bronnen.
3. Kies “Tonen in de zaal”. Blader door de hoofdstukken, probeer de lokale
   kaart, ga naar Popcorn en pauzeer. Het andere venster volgt ook op volledig
   scherm. Verken de kaart in dat venster, ga op het scherm van de host
   verder en kies “Presentator weer volgen” in de zaal.
4. Controleer het API-antwoord voor de zaal en de berichten tussen de vensters.
   Het zaalscherm haalt zelf de toegestane gegevens op. Privéfragmenten,
   sprekersnotities, precieze spreektijden en zoektermen blijven buiten beeld.
5. Trek een geselecteerde bron of de toegang in. Het zaalscherm controleert
   de toegang om de vijf seconden en wist de weergave zodra een controle mislukt.
   Het scherm wordt ook gewist na tien seconden zonder signaal van de presentator.

## Toegang intrekken

Verschijnt er privémateriaal of blijft een verouderde weergave zichtbaar, kies dan
“Scherm wissen” en sluit het zaalvenster onmiddellijk. Verwijder het project uit
`PRESENT_MAP_PROJECTS` op alle API- en workerinstanties. Controleer of de privélinks geen
toegang meer geven en de oorspronkelijke presentatielinks nog werken. Laat de
tabel met versies staan om het opgeslagen werk te behouden.
