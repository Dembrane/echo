---
title: Data-eigendom en compliance
description: Wie eigenaar is van de gesprekken in een werkruimte, de rechtsgrondslag van een project en wat deelnemers te zien krijgen, anonimisering, wie bij dembrane bij jouw gegevens kan en verzoeken over persoonsgegevens.
audience: all
generated_by: docs generator
source_hash: sha256:1f310bd27a88de61626eb45030d41097ffa1d8b7d7af390ca2d48461aa28f125
---

# Data-eigendom en compliance

Drie instellingen beantwoorden het grootste deel van wat een privacyfunctionaris wil weten:
wie de eigenaar is van de gegevens in een werkruimte, wat de rechtsgrondslag van elk project
is en of transcripten worden geanonimiseerd. Deze pagina legt ook uit wie bij dembrane bij
jouw gegevens kan en hoe verzoeken over persoonsgegevens werken.

dembrane is ISO 27001-gecertificeerd.

## Wie de gegevens in een werkruimte bezit

Een werkruimte is een van deze twee vormen:

- "Voor intern gebruik": het werk is van jouw eigen organisatie.
- "Voor een externe organisatie": je voert het werk uit voor een opdrachtgever. Je vult de
  "Eigenaar-organisatie" en het "E-mail van de data-eigenaar" in. dembrane nodigt die
  persoon uit als gratis waarnemer, zodat de data-eigenaar kan meekijken.

Je kiest dit wanneer je de werkruimte aanmaakt. Een beheerder van de organisatie achter de
werkruimte kan dit later wijzigen onder "Data-eigendom" in de werkruimte-instellingen.
Die keuze bepaalt ook hoe de werkruimte wordt gefactureerd. Zie
[het partnerprogramma](./partner-program.nl-NL.md).

## Rechtsgrondslag

Elk project heeft een rechtsgrondslag. Die bepaalt wat een deelnemer te zien krijgt voordat
die begint met opnemen. Je vindt dit in de [portaalbewerker](./portal-editor.nl-NL.md) op de
pagina "Privacy": de instelling bepaalt op welke AVG-grondslag persoonsgegevens
voor dit project worden verwerkt.

| Rechtsgrondslag | Wat de deelnemer ziet |
|---|---|
| "Door client beheerd" | Een kaart met uitleg dat de organisator verantwoordelijk is voor hoe de gegevens in deze sessie worden gebruikt en dat dembrane het gesprek namens hen verwerkt. De deelnemer gaat verder met "Ik begrijp het". Er is geen aanvinkvakje. |
| "Toestemming" | Dezelfde kaart, een verplicht aanvinkvakje voor toestemming voor opname en verwerking, en een link naar het privacybeleid van de organisator. Je moet een URL voor het privacybeleid invullen voordat je deze keuze kunt opslaan. |
| "dembrane events" | Uitleg dat dembrane het gesprek opneemt en analyseert op basis van gerechtvaardigd belang. Alleen accounts met een dembrane.com-adres kunnen deze optie kiezen. |

- Een project gebruikt zijn eigen instelling als die is ingesteld, en anders de standaard van
  de werkruimte. De bewerker toont welke geldt: "Overschreven voor dit project",
  "Werkruimtestandaard", "Accountstandaard" of "Geen standaard ingesteld (door client beheerd geldt)".
- De standaard van de werkruimte staat in de werkruimte-instellingen onder "Algemeen".
- Alleen werkruimtebeheerders kunnen die wijzigen: "Alleen werkruimtebeheerders kunnen de
  rechtsgrondslag wijzigen."
- dembrane geeft op de kaart een waarschuwing om deze instelling alleen te wijzigen in
  overleg met de verantwoordelijke voor gegevensbescherming binnen jouw organisatie.
- Wanneer een deelnemer een gesprek start, legt de server de herkomst van de toestemming
  rechtstreeks bij het gesprek vast: wanneer toestemming is gegeven, welke versie van de
  melding gold en welke rechtsgrondslag van kracht was.

## Anonimisering

"Transcripten anoniem maken" (bèta) is een schakelaar op de pagina "Privacy" van de
portaalbewerker. Staat deze aan, dan worden persoonsgegevens in nieuwe transcripten vervangen
door tijdelijke aanduidingen zoals `<redacted_name>`, `<redacted_email>` en
`<redacted_phone>`.

- Het werkt in twee stappen. Eerst komen vaste patronen aan bod: e-mailadressen, IBAN's,
  telefoonnummers, Nederlandse postcodes en getallen van 8 of 9 cijfers. Daarna loopt een
  taalmodel over de audio en het transcript om overige persoonsgegevens te vervangen.
