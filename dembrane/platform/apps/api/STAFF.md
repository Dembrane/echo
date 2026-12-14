# Moving staff access to a separate service

The dashboard build contains only customer routes. A staff link can take an eligible person to a separately authenticated service. Recognised legacy paths may carry a record ID. The link leaves out query strings, fragments and sign-in credentials.

## Before the change

Inventory the jobs and integrations using local staff endpoints or keys. Move them to approved replacements. Revoke their old keys and end any standing support visits, demo privileges and other staff-only memberships. Leave ordinary customer memberships alone. Test staff sign-in, recovery and the required workflows at the destination before switching production.

## Switch the API and dashboard together

Set `STAFF_ACCESS_MODE=external` on every API, dashboard and portal instance. Product authentication then uses a new host-only cookie. On staging and production both web clients call the public API origin directly. Confirm its certificate, origin allowlist and OAuth callbacks before switching. Test the portal, dashboard, iOS and emailed links. Customers must sign in again.

A browser can still send an old parent-domain cookie to sibling hosts. Keep the new site closed until previously issued domain sessions are revoked or have expired. Filter cookies at its ingress to the new site's own names. Never log cookie headers.

On the API, enable the new mode across the entire deployment. This disables local administration under `/api/v2/admin`, rejects legacy staff keys in the API session middleware and removes the administrator bypass from product requests. An active Administrator designation only makes a person eligible to see the link. Product access then depends on their customer memberships.

Set `WEB_STAFF_ORIGIN` on the dashboard web service to the bare HTTPS origin of the separate service. Leave it empty to hide the link. The destination must use its own sign-in, host-only cookies, permission checks, credentials and database. Do not route it through the public asset server.

Check a customer, a staff member with no customer membership, a staff member who is also a customer and a revoked key. Confirm a direct request to a former local admin endpoint returns 404. Confirm a customer can still open their own projects, tickets and agreements. Record the results before enabling the link.

## Rollback

Hide the dashboard link first. Restoring local privileges is a separate access decision. The API default `STAFF_ACCESS_MODE=local` retains existing local staff APIs for installations still using them. Reverting to it can reactivate an administrator's former permissions and unrevoked keys. A previous customer dashboard image is needed to restore the former interface.
