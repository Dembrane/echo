---
title: Het kaartportaal uitbrengen
description: Controleer de upgrade, opname, verificatie, het delen van het overzicht en de rapportkaart vóór de release.
audience: developer-internal
source_hash: sha256:c32dbf1953295348592cf2e7f984ba3b88fbe6d148545181379a03110c4fb267
---

# Het kaartportaal uitbrengen

Gebruik een testwerkruimte, verzonnen gesprekken en een postvak dat testmail opvangt.
Publiceren kan een bestaand rapport vervangen en abonnees mailen. Laat bestaande
projecten op het oorspronkelijke portaal totdat de host de vragen heeft gecontroleerd
en voor de upgrade heeft gekozen.

## Uitrollen en terugdraaien

Breng alle zeven wijzigingen samen uit. Met alleen de eerste wijzigingen aan het overzicht
zouden bestaande projecten al vóór de keuze van de host overstappen. De uiteindelijke
API heeft het schema tot en met `0079_expand_receipt_map_scope` nodig.

| Migratie | Controle op een kopie van de database van vóór de release |
|---|---|
| `0074` | Elk gesprek kan één overzicht hebben. Bestaande resultaten blijven leesbaar. |
| `0075` | Bij eerdere gesprekken verschijnt geen verzonnen kaartgeschiedenis. |
| `0076` | Bestaande projecten krijgen `is_card_portal_enabled = false`. Voor nieuwe rijen is de standaardwaarde true. |
| `0077` | Nieuwe projecten beginnen in de incognitomodus. Bestaande instellingen voor transcriptie veranderen niet. |
| `0078` | Afbeeldingen horen bij één project. Een nieuwe poging voor dezelfde ronde kan geen tweede antwoord opslaan. |
| `0079` | Zonder expliciete toestemming voor delen tonen beide links alleen de eigen punten, ook als Verkennen andere gesprekken mag gebruiken. |

1. Voer de migraties in volgorde uit vóór het uitrollen van de API en de workers.
   Gebruik het migratiescript. De gelijktijdige indexbouw in `0074` en `0078` moet buiten
   een transactie vallen.
2. Rol het dashboard en het portaal uit na de API. Controleer in een bestaand project
   de oorspronkelijke opname, verificatie en afronding. Probeer in een nieuw project de kaarten.
   Een waarnemer kan de upgrade bekijken en mag die niet uitvoeren.
3. Zoek voor een begeleid evenement het project bij de boeking. Vraag de host of die
   Verifiëren gebruikt. Bekijk samen het [stappenplan](../host/portal-walkthrough.nl-NL.md),
   de instructie en de kaartvolgorde. Wissel niet tijdens een sessie.
4. Houd de rapportkaart achter de eigen functieschakelaar. Controleer de configuratie van
   het dashboard en de API. De bestaande rapportbewerker blijft beschikbaar.

Behoud bij het terugdraaien de nieuwe kolommen en opgeslagen resultaten. Herstel de
vorige versie of laat een bevoegde gebruiker de portaalinstelling voor het getroffen
project op false zetten. Dat geldt voor nieuwe gesprekken. Een open tabblad blijft de
gekozen opnamepagina gebruiken. Als de browser opslag blokkeert, geldt dit alleen tot
de pagina opnieuw laadt. Bewaar het overzicht en de activiteiten voor een latere upgrade.

## Volgorde van de beoordeling

