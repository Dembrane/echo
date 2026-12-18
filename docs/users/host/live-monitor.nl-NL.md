---
title: Een zaal live volgen met Monitoren
description: Volg tijdens een live sessie hoe deelnemers scannen, instellen, opnemen en afronden, en zie problemen met verbinding of microfoon vroeg aankomen.
audience: host
generated_by: docs generator
source_hash: sha256:90d003bd9ff25abc2423645564dfdc5ed9ee3d014a19110bc64d4025a3098a1e
---

# Een zaal live volgen met Monitoren

Nemen meerdere tafels of groepen tegelijk op, dan zie je met "Monitoren" (bèta) wie scant, opneemt of vastloopt, zonder rond te lopen en gesprekken te onderbreken. Open "Monitoren" in de zijbalk van het project. Iedereen die de gesprekken van het project kan lezen, kan het openen, waarnemers ook.

![Pagina Monitoren met Live deelnemersstroom en de tegels van Live monitoring](../../assets/screenshots/host-live-monitor.png)

De pagina werkt zichzelf bij. Valt je eigen verbinding weg, dan toont hij "Opnieuw verbinden" en ververst hij elke 5 seconden tot de verbinding terug is.

## 1. Bekijk de stroom terwijl mensen binnenkomen

Bovenaan de pagina telt "Live deelnemersstroom" deelnemers in vijf kolommen:

- "Gescand": heeft de portal geopend en de privacykaart nog niet geaccepteerd.
- "Instellen": heeft de privacykaart geaccepteerd of vult het startformulier in.
- "Opnamepagina": op het opnamescherm, wachtend, gepauzeerd of afwezig.
- "Live": neemt nu op.
- "Voltooid": afgerond, of weggegaan zonder af te ronden.

Klik op een bezoeker in de stroom om "Bezoekersgegevens" te openen en de tijdlijn te zien ("QR gescand", "Voorwaarden geaccepteerd", "Gegevens ingevuld"). Wil je de QR-code nog eens tonen voor laatkomers? Gebruik de kleine QR-code of de knop "Hostgids" in de bovenbalk.

## 2. Bekijk het raster van Live monitoring

Onder de stroom toont "Live monitoring" één tegel per gesprek uit de laatste 30 minuten. Wissel tussen "Op tag" (handig als tafels aan het begin een tag kiezen) en "Op status".

Labels boven het raster tonen de hele zaal in één oogopslag: "# live", "# offline", "# audio gestopt", "# in transcriptie", "# met fouten" en "Ingehaald in ~N min" (een ruwe schatting voor de wachtrij van de transcriptie).

Elke tegel toont de naam van de deelnemer (of "Anonieme deelnemer"), de opgenomen tijd, een statuslabel, een microfoonmeter met vijf streepjes zolang er audio binnenkomt, en icoontjes voor "Zwak netwerk" of "Batterij bijna leeg" als de telefoon dat meldt.

## 3. Reageer vroeg op waarschuwingen

| Signaal op een tegel | Wat het betekent | Wat je doet |
|---|---|---|
| "Er kwam audio binnen, maar dat is gestopt." | De telefoon heeft nog verbinding, maar er kwam 45 seconden geen audio binnen. | Loop er rustig heen en kijk naar hun scherm en microfoon. |
| "Afwezig" | Het scherm is vergrendeld of het browsertabblad is verborgen. De opname pauzeert tot ze terugkomen. | Herinner ze eraan het scherm aan te houden tijdens het praten. |
| "Offline" | Het contact met een telefoon die aan het opnemen was, is weggevallen. | Controleer hun verbinding. De audio blijft tot 7 dagen op hun apparaat bewaard en wordt verstuurd zodra ze weer verbinding hebben. |
| "Fout" | Een recent stuk audio kon niet worden getranscribeerd (de opname zelf is bewaard). | Laat ze afronden. Bekijk het gesprek achteraf of transcribeer het opnieuw. |

## 4. Namen en tags meteen bijwerken

Klik op een tegel om het venster "Gesprek" te openen. Daar kun je:

- De volledige "Tijdlijn" bekijken (van het scannen van de QR-code tot "Laatste audio").
- "Naam deelnemer" en "Tags" aanpassen terwijl de sessie nog vers in je geheugen zit.
- Op "Gesprek openen" drukken om het transcript tot nu toe te lezen, of op "Verwijder" om een verdwaalde testopname weg te halen.

Monitoren toont alleen live gesprekken uit de portal. Geüploade audiobestanden, opnieuw getranscribeerde kopieën en gesproken woorden verschijnen niet op de tegels. De volledige naslag van elk statuslabel en elke statusgroep staat bij [de live monitor](../../features/live-monitor.nl-NL.md).

## Gerelateerd

- [Opnames, uploads en tekst verzamelen](./collecting-conversations.nl-NL.md): deel de QR-code, bereid de zaal voor en vang offline telefoons op.
- [Transcripten bekijken, bewerken en exporteren](./transcripts-and-conversations.nl-NL.md): verbeter en exporteer gesprekken na de sessie.
- [De live monitor](../../features/live-monitor.nl-NL.md): de naslag over deze functie.
- [Opnemen](../../features/recording.nl-NL.md): hoe audio op telefoons wordt bewaard en verstuurd.
