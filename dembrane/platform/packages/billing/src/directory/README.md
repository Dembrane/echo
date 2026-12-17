# Organisation directory export

The export reads one organisation in a read-only, repeatable-read transaction. It includes the organisation ID and display name, partner flag, member count, workspace IDs and names, billing account IDs, plan, billing interval, payment mode, status, discounts, seat allocation, expiry and creation dates. Deleted organisations produce an ID and a retirement marker. A missing organisation, an ambiguous payer, an external data owner, an open handoff or a cross-organisation billing link stops the whole export. Review these cases separately.

This command has no browser endpoint, scheduler or default destination. Run it in the platform directory on an approved operator host. Use a dedicated read-only role restricted to the columns selected in the export. Mount an Ed25519 signing key at `DIRECTORY_SIGNING_KEY_FILE`. Set `DIRECTORY_READ_DATABASE_URL` and the receiving HTTPS origin in `DIRECTORY_AUDIENCE`. Give the receiver only the corresponding public key.

```sh
set -o pipefail
bun run --silent directory:export "$APPROVED_ORG_ID" | "$DIRECTORY_RECEIVER" --check
```

The optional `--with-usage` flag includes the current UTC month's audio seconds and seat counts by workspace, plus the distinct seat count for each plan. Authorise it separately. The operator reads only timestamps, deletion and sample flags, durations, member IDs, roles, expiry, addresses for the staff guest exemption and the workspace settings for resets and demos. The output contains totals. Omit the flag for directory-only transfers.

The receiver is a trusted program supplied by the destination. Use a protected pipe or authenticated encrypted transport. A signature authenticates the contents and leaves them readable. Never send the output to a log or a terminal. The receiver checks the audience, signature and 15-minute validity window. Confirm the destination and counts before applying a fresh export.

Do not infer workspace authority from the organisation or subscription. Membership rows, email addresses, credentials, bank and payment references, billing addresses, project data, conversations, files and support text are excluded. The export changes no subscriptions, permissions or documents in echo.
