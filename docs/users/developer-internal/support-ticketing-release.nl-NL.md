---
title: Supporttickets uitbrengen
description: De releasechecklist voor supporttickets. Volgorde van de deploy, de migraties die alleen toevoegen, de configuratie om voor de tag in te stellen, hoe de vorige release blijft werken tijdens de uitrol, hoe je terugdraait, de controles op staging en na de deploy, en de contract-stap in de volgende release.
audience: developer-internal
generated_by: docs generator
source_hash: sha256:b20747152615b1810af0c2bfe7ace8e27de05fa709e99adcf7f90557ad3935ad
---

# Supporttickets uitbrengen

Supporttickets komen uit in twee releases. De eerste voegt alleen toe: nieuwe kolommen, indexen en views. De vorige release blijft al die tijd werken tegen dezelfde database. De release daarna haalt weg wat de vorige release nodig had. Deze pagina is de checklist voor beide.

## Wat de eerste release bevat

| Migratie | Wat die doet |
|---|---|
| `0060_expand_support_ticket` | Hernoemt `account_ticket` en `account_ticket_message` naar `support_ticket` en `support_ticket_message`, voegt de supportkolommen toe, en laat bijwerkbare views achter met de namen `account_ticket` en `account_ticket_message` |
| `0061_expand_support_ticket_forwarded_at` | Voegt `forwarded_at` toe. Bestaande tickets tellen als doorgestuurd |
| `0062_expand_support_ticket_version` | Voegt `version` en de lijstindexen toe |
| `0063_expand_support_ticket_requester_seen_at` | Voegt `requester_seen_at` toe, dat vastlegt wanneer de aanvrager een ticket voor het laatst opende. Bestaande tickets tellen als gezien op het moment dat die draait, zodat geen eerder antwoord als ongelezen verschijnt |
| `0067_expand_support_access_offer` | Voegt `support_access_until` toe: tot wanneer het aanbod van een ticket medewerkers in de werkruimte laat. Bestaande tickets bieden niets aan |

Dezelfde `migrate` draait ook `0064` tot en met `0066` (conversation landscape, toestemming bij gesprekken en poorten voor delen), uit ander werk dat sinds v3.7.0 is samengevoegd. Die drie voegen ook alleen toe.

Alle vijf de supportmigraties voegen alleen toe. Geen enkele gooit een tabel of kolom weg, dus geen enkele heeft vooraf een archief nodig.

0062 maakt de indexen zonder `CONCURRENTLY`. Op dat moment bevat `support_ticket` alleen de vroegere vragen over accounts, hooguit duizenden rijen, dus elke index bouwt snel en blokkeert schrijven naar de tabel maar kort.

0063 zet een stempel op elk bestaand ticket in één `UPDATE`. Bij die grootte houdt die de rijvergrendelingen ook maar kort vast. Opnieuw gedraaid verandert die niets.

