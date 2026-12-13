Feature: Follow the right offer in Sales

  Scenario: A second signature is still due
    Given four offers for the same organisation need different follow-up
    When Jules opens quotes awaiting signature
    Then the partly signed offer is still in the queue
    And the fully signed, expired and information-only offers are absent
    When Jules opens the partly signed offer
    Then the link names the exact organisation and document
    When Jules goes back
    Then the quotes queue is still open

  Scenario: A quote belongs to one of two deals
    Given only one of two deals at the same organisation has a quote
    When Jules opens the sales pipeline
    Then the owner has half of their deals quoted

  Scenario: An unavailable quote service gives no false all-clear
    Given the first quote lookup fails
    When Jules opens the sales pipeline
    Then the queue offers to try again
    When Jules retries the lookup
    Then the pipeline reappears

  Scenario: Recover a duplicate check without creating a second deal
    Given the first check for existing deals fails
    When Jules starts a deal for the east branch of North Library
    Then the draft stays open and creation is blocked
    When Jules retries the lookup
    Then the existing deal can be opened instead
    And creating a second deal requires a separate decision
    When Jules confirms this is a separate deal
    Then creation is available
    When Jules changes the organisation
    Then the old confirmation does not apply
    And no deal has been written

  Scenario: A reader can inspect the board without moving a card
    Given Jules can only read accounts
    When Jules opens the deal board with a link to create a deal
    Then there is no creation form or stage shortcut
    And no deal has been written
