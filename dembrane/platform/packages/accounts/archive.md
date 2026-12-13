# Moving historical client documents into echo

Use this procedure to file a signed agreement, data processing agreement (DPA), purchase order, annex, invoice or credit note that predates echo. The transfer owner prepares the batch. A second person checks the originals and their destinations before any client sees them.

**Use the archive commands only.** Recording outside acceptance can start invoicing. The archive leaves live signatures, deals, balances, memberships, reminders and mail alone. It never creates or merges organisations, logins or workspaces.

## What clients will see

In **Workspace settings → Billing → Earlier documents**, a client can open each original PDF with its reference, date and scope. The list includes documents filed for that workspace and documents that cover the entire organisation. **Organisation → Documents** shows only the latter. An old invoice says what was issued. It cannot tell the client what they owe today.

Readers need a verified, active customer account and the organisation’s account permission (owner, administrator or billing). In a workspace they also need current direct or inherited invoice access. Staff permissions, a support visit, a signing link, room access and API keys confer no archive access. Every file request checks access again. Clients can keep PDFs they have opened.

File for named workspaces unless the evidence covers the entire organisation, including its future workspaces. Keep separate payers, partner referrals, handoffs, demos and shared sales rooms out of the pilot.

## Rehearse first

From `dembrane/platform`, with dependencies installed and `TEST_DATABASE_ADMIN_URL` set to a disposable PostgreSQL instance, run the synthetic examples.

```sh
bun --no-env-file test packages/accounts/test/archive*.test.ts
bun --no-env-file test packages/staff/test/legacy-evidence.test.ts
bun --no-env-file run accounts:archive --help
```

Check that the integration suite ran. Without the test database, only the offline examples run. The [matching procedure](../staff/specs/legacy-evidence.md) covers the evidence and exceptions behind the decisions.

Start with a synthetic case in staging. Use two workspaces at one organisation and a client at another. File an organisation-wide DPA and an agreement and invoice for the first workspace. Include an identical invoice in two sources. Expect four source revisions, three PDFs, three documents in the first workspace, one in the sibling and none at the other organisation. Test withdrawal and a repeat run before using a real file.

## Set up the transfer

Before any real retrieval, agree on the source folders and pages, purpose, authorised operators, storage location, retention dates, access logs and who handles a wrong disclosure. Record the source cut-off and owners of unresolved records. Run the first live batch only after staging checks and authorisation.

- Use the normal migration job to apply `0099_expand_legacy_client_archive` and refresh `APP_DB_ROLE`. Use a separate runtime login without ownership or inherited write privileges. The application receives read permissions on the fields needed to serve the archive.
- Set `ARCHIVE_DATABASE_URL` separately for read-only checks and for filing. Use a login with just the read grants for lookups and rehearsal. A database owner can apply [the transfer grants](archive-role.sql) to a dedicated login with no inherited rights. Set the approved target in the database connection environment and run `psql -X -v ON_ERROR_STOP=1 -v archive_role=example_transfer -f packages/accounts/archive-role.sql` using the actual role name. Keep that login and its private file credentials on the controlled filing host. It is trusted to run only the reviewed commands. Direct database writes can bypass the approval checks.
- For staging and publication use the API’s private `FILES_S3_BUCKET`, endpoint, region and prefix. Verify the exact `FILES_S3_*` settings in the [configuration schema](../config/src/schema.ts). Give the transfer process separate credentials for `private-archive/`. Restrict access to the bucket, enable recovery and test it. Use `FILES_LOCAL_ROOT` only for local tests.
- Work in a protected directory outside the checkout and any shared or synced folder. Set `umask 077`, create a directory with mode `0700` and set `ARCHIVE_DIR` to its absolute path. Use private regular files with mode `0600`. Keep the batch, signing keys and trust file out of every Git checkout. Use a new directory per inventory or batch. Outputs are never overwritten.
- Set `ARCHIVE_TARGET` to the intended environment, for example `staging` or `prod`. The database commands except emergency withdrawal check it against `APP_ENV`. Independently verify the database, bucket and environment before each write. Supply credentials through the operator’s secret manager.

