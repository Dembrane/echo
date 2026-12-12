---
name: grant-staff-access
description: List staff eligibility, grant or revoke the staff role, and verify named permissions in echo.
---

# Grant and revoke staff access

Confirm the scope with Sameer before adding staff. Choose the intended environment and set `DATABASE_URL` using its database credentials. Run these commands from `dembrane/platform`. The person named by `--by` must be an active administrator with write access to `staff:grant`.

## Add a staff member

1. Confirm the account is active and uses an `@dembrane.com` address.
2. Run `bun run staff:access grant <email> --by <your-staff-email>`. This makes the person eligible. An administrator with no live grants has no staff permissions.
3. In the Access workflow, assign only the required policies. Choose read or write, record a reason and set an expiry where appropriate. Confirm the change with your authenticator.
4. Have the person sign in with two factors. Verify they can open the intended records and cannot access an unrelated workflow.

## Remove access

Run `bun run staff:access revoke <email> --by <your-staff-email>`. This removes the role, direct administrator policies and staff grants, ends current sessions and revokes staff keys. Check the audit trail and verify that the former session no longer works. Review independently assigned workspace memberships separately. Returning staff need new grants.

You cannot revoke yourself or remove the last permanent holder of `staff:grant` write access.

## Check eligibility

`bun run staff:access list` shows role holders and legacy `policy-only` accounts. Check the access matrix for effective grants. A legacy direct policy alone gives no staff access.

Only on a new installation with no grant history, run `bun run staff:access bootstrap <existing-admin-email>` to appoint the first grant administrator. This gives only `staff:grant` write access.
