---
title: Klantaccounts
description: Hoe dembrane-medewerkers in de staffconsole een klantaccount runnen, van een demo bouwen en een offerte sturen tot taken, vragen en de factuur.
audience: staff
generated_by: docs generator
source_hash: sha256:15acab0f86ec78aad194cadbc9a0404c2118fbbfab689214c680e85bd2ef646a
---

# Klantaccounts

"Accounts" in de [staffconsole](./admin-panel-overview.nl-NL.md) bevat de commerciële kant van elke
klant: de demo, de offerte, de documenten die ze ondertekenen, de taken die je ze geeft en de vragen
die ze stellen. Wat je verstuurt, verschijnt voor de eigenaren, beheerders en leden met facturering
van de organisatie onder "Taken" en "Documenten".

## Een account vinden

- Zoek met "Zoek op naam of e-mail van een lid".
- Filter met "Alles", prospects, klanten, "Vertrokken" of "Geen account".
- Elke rij telt wat er openstaat: open taken, wat op ons wacht, wat niet is ondertekend, wat te
  laat is, en "Vragen".
- "Demo's" boven de lijst toont de demo's die jou nog nodig hebben: "wordt gebouwd", "klaar om te
  publiceren" of "mislukt".

Kies een rij om de accountkaart te openen.

## De accountkaart

| Deel | Waar het voor is |
|---|---|
| Balk "All support tickets" | Bovenaan de kaart, toont de aantallen open en totale tickets van de organisatie (`All support tickets: X open · Y total`) en linkt direct naar `/admin/support`, gefilterd op die organisatie. |
| "Documenten" | Offertes, overeenkomsten en facturen. "Offerte versturen" en "Pdf uploaden" beginnen een nieuwe. |
| "Taken" | Wat de klant nog moet doen, en de antwoorden. |
| "Vragen" | Vragen van de klant over het account, en je antwoorden. Die verschijnen ook in de [supportinbox](./support-tickets.nl-NL.md), naast alle andere tickets van de organisatie. |
| "Supporttoegang" | Elke werkruimte van de organisatie, met de toegang die je daar hebt ("Geen toegang", "Verzoek verstuurd", "Lezen staat aan", "Alleen lezen", "Kan bewerken" of "Democoncept") en de volgende stap: "Toegang vragen", "Meelezen" of "Open". Zie [supporttoegang](./support-access.nl-NL.md). |
| "Fase" | Prospect, "Klant" of "Vertrokken". Een prospect wordt klant als die een offerte ondertekent. |
| "Behoefteformulier en demo" | Het behoefteformulier van de klant (kenmerk, e-mail, geplande call, antwoorden) en de link naar de demo. |
| "Factuurgegevens" | Wat de klant invulde voor de facturen. Je leest het, en je kunt wijzigen hoe facturen worden bezorgd. |
| "Tijdlijn" | Elke gebeurtenis op het account, gemarkeerd als "Klant", "Medewerker" of "Systeem". |

Een organisatie die zichzelf aanmeldde, toont dat ze nog geen account heeft. Kies de "Fase" en de
taal, en zet het account aan. Daarna kun je offertes en taken versturen.

Een klant die een betaald abonnement wil, gaat vanuit het dashboard naar de prijscalculator op
dembrane.com, en kan daar een call plannen. Wat die invult, wordt bewaard met het e-mailadres, de
werkruimte en de organisatie van het account. Er is geen upgradeverzoek dat jij moet goedkeuren.

## Een demo bouwen

1. Kies in de lijst met accounts "Nieuwe demo".
2. Vul "Organisatienaam", "Website" en "Briefing" in. De briefing is "Wat ze van wie willen horen,
   en waarom nu." "Voorbeeld van een evenement of klant" is optioneel.
3. Kies de "Taal van de demo" en vul "Naam contactpersoon" en "E-mail contactpersoon" in.
4. Beslis over "Laat ze inloggen met een e-mailcode" en over "Offerte klaarzetten". Die tweede zet
   een conceptofferte op hun account, die je na de demo verstuurt.
5. Kies "Demo bouwen".

De bouw loopt door "Website", "Onderzoek", "Corpus", "Vullen", "Extractie" en "Concept klaar".
Mislukt een stap, kies dan "Opnieuw proberen". Een bouw die een half uur geen voortgang maakte, is
gestopt: de pagina toont de stap waarin die stopte dan als mislukt, met de uitleg dat de bouw stopte
voordat die stap klaar was en dat opnieuw proberen vanaf die stap verdergaat. Zegt de pagina "Het
concept is klaar. Controleer het en publiceer.", open dan het concept om door de demo te lopen, en
kies "Publiceren".