- Namen die je als kernbegrippen hebt ingevoerd worden ook vervangen.
- Antwoorden van Verkennen en resultaten van Verifiëren vallen onder dezelfde regel. Handmatige
  bewerkingen die een deelnemer aan een resultaat van Verifiëren maakt, gaan voor het opslaan ook
  door dezelfde patronen- en taalmodel-anonimisering.
- De deelnemer krijgt vooraf te zien dat het transcript wordt geanonimiseerd en dat de host
  de opname niet kan terugluisteren.
- In het dashboard krijgt het gesprek het label "Anoniem gesprek". Audio afspelen,
  audio downloaden en opnieuw transcriberen staan voor dat gesprek uit. Deze keuze kan niet
  ongedaan worden gemaakt voor gesprekken die al zijn verwerkt.

Zie [transcriptie](./transcription.nl-NL.md) voor de rest van de verwerking.

## Waar taalmodellen draaien

Transcriptie en de andere taalmodelfuncties van dembrane gebruiken Gemini-modellen op Google
Vertex AI. Dat is de enige modelaanbieder. De gehoste dienst roept die aan via het
Europese eindpunt voor dataopslag van Vertex AI.

## Wie bij dembrane bij jouw gegevens kan

Standaard kunnen medewerkers van dembrane jouw projecten niet lezen. Een werkruimtebeheerder
kan hen toegang geven voor ondersteuning via de schakelaar in de werkruimte-instellingen,
door een toegangsverzoek goed te keuren, of door bij het openen van een
[supportticket](./support-tickets.nl-NL.md) tijdelijk 24 uur toegang aan te zetten. Elk bezoek
eindigt automatisch na 24 uur en elke stap staat voor je vermeld onder
"Toegangsgeschiedenis". Zie [supporttoegang voor staff](./staff-support-access.nl-NL.md).

## Overeenkomsten

De verwerkersovereenkomst is een eigen document. Die komt mee met jouw offerte en je
ondertekent die in het dashboard naast de offerte. Een offerte legt de versies vast van de
voorwaarden, de service level agreement en de verwerkersovereenkomst die op dat moment
golden. Bij de offerte vraagt dembrane ook of je een eigen DPIA nodig hebt. Zie
[offertes en facturen](./offers-and-invoices.nl-NL.md).

## Verzoeken over jouw eigen gegevens

Het dashboard heeft geen knop om jouw account te verwijderen of al jouw gegevens te
downloaden. Beide verlopen via een verzoek aan dembrane, en dembrane houdt bij elk verzoek
vast wat er is uitgevoerd.

- Een kopie van jouw gegevens: medewerkers van dembrane exporteren wat aan jou gekoppeld is
  in een bestand. Daarin staan jouw account, lidmaatschappen, projecten, gesprekken, chats,
  handtekeningen, documenten en activiteit. Je krijgt een downloadlink die 7 dagen werkt.
- Verwijdering: medewerkers van dembrane verwijderen jouw account, jouw lidmaatschappen,
  jouw persoonlijke chats en de assistenten die je hebt gekoppeld. Sommige dingen blijven
  bewaard zonder jouw naam erbij: chats die je hebt gedeeld, projecten die je hebt
  aangemaakt en activiteitenlogboeken die alleen een intern kenmerk bewaren. Handtekeningen
  op documenten en gesprekken waaraan je hebt deelgenomen blijven ook bewaard.
- Als je de laatste beheerder bent van een organisatie die nog in gebruik is, wordt de
  verwijdering gepauzeerd totdat medewerkers van dembrane dit uitdrukkelijk bevestigen.

Wil je de gesprekken van een project meenemen, zie
[export en dataportabiliteit](./export-and-data-portability.nl-NL.md).

## Gerelateerd

- [Het partnerprogramma](./partner-program.nl-NL.md): werkruimtes voor een externe organisatie.
- [Supporttoegang voor staff](./staff-support-access.nl-NL.md): hoe je medewerkers van
  dembrane toegang geeft.
- [De portaalbewerker](./portal-editor.nl-NL.md): waar rechtsgrondslag en anonimisering staan.
- [Transcriptie](./transcription.nl-NL.md): hoe audio een transcript wordt.
- [Offertes en facturen](./offers-and-invoices.nl-NL.md): de verwerkersovereenkomst ondertekenen.
- [Jouw privacy en gegevens](../users/participant/your-privacy-and-data.nl-NL.md): dezelfde vragen
  vanuit een deelnemer bekeken.
