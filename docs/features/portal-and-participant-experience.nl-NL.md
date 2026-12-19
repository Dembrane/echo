---
title: Het deelnemersportaal
description: De pagina waarop mensen opnemen, scherm voor scherm. De startkaarten en de privacykaart, opnemen, typen, Verkennen en Verifiëren, de bedankpagina en de rapportpagina.
audience: participant
generated_by: docs generator
source_hash: sha256:cb0aa2f6e37e4e8c13c4821455a40ae8f01394d7786145645b2b141675f75916
---

# Het deelnemersportaal

De portal is de webpagina waarop mensen opnemen. Ze openen hem via de link of QR-code van de host,
in de browser van een telefoon of laptop. Er is geen account nodig en niets om te installeren.

Wat de portal vraagt en toont, stelt de host in met de [portaalbewerker](./portal-editor.nl-NL.md).

## Welk portaal staat open?

Zie je "Afspeellijst" in de bewerker, volg dan het [stappenplan](../users/host/portal-walkthrough.nl-NL.md).
Met "Volgende vraag" gaan deelnemers door de vragen van de host en de vervolgvragen.
Ze kunnen ook terug. Staat Verifiëren aan, dan kunnen ze na de laatste vraag gekoppelde
antwoorden, een titel, een samenvatting en losse punten controleren. "Opname afronden"
opent het overzicht. De host kan een kaart en een uitnodiging voor een eigen project toevoegen.

De opnameknoppen, wachttijden en afronding hieronder gelden voor het oorspronkelijke portaal.
Bestaande projecten houden dat totdat een host de upgrade bevestigt.

## Taal

De portal opent in de taal van het project, omdat de link en de QR-code die meedragen. In de portal
zelf is geen taalkiezer.

De interface ondersteunt acht talen: Engels, Nederlands, Duits, Frans, Spaans, Italiaans, Oekraïens
en Tsjechisch. Uitlegkaarten en privacykaarten zijn vertaald in de eerste zes. Portals in het
Oekraïens en Tsjechisch tonen die kaarten in het Engels.

## 1. Begin

De deelnemer loopt eerst door kaarten, met één druk op de knop per kaart. De host kiest hoeveel met
"Uitlegkaarten" in de [portaalbewerker](./portal-editor.nl-NL.md):

| Uitleg | Kaarten |
|---|---|
| Geen (de standaard) | Alleen de privacykaart |
| "Basis" | Zes korte kaarten over dembrane en hoe je meedoet, dan de privacykaart |
| "Geavanceerd" | De basiskaarten, de privacykaart, dan drie tips: beperk achtergrondgeluid, gebruik een sterke internetverbinding, vergrendel je apparaat niet |

De privacykaart hangt af van de rechtsgrondslag van het project:

| Rechtsgrondslag | Wat de deelnemer ziet |
|---|---|
| "Door client beheerd" | Een kaart die zegt dat de organisator verantwoordelijk is voor hoe de gegevens worden gebruikt, en dat dembrane het gesprek namens hen verwerkt. Eén knop, "Ik begrijp het". |
| "Toestemming" | Dezelfde kaart met een vinkje, "Ik geef toestemming voor het opnemen en verwerken van mijn gesprek.", en een link "Lees het privacybeleid van de organisator". De deelnemer kan niet verder zonder het vinkje. |
| "dembrane events" | Een kaart die zegt dat dembrane het gesprek opneemt en analyseert op basis van gerechtvaardigd belang, met een link "Lees het volledige privacybeleid". |

De laatste kaart is het startformulier, "Klaar om te beginnen?". Het toont een naamveld
("Sessienaam") als de host om een naam vraagt, en een lijst "Tags" als het project tags heeft.
Vraagt het project om geen van beide, dan slaat de portal het formulier over en begint vanzelf.

Er is onderweg geen microfooncheck en geen taalkeuze.

Wordt de portal geopend in de app van LinkedIn, Instagram of Facebook, dan toont hij een melding
dat de microfoon daar misschien niet werkt, met een knop "Kopieer link" om de pagina in een gewone
browser te openen.

## 2. Opnemen

Het opnamescherm toont de titel en tekst van de host, een knop "Opname starten" en een teksticoon.

- "Opname starten" begint de opname. Een live geluidsmeter en een timer laten zien dat er audio
  binnenkomt.
- "Stop" pauzeert. Een venster "Opname gepauzeerd" biedt "Hervatten", "Afronden" en "Overschakelen
  naar tekstinvoer".
- Het teksticoon opent een tekstvak met "Stuur in". Gesproken en getypte antwoorden kunnen in één
  gesprek door elkaar.