The commands below use this shell function from `dembrane/platform`.

```sh
echo_archive() {
  bun --no-env-file run accounts:archive "$@"
}
```

## Inventory the sources

Create `sources.json` in the private directory. Replace the example values with the approved data source, object, shared drive and folder IDs. Use one entry per authorised folder. A shared drive root uses the same ID twice.

```json
{
  "notion": {
    "offers": "11111111-1111-4111-8111-111111111111",
    "invoices": "22222222-2222-4222-8222-222222222222",
    "stems": "33333333-3333-4333-8333-333333333333",
    "taskPages": []
  },
  "attio": {
    "deals": "44444444-4444-4444-8444-444444444444",
    "companies": "55555555-5555-4555-8555-555555555555"
  },
  "drive": [
    {"driveId": "invoice_drive", "parentId": "invoice_drive", "purpose": "invoices"},
    {"driveId": "company_drive", "parentId": "signed_dpas", "purpose": "dpa"}
  ]
}
```

To estimate the work before fetching anything, set only `GOOGLE_DRIVE_ACCESS_TOKEN` and run `echo_archive count-drive`. This asks Drive for file types and sizes without names. It prints counts and PDF byte totals in folder order, including oversized PDFs and those with unknown sizes. The counts include copies. They say nothing about signatures or client access.

Give the inventory process read-only `NOTION_TOKEN`, `ATTIO_TOKEN` and `GOOGLE_DRIVE_ACCESS_TOKEN` credentials. Keep these out of the API, signing sessions and review files.

