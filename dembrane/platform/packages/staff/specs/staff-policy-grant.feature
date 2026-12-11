Feature: Staff policy grants
  Plain-English rules for who may hold which staff policy, run directly against the policy
  grant state machine (packages/staff/src/policy-grant-machine.ts). Names are placeholders.

  Scenario: A granter gives a policy and it is active
    Given Alice holds "staff:grant" to change
    And Bob holds nothing
    When Alice grants Bob "staff:billing" to change because "Covers invoicing this quarter"
    Then Bob's "staff:billing" is "active"
    And Bob holds "staff:billing" to change

  Scenario: A read-only grant never counts for a change
    Given Alice holds "staff:grant" to change
    When Alice grants Bob "staff:billing" read only because "Audits the invoices monthly"
    Then Bob's "staff:billing" is "active"
    And Bob holds "staff:billing" read only
    And Bob does not hold "staff:billing" to change

  Scenario: Someone without staff:grant cannot give a policy
    Given Bob holds "staff:billing" to change
    When Bob grants Charlie "staff:billing" to change because "I want help with billing"
    Then it is refused as "not_a_granter"
    And Charlie's "staff:billing" is "none"

  Scenario: Holding staff:grant read only does not let you grant
    Given Alice holds "staff:grant" to change
    And Bob holds "staff:grant" read only
    When Bob grants Charlie "staff:audit" to change because "Needs the audit log for ISO"
    Then it is refused as "not_a_granter"

  Scenario: A grant needs a real reason
    Given Alice holds "staff:grant" to change
    When Alice grants Bob "staff:audit" to change because "ok"
    Then it is refused as "reason_too_short"

  Scenario: An end date in the past is refused
    Given Alice holds "staff:grant" to change
    And the time is 2026-12-11 10:00
    When Alice grants Bob "staff:audit" to change until 2026-12-10 because "Short audit window"
    Then it is refused as "end_date_passed"

  Scenario: A grant runs out at its end date without anyone doing anything
    Given Alice holds "staff:grant" to change
    And the time is 2026-12-11 10:00
    When Alice grants Bob "staff:audit" to change until 2026-12-18 because "Covers the audit week"
    Then Bob's "staff:audit" is "active"
    When the time is 2026-12-19 10:00
    Then Bob's "staff:audit" is "expired"
    And Bob does not hold "staff:audit" to change

  Scenario: Granting again replaces the grant and keeps the old one on the trail
    Given Alice holds "staff:grant" to change
    When Alice grants Bob "staff:billing" to change because "Covers invoicing this quarter"
    And Alice grants Bob "staff:billing" read only because "Invoicing moved to Charlie"
    Then Bob holds "staff:billing" read only
    And Bob has 2 "staff:billing" grants on the trail, 1 of them revoked

  Scenario: Revoking takes the policy and keeps the trail
    Given Alice holds "staff:grant" to change
    And Bob holds "staff:billing" to change
    When Alice revokes Bob's "staff:billing" because "Moved to the product team"
    Then Bob's "staff:billing" is "revoked"
    And Bob does not hold "staff:billing" to change
    And Bob has 1 "staff:billing" grants on the trail, 1 of them revoked

  Scenario: Revoking what someone does not hold changes nothing
    Given Alice holds "staff:grant" to change
    When Alice revokes Bob's "staff:billing" because "Clean-up after the review"
    Then nothing is written
    And Bob's "staff:billing" is "none"

  Scenario: The last person who can grant cannot lose it
    Given Alice holds "staff:grant" to change
    When Alice revokes Alice's "staff:grant" because "Stepping back from admin work"
    Then it is refused as "last_grant_holder"
    And Alice holds "staff:grant" to change

  Scenario: The last granter cannot be moved to read only or given an end date
    Given Alice holds "staff:grant" to change
    And the time is 2026-12-11 10:00
    When Alice grants Alice "staff:grant" read only because "Only need to look this quarter"
    Then it is refused as "last_grant_holder"
    When Alice grants Alice "staff:grant" to change until 2027-01-01 because "Until the new CTO starts"
    Then it is refused as "last_grant_holder"

  Scenario: With a second granter, the first can step back
    Given Alice holds "staff:grant" to change
    And Bob holds "staff:grant" to change
    When Bob revokes Alice's "staff:grant" because "Alice moved to sales"
    Then Alice's "staff:grant" is "revoked"