- "Bekijk je reacties" toont de eigen stukken van de deelnemer als tekst. Elk heeft "Verwijder".
- "Instellingen", het tandwielicoon bovenaan, bevat de microfoontest: de gekozen microfoon, een
  lijst om een andere te kiezen, en het live geluidsniveau. Die opent vanzelf als de microfoon 8
  seconden een vlak signaal geeft.
- "Voltooien" beëindigt het gesprek, zodra er minstens één antwoord is.

Het scherm moet aan blijven: een vergrendeld scherm neemt niet op. In een geanonimiseerd project
zegt het scherm ook dat het transcript wordt geanonimiseerd en dat de host niet naar de opname kan
luisteren.

Wat er gebeurt bij een slechte verbinding, staat bij [opnemen](./recording.nl-NL.md).

## 3. Verkennen en Verifiëren

Zet de host "Verkennen" of "Verifiëren" aan (allebei bèta), dan kunnen deelnemers ze tijdens een
opname openen na 60 seconden audio:

- "Verkennen" geeft meteen een antwoord van dembrane om de groep dieper te laten gaan. Een taalmodel
  schrijft het op basis van het gesprek tot nu toe en de context van het project in
  "[Projectbriefing](./project-brief.nl-NL.md)". De opname loopt door.
- "Verifiëren" schrijft een resultaat over een onderwerp dat de deelnemer kiest, bijvoorbeeld
  "Tafelcheck", met de kernbegrippen van het project uit
  "[Projectbriefing](./project-brief.nl-NL.md)". Ze lezen het, bespreken wat er moet veranderen, kiezen
  "Aanpassen" om het te laten herschrijven op basis van wat er sindsdien is gezegd, en kiezen
  "Goedkeuren" als het klopt. De host ziet alleen goedgekeurde resultaten.

Na gebruik rust elke kaart 2 minuten.

## 4. Afronden

De bedankpagina toont de eigen tekst van de host, of "Dank je wel voor je deelname!". Die biedt
"QR-code tonen" en "Neem nog een gesprek op".

Vraagt de host om een e-mailadres, dan heeft de pagina een aanmelding, "Wil je op de hoogte
blijven?", waar de deelnemer een of meer adressen kan toevoegen.

Tenzij de host het uitzette, eindigt de pagina met een kaart, "Ook dembrane inzetten?", die naar de
website van dembrane linkt. Uitzetten vraagt een betaald abonnement.

## De rapportpagina

De portal heeft een rapportpagina die het nieuwste gepubliceerde rapport van het project toont. Die
is voor elke bezoeker hetzelfde: het is geen samenvatting van het eigen gesprek van één deelnemer.
Zolang er geen rapport is gepubliceerd, staat er "Dit rapport is nog niet beschikbaar." Zie
[rapporten](./reports.nl-NL.md).

## De portal doorgeven

"Portal delen", het QR-icoon bovenaan, toont een QR-code op het hele scherm ("Scan om een nieuwe
portalsessie te starten") met "Kopieer link", "WhatsApp" en "E-mail". De link die zo wordt
doorgegeven, bevat de eigen gegevens van de deelnemer niet.

## Links die dingen invullen

Een host kan parameters aan de portallink toevoegen:

| Parameter | Effect |
|---|---|
| `participant_name`, `title` of `name` | Vult de naam in |
| `participant_email` of `email` | Wordt meegestuurd met het gesprek |
| `tags` | Tags die vooraf worden geselecteerd, gescheiden door komma's |
| `mode=text` of `mode=audio` | Opent het tekstscherm of het opnamescherm |
| `feedback` | Opent het tekstscherm met deze tekst ingevuld |
| `skipOnboarding=1` | Slaat elke kaart over, ook de privacykaart |

> [!WARNING]
> `skipOnboarding=1` slaat ook de privacykaart en het vinkje voor toestemming over. Gebruik het
> alleen als je deelnemers de privacyinformatie op een andere manier geeft.

## Gerelateerd

- [De portaalbewerker](./portal-editor.nl-NL.md): waar de host dit allemaal instelt.
- [Opnemen](./recording.nl-NL.md): hoe audio wordt verstuurd, en wat er gebeurt als dat misgaat.
- [Wat je kunt verwachten](../users/participant/what-to-expect.nl-NL.md) en
  [je gesprek opnemen](../users/participant/recording-your-conversation.nl-NL.md): dezelfde stappen,
  geschreven voor deelnemers.
- [Verdiepen en verifiëren](../users/participant/refining-and-verifying.nl-NL.md): Verkennen en
  Verifiëren vanuit de deelnemer bekeken.
- [Jouw privacy en jouw gegevens](../users/participant/your-privacy-and-data.nl-NL.md) en
  [jouw rapport](../users/participant/your-report.nl-NL.md).