- De gesprekken in een demo zijn verzonnen.
- Het concept openen toont de presentatie zoals de openbare link die zal tonen, onder een balk die
  zegt dat het een concept is en nog niet openbaar. Alleen staff kan het openen, en elke keer wordt
  in de tijdlijn van het account vastgelegd.
- De bouw maakt de organisatie van de prospect aan, met je contactpersoon als beheerder. Er bereikt
  ze niets tot je publiceert.
- De bouw maakt jou, de medewerker die hem startte, beheerder van de werkruimte van de demo (niet van
  de organisatie), zodat het concept in je eigen lijst met werkruimtes staat voordat je publiceert.
  Alleen een account op @dembrane.com wordt toegevoegd, en alleen jij: een accountmanager die de
  demo niet startte, niet. Ben je zelf de contactpersoon van de demo, dan word je niet bij de bouw
  toegevoegd: je krijgt je plek bij het publiceren, zoals elke contactpersoon. Na het publiceren
  blijf je in de werkruimte, in de ledenlijst zoals iedereen, en de beheerders kunnen je
  verwijderen. Je neemt er geen plek in. Bij demo's die voor deze wijziging zijn gebouwd, is de
  bouwer op dezelfde manier toegevoegd, onder dezelfde regels.
- Buiten de organisatie van de klant toont het dashboard je daar als "Extern". Je kunt het
  demoproject openen, het in de portaalbewerker aanpassen en de briefing bewerken. Je kunt de
  instellingen van de werkruimte niet openen, geen nieuw project of kopie maken, geen project
  vastzetten en geen gesprek verwijderen.
- "Publiceren" zet de openbare demolink live. Staat "Stuur de uitnodiging om in te loggen" aan, dan
  krijgt de contactpersoon de e-mail "Je dembrane-account voor {org_name}" en logt die in met een
  code. Staat het uit, dan zegt de pagina dat er geen e-mail is verstuurd en dat je de demolink zelf
  moet delen.
- Een contactpersoon die je uitnodigt om in te loggen, komt ook als beheerder in de werkruimte van
  de demo, "dembrane demo", en het demoproject is vastgezet op de kaart van die werkruimte. Elke
  keer dat die inlogt, toont de organisatiepagina de werkruimte met de demo op één klik afstand,
  ook nadat de stap om de demo te bekijken onder "Aan de slag" is afgerond.
- "Publicatie intrekken" bij een gepubliceerde demo haalt de openbare link offline en maakt de demo
  weer een concept. Publiceer je opnieuw, dan is dezelfde link live, en krijgt een contactpersoon
  die de uitnodiging al heeft geen tweede e-mail.

### Een demo voor iemand die dembrane al gebruikt

Zodra je het e-mailadres van de contactpersoon typt, controleert het formulier het. "Nieuw bij
dembrane. Er komt een nieuwe organisatie." betekent dat die geen account heeft, en de demo gaat zoals
hierboven. Heeft die er wel een, dan toont het formulier de organisaties van die persoon onder "Waar
de demo komt te staan", naast "Een nieuwe organisatie", en kiest het de eerste van hun eigen
organisaties.

- Kies je een van hun organisaties, dan krijgt de demo daar een eigen werkruimte, genoemd naar de
  "Organisatienaam" die je typte (bijvoorbeeld "Gemeente Rivierstad"), met het demoproject erop
  vastgezet. Er wordt geen organisatie aangemaakt, er komen geen stappen onder "Aan de slag" bij, en
  de accountmanager, de fase, de factuurgegevens en de rol van de contactpersoon in de organisatie
  blijven zoals ze zijn. "Offerte klaarzetten" wordt niet aangeboden: verstuur in plaats daarvan een
  offerte vanaf de accountkaart.
- Kies je "Een nieuwe organisatie", dan gaat alles zoals hierboven, de e-mail "Je dembrane-account
  voor {org_name}" inbegrepen.
