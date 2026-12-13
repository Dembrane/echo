Feature: Review a win before automatic mail can start

  Scenario: A keyboard move on the board
    Given a parked opportunity without a DPA
    When Jules moves the card to Won with the keyboard
    Then the review names the deal, missing DPA and possible email
    When Jules cancels the review
    Then nothing is written to Sales

  Scenario: A quick edit
    Given an open opportunity without a DPA
    When Jules changes the stage to Won in quick edit
    Then the review names the deal, missing DPA and possible email
    When Jules cancels the review
    Then nothing is written to Sales

  Scenario: Editing the full record
    Given an open deal record without a DPA
    When Jules chooses Won in the overview and saves
    Then the review names the deal, missing DPA and possible email
    When Jules cancels the review
    Then nothing is written to Sales

  Scenario: Creating a deal already won
    Given an open opportunity without a DPA
    When Jules creates a separate deal at the Won stage
    Then the review names the new deal and possible email
    When Jules cancels the review
    Then nothing is written to Sales

  Scenario: An account reader can see the evidence
    Given an account reader opens a deal with an organisation-wide DPA
    When Jules checks its documents
    Then the DPA is visible without attachment, detachment or stage controls
    And nothing is written to Sales
