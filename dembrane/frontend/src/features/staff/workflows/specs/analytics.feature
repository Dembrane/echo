Feature: Follow a signal in Analytics

  Scenario: A feedback reviewer opens an old cost link
    Given Alex can only read feedback
    When Alex opens the cost tab from a saved link
    Then the response feedback tab is selected
    And no billing accounts or AI costs are requested

  Scenario: A cost reviewer follows a cost to the right account
    Given Alex can only read billing
    When Alex opens the cost report
    Then only the cost tab is available
    And the report does not load the feedback list
    When Alex opens the account behind that cost
    Then Alex sees the right subscription