Er wordt niets geïmporteerd. `support_request` is waar de vorige release meldingen uit Feedback geven, de assistent en de MCP-tool voor meldingen bewaarde. De verzoeken die er al in staan, blijven daar en worden beantwoord waar ze nu zijn. Een verzoek dat de oude worker al naar sam doorstuurde, heeft `forwarded_at`, dus dat wordt nooit een ticket, niet tijdens de uitrol en niet daarna. Het blijft alleen in `support_request`. Alleen de verzoeken die oude pods tijdens de uitrol schrijven, worden tickets, via het wegwerken in [Zolang oude pods nog draaien](#zolang-oude-pods-nog-draaien).

## Configuratie om voor de tag in te stellen

`SUPPORT_DEFAULT_ASSIGNEE_EMAIL` is nieuw. Elk nieuw ticket gaat naar de actieve medewerker met dat e-mailadres, die er een melding voor krijgt maar geen e-mail; niet ingesteld, of geen actieve medewerker, dan blijven nieuwe tickets niet toegewezen. echo-gitops stelt het in voor de API en de worker in `prod-v3` (`helm/dembrane-web/values-prod.yaml`).

Een antwoord van een klant op een ticket dat aan niemand is toegewezen, gaat naar sam als `echo_support_unassigned_reply_v1`, die het in Slack plaatst. Deploy eerst de handler van sam voor die code; anders weigert sam het en zet echo het bericht in quarantaine.

Sam plaatst berichten over tickets in #team-customer_support, dus nodig de sam-bot eerst uit in dat kanaal. Die kan alleen plaatsen waar die lid is.

Het ticketcommando van sam (een ticket openen, een interne notitie toevoegen) roept de staff-API aan met de staff-sleutel van sam, die `staff:support_open` in de scope nodig heeft. De scope van een sleutel ligt vast als die wordt gemaakt, dus maak de sleutel van sam voor elke omgeving opnieuw aan: `DATABASE_URL=... bun run accounts:staff-key mint <sam staff email> <label> 365 staff:accounts,staff:support_open`.

- Staging. `packages/config/environments/staging.ts` zet het op het adres van een dembrane-medewerker.

Er is geen nieuwe alert nodig. Doorsturen naar sam is alleen een seintje: elk ticket staat hoe dan ook in de inbox voor staff. Mislukt het doorsturen, dan logt de worker een foutregel waarvan het veld `signal` zegt waarom, en die verschijnt in het dagelijkse foutrapport zoals elke backendfout:

- `support.ticket_forward_rejected` betekent dat sam één ticket voorgoed weigerde, met een status zoals 400, 409 of 422. De regel bevat het `id` van het ticket, en de `status` en `body` die sam antwoordde. De worker zet een stempel dat het ticket is doorgestuurd, zodat nieuwere tickets doorgaan, dus niets probeert het opnieuw. Open het ticket in de inbox en geef het met de hand door.
- `support.ticket_forward_misconfigured` betekent dat sam 401, 403 of 404 antwoordde. De inloggegevens kloppen niet of de route is verhuisd, dus sam zou elk ticket weigeren. De worker zet geen stempel en stopt de batch, en elke run logt de regel opnieuw tot het is opgelost. Controleer `SAM_INBOX_URL` en `SAM_INBOX_SECRET`, of `SUPPORT_WEBHOOK_URL` en `ECHO_SUPPORT_WEBHOOK_TOKEN` als de inbox van sam niet is ingesteld. Kloppen ze, dan stuurt de volgende run de achterstand.

## Volgorde van de deploy

1. Voeg samen in `main`. Staging deployt het. Draai de [controles op staging](#op-staging-voor-de-tag).
2. Zet de releasetag. Zoals bij elke deploy draait `migrate` 0060 tot en met 0067 voordat de nieuwe versie verkeer krijgt. Zie [deployment en releases](./deployment-and-releases.nl-NL.md).
3. De nieuwe pods rollen uit. Een tijd lang draaien oude en nieuwe pods naast elkaar.

## Zolang oude pods nog draaien

- De oude release leest en schrijft tickets van accounts via de views. De views tonen alleen tickets van accounts, en alleen hun openbare berichten.
- Oude pods schrijven nog meldingen naar `support_request`. De nieuwe release stuurt die niet meer direct door, dus de worker werkt ze weg. Elke run van `support.forward-tickets` (elke 2 minuten) maakt van maximaal 50 rijen uit de laatste 24 uur die nog `new` zijn en geen `forwarded_at` hebben, tickets met dezelfde ID's, en zet dan een stempel op de rijen. De code is `adoptRequests` in `packages/support/src/forward.ts`.
- Een oude worker draait nog `feedback.forward-support` tot die stopt, en die taak stuurt rijen uit `support_request` zelf naar sam. Eén verzoek kan sam dus twee keer bereiken: één keer uit de oude taak, en één keer als ticket uit het wegwerken. Beide gebruiken het ID van het verzoek, en sam ontdubbelt op ID. Mist sam dat, dan ziet het team één dubbel. Verder hoeft er niets te gebeuren.
- Tickets van accounts die oude pods via de views openen, hebben geen `requester_user_id`. De nieuwe release ziet de persoon die er een opende als aanvrager als die het als klant schreef. E-mails met antwoorden en oplossingen bereiken die persoon, en het ticket telt mee in het aantal tickets dat op die persoon wacht. Een ticket dat staff via een oude pod opende, heeft geen aanvrager, dus het mailt niemand. De backfill in [Direct na de deploy](#direct-na-de-deploy) vult de aanvragers in.
- Oude pods verhogen `version` nooit. Hun rijen beginnen op 0.

## Terugdraaien

Laat de migraties staan. Ze voegden alleen toe, en de vorige release werkt via de views op de hernoemde tabellen.

1. Draai dit vlak voordat je de images omzet:

   ```sql
   UPDATE support_ticket SET status = 'closed' WHERE status = 'resolved' AND scope = 'account';
   ```

   De vorige release heeft `closed` in de lijst met statussen en geen `resolved`. Zonder deze stap kan die geen enkele vraag over een account lezen die deze release heeft opgelost. Deze release leest `closed` als opgelost, dus de stap is veilig zolang nieuwe pods nog leveren. Draaide je hem eerder, draai hem hier dan opnieuw: nieuwe pods lossen vragen op tot ze stoppen.
2. Draai het web-image en het API-image samen terug. Laat geen nieuwe web-build op oude API-pods draaien, of een oude web-build op nieuwe API-pods, langer dan het omzetten duurt.
3. Is de laatste nieuwe pod gestopt, draai dan de SQL uit stap 1 nog één keer. Die vangt vragen die een nieuwe pod tijdens het omzetten oploste.
4. Verwijder de planning `support.forward-tickets`. DBOS bewaart planningen in de database, en v3.7.0 haalt deze nooit weg, dus die blijft een taak afvuren die geen worker van v3.7.0 kent en logt elke 2 minuten een fout. Verwijder hem, of accepteer de ruis tot je weer vooruit uitrolt:

   ```sql
   DELETE FROM dbos.workflow_schedules WHERE schedule_name = 'support.forward-tickets';
   ```

   Weer vooruit uitrollen registreert hem opnieuw.

Tickets die de nieuwe release buiten accounts aanmaakte, blijven in `support_ticket`. De oude release toont ze niet. Ze zijn er weer als je vooruit uitrolt.

Rol je weer vooruit, draai dan de backfill aan het eind van `0060_expand_support_ticket` nog een keer. Die geeft de vragen over accounts die oude pods intussen openden hun aanvrager. Elke opdracht vult alleen in wat nog leeg is, dus een tweede keer verandert verder niets:

```sql
UPDATE "support_ticket" t SET requester_user_id = t.opened_by
FROM (SELECT DISTINCT ON (ticket_id) ticket_id, from_staff FROM "support_ticket_message" ORDER BY ticket_id, created_at, id) f
WHERE f.ticket_id = t.id AND NOT f.from_staff AND t.requester_user_id IS NULL AND t.opened_by IS NOT NULL;

UPDATE "support_ticket" t SET source = 'staff'
FROM (SELECT DISTINCT ON (ticket_id) ticket_id, from_staff FROM "support_ticket_message" ORDER BY ticket_id, created_at, id) f
WHERE f.ticket_id = t.id AND f.from_staff AND t.source = 'accounts';

UPDATE "support_ticket" t SET first_response_at = r.at
FROM (
	SELECT m.ticket_id, min(m.created_at) AS at
	FROM "support_ticket_message" m
	JOIN (SELECT ticket_id, min(created_at) AS asked FROM "support_ticket_message" WHERE NOT from_staff AND visibility = 'public' GROUP BY ticket_id) q ON q.ticket_id = m.ticket_id
	WHERE m.from_staff AND m.visibility = 'public' AND m.created_at > q.asked
	GROUP BY m.ticket_id
) r
WHERE r.ticket_id = t.id AND t.first_response_at IS NULL;
```

De vragen die de terugdraaistap op `closed` zette, blijven `closed`. Deze release leest ze als opgelost, en de contract-stap zet ze om.

## Direct na de deploy

- `/health` meldt de nieuwe release.
- De log van `migrate` toont 0060 tot en met 0067 toegepast, en `support_ticket` heeft `support_access_until`:

  ```sql
  select column_name from information_schema.columns
  where table_name = 'support_ticket' and column_name = 'support_access_until';
  ```
- Draait er geen oude pod meer, draai dan de backfill aan het eind van `0060_expand_support_ticket` nog een keer. Dat is de SQL onder [Terugdraaien](#terugdraaien) die begint met `UPDATE "support_ticket" t SET requester_user_id`. Vragen over accounts die oude pods tijdens de uitrol openden, krijgen dan hun aanvrager. Elke opdracht vult alleen in wat nog leeg is, dus dit is veilig om te draaien.
- Na een paar minuten wacht er geen enkel verzoek meer onverstuurd, hoe oud ook:

  ```sql
  select id, created_at, source from support_request
  where forwarded_at is null and status = 'new'
  order by created_at;
  ```

  Het wegwerken maakt binnen minuten tickets van rijen uit de laatste 24 uur. Een rij ouder dan 24 uur valt buiten dat venster, en niemand kreeg er iets over te horen. Lees hem, open als staff een ticket voor de persoon, en zet dan een stempel op de rij:

  ```sql
  update support_request set forwarded_at = now() where id = '<id>';
  ```

- Na een paar minuten is elk ticket doorgestuurd: `select count(*) from support_ticket where forwarded_at is null` geeft 0.
- De logs bevatten geen `support.request_adopt_failed`, `support.ticket_forward_failed`, `support.ticket_forward_rejected` of `support.ticket_forward_misconfigured`. Elke naam is het veld `signal` van een logregel van `support.forward-tickets`. `support.ticket_forward_failed` is een waarschuwing: sam was bezet of onbereikbaar, en de volgende run probeert het opnieuw.
- Open als staff de inbox onder Admin, Support. Die toont de vroegere tickets van accounts.

## Op staging, voor de tag

- Doorsturen naar sam, met de echte inbox. Maak een ticket aan vanuit Ondersteuning. Binnen 2 minuten is `forwarded_at` gezet en ontvangt sam `echo_support_manual_escalated_v1`.
- Bezorging van e-mails met antwoorden. Maak een ticket aan als iemand met een echte mailbox. Antwoord als staff: de e-mail komt aan en de link opent het ticket.
- E-mail bij oplossen. Druk als staff op **Resolve** bij dat ticket zonder te antwoorden: één e-mail zegt dat het ticket is opgelost. **Beantwoorden en oplossen** stuurt één e-mail, met het antwoord. Markeert de persoon een ticket als opgelost, dan krijgt niemand een e-mail.
- Antwoord op een niet-toegewezen ticket. Antwoord als de klant op een niet-toegewezen ticket: sam plaatst één regel in Slack. Wijs het ticket toe en antwoord opnieuw: alleen de toegewezen persoon krijgt de e-mail.
- Rondje van begin tot eind. Elke push naar main en elke nacht draait deze spec al (`.github/workflows/e2e-support.yml`, dat #alerts-ci laat weten als die faalt): `22-e2e-support` roept `.github/scripts/e2e-support.sh` aan, dat een eigen stack opzet (een wegwerpdatabase, de migraties, twee gevulde logins, de bun-API en het gebouwde dashboard), de spec ertegen draait en alles weer afbreekt. Hetzelfde script, gedraaid vanuit de root van de repository, doet hetzelfde lokaal. Staging is nog één run waard, omdat alleen staging het echte inloggen, e-mail en doorsturen heeft. Vanuit `dembrane/frontend`, met een klantlogin en een stafflogin:

  ```bash
  E2E_BASE_URL=https://<staging dashboard> \
  E2E_SUPPORT_CUSTOMER_EMAIL=<customer> E2E_SUPPORT_CUSTOMER_PASSWORD=<password> \
  E2E_SUPPORT_STAFF_EMAIL=<staff> E2E_SUPPORT_STAFF_PASSWORD=<password> \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/support-roundtrip.spec.ts
  ```

  De klant maakt een ticket aan, staff antwoordt, en de klant ziet het antwoord, het vierkante teken bij de rij en de teller naast Ondersteuning, die met één stijgt en weer daalt als het ticket wordt geopend. Zonder de vier logins slaat de spec zichzelf over. Laat lokaal `E2E_BASE_URL` weg om hem tegen het dashboard op `:5173` te draaien. Een login die al ongelezen antwoorden heeft, is prima: de spec leest de teller voor het antwoord en verwacht er één meer, niet precies één.

## De contract-stap, volgende release

Een migratie met `_contract_` in de naam, zodat er een archief wordt vastgelegd voordat die draait:

1. Draai de backfill van `requester_user_id` uit 0060 opnieuw, voor de tickets die oude pods tijdens de uitrol openden.
2. Zet `closed` om naar `resolved`.
3. Gooi de views `account_ticket` en `account_ticket_message` weg.

Haal in dezelfde release het wegwerken (`adoptRequests`) uit `support.forward-tickets`. Geen enkele pod schrijft nog naar `support_request`.

Later, als elk oud verzoek in `support_request` is opgelost, archiveer en gooi je de tabel weg in een eigen contract-migratie, met de code die hem nog leest.

> **Haal `adoptRequests` weg voordat je `support_request` weggooit.** Het wegwerken leest die tabel bij elke run van `support.forward-tickets`. Gooi je de tabel weg terwijl het wegwerken nog in de code staat, dan faalt de taak elke 2 minuten met `relation "support_request" does not exist`. Lokale QA liep precies hier tegenaan.

## Gerelateerd

- [Deployment en releases](./deployment-and-releases.nl-NL.md)
- [Het datamodel](./data-model.nl-NL.md)
- [Achtergrondtaken en planningen](./background-jobs-and-scheduler.nl-NL.md)
- [Hulp krijgen](../host/getting-help.nl-NL.md)
