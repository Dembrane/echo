---
title: Opnemen
description: Hoe audio in dembrane komt. Opnemen in het deelnemersportaal, audiobestanden uploaden, de echte limieten, de maanduren van het gratis abonnement en wat er gebeurt bij een slechte verbinding.
audience: all
generated_by: docs generator
source_hash: sha256:54a32a840371d276868108519a5d217e34c43411f9727ce621e0013d70afbf46
---

# Opnemen

Mensen nemen op in het deelnemersportaal, een webpagina die opent in de browser van een telefoon of
laptop. Er is geen account nodig en niets om te installeren. Een host die al opnames heeft, kan in
plaats daarvan audiobestanden uploaden.

## Mensen naar de portal krijgen

Open het "Overzicht" van het project. De kaart "Doe mee" bevat alles wat je uitdeelt:

- de QR-code, met "QR code downloaden" voor een PNG-bestand;
- "Kopieer link" en "Link openen" voor de directe link;
- "Printversies voor het evenement downloaden", dat de hostgids opent met het printvenster van je
  browser.

De hostgids is een instructieblad om te printen, met de QR-code van het project, genummerde stappen
en tips. Je kunt de tekst bewerken, en je wijzigingen gelden voor alle hosts van het project. Print
hem, of zet hem op een scherm met "Volledig scherm". Wil je een pdf, bewaar dan als pdf vanuit het
printvenster.

"Link openen" opent de portal op het apparaat dat je gebruikt, zodat je daar zelf kunt opnemen.

## Hoe opnemen eruitziet

1. De deelnemer opent de link en leest de privacykaart en eventuele uitlegkaarten. Die vult een naam
   in of kiest tags als het project daarom vraagt.
2. Die drukt op "Opname starten" en praat. Een geluidsmeter en een timer laten zien dat er audio
   binnenkomt.
3. "Stop" pauzeert de opname. Een venster "Opname gepauzeerd" biedt "Hervatten" en "Afronden".
4. "Afronden" beëindigt het gesprek en opent de bedankpagina.

Elk scherm staat beschreven bij [het deelnemersportaal](./portal-and-participant-experience.nl-NL.md).

## Hoe audio wordt verstuurd

De portal neemt op in stukken van 30 seconden en verstuurt elk stuk zodra het compleet is. Tijdens
het opnemen wordt ruwe audio ook lokaal op het apparaat bewaard (in een IndexedDB-outbox), elke
seconde, samen met het deelnemerstoken voor elk stuk.

Valt de verbinding weg, gaat het tabblad dicht of herstart de telefoon, dan blijven niet-verstuurde
stukken tot 7 dagen op het apparaat staan en worden ze automatisch geüpload zodra de deelnemer weer
online is.

Drie dingen om deelnemers te vertellen:

- Houd het scherm aan tijdens het praten. Een vergrendelde telefoon zet de microfoon uit. De portal
  vraagt de browser het scherm aan te houden, maar batterijbesparing kan dat tegenhouden, dus vraag
  mensen die uit te zetten.
- Valt de verbinding weg, ga dan door. De portal toont "Je lijkt offline te zijn, maar ga gerust
  door: je audio wordt op dit apparaat opgeslagen" en houdt niet-verstuurde delen bij met
  "Wachten op verbinding: X van Y delen verzonden".
- Gebruik een gewone browser. In de app van LinkedIn, Instagram of Facebook werkt de microfoon
  misschien niet. De portal toont dan een melding met de knop "Kopieer link".

Een gesprek dat 5 minuten geen nieuwe audio krijgt, wordt vanzelf afgerond. Komt er later toch meer
audio binnen, dan gaat het gesprek weer open en wordt het opnieuw samengevat.

## De microfoontest

Er is geen microfooncheck voor het opnemen. De test zit in "Instellingen" van de portal, het
tandwielicoon bovenaan. Die toont de gekozen microfoon, laat de deelnemer een andere kiezen en
toont het live geluidsniveau. Hetzelfde venster opent vanzelf als de microfoon 8 seconden een vlak
signaal geeft.

Van microfoon wisselen tijdens een opname bewaart de audio tot dan en start de opname opnieuw.

## Als de verbinding slecht is

- Voor het opnemen controleert de portal of hij audio kan opslaan. Lukt dat niet, dan zegt een
  venster "Verbindingsprobleem" dat de audio niet wordt opgeslagen, en blijft "Opname starten" uit
  tot "Opnieuw verbinden" lukt. Dit gebeurt als een VPN of een firewall de verbinding blokkeert. Zet
  de VPN uit of wissel van netwerk, bijvoorbeeld naar een mobiele hotspot.