1. In **Notion**, share Offers, Invoices, Stems and their required relation targets with the integration. A relation can look empty if its target is hidden. Check counts independently. The [query](https://developers.notion.com/reference/query-a-data-source) requests named properties. The reader checks offer and deal organisation links, referrals and partnership flags. Add only approved task page IDs for [direct attachments](https://developers.notion.com/reference/get-block-children). Nested attachments need separate review. [Hosted links](https://developers.notion.com/reference/file-object) expire and are never saved.
2. In **Attio**, the reader [lists deals](https://docs.attio.com/rest-api/endpoint-reference/records/list-records) and checks companies referenced by matched deals. A link can connect records. A stage cannot prove payment. Check duplicate organisation IDs independently across the full customer register. The automatic duplicate check covers referenced companies only.
3. In **Google Drive**, [list](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list) only the exact invoice, signed agreement (`agreements`) and DPA folders. No general company drive, HR folders or personal drive search. Subfolders need their own entries. Shortcuts stay unresolved until their targets are approved. Recover the issued or executed PDF for native Docs and spreadsheets. A new export cannot prove which copy was sent.

Run `echo_archive inventory`. This reads metadata. It uses invoice filenames to pick out numeric references and dates, then discards the names. It creates `inventory.json`, `worklist.json`, `gaps.json` and `selection-template.json`. Check the totals against each source. Rows, attachments and unique PDFs can all have different totals. Record missing files, excluded offers, access gaps and unexpected output before proceeding.

In `worklist.json`, check related offers, invoices and copies together. Shared customer IDs and known copies connect records across the inventory. A group can contain several potential customers. It never authorises a merge. Conflicting customer IDs and partner links put the group on hold, even when the records would be in different batches. A `linked_org_hint` comes from another record in the group. Confirm the customer independently.

Run `echo_archive reconcile` in the inventory directory with the read-only database login. In `reconciliation.json`, each source revision is new, held, unchanged, changed or absent. A separate count gives staged, published and withdrawn originals for those roots. Investigate changed and absent sources first. The report never withdraws a document automatically. A published state records the filing decision. It does not test current client access or the stored bytes. Keep manual holds from the review files in the transfer register too.

## Select and retrieve a batch

Copy `sources.json` and `inventory.json` into a fresh private batch directory and point `ARCHIVE_DIR` at it. Copy `selection-template.json` as `selection.json`. Preserve the inventory digest. Add 1 to 25 distinct item keys from `worklist.json` to `sourceKeys`. Include every known copy of each original. Select all items with the same `copyGroup` together. Start with one client. Treat names, domains, dates, filenames and CRM links as search hints only. Resolve any automatic hold at source and repeat the inventory.

```sh
echo_archive fetch check
echo_archive fetch "$selection_digest"
```

Run the check offline. Compare its file counts with the approved selection and use its `selection` value as `selection_digest`. The second command reads only the selected revisions, with credentials for those providers. It rechecks each location and revision, checks PDF structure and writes one `<sha256>.pdf` per distinct original, plus `evidence.json` and `review-template.json`. A copy from a second system keeps its own source key. If a Notion download matches another Drive checksum, include both keys in a fresh batch. Keep the original on hold if a copy cannot be cleared. The limit is 25 MiB per file. The [Drive download](https://developers.google.com/workspace/drive/api/guides/manage-downloads) reads the original bytes. Quarantine failures. Never change signed bytes to make a check pass.

## Confirm the customer and the evidence

Put a JSON array of 1 to 25 known echo organisation UUIDs in `lookup.json`. Run `echo_archive match` with the read-only login. Compare `destinations.json` with the independent customer mapping. Check the excluded workspace count. Investigate empty results, several possible matches or any unexplained difference.

Copy `review-template.json` as `review.json`. Keep the digest, generated filing IDs, checksums and source keys. Set `releaseBefore` to the agreed UTC expiry in ISO 8601 format ending in `Z`. For every original, complete one decision or move it to `held` as `{"sha256":"<original digest>","reason":"missing-signature"}`. Remove held items from `decisions`. Every original must appear exactly once.

- **Legal** checks original provenance, the revision, client signature, signer authority, terms and annexes. A copy signed only by dembrane, an acceptance date or pasted text is insufficient. Use `agreement`, `dpa`, `order` or `annex`. Set `proof` to `{"type":"client_signed","execution":"case-14-signed"}`.
- **Finance** checks the issued document, accounting reference, date, correction history and payer against the ledger. A Notion row ID is different from the invoice number. `Krediet` can indicate either side of a correction. Choose `invoice` or `credit_note` from the evidence. Use `{"type":"issued","ledger":"case-14-ledger","payerMatchesClient":true}`.
- **Operations** confirms the registered entity, current administrator, exact workspace IDs and billing accounts in echo. A signer may have left. Never grant them access as part of filing. Hold cases with a missing registration, separate payer, disputed authority or unresolved partner relationship.
- **Security and privacy** check the unmodified file for malware in isolation, verify the client may see every page and check erasures, restrictions and retention. The CLI checks structure and integrity. People must verify signatures, malware results and disclosure rights.

Use a reference of up to 64 uppercase letters or digits. After the first character, `._/-` are also allowed. Use the actual signed or issued date as `documentDate` (`YYYY-MM-DD`). Preserve leading zeroes in the registration. Each evidence value points to a separately protected decision record with an opaque ID made of letters, digits, underscores or hyphens. Keep URLs, names and prose out of these fields.

This example fills the remaining fields for one workspace invoice. The IDs and evidence references are fictional.

```json
{
  "kind": "invoice",
  "reference": "2023-701",
  "documentDate": "2023-08-01",
  "orgId": "66666666-6666-4666-8666-666666666666",
  "currentAdminId": "77777777-7777-4777-8777-777777777777",
  "entity": {"jurisdiction": "NL", "registry": "KVK", "registration": "00123456"},
  "scope": {
    "type": "workspaces",
    "workspaces": [{
      "id": "88888888-8888-4888-8888-888888888888",
      "billingAccountId": "99999999-9999-4999-8999-999999999999"
    }]
  },
  "evidence": {
    "legalEntity": "case-14-registry",
    "authority": "case-14-admin",
    "scope": "case-14-coverage",
    "malwareScan": "case-14-scan",
    "privacyClearance": "case-14-permission",
    "original": "case-14-file",
    "noPartnerOrHandoff": true,
    "proof": {"type": "issued", "ledger": "case-14-ledger", "payerMatchesClient": true}
  }
}
```

Use `{"type":"organisation"}` only for confirmed organisation-wide coverage. Keep `replaces` null for a first filing.

## Approve and publish

Each person uses their own Ed25519 key. Generate it in a protected location outside the batch directory, for example with `openssl genpkey -algorithm ED25519 -out operator.key` and `openssl pkey -in operator.key -pubout -out operator.pub`. Only exchange public keys. Each signer sets `ARCHIVE_ACTOR` and `ARCHIVE_SIGNING_KEY` (the path to their private key).

Mount a separately managed `ARCHIVE_TRUST_FILE` outside the batch folder for signing and filing. Verify both public keys independently. Use the complete PEM strings with JSON newline escapes. Keep the trust file read-only for the filing process. The signers need no provider credentials or database login.

```json
{
  "target": "staging",
  "signers": [
    {"actor": "operator-a", "role": "prepare", "publicKey": "-----BEGIN PUBLIC KEY-----\\n...\\n-----END PUBLIC KEY-----\\n"},
    {"actor": "reviewer-b", "role": "publish", "publicKey": "-----BEGIN PUBLIC KEY-----\\n...\\n-----END PUBLIC KEY-----\\n"}
  ]
}
```

1. **Check the batch** by running `echo_archive inspect` offline and `echo_archive dry-run` with the read-only login. Verify that both commands show the same `batchDigest`. Set `batch_digest` to that value. Check the filing states, count of holds and destination IDs against `review.json` and `destinations.json`. Changing any reviewed field needs a new review.
2. **Prepare the batch** by having the first operator run `echo_archive sign prepare "$batch_digest"` offline. Transfer the resulting `prepare.json` with the protected packet. On the filing host run `echo_archive stage "$batch_digest"`. Staging reserves the links and reads back the stored bytes. No client can see a staged filing.
3. **Recheck the sources** by running a fresh inventory in a separate directory using the same source configuration. Copy its `inventory.json` into the packet as `fresh-inventory.json`. The independent reviewer runs `echo_archive compare` and `echo_archive inspect`. Check the originals, restrictions and exact destinations against independent records. If the metadata and the preparer’s receipt agree, the reviewer runs `echo_archive sign publish "$batch_digest"` offline and returns `publish.json`.
4. **Publish the approved originals** on the filing host with `echo_archive publish "$batch_digest"`. Both signatures, stored bytes, current destinations and the release window must pass. All approved filings become visible together. An interrupted or expired review never publishes a subset. A repeat within the window adds zero. Keep the signed review, approval files, evidence references, filing IDs and digests in the restricted record.
5. **Verify the result** by running `echo_archive reconcile` against the fresh inventory. Check the client view with authorised pilot accounts, including a sibling workspace and a user who should see nothing. Compare live invoice, membership and delivery totals with the pre-transfer snapshot. Stop on any discrepancy.

## Stop or correct a filing

For an interrupted stage, retry the same packet before expiry. A mismatched stored PDF, changed source, expired review or wrong destination needs investigation. A reservation from an abandoned batch can block later work. Withdraw it before submitting a fresh review.

For a suspected wrong disclosure, disable each affected filing immediately with the transfer login and `ARCHIVE_ACTOR`. This works without source credentials, the packet or signing keys. Get the exact filing ID and digest from the protected receipt or reconciliation report.

```sh
echo_archive withdraw "$filing_id" "$batch_digest" incorrect-workspace
```

Verify the old URL is denied and preserve the incident record. Check access logs. Withdrawal cannot recall a copy already delivered. To refile the same original, use a new filing ID, put the last withdrawn ID in `replaces` and repeat both approvals. A replay cannot reopen the old link.

During the first weeks, reconcile each day and after the last source change. Track unresolved originals and ownership decisions with an owner and due date. Remove temporary copies on the agreed schedule, including partial downloads and failed batches. End the transfer login and revoke provider credentials at handover.