- Is er al een demo voor dat e-mailadres of die naam, of een organisatie met die naam waar de
  contactpersoon niet in zit, dan zegt het formulier dat, met een link ernaartoe ("Open het
  account"). Het houdt je nooit tegen om te bouwen.
- Terwijl de demo wordt gebouwd en zolang die een concept is, ziet niemand in die organisatie de
  werkruimte of het project, ook de eigenaar niet, en krijgt niemand er een e-mail of melding over.
  Jij wel: de bouw maakte je beheerder, dus die staat in je eigen lijst met werkruimtes en het
  demoproject opent voor jou, zoals hierboven. Supporttoegang ertoe kan niet worden aangevraagd.
- Staat "Mail ze de demo" aan, dan voegt publiceren de contactpersoon als beheerder toe aan de
  werkruimte, opent het de werkruimte voor de organisatie zoals elke nieuwe werkruimte, en stuurt het
  "Je demo staat klaar: {demo_name}" in hun eigen taal, met een knop die het demoproject opent (ze
  loggen eerst in als ze zijn uitgelogd). De pagina zegt dan dat de contactpersoon de e-mail met de
  link naar de demo heeft.
- Staat het uit, dan zet publiceren alleen de openbare link live. De werkruimte blijft verborgen en
  de contactpersoon krijgt niets; deel de link zelf.
- De werkruimte van de demo neemt geen plekken in, voor of na het publiceren: de contactpersoon en
  jij voegen niets toe aan de rekening van de organisatie, en wie daar al een plek heeft, houdt die
  ene plek.
- Een account op @dembrane.com in de werkruimte van een klant neemt geen plek in op dat account,
  tenzij het lid is van de organisatie van de klant: dat geldt voor jou in de werkruimte van een
  demo en voor iedereen bij dembrane die een klant aan een werkruimte toevoegt om te helpen.
- Is de contactpersoon uit de organisatie vertrokken, of is de organisatie verwijderd, voordat de
  bouw bij "Vullen" was, dan mislukt die stap en zegt waarom. Los het op en kies "Opnieuw proberen",
  of begin een nieuwe demo. Publiceren met de e-mail aan controleert hetzelfde opnieuw: is een van
  beide sindsdien veranderd, dan wordt er niets gepubliceerd en zegt de pagina waarom. Publiceren
  met de e-mail uit werkt nog wel.
- Een concept dat nooit is gepubliceerd, of gepubliceerd met de e-mail uit, houdt de werkruimte
  verborgen voor de organisatie. Er is nog geen knop om het weg te gooien. Jij blijft de enige
  beheerder en kunt niet vertrekken; niemand in de organisatie kan het zien om jou te verwijderen.
  Wordt een organisatie verwijderd, dan gaat de verborgen werkruimte van de demo mee: die hoort niet
  bij de werkruimtes die de klant eerst moet legen en verwijderen, en die had de klant ook niet
  kunnen zien.

## Een offerte versturen

1. Kies op de accountkaart "Offerte versturen".
2. Kies het "Sjabloon" ("Abonnement", "Evenement" of "Maatwerk") en de taal (Engels of Nederlands).
3. Voeg de regels toe: omschrijving, "Opsomming", "Aantal", prijs per stuk (EUR) en "Btw %".
4. Kies "Concept opslaan" om eerst de pdf te bekijken, of "Offerte versturen".

Een concept is alleen van jou: alleen staff ziet het, en bij het versturen krijgt het de datum van
die dag en is het 14 dagen geldig. Open het met "Bekijken en versturen", bewerk het met "Wijzigen",
en verstuur het met "Offerte versturen".

Wat versturen doet:

- De offerte is 14 dagen geldig. Daarna kan die niet meer worden ondertekend.
- Die legt de versies vast van de voorwaarden, de SLA en de DPA die die dag golden. Een offerte voor
  een evenement heeft geen SLA.
- Elke eigenaar, beheerder en elk lid met facturering van de organisatie krijgt de e-mail "Je offerte
  van dembrane staat klaar om te ondertekenen".
- De klant krijgt de taken: "Laat ons weten wie de offerte ondertekent", "Offerte bekijken en
  ondertekenen", de verwerkersovereenkomst ondertekenen en "Vul factuurgegevens in". De laatste gaat
  open nadat ze ondertekenen.
- Stappen onder "Aan de slag" die de prospect nog niet deed, worden ingetrokken.

Een verstuurde offerte kan niet worden gewijzigd. Kies "Intrekken" en verstuur een nieuwe. Een
ondertekend document kan niet worden ingetrokken. Is het ondertekend, dan geeft "Ondertekende pdf
openen" je de kopie met de handtekening en de auditpagina.

## Een ander document versturen

1. Kies op de accountkaart "Pdf uploaden". Het bestand mag hooguit 10 MB zijn.
2. Geef het een titel, kies "Document" of "DPA", en kies de taal.
3. Laat "Moet ondertekend worden" uit om het meteen te versturen, om te lezen ("Uploaden en
   versturen"). Zet het aan om eerst de velden te plaatsen ("Uploaden en velden plaatsen").

Kies in de veldeditor "Veld toevoegen" en kies de soort: "Handtekening", "Paraaf", naam, functie,
datum, "Tekst" of "Vinkje". Sleep een veld om het te verplaatsen en trek aan de hoek om het groter
of kleiner te maken. Het document heeft een naamveld en een handtekeningveld nodig voordat "Ter
ondertekening versturen" werkt. Na het versturen liggen de velden vast.

## Een taak geven

1. Kies op de accountkaart "Nieuwe taak".
2. Vul de titel in en, als je wilt, "Wat we vragen".
3. Kies onder "De klant antwoordt met" voor "Een tekstantwoord" of "Een bestand".
4. Wil je de taak tegenhouden tot een document is ondertekend, kies dat document dan onder "Opent na
   ondertekening".
5. Kies "Taak aanmaken".

Antwoordt de klant, dan staat de taak op "Wacht op dembrane". Kies "Goedkeuren", of "Terugsturen" en
schrijf "Wat er moet veranderen". "Intrekken" haalt een taak terug die je niet meer nodig hebt.

## Een vraag beantwoorden

Een vraag van een klant komt onder "Vragen". Schrijf je antwoord en kies "Antwoorden", of beantwoord
en sluit als het is afgehandeld. De klant leest het op de eigen pagina. "Nieuw bericht" begint een
gesprek vanaf jouw kant.

## Wat de klant per e-mail krijgt

| Onderwerp | Wanneer |
|---|---|
| "Je dembrane-account voor {org_name}" | Je publiceert een demo met de uitnodiging om in te loggen aan. |
| "Je demo staat klaar: {demo_name}" | Je publiceert een demo in een organisatie waarin ze al werken, met "Mail ze de demo" aan. |
| "Je offerte van dembrane staat klaar om te ondertekenen" | Je verstuurt een offerte. |
| "Nog open voor {org_name}: {task_title}" | Je kiest "Herinneren" bij een taak en verstuurt het. |
| "{document_title} is ingetrokken" | Je kiest "De klant mailen" bij een ingetrokken document en verstuurt het. |

De laatste twee gaan nooit vanzelf uit. Je ziet eerst een voorbeeld en kunt "Je eigen regel
(optioneel)" toevoegen. Een openstaande taak herinnert de klant niet vanzelf: de klant krijgt geen
automatische herinnering, en na zeven dagen krijgt de accountmanager de vraag om contact op te
nemen.

## De factuur

Is een offerte met een bedrag ondertekend, zijn de factuurgegevens compleet en, waar de DPA een
eigen document is, is die DPA ook ondertekend, dan wordt dembrane één keer gevraagd de factuur te
sturen. De volgorde van die drie maakt niet uit. Een offerte waarvan de ondertekenaar samen met de
offerte akkoord ging met de DPA, wacht niet op een tweede handtekening. De "Tijdlijn" toont "Klaar om
te factureren".

Tot die tijd zegt "Documenten" waar de offerte nog op wacht, bijvoorbeeld "Factuur wacht op de
ondertekende DPA", en de "Tijdlijn" zegt hetzelfde elke keer dat het antwoord verandert.

Het boekhoudsysteem van dembrane maakt en verstuurt de factuur. Een kopie met de pdf verschijnt
daarna onder "Documenten", voor jou en voor de klant.

Een klant die "Op een andere manier" koos, krijgt geen factuur per e-mail of via Peppol. Wat die
schreef, komt als vraag binnen onder "Vragen", en de "Factuurgegevens" zeggen dat elke factuur met de
hand moet worden verstuurd. Spreek daar met de klant de manier af. Dezelfde kaart zegt het als een
klant in de EU geen btw-nummer heeft.

Een offerte ondertekenen verandert het niveau van de klant niet. Stel dat in onder
[abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md).

## Gerelateerd

- [Supporttickets](./support-tickets.nl-NL.md): alle supporttickets van een organisatie afhandelen in `/admin/support`.
- [Offertes en facturen](../../features/offers-and-invoices.nl-NL.md): ondertekenen, taken, factuurgegevens en betalen, vanuit de klant bekeken.
- [Abonnementen en kortingen](./discounts-trials-and-tiers.nl-NL.md): het niveau instellen na een offerte.
- [Beheerde facturatie](./managed-and-offline-billing.nl-NL.md): accounts die per factuur betalen.
- [De staffconsole](./admin-panel-overview.nl-NL.md): waar "Accounts" staat.
