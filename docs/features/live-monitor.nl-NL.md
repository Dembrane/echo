---
title: De live monitor
description: Zie terwijl een sessie loopt wie heeft gescand, wie opneemt, en waar audio of transcriptie een probleem heeft.
audience: all
generated_by: docs generator
source_hash: sha256:bf73f612daa91245be7301b7f1a5f40660e97859cf6379f32e4d96e7e3ea1ae3
---

# De live monitor

Tijdens een sessie nemen mensen tegelijk op met hun eigen telefoon. De monitor toont ieder van hen
terwijl ze scannen, instellen, opnemen en afronden, zodat je ziet wie hulp nodig heeft zonder
iemand te onderbreken.

Open "Monitoren" (bèta) in de zijbalk van het project. Het is een eigen pagina. Iedereen die de
gesprekken van het project kan lezen, kan hem openen, waarnemers ook. De pagina toont ook een
kleine QR-code ("Scan om deel te nemen aan dit project") en een knop "Hostgids".

De pagina werkt zichzelf bij. Valt de live verbinding weg, dan toont hij "Opnieuw verbinden" en
ververst hij elke 5 seconden tot de verbinding terug is.

## Live deelnemersstroom

Bovenaan de pagina worden mensen geteld in vijf kolommen:

| Kolom | Wie erin staat |
|---|---|
| "Gescand" | Heeft de portal geopend en de voorwaarden nog niet geaccepteerd |
| "Instellen" | Heeft de voorwaarden geaccepteerd, of vult het startformulier in |
| "Opnamepagina" | Op het opnamescherm maar neemt niet op: wachtend, gepauzeerd of afwezig |
| "Live" | Neemt nu op |
| "Voltooid" | Afgerond, of weggegaan zonder af te ronden |

Wie offline is, staat in geen enkele kolom. Die vind je in het raster eronder.

Klik op een bezoeker voor "Bezoekersgegevens". De "Tijdlijn" daarin toont "QR gescand",
"Voorwaarden geaccepteerd" en "Gegevens ingevuld" met de tijdstippen. Er is geen stap voor de
microfoon, omdat de portal geen microfooncheck heeft voor het opnemen.

## Live monitoring

Onder de stroom staat een raster met één tegel per gesprek. Groepeer het "Op tag" of "Op status".
De statusgroepen zijn "Op opnamepagina", "Live", "Offline" en "Voltooid". Een tegel wisselt pas van
groep als de nieuwe status 4 seconden heeft standgehouden, zodat het raster niet heen en weer
springt.

Een tegel toont:

- een statuslabel: "Opname", "Gepauzeerd", "Verifieert", "Verkennen", "Typt", "Afronden",
  "Voltooid", "Op opnamepagina", "Net begonnen", "Offline", "Vertrokken", "Afwezig" of "Inactief";
- een microfoonmeter met vijf streepjes zolang er audio binnenkomt. De tooltip zegt "Audio komt
  binnen" of "Erg stil op dit moment. Check of de microfoon niet uitstaat.";
- de naam van de deelnemer, of "Anonieme deelnemer";
- de opgenomen tijd;
- icoontjes voor "Zwak netwerk" en "Batterij bijna leeg" als de telefoon dat meldt.

## Wat de statussen betekenen

| Je ziet | Het betekent | Wat je doet |
|---|---|---|
| "Live" | De telefoon had contact in de laatste 15 seconden, of er kwam onlangs audio binnen, en de deelnemer wacht niet, heeft niet gepauzeerd en is niet afwezig | Niets |
| Een waarschuwing, "Er kwam audio binnen, maar dat is gestopt." | De telefoon heeft nog contact, maar er kwam 45 seconden geen audio binnen | Loop erheen en kijk naar hun verbinding en scherm |
| "Afwezig" | Het scherm is vergrendeld of het tabblad is verborgen. De opname pauzeert tot ze terugkomen | Vraag ze het scherm aan te houden |
| "Offline" | Het contact met iemand die aan het opnemen was, is weggevallen | Controleer hun verbinding |
| "Fout" | Een deel van de recente audio kon niet worden getranscribeerd. De opname is bewaard | Open het gesprek later en kijk welk deel mislukte |

De monitor kijkt 30 minuten terug.

"Live" betekent hier niet hetzelfde als "Live" of "Actief" in de lijsten met gesprekken. In de
lijsten betekent het dat er in de laatste 30 seconden audio of tekst binnenkwam.

## De samenvattende labels

Boven het raster tellen labels de hele sessie: "# live", "# offline", "# audio gestopt", "# in
transcriptie" en "# met fouten". "Ingehaald in ~N min" is een ruwe schatting van hoe lang de
achterstand van de transcriptie nodig heeft.

## Een gesprek openen

Klik op een tegel voor het venster "Gesprek". Daarin staan:

- een "Tijdlijn": "QR gescand", "Voorwaarden geaccepteerd", "Gegevens ingevuld", "Deelgenomen aan
  het gesprek", "Opname gestart" en "Laatste audio";
- "Naam deelnemer" en "Tags", die je daar kunt bewerken;
- "Gesprek openen" en "Verwijder".

## Wat de monitor niet toont

- Audio die je in het dashboard hebt geüpload, en opnieuw getranscribeerde kopieën.
- De woorden die worden gezegd. Een tegel toont status en geluidsniveau, geen transcripttekst.

## Gerelateerd

- [Opnemen](./recording.nl-NL.md): hoe audio wordt verstuurd, en wat deelnemers zien als dat misgaat.
- [Het deelnemersportaal](./portal-and-participant-experience.nl-NL.md): de schermen achter elke kolom.
- [Gesprekken en transcripten](./conversations-and-transcripts.nl-NL.md): de statussen in de lijsten met
  gesprekken.
- [Transcriptie](./transcription.nl-NL.md): waar "Fout" en "# in transcriptie" naar verwijzen.
- [Gesprekken verzamelen](../users/host/collecting-conversations.nl-NL.md): de monitor gebruiken tijdens
  een sessie.
