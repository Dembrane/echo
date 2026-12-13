Feature: File historical agreements without accepting a new deal
  These are synthetic acceptance cases for a proposed transfer. They do not import files.

  Scenario: The former signer has no current account
    Given a signed agreement covering two verified workspaces
    When a reviewer files the proposed link
    Then the only change is a historical link to both workspaces

  Scenario: An organisation can have no workspaces
    Given an organisation-wide agreement for a team with no workspaces
    When a reviewer files the proposed link
    Then the evidence belongs to the organisation alone

  Scenario: Missing scope is different from organisation-wide scope
    Given a signed agreement with no confirmed scope
    When the transfer is previewed
    Then the row waits for "unknown scope"

  Scenario: A domain match cannot replace a missing source reference
    Given only an organisation from a different source tenant with the same reference
    When the transfer is previewed
    Then the row waits for "unmatched organisation"

  Scenario: A duplicate legal entity needs a decision
    Given two organisations with the same registry number
    When the transfer is previewed
    Then the row waits for "ambiguous organisation"

  Scenario: The register disagrees with the source mapping
    Given a registry number that differs by a leading zero
    When the transfer is previewed
    Then the row waits for "ambiguous organisation"

  Scenario: One workspace belongs to another customer
    Given a signed agreement covering two verified workspaces
    And one workspace now belongs to another organisation
    When the transfer is previewed
    Then the row waits for "workspace conflict"

  Scenario: A spreadsheet column has shifted by one row
    Given a signed agreement covering two verified workspaces
    And a neighbouring row has supplied the signer since the manifest was sealed
    When the transfer is previewed
    Then the row waits for "manifest mismatch"

  Scenario: A signature needs manual verification
    Given an agreement subject to "signature pending"
    When the transfer is previewed
    Then the row waits for "signature pending"

  Scenario: Do not recreate erased customer records
    Given an agreement subject to "privacy hold"
    When the transfer is previewed
    Then the row waits for "privacy hold"

  Scenario: The partner and end customer disagree on ownership
    Given an agreement subject to "partner decision"
    When the transfer is previewed
    Then the row waits for "partner decision"

  Scenario: A retry after a timeout does not double file
    Given an agreement already filed
    When the transfer is previewed
    Then the existing filing is recognised without a second change

  Scenario: Changed bytes under the same source revision are quarantined
    Given an agreement already filed
    And the source issues a new manifest with changed bytes for the same revision
    When the transfer is previewed
    Then the row waits for "source conflict"

  Scenario: Copies keep separate provenance
    Given an agreement already filed
    And the same bytes appear under a second source ID
    When a reviewer files the proposed link
    Then two sources identify one original

  Scenario: A second copy must not leak into another workspace
    Given an agreement already filed
    And the same bytes appear under a second source ID with different scope
    When the transfer is previewed
    Then the row waits for "target conflict"

  Scenario: An amendment is distinct from its original
    Given an agreement already filed
    And a signed amendment arrives as a new revision
    When a reviewer files the proposed link
    Then both revisions are preserved separately

  Scenario: The crosswalk changes after the reviewer opens the proposal
    Given a signed agreement covering two verified workspaces
    When a reviewer confirms after a workspace has been remapped
    Then nothing changes

  Scenario: A hold arrives between review and filing
    Given a signed agreement covering two verified workspaces
    When a reviewer confirms after a privacy hold
    Then nothing changes

  Scenario: Reversing a filing leaves the evidence and review trail intact
    Given an agreement already filed
    When a reviewer withdraws that link twice
    Then one withdrawal follows the original filing and no link is active

  Scenario: A late reversal cannot undo a newer decision
    Given an agreement already filed
    When a reviewer withdraws that link and approves a correction
    And the old withdrawal arrives again
    Then the corrected link remains active

  Scenario: A named admin still controls the specified workspace
    Given a verified person with an active admin membership in this workspace
    When the original admin list is checked
    Then the person is a current admin for this workspace

  Scenario: A different workspace confers no authority here
    Given a verified person who administers only a different workspace
    When the original admin list is checked
    Then the role goes to authority review

  Scenario: Two logins for a former admin
    Given two accounts for the same source person
    When the original admin list is checked
    Then the person goes to identity review

  Scenario: Two signed parties were merged into the same customer
    Given a signed agreement covering two verified workspaces
    When another register gives this organisation a different legal identifier
    Then every row waits for "ambiguous organisation" in either order
    And nothing changes

  Scenario: A single legal entity appears as two customers across exports
    Given a signed agreement covering two verified workspaces
    When another register maps the same legal identifier to a second organisation
    Then every row waits for "ambiguous organisation" in either order
    And nothing changes

  Scenario: Two customers claim the same workspace under different references
    Given a signed agreement covering two verified workspaces
    When another register places this workspace under a different owner
    Then every row waits for "workspace conflict" in either order
    And nothing changes

  Scenario: The same file appears elsewhere while its source revision is disputed
    Given a signed agreement covering two verified workspaces
    When a conflicting revision and a copy arrive before filing
    Then every row waits for "source conflict" in either order
    And nothing changes

  Scenario: Signing evidence is incomplete despite the review flag
    Given the original names no signer
    When the transfer is previewed
    Then the row waits for "signature pending"

  Scenario: The former admin has an incomplete source identity
    Given the person and the mapping both lack a source tenant
    When the original admin list is checked
    Then the person goes to identity review

  Scenario: Two independent archives reuse the same local identifiers
    Given a signed agreement covering two verified workspaces
    When a second tenant reuses the source references for another customer
    Then each proposed link names only its own organisation and workspaces