Begin met [overzichten](https://github.com/Dembrane/echo/pull/1450), daarna de
[deelnemerskaart](https://github.com/Dembrane/echo/pull/1451),
[rapportkaart](https://github.com/Dembrane/echo/pull/1507),
[gespreksgeschiedenis](https://github.com/Dembrane/echo/pull/1508),
[Verkennen en Verifiëren](https://github.com/Dembrane/echo/pull/1509),
[onderbouwing van rapporten](https://github.com/Dembrane/echo/pull/1510) en
[afspeellijst en upgrade](https://github.com/Dembrane/echo/pull/1511).
Elke wijziging bouwt voort op de vorige. Werk na een squash-merge de volgende branch
bij met de nieuwste main en controleer of alleen de eigen wijzigingen overblijven.
Test het hele proces op de laatste branch.

## Opnemen en controleren

| Controle | Verwacht gedrag |
|---|---|
| Maak een leeg project en een kopie. | Een leeg project begint met een openingsvraag, drie rondes Verkennen, Verifiëren en een overzicht. De kopie behoudt de oorspronkelijke vragen. De uitnodiging voor een eigen portaal staat bij beide uit. |
| Wijzig de uitnodiging voor een evenement bij een gratis en een betaald abonnement. | De gratis versie toont die altijd. In de betaalde versie kan de host de uitnodiging verbergen. Controleer de API en de bewerker. |
| Voeg een afbeelding toe aan een vraag en kopieer het project. | De beschrijving en afbeelding gaan mee. Een ander project kan de afbeelding niet met alleen het ID ophalen. |
| Beantwoord elke vervolgvraag. Pas de instructie van één ronde aan en test een tijdslimiet. | Elke ronde gebruikt de laatste relevante antwoorden en de eigen instellingen. Een verlopen stap wordt overgeslagen. Teruggaan of opnieuw proberen kost geen extra ronde. |
| Kies "Dit antwoord verifiëren" bij een vraag van de host en verzamel achtergrondgegevens. Open ook een bestaand project met een kort antwoord. | De controle verwijst naar de juiste vraag. Reacties op de vraag zelf en opmerkingen bij andere vragen gelden niet als antwoorden. |
| Gebruik voor de upgrade een inleiding, herhaalde vragen en een eigen instructie voor Verkennen. | Bekijken en annuleren schrijven niets weg. Bevestigen wijzigt alleen de portaalinstelling. Tekst, volgorde en instructie blijven bewaard. |
| Kies in omgekeerde volgorde twee regels om een lange tekst te splitsen. | Annuleren bewaart de hele tekst. Opslaan bewaart alle woorden in de oorspronkelijke volgorde. Na herladen volgt Verkennen nog steeds op dezelfde passage. |
| Plaats Verkennen tussen twee vragen. Ga terug en weer vooruit. | Dezelfde vervolgvraag verschijnt. Daarna komt de volgende vraag van de host. De laatste actie opent Verifiëren of rondt de opname af. |
| Start een opname en wijzig de projectinstelling in een ander tabblad. | De oorspronkelijke opnamepagina blijft open. Een mislukte projectaanvraag mag geen verkeerde versie vastleggen. |
| Wissel van kaart, keer terug en laat een tekst herschrijven. | Activiteit toont de bezoeken, versies en feedback in volgorde. Een overlappend opnamefragment krijgt een waarschuwing. Ontbrekende grenzen worden niet als precies getoond. |
| Open de agenda bij een vraag en tijdens het bewerken van een kaart. | De opname loopt door. In Activiteit eindigt het bezoek aan de kaart. Bij terugkeer begint een nieuw bezoek en is de bewerking bewaard. |
| Pauzeer op een trage verbinding. Hervat, rond af of ga naar Verifiëren. | De laatste upload blijft in beeld. Waar mogelijk begint de voorbereiding tijdens het uploaden zodra de deelnemer voor controle kiest. Hervatten en eerder afronden starten geen extra modelaanroepen. |
| Spreek een correctie in en veeg naar links. Bewerk de nieuwe tekst en sla hem op. | De correctie hoort bij de getoonde versie. Ook na het opslaan moet je de kaart nog goedkeuren met een veeg naar rechts of met "Akkoord". |
| Rond af met geen, enkele of alle kaarten goedgekeurd. Herhaal dit met Stop tijdens het controleren. | Eerder afronden vraagt twee keuzes. Het overzicht telt hoeveel van de bewaarde kaarten zijn goedgekeurd. Het vinkje verschijnt alleen als er kaarten zijn en ze allemaal zijn goedgekeurd. Ongeverifieerde kaarten blijven buiten de gedeelde kopie. |
| Geef een lege titel, een ongeldig gestructureerd concept of een weigering terug. | Probeer een ongeldig concept één keer te herstellen. Bewaar geslaagde onderdelen. Herhaal een inhoudelijke weigering of een afgebroken verzoek niet. |
| Wijzig twee goedgekeurde punten. Sla op nadat een ander toestel één punt heeft gewijzigd. | De server weigert de hele verouderde wijziging. Lokale wijzigingen blijven beschikbaar om te vergelijken. De eerdere versie blijft intact. |
| Start Safari op een iPhone 15 Pro. Wissel van app, keer terug en spreek. Test ook onderbroken audio en geweigerde microfoontoegang. | Controleer de niveaumeter, timer, uploads en afspeelmogelijkheid apart. Een stilstaande meter mag geen stilte melden. Controleer of de microfoon na het afronden vrij is. |

De geautomatiseerde browsertest gebruikt een gegenereerd audiosignaal. WebKit op
telefoonformaat dekt de onderbroken meter af. Test de audiobron, schermvergrendeling
en onderbrekingen ook in Safari op een echte telefoon.

## Waar je de code controleert

- **Sessiestatus.** `PortalVersion` houdt de opnamepagina vast. `talkSteps` leest elke
  positie van Verkennen als het aantal voorafgaande vragen van de host. Zonder opgeslagen
  volgorde komt de vervolgvraag aan het einde. Controleer bij hergebruik zowel stap-ID als ronde.
- **Tijdstippen.** Volg de audio, `useCardVisit`, `ReceiptDeck` en de reducer van het overzicht.
  Teruggaan is een nieuw bezoek. Onderscheid uploaden, tonen, genereren en goedkeuren.
  Herstel wachtende audio los van schermwisselingen.
- **Gelijktijdige wijzigingen.** Het volgnummer bepaalt de volgorde van reacties. Controleer de
  versie en de vorige beslissing per kaart bij het opslaan van meerdere wijzigingen. Controleer
  die na het verwijderen van persoonsgegevens opnieuw onder de databasevergrendeling. Een
  herschrijving mag een handmatige aanpassing niet overschrijven.
- **Kosten.** Controleer in `conversations/src/v1/reply.ts` de budgetten apart. Voor het lopende
  gesprek geldt een limiet van 4.096 tokens. Gebruik maximaal 12 naamloze fragmenten uit andere
  gesprekken van elk 320 tokens, met in totaal maximaal 3.072 tokens. Laat tags weg. De snelle
  verwerking in `verify/src/service.ts` heeft 75 seconden voor alle pogingen samen. De aanbieder
  herhaalt mislukte verbindingen. Meet concepten, pogingen, tokens en tijd tot de eerste bruikbare
  kaart. Houd transcripten, instructies, apparaattokens en deellinks uit de logs.
- **Kwaliteit.** Vergelijk een concrete titel en twee tot vier beweringen met het transcript.
  Neem vijf groepen waarvan er drie een latere bus willen, één bezwaar maakt en één geen
  standpunt inneemt. Het rapport mag bij voldoende onderbouwing drie van de vijf noemen.
  Bewaar het bezwaar en de groep zonder standpunt. Tel herhaling, kaartclusters of de
  steekproef van Verkennen nooit als stemmen.
- **Verkort transcript.** De selectie geeft passagenummers terug. Bouw de tekst op uit de juiste
  bron in de oorspronkelijke volgorde en voer `lintAbridgement` uit. Weiger toevoegingen, een
  gewijzigde woordvolgorde en dubbel gebruik van dezelfde vindplaats. Controleer context en
  ontkenningen apart. Een woordcontrole kan de betekenis niet vaststellen.

## Delen en rapporten

Open de link in een aparte browsersessie. Controleer dat je alleen goedgekeurde, deelbare
punten ziet. De kaart met deelnemersgegevens, privétranscripten, concepten, feedback en
bewerkknoppen blijven buiten beeld. Controleer tekst en citaten op namen. Open de kaart via
het overzicht en via een directe link. Controleer in beide gevallen dat de browser geen
deelsleutel in de verwijzing meestuurt. Bij een directe link mag de formulierwidget niet
verschijnen. Een uitgeschakelde projectuitnodiging blijft uit het deelmenu en de kaart.

Zet de kaart uit en probeer de directe link. Zet de kaart daarna aan zonder andere gesprekken.
Controleer ook in de afstandsgegevens dat er alleen eigen goedgekeurde punten staan. Sta andere
gesprekken toe en herhaal de controle na het intrekken van een punt. Zoek over twee datums en
meerdere categorieën. Alleen datums en categorieën met resultaten blijven zichtbaar. De kaart
verbindt de gevonden punten. Wis de zoekterm om de hele kaart terug te zien.

## Rapportkaart

Genereer een tweede kaart. De eerste openbare versie blijft beschikbaar totdat de host de
vervanger publiceert. Controleer het ID als decimale tekenreeks en simuleer een verloren antwoord
na het vastleggen in de database. Controleer de geselecteerde versie voordat je opnieuw probeert.
De gewone link volgt het huidige openbare rapport. Een ingesloten kaart vraagt alleen de
vastgelegde versie op. Na intrekken mag het kader bij herladen geen rapport meer tonen.
Een privékaart of een kaart met meerdere projecten mag nooit openbaar leesbaar zijn.

Open hetzelfde rapport als waarnemer en als externe bewerker. Beiden kunnen een gepubliceerde
link lezen en kopiëren. Een waarnemer mag geen rapport genereren of intrekken. Een externe
bewerker mag een privéversie genereren, de portaallink wijzigen of een rapport intrekken.
Een vervangende versie publiceren vereist `report:publish`. Controleer ook individuele rechten
en beperkte ondersteuningssessies. Een oudere client mag zonder publicatierechten geen punten
aan een openbare kaart toevoegen. Een wachtende wijziging moet stoppen als de kaart intussen
openbaar of juist privé is geworden.

## Gerelateerd

- [Stappenplan voor hosts](../host/portal-walkthrough.nl-NL.md)
- [Lokale ontwikkeling](./local-development.nl-NL.md)
- [Uitrollen en releases](./deployment-and-releases.nl-NL.md)