- Valt tijdens het opnemen de verbinding ongeveer 6 seconden weg, dan verandert de geluidsmeter van
  kleur en toont de portal "Je lijkt offline te zijn, maar ga gerust door: je audio wordt op dit
  apparaat opgeslagen". Niet-verstuurde audio blijft tot 7 dagen in de outbox van het apparaat en
  wordt automatisch geüpload als de verbinding terug is ("Wachten op verbinding: X van Y delen
  verzonden").
- Geeft de microfoon geen audio meer, meestal omdat de telefoon vergrendelde of een oproep
  binnenkreeg, dan speelt de portal een waarschuwingsgeluid en toont "Opname onderbroken".
  "Opnieuw verbinden" laadt de pagina opnieuw. Alles wat al op het apparaat is bewaard of naar
  dembrane is verstuurd, blijft bewaard.

## Typen in plaats van praten

Het teksticoon op het opnamescherm schakelt over naar een tekstvak. Gesproken en getypte stukken
kunnen in één gesprek door elkaar. Getypte tekst hoeft niet te worden getranscribeerd: die is het
transcript.

## Audiobestanden uploaden

Gebruik "Uploaden" op de pagina "Gesprekken" of "Audio uploaden" op het "Overzicht".

| Limiet | Waarde |
|---|---|
| Formaten | MP3, WAV, OGG, WEBM, M4A, QTA (Apple Dictafoon), MP4, AAC, FLAC, OPUS |
| Bestandsgrootte | Minstens 5 kB, hooguit 200 MB |
| Bestanden per upload | Tot 10 |

Elk bestand wordt een eigen gesprek, genoemd naar het bestand. Je kunt de naam voor het uploaden
wijzigen. Bestanden worden niet samengevoegd. Een geüpload gesprek wordt meteen getranscribeerd en
samengevat, krijgt een label "Uploaden", en verschijnt niet op de [monitor](./live-monitor.nl-NL.md).

Uploaden neemt alleen audio aan. Er is geen upload voor documenten, transcripten of tekstbestanden.
Waarnemers kunnen niet uploaden.

## De uren van het gratis abonnement

Een account op het gratis abonnement krijgt 5 uur audio per maand, gedeeld door al zijn
werkruimtes. Eén gesprek kan maximaal 1 uur duren. De maand begint op de 1e (UTC). Verwijderde
gesprekken tellen mee. Betaalde abonnementen hebben geen limiet op uren.

- Maar één project in het account neemt opnames aan. Andere projecten tonen "Opnames zijn
  gepauzeerd voor dit project met het Free-abonnement. Nieuwe opnames gaan naar {name}." en
  "Gebruik dit project voor opnames" wisselt dat.
- Bij 1 uur stopt de portal de opname en toont "Dat was het": "Dit gesprek heeft de maximale
  lengte bereikt. Alles wat je hebt opgenomen is opgeslagen."
- Raken de uren van de maand op tijdens een opname, dan toont de portal "De opname is voorlopig
  gestopt. Alles wat je hebt opgenomen is opgeslagen."
- Een portal zonder uren, of van een project dat geen opnames aanneemt, toont "Dit project
  accepteert op dit moment geen opnames." Die noemt nooit abonnementen. Een portal voor getypte
  tekst werkt nog tot het maandtegoed op is. Daarna wordt een nieuw getypt gesprek, of meer tekst
  in een afgerond gesprek, geweigerd met "Dit project neemt op dit moment geen reacties aan." Tekst
  die wordt getypt terwijl een gesprek loopt, krijgt dezelfde korte speling als een opname. Een
  afgerond gesprek dat via de link opnieuw wordt geopend, neemt ook geen audio meer aan.
- Uploaden controleert eerst de lengte van elk bestand: "Dit bestand is {file} lang. Je hebt deze
  maand nog {left} aan opnames over."
- Alles wat is opgenomen, wordt zoals altijd getranscribeerd en samengevat. Geen enkel gesprek
  wordt geblokkeerd.

Opnemen stopt ook als het maandtegoed voor taalmodellen van het account op is, omdat transcriptie
hetzelfde maandtegoed gebruikt. Het ziet er hetzelfde uit als wanneer de uren op zijn:

- Een opname die loopt, stopt met "De opname is voorlopig gestopt. Alles wat je hebt opgenomen is
  opgeslagen." Audio die al is verstuurd, blijft bewaard en wordt getranscribeerd.
- Nieuwe opnames krijgen "Dit project accepteert op dit moment geen opnames." en uploads worden
  geweigerd, tot de 1e.
- Verifiëren en Verkennen tonen "Nu niet beschikbaar". De portal noemt nooit abonnementen.

Zie [abonnementen en facturatie](./tiers-and-billing.nl-NL.md).

## De iOS-app

dembrane Go, de iOS-app, kan niet inloggen op de huidige versie van dembrane. Neem in plaats
daarvan op via de portal in de browser van een telefoon.

## Gerelateerd

- [Het deelnemersportaal](./portal-and-participant-experience.nl-NL.md): elk scherm dat een deelnemer
  ziet.
- [De portaalbewerker](./portal-editor.nl-NL.md): wat de portal vraagt en toont.
- [De live monitor](./live-monitor.nl-NL.md): een sessie volgen terwijl die loopt.
- [Transcriptie](./transcription.nl-NL.md): wat er daarna met de audio gebeurt.
- [Gesprekken verzamelen](../users/host/collecting-conversations.nl-NL.md): een sessie runnen als host.
- [Je gesprek opnemen](../users/participant/recording-your-conversation.nl-NL.md): dezelfde stappen,
  geschreven voor deelnemers.
